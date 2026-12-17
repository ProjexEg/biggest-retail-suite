import { strict as assert } from 'node:assert';
import { deflateSync } from 'node:zlib';
import { test } from 'node:test';
import worker from './index';

const modelId = '00000000-0000-4000-8000-000000000001';
const dummyToken = 'local-fixture';
function png(width: number, height: number): Buffer {
  const chunk = (type: string,data: Buffer) => {
    const bytes=Buffer.concat([Buffer.from(type),data]);
    let crc=0xffffffff;
    for (const b of bytes) { crc ^= b; for(let bit=0;bit<8;bit++) crc = (crc>>>1) ^ ((crc&1) ? 0xedb88320 : 0); }
    const head=Buffer.alloc(4);head.writeUInt32BE(data.length);
    const tail=Buffer.alloc(4);tail.writeUInt32BE((crc^0xffffffff)>>>0);
    return Buffer.concat([head,bytes,tail]);
  };
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width);ihdr.writeUInt32BE(height,4);ihdr[8]=8;ihdr[9]=2;
  const raw=Buffer.alloc((width*3+1)*height);
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(raw,{level:0})),chunk('IEND',Buffer.alloc(0))]);
}

test('catalog editor may upload a real PNG larger than 512 KiB; a smaller configured limit is enforced everywhere',async t=>{
  let limit=6; const stored: number[]=[];
  const env = { SUPABASE_URL:'https://db.example.invalid', SUPABASE_SECRET_KEY:'test-only', R2_PUBLIC_URL:'https://media.example.invalid', PRODUCT_MEDIA:{ async put(_k:string, bytes:ArrayBuffer){stored.push(bytes.byteLength)}, async delete(){} } };
  t.mock.method(globalThis,'fetch',async (input:RequestInfo | URL,init?:RequestInit)=>{
    const url=new URL(input instanceof URL?input:typeof input==='string'?input:input.url);
    assert.equal(url.hostname,'db.example.invalid');
    const method=init?.method || (input instanceof Request ? input.method : 'GET');
    if(url.pathname==='/auth/v1/user') return Response.json({id:'qa-user'});
    if(url.pathname.endsWith('/profiles')) return Response.json([{ id:'qa-profile',company_id:'qa-company',role:'online_manager',active:true }]);
    if(url.pathname.endsWith('/rpc/can_edit_storefront_setting_for')) return Response.json(true);
    if(url.pathname.endsWith('/rpc/get_catalog_upload_limit_internal')) return Response.json(limit);
    if(url.pathname.endsWith('/models')) return Response.json([{id:modelId,company_id:'qa-company',name:'Fixture'}]);
    if(url.pathname.endsWith('/model_images')) return method==='POST'?Response.json({id:modelId,storage_key:'fixture',sort_order:1}):Response.json([]);
    if(url.pathname.endsWith('/audit_logs')) return new Response(null,{status:201});
    throw new Error(`Unexpected local fixture request: ${url.pathname}`);
  });
  const file = new File([new Uint8Array(png(800,800))],'fixture.png',{type:'image/png'});
  assert.ok(file.size>512*1024 && file.size<6*1024*1024);
  const request = (path:string,body:FormData|string) => worker.fetch(new Request(`https://worker.example.invalid${path}`,{method:'POST',headers:{authorization:`Bearer ${dummyToken}`,...(typeof body==='string'?{'content-type':'application/json'}:{})},body}),env);
  const validate = (settingKey:string) => request('/v1/admin/media/validate',JSON.stringify({settingKey,size:file.size,type:file.type}));
  const upload = (settingKey?:string) => { const form=new FormData();form.append('file',file);if(settingKey) form.append('settingKey',settingKey);return request(settingKey?'/v1/admin/storefront/media':`/v1/admin/models/${modelId}/images`,form); };
  assert.equal((await validate('catalog')).status,200);
  const result=await upload(); assert.equal(result.status,201,await result.clone().text());
  assert.equal((await upload('homepage')).status,201);
  limit=1;
  for(const action of [validate('catalog'),validate('homepage'),upload(),upload('homepage')]) {
    const failed=await action;assert.equal(failed.status,413);assert.match((await failed.json() as { message:string }).message,/أكبر من 1 ميجابايت/);
  }
  assert.deepEqual(stored,[file.size,file.size]);
});
