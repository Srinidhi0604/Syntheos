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
