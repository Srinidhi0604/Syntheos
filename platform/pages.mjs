import {readFileSync} from 'node:fs';

// Only port static shells. Dynamic Thymeleaf pages stay on the original renderer.
const template=name=>readFileSync(new URL('../src/main/resources/templates/'+name+'.html',import.meta.url),'utf8');
import {agentPages} from './agent-pages.mjs';
const sidebar=template('fragments/app-sidebar').match(/<aside class="side"[^]*?<\/aside>/)?.[0];
const stripChrome=s=>s.replace(/ th:(?:with|fragment|classappend|attr)="[^"]*"/g,'');
const pages=agentPages(template('agent-workspace'),stripChrome(sidebar));
const agentPaths=new Set(pages.keys());
import {publicPages} from './public-pages.mjs';
publicPages(template,pages);
for(const [section,name] of Object.entries({
  workpad:'workpad',proteins:'protein-workspace','protein-research':'protein-research',benchmarks:'benchmark-workspace','chance-line':'chance-line',dossier:'dossier'
})){
  const source=template(name);
  if(/\sth:(?!with="nav='[^']+'"|attr="data-api=\$\{benchmarkApi\}"|replace="~\{fragments\/app-sidebar :: sidebar\}")/.test(source))continue;
  const marker='<aside th:replace="~{fragments/app-sidebar :: sidebar}"></aside>';
  if(!sidebar||!source.includes(marker))continue;
  const nav=stripChrome(sidebar.replace(/<div class="side-recents"[^]*?<\/div><\/div>/,''))
    .replace('data-section="'+section+'"','data-section="'+section+'" class="active" aria-current="page"')
    .replace('id="toolsToggle"','id="toolsToggle" aria-expanded="false"');
  const page=stripChrome(source.replace('th:attr="data-api=${benchmarkApi}"','data-api="/"').replace(marker,()=>nav));
  if(!/\sth:|\$\{/.test(page))pages.set('/app/'+section,page);
}
export function servePage(path,res){
  if(!pages.has(path))return false;
  res.writeHead(200,{
    'content-type':'text/html; charset=utf-8','cache-control':'no-cache',
    'content-security-policy':agentPaths.has(path)?
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-eval'; frame-src 'self'; connect-src 'self' http://localhost:8000 http://127.0.0.1:8000; object-src 'none'; base-uri 'self'; form-action 'self'":
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'",
    'x-content-type-options':'nosniff','referrer-policy':'same-origin','x-syntheos-renderer':'node'
  });
  res.end(pages.get(path));return true;
}
