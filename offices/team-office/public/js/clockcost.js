// The wall clock, zoomed in: everyone on this floor (people and temps) with how long they have been at it and what
// they cost, and the room's totals for today, this week and this month. From /api/room/cost (hub.mjs, roomcost.mjs):
// asked when the panel opens and every 15 s while it stays open (every 3 s while the first count runs). Nothing here
// is guessed: a number the logs do not have says "not recorded", a model with no known price says "price unknown".
// The same file sits in both office apps (edit it in team-office, copy it to biz-office).
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const fmtUsd = (n) => (n == null ? null : n === 0 ? '$0' : n < 0.01 ? '<$0.01' : n < 100 ? `$${n.toFixed(2)}` : `$${Math.round(n).toLocaleString('en-US')}`);
export const fmtDur = (ms) => { if (ms == null) return null; const m = Math.round(ms / 60000); if (m < 1) return '<1 min'; if (m < 60) return `${m} min`; const h = Math.floor(m / 60), r = m % 60; return h < 48 ? `${h} h${r ? ` ${r} min` : ''}` : `${Math.round(h / 24)} d`; };
const CLI = { claude: 'Claude Code', codex: 'Codex', pi: 'pi', agy: 'Antigravity', opencode: 'opencode', hermes: 'Hermes' };
const NR = (t = 'not recorded', title = '') => `<i class="cc-nr"${title ? ` title="${esc(title)}"` : ''}>${t}</i>`;
const day = (ms) => new Date(ms).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
const hm = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const when = (ms, now) => (new Date(ms).toDateString() === new Date(now).toDateString() ? hm(ms) : new Date(ms).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }));
const midnight = (now) => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); };

// One money cell: a bucket { cost, calls, unpriced } of a window.
export function money(b, what = '') {
  if (!b) return NR('not counted yet');
  if (!b.calls) return `<span class="cc-zero" title="No model calls in their logs ${esc(what)}">—</span>`;
  if (b.unpriced === b.calls) return NR('price unknown', `${b.calls} calls ${what}, none with a known price`);
  const more = b.unpriced ? `<small class="cc-warn" title="${b.unpriced} of ${b.calls} calls ${esc(what)} have no known price and are left out">+${b.unpriced} unpriced</small>` : '';
  return `<b title="${b.calls} model calls ${esc(what)}">${fmtUsd(b.cost)}</b>${more}`;
}

export function clockHtml(d, now = Date.now()) {
  if (!d) return '<div class="cc-msg">Counting…</div>';
  const w = d.windows, people = d.people || [];
  const notes = [];
  const used = new Set(d.clis || []); for (const p of people) for (const c of p.clis || []) used.add(c);
  const eq = [...used].filter((c) => (d.apiEquiv || []).includes(c)).map((c) => CLI[c] || c), own = [...used].filter((c) => !(d.apiEquiv || []).includes(c)).map((c) => CLI[c] || c);
  if (eq.length) notes.push(`<b>API-price equivalent.</b> ${esc(eq.join(', '))}: tokens counted from their logs and priced at API list prices${d.pricesAsOf ? ` (as of ${esc(d.pricesAsOf)})` : ''}. On a subscription (Claude plan, ChatGPT plan, Google account) this is what it would cost at API prices, not what is paid.`);
  if (own.length) notes.push(`${esc(own.join(', '))}: the cost the CLI recorded itself (estimated at list prices where it kept none).`);
  if (used.has('hermes')) notes.push('Hermes keeps one total per session: counted on the day the session started, and no active time.');
  const tiles = !d.room ? `<div class="cc-msg">${d.computing ? 'Counting the month\'s session logs for the first time…' : esc(d.error || 'Not counted yet.')}</div>` : `<div class="cc-tiles">
      <div><small>${w.today < midnight(now) ? `${esc(day(w.today))} <i>(today not counted yet)</i>` : 'Today'}</small>${money(d.room.today, 'today')}</div>
      <div><small>This week <i>since ${esc(day(w.week))}</i></small>${money(d.room.week, 'this week')}</div>
      <div><small>This month <i>since ${esc(day(w.month))}</i></small>${money(d.room.month, 'this month')}</div>
    </div>`;
  const row = (p) => {
    const name = p.herdrName === '' ? 'Other sessions in this floor\'s folder' : p.name || p.herdrName;
    const sub = p.herdrName === '' ? 'naming nobody of the floor: by hand, or tools an agent ran' : p.gone ? `temp${p.of ? ` of ${p.of}` : ''}, released` : [p.role, p.temp && !/\btemp\b/i.test(p.role || '') ? 'temp' : '', p.online ? (p.status === 'working' ? 'working' : p.status || 'on') : 'off'].filter(Boolean).join(' · ');
    const shift = p.shiftSince ? `<b title="Their terminal started ${esc(day(p.shiftSince))} ${esc(hm(p.shiftSince))}">${fmtDur(now - p.shiftSince)}</b>` : `<span class="cc-zero">${p.online ? NR() : 'off'}</span>`;
    const active = p.hermesTotals && p.activeTodayMs == null ? NR('not recorded', 'Hermes keeps no time per call') : p.activeTodayMs == null ? '<span class="cc-zero" title="No model calls today">—</span>' : `<b title="Time today with model calls no more than 5 min apart (their helpers included)">${fmtDur(p.activeTodayMs)}</b>`;
    let sess;
    if (!p.online) sess = '<span class="cc-zero">—</span>';
    else if (!p.session) sess = NR('not recorded', 'Their session log was not found, or their CLI\'s log cannot be read');
    else if (p.session.pending) sess = NR('counting…');
    else {
      const s = p.session, c = s.calls && s.unpriced === s.calls ? NR('price unknown') : `<b>${fmtUsd(s.cost)}</b>`;
      sess = `${c}<small title="${esc(s.costFrom || '')}">${s.since ? `since ${esc(when(s.since, now))}` : ''}${s.cli ? ` · ${esc(CLI[s.cli] || s.cli)}` : ''}</small>`;
    }
    return `<div class="cc-row${p.online ? '' : ' off'}">
      <div class="cc-who"><i style="background:${esc(p.color || '#6b7489')}"></i><span><b>${esc(name)}</b><small>${esc(sub)}</small></span></div>
      <div data-l="On for">${shift}</div><div data-l="Active today">${active}</div><div data-l="Session now">${sess}</div>
      <div data-l="Today">${money(p.today, 'today')}</div><div data-l="Week">${money(p.week, 'this week')}</div><div data-l="Month">${money(p.month, 'this month')}</div>
    </div>`;
  };
  const order = [...people].sort((a, b) => (a.herdrName === '') - (b.herdrName === '') || (!!a.gone) - (!!b.gone) || (!!a.temp) - (!!b.temp));
  return `${tiles}
    <div class="cc-table"><div class="cc-row cc-head"><div>Who</div><div>On for</div><div>Active today</div><div>Session now</div><div>Today</div><div>Week</div><div>Month</div></div>
    ${order.map(row).join('')}</div>
    <div class="cc-notes">${notes.map((n) => `<p>${n}</p>`).join('')}
    <p>On for: since their terminal started. Session now: the conversation they are on, all of it (it may have begun days ago). Today, week, month: every session of theirs in the floor's logs, released temps included.</p>
    <p class="cc-asof">${d.asOf ? `Counted ${esc(hm(d.asOf))} from ${d.files} session logs.` : ''}${d.computing ? ' Counting again…' : ''}${d.error ? ` ${esc(d.error)}` : ''}</p></div>`;
}

const CSS = `
#clock-cost { position: fixed; background: var(--panel, #12151f) !important; top: calc(var(--bar, 44px) + 12px); right: 12px; width: min(720px, calc(56vw - 24px)); max-height: calc(100vh - var(--bar, 44px) - 36px); z-index: 7; display: none; flex-direction: column; overflow: hidden;
  background: var(--glass, rgba(18,21,31,.95)); border: 1px solid var(--line, rgba(255,255,255,.09)); border-radius: var(--r, 10px); box-shadow: var(--shadow, 0 6px 22px rgba(0,0,0,.3)); color: var(--text, #eceff7); font-size: 13px; }
#clock-cost.show { display: flex; }
#clock-cost header { display: flex; align-items: center; gap: 10px; padding: 12px 14px 8px; }
#clock-cost header b { font-size: 15px; } #clock-cost header small { color: var(--dim, #6b7489); } #clock-cost header .sp { flex: 1; }
#clock-cost .x { border: 0; background: transparent; color: var(--muted, #98a2b8); font-size: 15px; cursor: pointer; border-radius: 8px; padding: 4px 8px; }
#clock-cost .x:hover { background: rgba(255,255,255,.07); color: var(--text, #eceff7); }
#clock-cost .body { overflow-y: auto; padding: 0 14px 12px; }
.cc-msg { color: var(--muted, #98a2b8); padding: 14px 0; }
.cc-tiles { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 10px; }
.cc-tiles > div { background: rgba(255,255,255,.05); border-radius: 8px; padding: 9px 11px; display: flex; flex-direction: column; gap: 2px; }
.cc-tiles small { color: var(--dim, #6b7489); font-size: 11.5px; } .cc-tiles small i { font-style: normal; opacity: .8; }
.cc-tiles b { font-size: 21px; font-weight: 650; font-variant-numeric: tabular-nums; }
.cc-table { display: flex; flex-direction: column; }
.cc-row { display: grid; grid-template-columns: minmax(130px, 1.6fr) .8fr .8fr 1.1fr .8fr .8fr .8fr; gap: 8px; align-items: center; padding: 7px 0; border-top: 1px solid var(--line, rgba(255,255,255,.09)); }
.cc-row > div { min-width: 0; display: flex; flex-direction: column; font-variant-numeric: tabular-nums; }
.cc-row small { color: var(--dim, #6b7489); font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cc-row.off .cc-who b { color: var(--muted, #98a2b8); }
.cc-head { color: var(--dim, #6b7489); font-size: 11.5px; border-top: 0; padding-top: 0; }
.cc-who { flex-direction: row !important; align-items: center; gap: 8px; } .cc-who > i { width: 9px; height: 9px; border-radius: 50%; flex: none; }
.cc-who span { display: flex; flex-direction: column; min-width: 0; } .cc-who b { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.cc-nr { font-style: normal; color: var(--dim, #6b7489); } .cc-zero { color: var(--dim, #6b7489); } .cc-warn { color: #fbbf24 !important; }
.cc-notes { margin-top: 10px; color: var(--muted, #98a2b8); font-size: 11.5px; line-height: 1.45; } .cc-notes p { margin: 0 0 5px; } .cc-notes b { color: var(--text, #eceff7); font-weight: 600; }
.cc-asof { color: var(--dim, #6b7489); }
@media (max-width: 900px), (max-aspect-ratio: 1/1) {
  #clock-cost { top: auto; left: 0; right: 0; bottom: var(--tab, 0px); width: auto; max-height: min(60dvh, calc(100dvh - var(--bar, 44px) - var(--tab, 0px) - 6px)); border-radius: 18px 18px 0 0; border-bottom: 0; z-index: 16; }
  .cc-head { display: none; }
  .cc-row { grid-template-columns: repeat(3, 1fr); gap: 6px 10px; padding: 10px 0; }
  .cc-row .cc-who { grid-column: 1 / -1; }
  .cc-row > div[data-l]::before { content: attr(data-l); color: var(--dim, #6b7489); font-size: 10.5px; }
  .cc-tiles b { font-size: 18px; }
}`;

export function createClockPanel({ api, title = '', onClose }) {
  const el = document.createElement('div'); el.id = 'clock-cost';
  el.innerHTML = `<header><b>Time and cost</b><small>${esc(title)}</small><span class="sp"></span><button type="button" class="x" title="Back to the room (Esc)">✕</button></header><div class="body">${clockHtml(null)}</div>`;
  const st = document.createElement('style'); st.textContent = CSS; document.head.append(st);
  document.body.append(el);
  const body = el.querySelector('.body');
  el.querySelector('.x').addEventListener('click', () => onClose && onClose());
  let open = false, timer = 0, last = null;
  async function load() {
    clearTimeout(timer); if (!open) return;
    try { last = await api('/api/room/cost'); } catch (e) { last = last || { error: `Could not count: ${e.message}`, people: [] }; }
    if (!open) return;
    const top = body.scrollTop; body.innerHTML = clockHtml(last); body.scrollTop = top;
    timer = setTimeout(load, last && !last.room && last.computing ? 3000 : (last && last.people || []).some((p) => p.session && p.session.pending) ? 4000 : 15000);
  }
  return {
    get open() { return open; },
    show() { if (open) return; open = true; el.classList.add('show'); document.body.classList.add('clock-open'); if (last) body.innerHTML = clockHtml(last); load(); },
    hide() { if (!open) return; open = false; clearTimeout(timer); el.classList.remove('show'); document.body.classList.remove('clock-open'); },
  };
}
