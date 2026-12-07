// Usage: what the office spends (API-price equivalent, not a bill), the subscription's quota and where it is heading,
// and a few counters, in numbers only (server.mjs /api/usage, usage.mjs, bin/team-usage). Read only. Team office only.
if (!new URLSearchParams(location.search).has('embed') && !window.__GUEST__) start();

function start() {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const PHONE = document.documentElement.classList.contains('phone');
  const api = (p) => window.office.api(p);
  const css = document.createElement('style');
  css.textContent = `
#usage { position: fixed; inset: 0; z-index: 30; display: none; background: rgba(5, 7, 14, .6); -webkit-backdrop-filter: blur(4px); backdrop-filter: blur(4px); font-family: var(--sans, system-ui, sans-serif); color: var(--text, #e8eaf2); }
#usage.on { display: flex; align-items: center; justify-content: center; }
#usage .pp { width: min(760px, 100vw); max-height: min(90vh, 960px); display: flex; flex-direction: column; background: var(--panel, #141824); border: 1px solid var(--line, rgba(255,255,255,.1)); border-radius: 16px; overflow: hidden; }
html.phone #usage .pp { width: 100vw; height: 100dvh; max-height: none; border-radius: 0; border: 0; padding-top: env(safe-area-inset-top, 0px); }
#usage header { flex: none; display: flex; align-items: center; gap: 6px; padding: 8px 8px 8px 16px; border-bottom: 1px solid var(--line, rgba(255,255,255,.1)); }
#usage header h3 { flex: 1; min-width: 0; margin: 0; font-size: 16px; font-weight: 600; }
#usage header button { width: 40px; height: 40px; border: 0; border-radius: 12px; background: transparent; color: inherit; font-size: 20px; cursor: pointer; }
#usage .body { overflow-y: auto; -webkit-overflow-scrolling: touch; padding: 4px 16px 20px; }
#usage h4 { margin: 18px 0 6px; font-size: 13px; letter-spacing: .04em; text-transform: uppercase; color: var(--muted, #8d97b0); font-weight: 600; }
#usage .note { margin: 2px 0 8px; font-size: 12.5px; color: var(--muted, #8d97b0); line-height: 1.45; }
#usage .big { display: flex; gap: 22px; flex-wrap: wrap; margin: 6px 0 4px; }
#usage .big div { min-width: 120px; } #usage .big b { display: block; font-size: 26px; font-weight: 650; font-variant-numeric: tabular-nums; }
#usage .big span { font-size: 12.5px; color: var(--muted, #8d97b0); }
#usage table { width: 100%; border-collapse: collapse; font-size: 13.5px; font-variant-numeric: tabular-nums; }
#usage th, #usage td { text-align: right; padding: 6px 4px; border-top: 1px solid var(--line, rgba(255,255,255,.07)); white-space: nowrap; }
#usage th:first-child, #usage td:first-child { text-align: left; white-space: normal; }
#usage th { font-weight: 500; color: var(--muted, #8d97b0); font-size: 12px; }
#usage tr.me td { font-weight: 650; } #usage tr.sub td { color: var(--muted, #aab3c9); font-size: 12.5px; } #usage tr.sub td:first-child { padding-left: 16px; }
#usage .acc { margin: 8px 0 12px; } #usage .acc .nm { font-weight: 600; font-size: 14px; } #usage .acc .nm small { font-weight: 400; color: var(--muted, #8d97b0); margin-left: 6px; }
#usage .q { margin: 8px 0; } #usage .q .l { display: flex; justify-content: space-between; gap: 8px; font-size: 13px; }
#usage .q .bar { height: 7px; border-radius: 4px; background: rgba(255,255,255,.08); margin: 5px 0 3px; overflow: hidden; } #usage .q .bar i { display: block; height: 100%; border-radius: 4px; background: #4ade80; }
#usage .q .bar i.w { background: #fbbf24; } #usage .q .bar i.r { background: #f87171; } #usage .q.sub { padding-left: 10px; opacity: .85; } #usage .q.sub .l { font-size: 12px; }
#usage .q .p { font-size: 12px; color: var(--muted, #8d97b0); } #usage .q .p.bad { color: #fca5a5; }
#usage .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 10px; }
#usage .grid div { padding: 10px 12px; border-radius: 12px; background: rgba(255,255,255,.04); } #usage .grid b { display: block; font-size: 20px; font-variant-numeric: tabular-nums; }
#usage .grid span { font-size: 12px; color: var(--muted, #8d97b0); line-height: 1.35; display: block; }`;
  document.head.appendChild(css);
  const el = document.createElement('div'); el.id = 'usage';
  el.innerHTML = '<div class="pp" role="dialog" aria-label="Usage"><header><h3>Usage &amp; quota</h3><button type="button" class="x" title="Close">✕</button></header><div class="body"></div></div>';
  document.body.appendChild(el);
  const body = $('.body', el);
  const close = () => el.classList.remove('on');
  $('.x', el).onclick = close; el.addEventListener('click', (e) => { if (e.target === el) close(); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && el.classList.contains('on')) { e.stopPropagation(); close(); } }, true);

  const usd = (x) => (x == null ? '—' : `$${x >= 100 ? Math.round(x).toLocaleString() : x.toFixed(2)}`);
  const h = (x) => (x == null ? '—' : x < 1 ? `${Math.round(x * 60)} min` : `${x.toFixed(1)} h`);
  const span = (ms) => { const m = Math.round(ms / 60000); return m < 60 ? `${m} min` : m < 2880 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.round(m / 1440)} d`; };
  const at = (t) => new Date(t).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit' }); // the panel is in English
  let timer = 0;
  async function load() {
    let d; try { d = await api('/api/usage'); } catch (e) { body.innerHTML = `<p class="note">Could not read: ${esc(e.message)}</p>`; return; }
    const u = d.usage, L = d.limits || {}, parts = [];
    // quota
    parts.push('<h4>Subscription quota</h4>');
    if (L.missing) parts.push('<p class="note">No numbers yet. They come from Herdr\'s Limits tab (<code>herdr-app do tab.new --name Limits --mod agent-limits</code>): open it once and it keeps them up to date here.</p>');
    else {
      parts.push(`<p class="note">From Herdr's Limits tab, ${L.ageMin == null ? '' : L.ageMin < 2 ? 'just now' : `${span(L.ageMin * 60000)} ago`}${L.ageMin > 30 ? ' — open that tab to refresh' : ''}.</p>`);
      for (const a of L.accounts || []) {
        parts.push(`<div class="acc"><div class="nm">${esc(a.name)}<small>${esc(a.plan || '')}${a.state !== 'ok' ? ` · ${esc(a.state)}` : ''}${a.stale ? ' · from its last session' : ''}</small></div>`);
        if (a.note) parts.push(`<p class="note">${esc(a.note)}</p>`); // e.g. Antigravity on Google Cloud ADC: billed per token, no plan quota
        for (const r of a.rows || []) {
          const p = Math.max(0, Math.min(100, r.pct ?? 0)), pc = r.pace, cls = p >= 90 || (pc && pc.state === 'at cap') ? 'r' : p >= 70 || (pc && pc.state === 'runs out') ? 'w' : ''; // the bar warns when the pace does
          const pt = !pc ? (r.reset ? `resets in ${span(r.reset - Date.now())}` : '')
            : pc.state === 'on pace' ? `on pace · about ${pc.atReset}% at reset · resets in ${span(r.reset - Date.now())}`
              : pc.state === 'runs out' ? `runs out ${at(pc.runsOutAt)} at this pace · resets in ${span(pc.resetsIn)}`
                : pc.state === 'at cap' ? `at the cap · resets in ${span(pc.resetsIn)}` : 'reset due';
          parts.push(`<div class="q${r.sub ? ' sub' : ''}"><div class="l"><span>${esc(r.label)}</span><b>${r.pct == null ? '—' : `${Math.round(r.pct)}%`}</b></div><div class="bar"><i class="${cls}" style="width:${p}%"></i></div><div class="p${pc && ['runs out', 'at cap'].includes(pc.state) ? ' bad' : ''}">${esc(pt)}</div></div>`);
        }
        parts.push('</div>');
      }
    }
    // cost
    parts.push('<h4>Spend</h4><p class="note">API-price equivalent, not a bill: what this traffic would cost at API list prices. The office runs on a subscription.</p>');
    if (!u) parts.push(`<p class="note">${d.error ? `Could not count: ${esc(d.error)}` : 'Counting the week… (reads the transcripts; about a minute the first time)'}</p>`);
    else {
      parts.push(`<div class="big"><div><b>${usd(u.usd_today)}</b><span>today, all floors</span></div><div><b>${usd(u.usd_window)}</b><span>last 7 days (${esc(u.since)} →)</span></div></div>`);
      parts.push('<table><tr><th>Floor / person</th><th>Today</th><th>7 days</th></tr>');
      for (const [fid, f] of Object.entries(u.floors).sort((a, b) => (b[1].usd_window || 0) - (a[1].usd_window || 0))) {
        parts.push(`<tr class="${fid === d.floor ? 'me' : ''}"><td>${esc(f.name)}</td><td>${usd(f.usd_today)}</td><td>${usd(f.usd_window)}</td></tr>`);
        if (fid === d.floor) for (const [p, v] of Object.entries(f.people)) parts.push(`<tr class="sub"><td>${esc(p)}</td><td>${usd(v.usd_today)}</td><td>${usd(v.usd_window)}</td></tr>`);
      }
      parts.push('</table>');
      // counters
      const me = u.floors[d.floor] || {}, rq = u.requests || {}, ap = me.approvals || {};
      const caps = Object.values(u.floors).reduce((n, f) => n + (f.caps || 0), 0), cross = Object.entries(u.hc_cross_floor || {});
      parts.push('<h4>Counters · last 7 days</h4><div class="grid">'
        + `<div><b>${rq.count ?? 0}</b><span>requests to you · ${rq.answered ?? 0} answered, ${rq.open_now ?? 0} open · answer p50 ${h(rq.answer_p50_h)}, p90 ${h(rq.answer_p90_h)}</span></div>`
        + `<div><b>${ap.count ?? 0}</b><span>card approval waits on this floor · p50 ${h(ap.wait_p50_h)}, p90 ${h(ap.wait_p90_h)} (not requests)</span></div>`
        + `<div><b>${me.returns ?? 0}</b><span>cards returned by verification on this floor</span></div>`
        + `<div><b>${d.verified.passed}</b><span>open cards with a verified ✓ (of ${d.verified.open}${d.verified.failed ? `; ${d.verified.failed} ✗` : ''})</span></div>`
        + `<div><b>${caps}</b><span>usage caps hit, all floors${caps ? ': ' + esc(Object.entries(u.floors).filter(([, f]) => f.caps).map(([, f]) => `${f.name} ${f.caps}`).join(', ')) : ''}</span></div>`
        + `<div><b>${cross.reduce((n, [, v]) => n + v, 0)}</b><span>hc messages to another floor${cross.length ? ': ' + esc(cross.map(([k, v]) => `${k.replace('>', ' → ')} ${v}`).join(', ')) : ''}</span></div>`
        + '</div>');
      parts.push(`<p class="note">Counted ${u.generated ? at(u.generated) : ''}${d.computing ? ' · updating…' : ''}. Numbers only; no message text is read out.</p>`);
    }
    body.innerHTML = parts.join('');
    if (d.computing || !u) { clearTimeout(timer); timer = setTimeout(() => { if (el.classList.contains('on')) load(); }, 8000); }
  }
  function open() { el.classList.add('on'); body.innerHTML = '<p class="note">Loading…</p>'; load(); }

  if (PHONE) {
    const wait = (n = 0) => { const menu = $('#sheet-more .pmenu'); if (!menu) { if (n < 40) setTimeout(() => wait(n + 1), 300); return; }
      const row = document.createElement('button'); row.type = 'button'; row.id = 'row-usage'; row.innerHTML = 'Usage &amp; quota<small>›</small>'; row.onclick = open;
      const sw = [...menu.children].find((x) => /Switch office/.test(x.textContent)); menu.insertBefore(row, sw || null); };
    wait();
  } else {
    const more = $('#more');
    if (more) { const b = document.createElement('button'); b.type = 'button'; b.id = 'btn-usage'; b.textContent = 'Usage & quota'; b.title = 'Spend (API-price equivalent), quota and counters'; b.onclick = open; more.insertBefore(b, $('#btn-open', more) || null); }
  }
  if (window.office) window.office.usage = { open };
}
