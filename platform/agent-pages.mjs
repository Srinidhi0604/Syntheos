import copy from './agent-copy.mjs';

const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
export function agentPages(source,sidebar){
  const output=new Map();
  for(const [feature,section] of Object.entries({research:'agent',report:'reports',review:'reviews',pharma:'pharma'})){
    const [title,placeholder,heading,blurb,...examples]=copy[feature].map(escape);
    const saved=['report','review'].includes(feature);
    const nav=sidebar.replace(' th:if="${recents}"','')
      .replace('data-section="'+section+'"','data-section="'+section+'" class="active" aria-current="page"')
      .replace('id="toolsToggle"','id="toolsToggle" aria-expanded="false"');
    const page=source.replace(' xmlns:th="http://www.thymeleaf.org"','')
      .replace(/<body th:with="[^"]+" th:attr="[^"]+">/,'<body data-section="'+section+'">')
      .replace(/<aside th:replace="[^"]+"><\/aside>/,()=>nav)
      .replace(/th:attr="data-feature=[^"]+"/,'data-feature="'+feature+'" data-title="'+title+'" data-placeholder="'+placeholder+'"')
      .replace(/<title th:text="[^"]+">[^<]*/,'<title>'+title+' · Syntheos')
      .replace(/ th:text="\$\{title\}">[^<]*/,'>'+title)
      .replace(/ th:text="\$\{heading\}">/,'>'+heading)
      .replace(/ th:text="\$\{blurb\}">/,'>'+blurb)
      .replace(/<button type="button" class="example" th:each="[^"]+" th:text="[^"]+"><\/button>/,
        examples.map(e=>'<button type="button" class="example">'+e+'</button>').join(''))
      .replace(/<(div|details|section|p)([^>]*?) th:if="([^"]+)"([^>]*)>([^]*?)<\/\1>/g,
        (_,tag,before,expr,after,body)=>(expr==='${saved}'?saved:expr.includes("'"+feature+"'"))?
          '<'+tag+before+after+'>'+body+'</'+tag+'>':'')
      .replace('th:href="${saved}"','href="/'+section+'?saved=1"');
    if(/\sth:|\$\{/.test(page))throw Error('Unhandled agent markup '+section);
    output.set('/app/'+section,page);
  }
  return output;
}
