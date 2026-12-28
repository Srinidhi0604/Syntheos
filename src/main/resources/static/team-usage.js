(function(){
'use strict';
const $=id=>document.getElementById(id),orgs=$('team-org'),status=$('team-status');
const urlFor=id=>'/api/orgs/'+encodeURIComponent(id);
const openBoard=id=>'/app/workpad?shared='+encodeURIComponent(id);
let organizations=[],selection=0;

async function request(path,body){
  const response=await fetch(path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{cache:'no-store'});
  const result=await response.json().catch(()=>null);
  if(!response.ok)throw Object.assign(new Error(result?.error||'Could not load team data.'),{status:response.status});
  return result;
}
function report(error){
  status.textContent=error.message;
  if(error.status===401){
    const link=document.createElement('a');
    link.href='/login?next=/admin';link.textContent='Sign in';
    status.replaceChildren(link,' to manage organizations and shared boards.');
  }
}
function renderRows(container,rows,empty,render){
  container.replaceChildren(...rows.map(item=>{
    const row=document.createElement('div');
    row.className='member';
    row.append(...render(item));
    return row;
  }));
  if(!rows.length)container.textContent=empty;
}
async function showOrg(){
  const current=++selection,org=organizations.find(item=>item.id===orgs.value);
  $('team-selected').hidden=!org;
  if(!org)return;
  $('team-id').textContent=org.id;
  $('team-role').textContent=org.role;
  $('team-invite').hidden=org.role!=='owner';
  $('team-members').textContent='Loading members…';
  $('team-boards').textContent='Loading boards…';
  const results=await Promise.allSettled([request(urlFor(org.id)+'/members'),request(urlFor(org.id)+'/boards')]);
  if(current!==selection)return;
  const [people,boards]=results;
  if(people.status==='fulfilled'){
    renderRows($('team-members'),people.value,'No members.',person=>[person.email,person.role]);
  }else $('team-members').textContent=people.reason.message;
  if(boards.status==='fulfilled'){
    renderRows($('team-boards'),boards.value,'No shared boards yet.',board=>{
      const link=document.createElement('a');
      link.href=openBoard(board.id);link.textContent=board.title;
      return [link];
    });
  }else $('team-boards').textContent=boards.reason.message;
}
async function loadOrgs(preferred){
  organizations=await request('/api/orgs');
  orgs.replaceChildren(...organizations.map(org=>new Option(org.name,org.id)));
  if(organizations.some(org=>org.id===preferred))orgs.value=preferred;
  $('team-org-forms').hidden=false;
  await showOrg();
}
function submit(id,action){
  const form=$(id),button=form.querySelector('button');
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    button.disabled=true;
    status.textContent='';
    try{await action(Object.fromEntries(new FormData(form)));form.reset()}
    catch(error){report(error)}
    finally{button.disabled=false}
  });
}
orgs.addEventListener('change',()=>showOrg().catch(report));
submit('team-create',async body=>{
  const org=await request('/api/orgs',body);
  await loadOrgs(org.id);
  status.textContent='Created '+org.name+'.';
});
submit('team-join',async body=>{
  const org=await request('/api/orgs/join',body);
  await loadOrgs(org.id);
  status.textContent='Joined '+org.name+'.';
});
submit('team-invite',async body=>{
  const member=await request(urlFor(orgs.value)+'/members',body);
  await showOrg();
  status.textContent=member.email+' has access to the organization.';
});
submit('team-board',async body=>{
  const board=await request(urlFor(orgs.value)+'/boards',body);
  location.assign(openBoard(board.id));
});
status.textContent='Loading organizations…';
loadOrgs().then(()=>{status.textContent=''},report);
})();
