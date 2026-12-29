import menu from './navigation.mjs';

const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
function navigation(source){
  return source.replace(/<a th:each="([fi]) [^"]+"[^>]*>([^]*?)<\/a>/g,(_,key,body)=>{
    const [items,path]=key==='f'?[menu.Feature,'solutions']:[menu.Industry,'industries'];
    return items.map(([slug,name,subtitle])=>{
      const content=body.includes('th:text')?
        '<strong>'+escape(name)+'</strong><span>'+escape(subtitle)+'</span>':escape(name);
      return '<a href="/'+path+'/'+slug+'">'+content+'</a>';
    }).join('');
  });
}
export function publicPages(template,pages){
  const nav=navigation(template('fragments/marketing-nav').match(/<header [^]*?<\/header>/)[0]);
  const footer=template('fragments/marketing-bottom');
  const faq=footer.match(/<section class="faq"[^]*?<\/section>/)[0];
  const closing=footer.match(/<th:block th:fragment="closing">([^]*?)<\/th:block>/)[1];
  const bottom=navigation('<div>'+faq+closing+'</div>');
  function render(path,html,pageBottom=bottom){
    const result=html.replace(/<header th:replace="[^"]+"><\/header>/,()=>nav)
      .replace(/<div th:replace="[^"]+"><\/div>/,()=>pageBottom)
      .replace(/ th:fragment="[^"]+"| xmlns:th="[^"]+"/g,'');
    if(/\sth:|<th:|\$\{/.test(result))throw Error('Unhandled public markup '+path);
    pages.set(path,result);
  }
  // The landing page is not ported: its comparison figures change daily, so / and /welcome are proxied to the core.
  // Pricing shares the landing page's sourced comparison and is rendered by the core.
  for(const [path,key] of Object.entries({'customer-stories':'stories',resources:'resources','ai-for-pharma':'landscape'})){
    render('/'+path,template('public-page').replace(/<th:block th:if="[^']+'(\w+)'[^"]*">([^]*?)<\/th:block>/g,
      (_,id,content)=>id===key?content:''));
  }
  for(const [slug,name] of menu.Industry){
    render('/industries/'+slug,template('industry').replace(/<title th:text="[^"]+">[^<]*/,'<title>'+escape(name)+' — Syntheos'));
  }
  pages.set('/industries/edu',pages.get('/industries/academia'));
  pages.set('/industries/cpg',pages.get('/industries/consumer-goods'));
  render('/resources', template('guides'));
  render('/architecture', template('architecture'), navigation(closing.match(/<footer [^]*?<\/footer>/)[0]));
}
