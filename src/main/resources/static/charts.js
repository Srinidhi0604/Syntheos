/* The evidence table and the Vega-Lite charts. Charts use only quote-verified numbers (session.chart) and extracted study designs.
   Shares state, make, $, clean and inspect with agent-workspace.js, which loads after this file. */
const NO_MENTION='No mention found';
const RATIOS=['OR','HR','RR'];
let chartView=null;

const keyOf=paper=>clean(paper.citeKey||paper.doi);
function studyLabel(paper){
  if(keyOf(paper).startsWith('nct:'))return keyOf(paper).slice(4);
  const names=clean(paper.authors).split(/\s+and\s+|;/),first=names[0].trim();
  const surname=first.includes(',')?first.slice(0,first.indexOf(',')):first.split(/\s+/).pop();
  return (surname||'Unknown')+(names.length>1?' et al.':'')+', '+clean(paper.year);
}
const insightOf=(paper,field)=>(paper.insights||[]).find(i=>i.field===field&&clean(i.evidence));
/* Same classes as ReportWriter.design, so the chart and the report count alike. */
function designOf(paper){
  if(keyOf(paper).startsWith('nct:'))return 'Registered trial';
  const s=(insightOf(paper,'Study Design')?.value||clean(paper.title)+' '+clean(paper.abstractText)).toLowerCase();
  for(const [words,name] of [[['meta-analys','systematic review'],'Review or meta-analysis'],[['mirror'],'Mirror-image'],[['random'],'Randomized trial'],[['case-control','case control'],'Case-control'],[['cross-sectional','transversal'],'Cross-sectional'],[['cohort'],'Cohort'],[['observation','real-world','retrospective','prospective'],'Other observational']])
    if(words.some(w=>s.includes(w)))return name;
  return 'Design not stated';
}

function chartArtifacts(session){
  const points=session.chart||[],items=[];
  const add=(id,title)=>items.push({id,type:'chart',label:'Chart',title});
  if(points.some(p=>RATIOS.includes(p.measure)))add('chart-forest','Forest plot of reported ratios');
  if(points.filter(p=>p.measure==='%').length>1)add('chart-bars','Reported percentages by outcome');
  if(session.sources.length>1)add('chart-design','Study designs among included sources');
  return items;
}

/* Two points must never share a row, or one would hide the other. */
function uniqueRows(points){
  const seen={};
  return points.map(p=>{
    const base=[p.study,p.group,p.outcome].filter(Boolean).join(' · ');
    seen[base]=(seen[base]||0)+1;
    return {...p,row:seen[base]>1?base+' ('+seen[base]+')':base};
  });
}

const tone=name=>getComputedStyle(document.documentElement).getPropertyValue(name).trim();
function forestSpec(points){
  const rows=uniqueRows(points.filter(p=>RATIOS.includes(p.measure))).map(p=>({...p,direction:p.value>1?'Above 1 (higher)':p.value<1?'Below 1 (lower)':'No difference'}));
  const all=rows.flatMap(p=>[p.value,p.ciLow,p.ciHigh]).filter(v=>v!=null).concat(1);
  const y={field:'row',type:'nominal',sort:null,title:null,axis:{labelLimit:300}};
  const x=field=>({field,type:'quantitative',scale:{type:'log',domain:[Math.min(...all)*0.9,Math.max(...all)*1.15],nice:false},title:'Ratio (log scale), line at 1 = no difference'});
  const color={field:'direction',type:'nominal',title:'Effect direction',scale:{domain:['Above 1 (higher)','Below 1 (lower)','No difference'],range:[tone('--risk'),tone('--ribbon'),tone('--muted')]},legend:{orient:'bottom'}};
  return {data:{values:rows},width:360,height:{step:34},layer:[
    {data:{values:[{one:1}]},mark:{type:'rule',strokeDash:[4,4],color:tone('--line-input')},encoding:{x:x('one')}},
    {transform:[{filter:'datum.ciLow != null'}],mark:{type:'rule',strokeWidth:2.5},encoding:{y,x:x('ciLow'),x2:{field:'ciHigh'},color}},
    {mark:{type:'point',filled:true,size:130,cursor:'pointer'},encoding:{y,x:x('value'),color}},
    {mark:{type:'text',dy:-11,fontSize:11},encoding:{y,x:x('value'),text:{field:'value'}}}
  ]};
}

function barSpec(points){
  const outcomes={};
  for(const p of points.filter(p=>p.measure==='%'))(outcomes[p.outcome]=outcomes[p.outcome]||[]).push(p);
  const charts=Object.entries(outcomes).sort((a,b)=>b[1].length-a[1].length).slice(0,6).map(([outcome,list])=>{
    const y={field:'row',type:'nominal',sort:null,title:null,axis:{labelLimit:300}};
    return {title:outcome,data:{values:uniqueRows(list.map(p=>({...p,outcome:''})))},width:360,height:{step:24},layer:[
      {mark:{type:'bar',color:tone('--ribbon'),cursor:'pointer'},encoding:{y,x:{field:'value',type:'quantitative',scale:{domain:[0,100]},title:'%'}}},
      {mark:{type:'text',align:'left',dx:3},encoding:{y,x:{field:'value',type:'quantitative'},text:{field:'value'}}}
    ]};
  });
  return {vconcat:charts};
}

function designSpec(sources){
  const counts={};
  for(const paper of sources)counts[designOf(paper)]=(counts[designOf(paper)]||0)+1;
  const y={field:'design',type:'nominal',sort:'-x',title:null,axis:{labelLimit:240}};
  const x={field:'count',type:'quantitative',title:'Sources',axis:{tickMinStep:1}};
  return {data:{values:Object.entries(counts).map(([design,count])=>({design,count}))},width:360,height:{step:30},layer:[
    {mark:{type:'bar',color:tone('--ribbon')},encoding:{y,x}},{mark:{type:'text',align:'left',dx:4},encoding:{y,x,text:{field:'count'}}}]};
}

function renderChart(body,artifact){
  chartView=null;
  if(artifact.id==='grid')return renderGrid(body,artifact);
  const session=state.session,kind=artifact.id;
  const spec=kind==='chart-forest'?forestSpec(session.chart):kind==='chart-bars'?barSpec(session.chart):designSpec(session.sources);
  const holder=make('div','chart-wrap');
  body.append(make('h3','chart-title',artifact.title),holder,make('p','chart-note',kind==='chart-design'?'Counted from the extracted study design of each included source.':'Every number was found in a quote from its source. Click a mark to read it. Studies measure different things, so compare rows with care.'));
  // Vega is 746 KB and most sessions have no chart, so it loads here, on first use.
  Shell.vega().then(()=>{
    if(!holder.isConnected)return;// the canvas moved on while Vega loaded
    const view=new vega.View(vega.parse(vegaLite.compile({...spec,background:tone('--bg'),config:{font:'Hanken Grotesk, Arial, sans-serif',view:{stroke:null},axis:{labelColor:tone('--ink-2'),titleColor:tone('--muted'),domainColor:tone('--line-input'),gridColor:tone('--line'),tickColor:tone('--line-input')},legend:{labelColor:tone('--ink-2'),titleColor:tone('--muted')},text:{color:tone('--ink')},title:{color:tone('--ink')}}}).spec),{renderer:'svg',container:holder,hover:true});
    view.addEventListener('click',(event,item)=>{const p=item?.datum;if(p?.quote)inspect(sourceFor(p.doi),p.quote,[p.study,p.outcome].filter(Boolean).join(' · '))});
    view.runAsync();
    chartView=view;
  }).catch(()=>{holder.textContent='The chart library could not be loaded. Reload to try again.'});
}

window.addEventListener('themechange',()=>{if(chartView)renderCanvas()});   // charts carry their colours inside, so draw them again

/* ---- evidence table ---- */
const table={sort:'Paper',descending:false,filter:'',columnFilters:{},selected:new Set(),session:null};

function tableColumns(){
  const columns=(state.session.columns||[]).map(c=>c.name);
  return columns.length?columns:['Abstract Focus','Conclusion','Drawbacks / Gaps','Future Work'];
}
function tableCell(paper,name){
  const insight=insightOf(paper,name);
  if(insight)return {value:insight.value,quote:insight.evidence};
  // Fast runs and older sessions have no extraction, so show the paper's own opening text instead.
  const raw=state.session.columns?.length?'':name==='Abstract Focus'?paper.abstractText:name==='Conclusion'?paper.conclusionText:'';
  return raw?{value:raw.slice(0,190)+(raw.length>190?'…':''),quote:raw.slice(0,650)}:{value:NO_MENTION,quote:''};
}
const tableText=(paper,name)=>name==='Paper'?studyLabel(paper)+' '+clean(paper.title):name==='Year'?clean(paper.year):tableCell(paper,name).value;
function tableCsvUrl(){
  const ids=[...table.selected].map(id=>'ids='+encodeURIComponent(id)).join('&');
  return '/api/agent/sessions/'+state.session.id+'/table.csv'+(ids?'?'+ids:'');
}

function renderTable(body){
  if(table.session!==state.session.id)Object.assign(table,{session:state.session.id,sort:'Paper',descending:false,filter:'',columnFilters:{},selected:new Set()});
  const columns=['Paper','Year',...tableColumns()];
  const tools=make('div','table-tools');
  const search=make('input');search.type='search';search.placeholder='Search the table…';search.setAttribute('aria-label','Search the table');search.value=table.filter;
  search.addEventListener('input',()=>{table.filter=search.value;fill()});
  const caption=make('span','table-caption');
  tools.append(search,caption);
  const scroll=make('div','table-scroll'),grid=make('table','evidence-table wide-table'),head=make('thead'),titles=make('tr'),filters=make('tr','filter-row'),tbody=make('tbody');
  titles.append(make('th'));filters.append(make('th'));
  for(const name of columns){
    const th=make('th'),button=make('button','sort-button',name+(table.sort===name?(table.descending?' ↓':' ↑'):''));button.type='button';
    button.addEventListener('click',()=>{table.descending=table.sort===name&&!table.descending;table.sort=name;body.replaceChildren();renderTable(body)});
    th.append(button);titles.append(th);
    const cell=make('th'),input=make('input');input.type='search';input.placeholder='Filter';input.setAttribute('aria-label','Filter by '+name);input.value=table.columnFilters[name]||'';
    input.addEventListener('input',()=>{table.columnFilters[name]=input.value;fill()});cell.append(input);filters.append(cell);
  }
  head.append(titles,filters);grid.append(head,tbody);scroll.append(grid);body.append(tools,scroll);
  const has=(text,part)=>clean(text).toLowerCase().includes(part.toLowerCase());
  function fill(){
    const rows=state.session.sources.filter(paper=>
      columns.every(name=>has(tableText(paper,name),table.columnFilters[name]||''))&&columns.some(name=>has(tableText(paper,name),table.filter)));
    rows.sort((a,b)=>tableText(a,table.sort).localeCompare(tableText(b,table.sort),undefined,{numeric:true})*(table.descending?-1:1));
    tbody.replaceChildren(...rows.map(row));
    caption.textContent=`${rows.length} of ${state.session.sources.length} sources`+(table.selected.size?` · ${table.selected.size} ticked (CSV exports only these)`:' · click a citation for its quote');
  }
  function row(paper){
    const tr=make('tr'),tick=make('td'),box=make('input');box.type='checkbox';box.checked=table.selected.has(paper.id);box.setAttribute('aria-label','Select '+paper.title);
    box.addEventListener('change',()=>{box.checked?table.selected.add(paper.id):table.selected.delete(paper.id);fill()});tick.append(box);
    const title=make('td');title.append(make('div',null,paper.title),make('small','table-caption',studyLabel(paper)));
    tr.append(tick,title,make('td',null,paper.year));
    for(const name of tableColumns()){
      const cell=tableCell(paper,name),td=make('td',null);
      td.append(make('span',cell.quote?null:'empty-value',cell.value));
      if(cell.quote){const chip=make('button','citation-pill',studyLabel(paper));chip.type='button';chip.addEventListener('click',()=>inspect(paper,cell.quote,name));td.append(' ',chip)}
      tr.append(td);
    }
    return tr;
  }
  fill();
}
