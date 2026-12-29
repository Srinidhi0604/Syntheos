// Build once in the gateway image. Keep originals for identity and range requests.
import {readdirSync,readFileSync,writeFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {join} from 'node:path';
const root='src/main/resources/static';
for(const name of readdirSync(root,{recursive:true})){
  if(!/\.(js|css|json|svg|pdb|html)$/.test(name))continue;
  const path=join(root,name),bytes=readFileSync(path);
  if(bytes.length<1024)continue;
  const packed=gzipSync(bytes,{level:6});
  if(packed.length<bytes.length)writeFileSync(path+'.gz',packed);
}
