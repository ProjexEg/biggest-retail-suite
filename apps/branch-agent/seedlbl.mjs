import crypto from 'node:crypto';
import Database from 'better-sqlite3';
const db=new Database('/tmp/lbl/data/branch.sqlite');
const P='11111111-1111-4111-8111-111111111111';
db.prepare('insert or replace into products values(?,?,?,?,?,?)').run(P,'TS-1','تيشيرت قطن كبير',10000,1,new Date().toISOString());
const v=db.prepare('insert or replace into variants(id,product_id,sku,size,color,barcode,active,price_minor) values(?,?,?,?,?,?,?,?)');
const sizes=[['S','44444444-4444-4444-8444-444444444441','2000000000035',null],['M','22222222-2222-4222-8222-222222222222','2000000000011',2500],['ML','55555555-5555-4555-8555-555555555551','2000000000042',0],['L','33333333-3333-4333-8333-333333333333','2000000000028',null]];
for(const [size,id,barcode,price] of sizes){ v.run(id,P,'TS-1-'+size,size,'أسود',barcode,1,price); db.prepare('insert or replace into stock_balances(variant_id,location_id,on_hand,reserved,offline_quota) values(?,?,?,?,?)').run(id,'branch',10,0,10); }
const token='a'.repeat(64);
db.prepare(`insert or replace into staff_sessions(id,user_id,email,display_name,role,branch_id,company_id,permissions,token_hash,access_token,refresh_token,access_expires_at,created_at,expires_at,offline_until,revoked_at) values(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,null)`)
 .run(crypto.randomUUID(),'u-1','qa.manager.alex@biggest-qa.test','مدير الفرع','branch_manager','branch','co-1','[]',crypto.createHash('sha256').update(token).digest('hex'),null,null,null,new Date().toISOString(),new Date(Date.now()+8*3600e3).toISOString(),new Date(Date.now()+7*86400e3).toISOString());
console.log(JSON.stringify({token}));
