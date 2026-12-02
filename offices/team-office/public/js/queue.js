// A shared queue's details (team-queue), opened by clicking its machine in the room or the label over it. Read-only:
// creating, assigning and removing queues is the floor lead's, with the team-queues skill. It follows the live state
// while open (who uses it, the line in order, how long each has waited).

const CSS = `
#q-pop { position: fixed; inset: 0; z-index: 59; display: grid; place-items: center; background: rgba(4, 6, 12, .5); }
#q-pop .box { width: min(560px, calc(100vw - 24px)); max-height: calc(100vh - 40px); display: flex; flex-direction: column; background: var(--panel); border: 1px solid var(--line); border-radius: var(--r); box-shadow: var(--shadow); color: var(--text); font-size: 13px; }
#q-pop header { padding: 16px 18px 10px; border-bottom: 1px solid var(--line); }
#q-pop h3 { margin: 0; font-size: 16px; display: flex; gap: 8px; align-items: center; }
#q-pop h3 .light { width: 10px; height: 10px; border-radius: 50%; flex: none; }
#q-pop .why { color: var(--muted); margin: 6px 0 8px; line-height: 1.4; }
#q-pop .facts { display: flex; flex-wrap: wrap; gap: 6px; }
#q-pop .facts span { padding: 2px 8px; border-radius: 999px; background: var(--glass-2); color: var(--muted); font-size: 12px; }
#q-pop .body { overflow: auto; padding: 4px 18px 8px; }
#q-pop h4 { margin: 14px 0 6px; font: 600 11px/1 system-ui, sans-serif; letter-spacing: .06em; text-transform: uppercase; color: var(--dim); }
#q-pop .row { display: grid; grid-template-columns: 28px 1fr auto; gap: 10px; align-items: center; padding: 6px 4px; border-radius: var(--r-s); cursor: pointer; }
#q-pop .row:hover { background: var(--glass-2); }
#q-pop .av { width: 26px; height: 26px; border-radius: 50%; display: grid; place-items: center; font: 700 11px system-ui; color: #0b0f19; }
#q-pop .row b { font-weight: 600; }
#q-pop .row small { display: block; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#q-pop .row .t { color: var(--muted); font-variant-numeric: tabular-nums; text-align: right; }
#q-pop .row.over .t { color: #f87171; font-weight: 600; }
#q-pop .pos { color: var(--dim); font-variant-numeric: tabular-nums; }
#q-pop .empty { color: var(--muted); padding: 6px 4px; }
#q-pop footer { padding: 10px 18px 14px; border-top: 1px solid var(--line); color: var(--dim); font-size: 12px; display: flex; gap: 10px; align-items: center; }
#q-pop footer code { color: var(--muted); }
#q-pop footer button { margin-left: auto; padding: 6px 12px; border-radius: var(--r-s); border: 1px solid var(--line); background: var(--glass-2); color: var(--text); font: inherit; cursor: pointer; }
`;

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const dur = (s) => (s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : s >= 60 ? `${Math.floor(s / 60)} min` : `${s} s`);
const ago = (ts) => { if (!ts) return 'never'; const s = Math.max(0, Math.round(Date.now() / 1000 - ts)); return s < 60 ? 'just now' : `${dur(s)} ago`; };

// getQueue() -> the queue from the current state (or null once it is gone); person(who) -> { name, color, slug } or null;
// onPerson(slug) opens that person.
export function openQueue({ id, getQueue, person, onPerson }) {
  document.getElementById('q-pop')?.remove();
  if (!document.getElementById('q-css')) { const st = document.createElement('style'); st.id = 'q-css'; st.textContent = CSS; document.head.append(st); }
  const pop = document.createElement('div'); pop.id = 'q-pop';
  document.body.append(pop);
  const row = (x, right, pos) => {
    const p = person(x.who) || {}, name = p.name || x.who || 'Someone outside the floor', ini = name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
    return `<div class="row ${x.over ? 'over' : ''}" data-slug="${esc(p.slug || '')}" title="${esc(x.label)}">
      <div class="av" style="background:${esc(p.color || '#94a3b8')}">${esc(ini)}</div>
      <div>${pos ? `<span class="pos">${pos}.</span> ` : ''}<b>${esc(name)}</b>${x.kind ? ` <span class="pos">· ${esc(x.kind)}</span>` : ''}<small>${esc(x.label)}</small></div>
      <div class="t">${right}</div></div>`;
  };
  let last = '';
  function render() {
    const q = getQueue();
    if (!q) { pop.innerHTML = `<div class="box"><header><h3>⧗ Queue</h3><p class="why">This queue no longer exists.</p></header><footer><button id="q-close">Close</button></footer></div>`; wire(); return; }
    const over = q.holders.some((h) => h.over), paused = !q.holders.length && q.paused, color = over ? '#f87171' : q.holders.length ? '#60a5fa' : paused ? '#fbbf24' : '#34d399';
    const who = (q.people || ['*']).includes('*') ? 'everyone on this floor' : q.people.map((n) => (person(n) || {}).name || n).join(', ');
    const html = `<div class="box" role="dialog" aria-modal="true" aria-labelledby="q-title">
      <header><h3 id="q-title"><span class="light" style="background:${color}"></span>⧗ ${esc(q.title)}</h3>
        ${q.why ? `<p class="why">${esc(q.why)}</p>` : ''}
        <div class="facts"><span>${q.slots} at a time</span>${q.maxHold ? `<span>a turn should take under ${q.maxHold} min</span>` : ''}<span>for ${esc(who)}</span><span>last used ${ago(q.lastUsed)}</span>${q.adopted ? '<span>run by its own script</span>' : ''}</div></header>
      <div class="body">
        <h4>Using it now${q.holders.length ? ` (${q.holders.length})` : ''}</h4>
        ${q.holders.length ? q.holders.map((h) => row(h, `${dur(h.secs)}${h.over ? ' · over' : ''}`)).join('') : paused ? `<div class="empty" style="color:#fbbf24">Nobody, but nobody can go in yet: ${esc(q.paused)}. Its own rules hold the line until that ends.</div>` : '<div class="empty">Nobody: it is free.</div>'}
        <h4>In line${q.waiting.length ? ` (${q.waiting.length})` : ''}</h4>
        ${q.waiting.length ? q.waiting.map((w) => row(w, `waiting ${dur(w.secs)}`, w.pos)).join('') : '<div class="empty">Nobody is waiting.</div>'}
      </div>
      <footer><span>Changed with <code>team-queue</code> (skill: team-queues), by the floor's lead.</span><button id="q-close">Close</button></footer></div>`;
    if (html === last) return;
    const sc = pop.querySelector('.body')?.scrollTop || 0;
    pop.innerHTML = last = html; wire();
    const b = pop.querySelector('.body'); if (b) b.scrollTop = sc;
  }
  function wire() {
    pop.querySelector('#q-close').onclick = close;
    pop.querySelectorAll('.row[data-slug]').forEach((r) => r.addEventListener('click', () => { if (r.dataset.slug) { close(); onPerson(r.dataset.slug); } }));
  }
  const timer = setInterval(render, 1000);
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  function close() { clearInterval(timer); removeEventListener('keydown', onKey); pop.remove(); }
  addEventListener('keydown', onKey);
  pop.addEventListener('click', (e) => { if (e.target === pop) close(); });
  render();
}
