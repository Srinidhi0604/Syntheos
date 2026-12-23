const limit=8*1024*1024;
const setting=name=>process.env['SYNTHEOS_OCR_'+name]?.trim();
export function decode(raw){
  const regions=[];
  const det=/<\|det\|>(.*?)<\|\/det\|>/sy;
  for(const ref of raw.matchAll(/<\|ref\|>(.*?)<\|\/ref\|>\s*/gs)){
    det.lastIndex=ref.index+ref[0].length;
    const group=det.exec(raw);
    if(!group)continue;
    for(const box of group[1].matchAll(/\[\s*(\d{1,4})\s*,\s*(\d{1,4})\s*,\s*(\d{1,4})\s*,\s*(\d{1,4})\s*\]/g)){
      const [x1,y1,x2,y2]=box.slice(1).map(Number);
      if(x2>x1&&y2>y1&&x2<=1000&&y2<=1000)regions.push({label:ref[1].trim(),x1,y1,x2,y2});
      if(regions.length===128)break;
    }
    if(regions.length===128)break;
  }
  const text=raw.replace(/<\|det\|>.*?<\|\/det\|>/gs,'').replace(/\r\n/g,'\n')
    .replace(/<\|[^|>]*\|>/g,'').trim().replace(/\n[ \t]*\n([ \t]*\n)+/g,'\n\n\n');
  return {regions,text};
}
export async function ocr(req,res,json){
  const bad=error=>json(res,400,{error});
  const chunks=[];let size=0;
  for await(const chunk of req){
    size+=chunk.length;
    if(size>12000000)return bad('Image is larger than 8 MB');
    chunks.push(chunk);
  }
  let input;
  try{input=size?JSON.parse(Buffer.concat(chunks).toString()):null}catch{return bad('Invalid JSON')}
  const image=input?.image;
  const mode=String(input?.mode).trim().toLowerCase()==='figure'?'figure':'text';
  if(typeof image!=='string'||!image.trim())return bad('Missing image');
  const prefix=image.match(/^data:image\/(?:png|jpeg);base64,/);
  if(!prefix)return bad('Image must be a data:image/png or data:image/jpeg base64 URI');
  const raw=image.slice(prefix[0].length);
  if(raw.length>(Math.floor(limit/3)+1)*4+16)return bad('Image is larger than 8 MB');
  const encoded=raw.replace(/\s/g,'');
  if(!encoded)return bad('Image is empty');
  if(!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)||encoded.length%4===1||
      encoded.endsWith('=')&&encoded.length%4!==0)return bad('Image is not valid base64');
  if(Buffer.byteLength(encoded,'base64')>limit)return bad('Image is larger than 8 MB');
  const base=setting('URL')?.replace(/\/+$/,'');
  if(!base)return json(res,200,{configured:false,engine:null,text:'',mode,
    error:'OCR is not configured. Set SYNTHEOS_OCR_URL to an OpenAI-compatible server running deepseek-ai/DeepSeek-OCR (see tools/ocr/README.md).'});
  const url=base.endsWith('/chat/completions')?base:base+'/chat/completions';
  const model=setting('MODEL')||'deepseek-ai/DeepSeek-OCR';
  const text=mode==='figure'?setting('FIGURE_PROMPT')||'<|grounding|>Convert the document to markdown.':setting('PROMPT')||'Free OCR.';
  let extra;
  try{extra=JSON.parse(setting('EXTRA_BODY')||'{}')}catch{extra={}}
  const body={model,temperature:0,max_tokens:2048,...(extra?.constructor===Object?extra:{}),
    messages:[{role:'user',content:[{type:'image_url',image_url:{url:image}},{type:'text',text}]}]};
  const headers={'Content-Type':'application/json'};
  if(setting('KEY'))headers.Authorization='Bearer '+setting('KEY');
  const fail=error=>json(res,502,{configured:true,mode,error});
  const timeout=Number(setting('TIMEOUT_SECONDS')||120);
  const controller=new AbortController();
  res.once('close',()=>controller.abort());
  try{
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(Number.isSafeInteger(timeout)?Math.max(1,timeout)*1000:120000)]);
    const response=await fetch(url,{method:'POST',redirect:'error',headers,body:JSON.stringify(body),signal});
    if(!response.ok){await response.body?.cancel();return fail('OCR server returned HTTP '+response.status)}
    const result=await response.json().catch(()=>null);
    if(!result)return fail('OCR server returned invalid JSON');
    const content=result.choices?.[0]?.message?.content;
    if(typeof content!=='string')return fail('OCR response had no text content');
    return json(res,200,{configured:true,engine:'deepseek-ocr',model,mode,...decode(content)});
  }catch{return fail('OCR request failed')}
}
