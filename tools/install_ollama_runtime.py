from pathlib import Path
import urllib.request,struct,zlib,concurrent.futures
BASE='https://github.com/ollama/ollama/releases/download/v0.40.21/ollama-windows-amd64.zip'
Path('tools/ollama').mkdir(parents=True,exist_ok=True)
central_path=Path('tools/ollama/zip-central.bin')
if not central_path.exists():
 size=1742541101
 r=urllib.request.urlopen(urllib.request.Request(BASE,headers={'Range':f'bytes={size-65536}-{size-1}'}),timeout=45)
 tail=r.read();pos=tail.rfind(b'PK\x05\x06');end=struct.unpack('<4s4H2LH',tail[pos:pos+22]);offset=end[6];length=end[5]
 r=urllib.request.urlopen(urllib.request.Request(BASE,headers={'Range':f'bytes={offset}-{offset+length-1}'}),timeout=45)
 central_path.write_bytes(r.read())
central=central_path.read_bytes();items=[];p=0
while central[p:p+4]==b'PK\x01\x02':
 f=struct.unpack('<4s6H3L5H2L',central[p:p+46]);n,x,c=f[10:13];name=central[p+46:p+46+n].decode();p+=46+n+x+c
 if not name.endswith('/') and '/cuda_' not in name:items.append((name,f[8],f[7],f[16],f[4]))
def get(a,b):
 for attempt in range(4):
  try:
   r=urllib.request.urlopen(urllib.request.Request(BASE,headers={'Range':f'bytes={a}-{b}'}),timeout=45)
   if r.status!=206 or not r.headers.get('Content-Range','').startswith(f'bytes {a}-'):raise IOError('Wrong range')
   data=r.read()
   if len(data)!=b-a+1:raise IOError('Incomplete range')
   return data
  except Exception:
   if attempt==3:raise
def install(item):
 name,size,crc,offset,method=item;out=Path('tools/ollama')/name
 if out.exists() and zlib.crc32(out.read_bytes())==crc:return name
 head=get(offset,offset+29);h=struct.unpack('<4s5H3L2H',head);start=offset+30+h[9]+h[10];raw=get(start,start+size-1);data=zlib.decompress(raw,-15) if method==8 else raw
 if zlib.crc32(data)!=crc:raise IOError('CRC mismatch '+name)
 out.parent.mkdir(parents=True,exist_ok=True);out.write_bytes(data);return name
print('Installing official Ollama CLI, CPU and Vulkan GPU runtime:',len(items),'files',round(sum(x[1] for x in items)/1e6),'MB',flush=True)
with concurrent.futures.ThreadPoolExecutor(4) as pool:
 for name in pool.map(install,items):print('Installed',name,flush=True)
