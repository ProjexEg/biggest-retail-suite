export type CodePart = {key:string; label:string; kind:'numeric'|'alpha'|'alphanumeric'; length?:number; separator?:string; values?:Record<string,{label:string;active:boolean}>};
export type CodeTemplate = {version:number; separator:string; parts:CodePart[]; checkDigit?:boolean};
export function buildSku(template:CodeTemplate, values:Record<string,string>):string {
  const raw = template.parts.map(p => {
    const value = String(values[p.key] ?? '').toUpperCase();
    if (!value) throw new Error(`Missing code part: ${p.key}`);
    if (p.kind === 'numeric' && !/^\d+$/.test(value)) throw new Error(`Invalid numeric part: ${p.key}`);
    if (p.kind === 'alpha' && !/^[A-Z]+$/.test(value)) throw new Error(`Invalid alpha part: ${p.key}`);
    if (p.kind === 'alphanumeric' && !/^[A-Z0-9]+$/.test(value)) throw new Error(`Invalid part: ${p.key}`);
    if (p.length && value.length > p.length) throw new Error(`Part too long: ${p.key}`);
    return p.length ? value.padStart(p.length, p.kind === 'alpha' ? 'A' : '0') : value;
  }).join(template.separator);
  return template.checkDigit ? `${raw}${template.separator}${checkDigit(raw)}` : raw;
}
export function parseSku(template:CodeTemplate, code:string):Record<string,string> {
  const chunks=code.toUpperCase().split(template.separator);
  const expected=template.parts.length+(template.checkDigit?1:0);
  if(chunks.length!==expected) throw new Error('SKU shape does not match its template version');
  if(template.checkDigit && chunks.at(-1)!==checkDigit(chunks.slice(0,-1).join(template.separator))) throw new Error('Invalid check digit');
  for (const [index, part] of template.parts.entries()) {
    const value = chunks[index];
    if (part.length && value.length !== part.length) throw new Error(`Invalid part length: ${part.key}`);
    if (part.kind === 'numeric' && !/^\d+$/.test(value)) throw new Error(`Invalid numeric part: ${part.key}`);
    if (part.kind === 'alpha' && !/^[A-Z]+$/.test(value)) throw new Error(`Invalid alpha part: ${part.key}`);
    if (part.kind === 'alphanumeric' && !/^[A-Z0-9]+$/.test(value)) throw new Error(`Invalid part: ${part.key}`);
  }
  return Object.fromEntries(template.parts.map((p,i)=>[p.key,chunks[i]]));
}
function checkDigit(s:string){let sum=0;for(let i=0;i<s.length;i++)sum+=(s.charCodeAt(i)*(i+1));return String(sum%10);}
