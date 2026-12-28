/* Live theme audit. Run in a browser signed in to a running copy of the app (paste into the console, or evaluate the file), then:
     await themeAudit()
   Each page is loaded in an iframe in both themes and checked for text contrast, light patches in dark, sideways overflow,
   and what every control does on hover. The Workpad paper stays light on purpose. Text over images or gradients is skipped: check it by eye. */
window.themeAudit = async function (only) {
  const get = async url => (await fetch(url, { cache: 'no-store' })).json();
  const sessions = await get('/api/agent/sessions'), projects = await get('/api/protein-projects');
  const run = kind => sessions.find(s => s.kind === kind)?.id, done = sessions.find(s => s.phase === 'complete')?.id;
  const paths = only || ['/workspace', '/search?q=lysozyme', '/app/library', '/app/agent', '/app/agent?session=' + done, '/app/reports', '/app/reports?session=' + run('report'),
    '/app/reviews', '/app/reviews?session=' + run('review'), '/reports?saved=1', '/reviews?saved=1', '/routines', '/admin', '/app/protein-research?project=' + projects[0]?.id,
    '/app/proteins?id=1LYZ&source=pdb', '/app/workpad', '/app/dossier', '/app/benchmarks', '/app/benchmarks?view=accuracy', '/app/notes', '/app/add-papers', '/app/compare',
    '/', '/pricing', '/customer-stories', '/resources', '/ai-for-pharma', '/solutions/search', '/solutions/reports', '/solutions/library', '/industries/medtech',
    '/industries/academia', '/team.html', '/blog.html', '/privacy.html', '/terms.html', '/design.html', '/shared/none', '/nope-404'];
  const PAPER = '#diagramScroll, #diagramScroll *, #canvasWrap, #canvasWrap *';
  const cv = document.createElement('canvas'); cv.width = cv.height = 1;
  const cx = cv.getContext('2d', { willReadFrequently: true }), cache = {};
  const rgb = c => cache[c] ||= (() => { cx.clearRect(0, 0, 1, 1); cx.fillStyle = c; cx.fillRect(0, 0, 1, 1); const p = cx.getImageData(0, 0, 1, 1).data; return [p[0], p[1], p[2], p[3] / 255]; })();
  const over = (a, b) => [0, 1, 2].map(i => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
  const lum = c => { const v = c.slice(0, 3).map(x => { x /= 255; return x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
  const failures = {};
  const fail = (kind, key, path) => ((failures[kind + ' | ' + key] ||= new Set()).add(path));
  async function check(path, theme) {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;left:0;top:0;width:1440px;height:900px;z-index:-9';
    frame.src = path;
    const loaded = new Promise(r => { frame.onload = r; setTimeout(r, 9000); });
    document.body.append(frame);
    await loaded; await new Promise(r => setTimeout(r, 1300));
    const win = frame.contentWindow, doc = frame.contentDocument;
    doc.documentElement.dataset.theme = theme;
    doc.querySelectorAll('details').forEach(d => d.open = true);
    const still = doc.createElement('style'); still.textContent = '*,*::before,*::after{transition:none!important;animation:none!important}'; doc.head.append(still);
    // Turn every :hover rule into a class, in place, so order and specificity stay what the browser would use.
    const walk = rules => { for (const r of rules) { if (r.selectorText?.includes(':hover')) r.selectorText = r.selectorText.replaceAll(':hover', '.hv'); if (r.styleSheet) walk(r.styleSheet.cssRules); if (r.cssRules) walk(r.cssRules); } };
    for (const sheet of doc.styleSheets) try { walk(sheet.cssRules); } catch {}
    for (let y = 0; y < doc.documentElement.scrollHeight; y += 700) { win.scrollTo(0, y); await new Promise(r => setTimeout(r, 25)); }
    const style = e => win.getComputedStyle(e);
    const name = e => { const p = e.parentElement; const cls = x => typeof x.className === 'string' && x.className.trim() ? '.' + x.className.trim().split(/\s+/).filter(c => c !== 'hv').slice(0, 2).join('.') : '';
      return (p?.id ? '#' + p.id : (p?.tagName.toLowerCase() || '') + (p ? cls(p) : '')) + '>' + e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + cls(e); };
    const ground = e => { const layers = []; let image = false; for (let n = e; n; n = n.parentElement) { const s = style(n); if (s.backgroundImage !== 'none') image = true; const c = rgb(s.backgroundColor); if (c[3] > 0) { layers.push(c); if (c[3] > .99) break; } }
      let b = rgb(theme === 'dark' ? '#0a1613' : '#ffffff'); for (const l of layers.reverse()) b = over(l, b); return [b, image]; };
    const contrast = e => { const s = style(e); let opacity = 1; for (let n = e; n; n = n.parentElement) opacity *= +style(n).opacity; const [b, image] = ground(e); const c = rgb(s.color);
      const size = parseFloat(s.fontSize), large = size >= 24 || (size >= 18.66 && +s.fontWeight >= 700); return { value: ratio(over([c[0], c[1], c[2], c[3] * opacity], b), b), need: large ? 3 : 4.5, image, opacity }; };
    const hasText = e => [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
    for (const e of doc.body.querySelectorAll('*')) {
      if (e.closest('svg,canvas,script,style') || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const s = style(e), box = e.getBoundingClientRect();
      if (theme === 'dark' && !e.matches(PAPER) && !e.closest('theme-toggle') && box.width * box.height > 2500) { const c = rgb(s.backgroundColor); if (c[3] > .6 && lum(c) > .75 && Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]) < 40) fail('light patch in dark', name(e), path); }
      if (!hasText(e) || e.matches(':disabled') || e.closest('[inert]')) continue;
      const c = contrast(e);
      if (c.opacity >= .3 && !c.image && c.value < c.need) fail(theme + ' contrast ' + c.value.toFixed(2), name(e) + ' "' + e.textContent.trim().slice(0, 24) + '"', path);
    }
    const look = e => [e, ...e.querySelectorAll('.arrow,.i,i,h3,.name')].slice(0, 6).map(x => { const s = style(x); return [s.backgroundColor, s.color, s.borderColor, s.transform, s.textDecorationLine, s.textDecorationThickness, s.textDecorationColor, s.boxShadow, s.opacity, s.filter].join('|'); }).join();
    for (const e of doc.querySelectorAll('button,a[href],summary,select,[role=button]')) {
      if (!e.checkVisibility() || e.disabled || e.matches('[aria-selected=true],[aria-current],.active,.current') || e.closest('[inert]')) continue;
      const before = look(e), path_ = []; for (let n = e; n; n = n.parentElement) path_.push(n);
      const all = [...path_, ...e.querySelectorAll('*')]; all.forEach(x => x.classList.add('hv'));
      if (look(e) === before) fail('no hover', name(e), path);
      if (e.textContent.trim()) { const c = contrast(e); if (!c.image && c.opacity >= .3 && c.value < c.need) fail(theme + ' hover contrast ' + c.value.toFixed(2), name(e), path); }
      all.forEach(x => x.classList.remove('hv'));
    }
    // A selected tab has to stay readable under the pointer too.
    for (const e of doc.querySelectorAll('[aria-selected=true],[aria-current=page],[aria-pressed=true]')) {
      if (!e.checkVisibility() || !e.textContent.trim()) continue;
      e.classList.add('hv'); const c = contrast(e); if (!c.image && c.opacity >= .3 && c.value < c.need) fail(theme + ' selected hover ' + c.value.toFixed(2), name(e), path); e.classList.remove('hv');
    }
    if (doc.documentElement.scrollWidth - win.innerWidth > 1) fail('sideways overflow', String(doc.documentElement.scrollWidth - win.innerWidth), path);
    frame.remove();
  }
  const saved = localStorage.getItem('syntheos.theme');
  for (const theme of ['light', 'dark']) {
    localStorage.setItem('syntheos.theme', theme);
    const queue = [...paths];
    await Promise.all([1, 2, 3, 4].map(async () => { while (queue.length) { const path = queue.shift(); try { await check(path, theme); } catch (error) { fail('did not run', error.message, path); } } }));
  }
  if (saved) localStorage.setItem('syntheos.theme', saved);
  return Object.entries(failures).map(([key, where]) => key + ' @' + [...where][0] + (where.size > 1 ? ' x' + where.size : ''));
};
