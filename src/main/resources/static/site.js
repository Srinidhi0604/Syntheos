// Mobile menu toggle and tap-to-open dropdowns (hover/focus handles desktop in CSS).
document.addEventListener('click', e => {
  const burger = e.target.closest('.burger');
  if (burger) {
    const open = burger.closest('.nav').classList.toggle('open');
    burger.setAttribute('aria-expanded', open);
    return;
  }
  const btn = e.target.closest('.dropdown > button');
  document.querySelectorAll('.dropdown.open').forEach(d => { if (!btn || d !== btn.parentElement) d.classList.remove('open'); });
  if (btn) btn.parentElement.classList.toggle('open');
});

// Top bar turns frosted once the page scrolls (every public page loads this file).
{const nav=document.querySelector('.nav');if(nav){const f=()=>nav.classList.toggle('scrolled',scrollY>8);addEventListener('scroll',f,{passive:true});f()}}

// Mark the menu link for the page being read.
document.querySelectorAll('.nav nav>a').forEach(a=>{if(a.pathname===location.pathname)a.setAttribute('aria-current','page')});

// Sign in / Sign out next to "Open workspace". Added only when the sign-in layer (platform/auth.mjs) answers, so there is never a dead link.
{const right=document.querySelector('.nav-right');if(right)fetch('/api/auth/status').then(r=>r.ok?r.json():null).then(s=>{
  if(typeof s?.in!=='boolean')return;
  const a=document.createElement('a');a.className='signin';a.href='/login';a.textContent=s.in?'Sign out':'Sign in';
  if(s.in)a.addEventListener('click',e=>{e.preventDefault();fetch('/api/auth/exit',{method:'POST'}).finally(()=>location.assign('/login'))});
  if(s.in)right.querySelectorAll('a[href="/workspace"]').forEach(x=>{if(x.textContent==='Sign in')x.remove();else if(x.textContent==='Sign up')x.textContent='Open workspace'});
  right.prepend(a);
}).catch(()=>{})}

// Smooth wheel scrolling on public pages. Without Lenis, or with reduced motion, pages scroll natively.
if(window.Lenis&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
  const lenis=new Lenis({autoRaf:true,anchors:true,allowNestedScroll:true,stopInertiaOnNavigate:true});
  if(window.ScrollTrigger)lenis.on('scroll',ScrollTrigger.update);
}
