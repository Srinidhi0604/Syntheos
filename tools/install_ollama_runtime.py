from pathlib import Path,PurePosixPath,PureWindowsPath
import urllib.request,struct,zlib,hashlib,concurrent.futures
# Bump the Ollama version by updating ALL of these together: VERSION, SIZE, ASSET_SHA256, CENTRAL_SHA256.
VERSION='v0.40.21'
BASE=f'https://github.com/ollama/ollama/releases/download/{VERSION}/ollama-windows-amd64.zip'
SIZE=1742541101
# Whole-zip digest, read from the release's sha256sum.txt and GitHub's asset digest (both agree). Informational: a ranged install never downloads the whole zip.
ASSET_SHA256='fa72024c5efea1161a595d09838e045f2a100feb8ab0c01f4d5b3c9d92c64130'
# SHA-256 of this release's zip central directory (9130 bytes, 43 entries). Derived from a full download whose SHA-256 matched ASSET_SHA256, which GitHub's release checksum file and asset digest both publish.
CENTRAL_SHA256='b8ab77c80e94157508c39044032b030e4f3973965980d5e257ea5db4fe4edb93'
ROOT=Path('tools/ollama')
def safe_target(root,name):
 if not name or '\x00' in name:raise ValueError(f'Unsafe archive entry name: {name!r}')
 for flavour in (PurePosixPath,PureWindowsPath):
  p=flavour(name)
  if p.is_absolute() or p.anchor or getattr(p,'drive',''):raise ValueError(f'Unsafe archive entry name: {name!r}')
 if '..' in PurePosixPath(name.replace('\\','/')).parts:raise ValueError(f'Unsafe archive entry name: {name!r}')
 out=root/name;base=root.resolve()
 if not out.resolve().is_relative_to(base) or out.resolve()==base:raise ValueError(f'Unsafe archive entry name: {name!r}')
 return out
def parse_central_directory(central):
 items=[];p=0
 while central[p:p+4]==b'PK\x01\x02':
  f=struct.unpack('<4s6H3L5H2L',central[p:p+46]);n,x,c=f[10:13];name=central[p+46:p+46+n].decode();p+=46+n+x+c
  if not name.endswith('/') and '/cuda_' not in name:items.append((name,f[8],f[7],f[16],f[4]))
 return items
def central_cache_path(root,digest):return root/f'zip-central-{VERSION}-{digest[:12]}.bin'
def fetch_central():
 r=urllib.request.urlopen(urllib.request.Request(BASE,headers={'Range':f'bytes={SIZE-65536}-{SIZE-1}'}),timeout=45)
 tail=r.read();pos=tail.rfind(b'PK\x05\x06');end=struct.unpack('<4s4H2LH',tail[pos:pos+22]);offset=end[6];length=end[5]
 r=urllib.request.urlopen(urllib.request.Request(BASE,headers={'Range':f'bytes={offset}-{offset+length-1}'}),timeout=45)
 return r.read()
def load_central(root,expected,fetch=fetch_central):
 if not expected:raise RuntimeError('CENTRAL_SHA256 is not pinned; refusing to install unverified archive metadata.')
 path=central_cache_path(root,expected);root.mkdir(parents=True,exist_ok=True)
 if path.exists():
  data=path.read_bytes()
  if hashlib.sha256(data).hexdigest()==expected:return data
  path.unlink()
 data=fetch()
 if hashlib.sha256(data).hexdigest()!=expected:raise IOError('Central directory SHA-256 mismatch; refusing to trust it.')
 path.write_bytes(data);return data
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
def install(item,out,fetch=get):
 name,size,crc,offset,method=item
 if out.exists() and zlib.crc32(out.read_bytes())==crc:return name
 head=fetch(offset,offset+29);h=struct.unpack('<4s5H3L2H',head);start=offset+30+h[9]+h[10];raw=fetch(start,start+size-1);data=zlib.decompress(raw,-15) if method==8 else raw
 if zlib.crc32(data)!=crc:raise IOError('CRC mismatch '+name)
 out.parent.mkdir(parents=True,exist_ok=True);out.write_bytes(data);return name
def install_all(central,root,fetch=get):
 items=parse_central_directory(central)
 targets=[]
 for it in items:
  try:targets.append(safe_target(root,it[0]))
  except ValueError as e:raise RuntimeError(f'Aborting install, hostile archive entry: {e}') from e
 print('Installing official Ollama CLI, CPU and Vulkan GPU runtime:',len(items),'files',round(sum(x[1] for x in items)/1e6),'MB',flush=True)
 with concurrent.futures.ThreadPoolExecutor(4) as pool:
  for name in pool.map(lambda a:install(a[0],a[1],fetch),zip(items,targets)):print('Installed',name,flush=True)
if __name__=='__main__':
 install_all(load_central(ROOT,CENTRAL_SHA256),ROOT)
