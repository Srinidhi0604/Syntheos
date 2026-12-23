import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {Readable} from 'node:stream';
import {ocr,decode} from './ocr.mjs';

test('OCR validates, relays, and decodes a local fixture',async t=>{
  for(const key of Object.keys(process.env))if(key.startsWith('SYNTHEOS_OCR_'))delete process.env[key];
  const image='data:image/png;base64,YQ==';
  const content='<|ref|>Caption<|/ref|> <|det|>[[1,2,3,4],[6,2,1,9]]<|/det|>';
  const send=payload=>ocr(Readable.from([Buffer.from(JSON.stringify(payload))]),new Readable(),(_,status,data)=>({status,data}));
  assert.equal((await send({image:image+'*'})).status,400);
  assert.equal((await send({image})).data.configured,false);
  let observed;
  const server=createServer(async(req,res)=>{
    let raw='';for await(const chunk of req)raw+=chunk;
    observed={path:req.url,body:JSON.parse(raw)};
    res.end(JSON.stringify({choices:[{message:{content}}]}));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  process.env.SYNTHEOS_OCR_URL='http://127.0.0.1:'+server.address().port+'/v1/';
  const {status,data}=await send({image,mode:'figure'});
  assert.equal(status,200);
  assert.equal(observed.path,'/v1/chat/completions');
  assert.equal(observed.body.messages[0].content[0].image_url.url,image);
  assert.equal(data.text,'Caption');
  assert.deepEqual(data.regions,[{label:'Caption',x1:1,y1:2,x2:3,y2:4}]);
  assert.equal(decode(content.repeat(150)).regions.length,128);
});