/* The comparison section: tabs, the bar race, the team-size slider and the phone column picker.
   The server renders every panel and figure, so without this file the section reads in full. */
(function(){
'use strict';
const root=document.getElementById('compare');if(!root)return;
const all=(s,el=root)=>[...el.querySelectorAll(s)];
const still=matchMedia('(prefers-reduced-motion: reduce)').matches;
root.classList.add('live');

/* Bars run together at one speed, so a longer bar is still going when a shorter one has stopped. */
let frame=0;
function race(pane){
  cancelAnimationFrame(frame);
  const rows=all('.cmp-bars li',pane).map(li=>{
    const value=li.querySelector('.cmp-value'),track=li.querySelector('.cmp-track');
    value.dataset.full??=value.textContent;
    return{li,value,track,w:parseFloat(track.style.getPropertyValue('--w'))||0};
  });
  const settle=r=>{r.track.style.setProperty('--p',1);r.value.textContent=r.value.dataset.full;r.li.classList.remove('going')};
  if(still){rows.forEach(settle);return}
  let start=0;
  const step=now=>{
    start||=now;
    const t=(now-start)/1400;let busy=false;
    for(const r of rows){
      const p=r.w?Math.min(1,t/r.w):1;
      if(p>=1){settle(r);continue}
      busy=true;r.li.classList.add('going');r.track.style.setProperty('--p',p);
      r.value.textContent=r.value.dataset.full.replace(/\d[\d,]*(\.\d+)?/,(m,d)=>{
        const places=d?d.length-1:0;
        return (parseFloat(m.replace(/,/g,''))*p).toLocaleString('en-US',{minimumFractionDigits:places,maximumFractionDigits:places,useGrouping:m.includes(',')});
      });
    }
    if(busy)frame=requestAnimationFrame(step);
  };
  frame=requestAnimationFrame(step);
}

/* Tabs */
const tablist=root.querySelector('.cmp-tabs'),tabs=all('[role=tab]'),panes=all('.cmp-pane');
tablist.hidden=false;
function show(tab){
  tabs.forEach(t=>{const on=t===tab;t.setAttribute('aria-selected',on);t.tabIndex=on?0:-1});
  panes.forEach(p=>p.hidden=p.id!==tab.getAttribute('aria-controls'));
  race(root.querySelector('#'+tab.getAttribute('aria-controls')));
}
tabs.forEach((t,i)=>{
  t.addEventListener('click',()=>show(t));
  t.addEventListener('keydown',e=>{
    const to={ArrowRight:i+1,ArrowLeft:i-1,Home:0,End:tabs.length-1}[e.key];
    if(to===undefined)return;
    e.preventDefault();const next=tabs[(to+tabs.length)%tabs.length];next.focus();show(next);
  });
});
panes.forEach((p,i)=>p.hidden=i>0);
new IntersectionObserver((seen,o)=>{if(seen[0].isIntersecting){o.disconnect();race(panes.find(p=>!p.hidden))}},{threshold:.35}).observe(root.querySelector('.cmp-panel'));

/* Team size */
const slider=root.querySelector('.cmp-slider'),input=slider.querySelector('input'),list=root.querySelector('#p-cost .cmp-bars');
slider.hidden=false;
input.addEventListener('input',()=>{
  cancelAnimationFrame(frame);
  const n=+input.value;slider.querySelector('output').textContent=n;
  const rows=all('li',list).map(li=>{
    const [kind,monthly,team]=li.dataset.cost.split(':');
    return{li,total:kind==='flat'?+monthly:(n>1&&team?+team:+monthly)*12*n};
  }).sort((a,b)=>a.total-b.total);
  const max=Math.max(1,...rows.map(r=>r.total));
  for(const {li,total} of rows){
    const v=li.querySelector('.cmp-value'),t=li.querySelector('.cmp-track');
    v.textContent=v.dataset.full='$'+Math.round(total).toLocaleString('en-US');
    t.style.setProperty('--w',total/max);t.style.setProperty('--p',1);li.classList.remove('going');
    list.append(li);
  }
});

/* Stability: the rest of the published tools */
const more=root.querySelector('.cmp-more');
more.hidden=false;
more.addEventListener('click',()=>{
  const open=more.getAttribute('aria-expanded')!=='true';
  more.setAttribute('aria-expanded',open);more.textContent=open?'Show fewer':'Show every tool';
  root.querySelector('#p-stab').classList.toggle('all',open);
  window.ScrollTrigger&&ScrollTrigger.refresh();
});

/* Phone: one rival beside Syntheos */
const pick=root.querySelector('.cmp-pick'),select=pick?.querySelector('select');
const column=()=>all('[data-col]').forEach(c=>c.classList.toggle('picked',c.dataset.col==='0'||c.dataset.col===select.value));
if(pick){pick.hidden=false;select.addEventListener('change',column);column()} // the table is only on /compare

/* Opening a rival's row changes the page height, which the pinned rail below depends on. */
all('details').forEach(d=>d.addEventListener('toggle',()=>window.ScrollTrigger&&ScrollTrigger.refresh()));
})();
