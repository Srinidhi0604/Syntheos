// Find papers results: search-within, sort, filters, columns, multi-save and the source details drawer.
(() => {
  const table = document.getElementById('sr-table');
  if (!table) return;
  const body = table.tBodies[0];
  const rows = [...body.rows];
  const icon = name => '<svg class="i"><use href="/icons.svg#' + name + '"/></svg>';
  const $ = id => document.getElementById(id);
  const state = { sort: 'rank', find: '', oa: false, from: null, to: null, abs: false, fresh: false };

  // "A and B and C and D" -> "A, B, and 2 more"
  for (const row of rows) {
    const el = row.querySelector('.sr-authors');
    row.dataset.authors = el.textContent;
    const names = el.textContent.split(' and ').map(s => s.trim()).filter(Boolean);
    el.textContent = names.length > 3 ? `${names[0]}, ${names[1]}, and ${names.length - 2} more` : names.join(', ');
  }

  const year = r => parseInt(r.dataset.year, 10) || 0;
  const sorters = {
    rank: (a, b) => a.dataset.rank - b.dataset.rank,
    year: (a, b) => year(b) - year(a) || a.dataset.rank - b.dataset.rank,
    cited: (a, b) => b.dataset.cited - a.dataset.cited || a.dataset.rank - b.dataset.rank,
    title: (a, b) => a.querySelector('.sr-title').textContent.localeCompare(b.querySelector('.sr-title').textContent),
  };

  function visible(r) {
    if (state.oa && r.dataset.oa !== 'true') return false;
    if (state.abs && r.dataset.abs !== 'true') return false;
    if (state.fresh && r.dataset.saved === 'true') return false;
    if (state.from && year(r) < state.from) return false;
    if (state.to && year(r) > state.to) return false;
    return !state.find || r.textContent.toLowerCase().includes(state.find);
  }

  function apply() {
    rows.sort(sorters[state.sort]).forEach(r => { r.hidden = !visible(r); body.appendChild(r); });
    const shown = rows.filter(r => !r.hidden).length;
    $('sr-count').textContent = `(${shown})`;
    $('sr-none').hidden = shown > 0;
    const active = [state.oa, state.abs, state.fresh, state.from, state.to].filter(Boolean).length;
    $('sr-filter-count').textContent = active ? `· ${active}` : '';
    document.querySelector('[data-menu=filter]').classList.toggle('on', active > 0);
    syncSelection();
  }

  // Menus
  const menus = [...document.querySelectorAll('[data-menu]')];
  function closeMenus(except) {
    for (const b of menus) if (b !== except) { b.setAttribute('aria-expanded', 'false'); $('pop-' + b.dataset.menu).hidden = true; }
  }
  for (const b of menus) b.addEventListener('click', e => {
    e.stopPropagation();
    const pop = $('pop-' + b.dataset.menu);
    closeMenus(b);
    pop.hidden = !pop.hidden;
    b.setAttribute('aria-expanded', String(!pop.hidden));
  });
  document.addEventListener('click', e => { if (!e.target.closest('.sr-pop')) closeMenus(); });

  for (const item of document.querySelectorAll('[data-sort]')) item.addEventListener('click', () => {
    state.sort = item.dataset.sort;
    document.querySelectorAll('[data-sort]').forEach(i => i.setAttribute('aria-checked', String(i === item)));
    $('sr-sort-label').textContent = item.textContent;
    closeMenus(); apply();
  });

  $('sr-find').addEventListener('input', e => { state.find = e.target.value.trim().toLowerCase(); apply(); });
  const yearInput = el => { const v = parseInt(el.value, 10); return Number.isFinite(v) ? v : null; };
  $('f-oa').addEventListener('change', e => { state.oa = e.target.checked; apply(); });
  $('f-abs').addEventListener('change', e => { state.abs = e.target.checked; apply(); });
  $('f-new').addEventListener('change', e => { state.fresh = e.target.checked; apply(); });
  $('f-from').addEventListener('input', e => { state.from = yearInput(e.target); apply(); });
  $('f-to').addEventListener('input', e => { state.to = yearInput(e.target); apply(); });
  $('f-clear').addEventListener('click', () => {
    ['f-oa', 'f-abs', 'f-new'].forEach(id => { $(id).checked = false; });
    $('f-from').value = $('f-to').value = '';
    Object.assign(state, { oa: false, abs: false, fresh: false, from: null, to: null });
    apply();
  });

  for (const box of document.querySelectorAll('[data-col]')) box.addEventListener('change', () => table.classList.toggle('hide-' + box.dataset.col, !box.checked));
  table.classList.add('hide-match');

  // Selection and saving
  const picks = () => rows.filter(r => !r.hidden && r.querySelector('.sr-pick').checked);
  function syncSelection() {
    const n = picks().length;
    $('sr-save').disabled = n === 0;
    $('sr-save-count').textContent = n ? `(${n})` : '';
    const vis = rows.filter(r => !r.hidden);
    $('sr-all').checked = vis.length > 0 && vis.every(r => r.querySelector('.sr-pick').checked);
  }
  body.addEventListener('change', e => { if (e.target.classList.contains('sr-pick')) syncSelection(); });
  $('sr-all').addEventListener('change', e => { rows.filter(r => !r.hidden).forEach(r => { r.querySelector('.sr-pick').checked = e.target.checked; }); syncSelection(); });

  async function save(targets, button) {
    const label = button.innerHTML;
    button.disabled = true; button.textContent = 'Saving…';
    const form = new URLSearchParams();
    targets.forEach(r => form.append('doi', r.dataset.doi));
    try {
      const res = await fetch('/library/add', { method: 'POST', body: form });
      if (!res.ok) throw new Error(res.status);
      for (const r of targets) {
        r.querySelector('.sr-pick').checked = false;
        if (r.dataset.saved !== 'true') {
          r.dataset.saved = 'true';
          r.querySelector('.c-source .sr-chips').insertAdjacentHTML('beforeend', '<span class="sr-chip saved">' + icon('check') + 'In library</span>');
        }
      }
    } catch {
      alert('Could not save to the library. Is the server still running?');
    }
    button.innerHTML = label;
    button.disabled = false;
    if (button.id === 'd-save' && current) showSaved(current.dataset.saved === 'true');
    syncSelection();
  }
  $('sr-save').addEventListener('click', () => save(picks(), $('sr-save')));

  // Source details drawer
  const drawer = $('sr-drawer');
  let current = null;
  function showSaved(saved) { $('d-save').innerHTML = saved ? icon('check') + 'In library' : icon('plus') + 'Save to library'; $('d-save').disabled = saved; }
  function open(row) {
    rows.forEach(r => r.classList.toggle('active', r === row));
    current = row;
    $('d-title').textContent = row.querySelector('.sr-title').textContent;
    $('d-authors').textContent = row.dataset.authors;
    $('d-meta').textContent = [...row.querySelectorAll('.sr-meta > span')].map(s => s.textContent.trim()).filter(Boolean).join(' · ');
    const chips = row.querySelector('.c-source .sr-chips').cloneNode(true);
    chips.querySelectorAll('.saved').forEach(c => c.remove());
    $('d-chips').replaceChildren(...chips.childNodes);
    $('d-abs').textContent = row.querySelector('.sr-abs').textContent;
    $('d-match').textContent = row.querySelector('.c-match').textContent;
    showSaved(row.dataset.saved === 'true');
    drawer.hidden = false;
  }
  function close() { drawer.hidden = true; rows.forEach(r => r.classList.remove('active')); if (current) current.focus(); current = null; }
  body.addEventListener('click', e => {
    if (e.target.closest('a,input,label')) return;
    const row = e.target.closest('.sr-row');
    if (row) open(row);
  });
  body.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.classList.contains('sr-row')) open(e.target); });
  $('sr-close').addEventListener('click', close);
  $('d-save').addEventListener('click', () => { if (current) save([current], $('d-save')); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeMenus(); if (!drawer.hidden) close(); } });

  apply();
})();
