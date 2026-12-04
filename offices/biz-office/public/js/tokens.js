// Overview > Tokens and cost: what the session someone is on has used (tokens in, out, cache read, cache write) and
// what that costs, from /api/chat/tokens (hub.mjs, tokens.mjs). The section is drawn from the last answer at once and
// filled in when a new one comes (at most every 30 s per person). A number their CLI does not keep says "not recorded".
const cache = new Map(); // herdrName -> { at, html, busy }
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const CLI = { claude: 'Claude Code', codex: 'Codex', pi: 'pi', agy: 'Antigravity', opencode: 'opencode', hermes: 'Hermes' };
export const fmtTok = (n) => (n == null ? null : n >= 1e9 ? `${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 1 : 2)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}K` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(n));
export const fmtUsd = (n) => (n == null ? null : n === 0 ? '$0' : n < 0.01 ? '<$0.01' : n < 100 ? `$${n.toFixed(2)}` : `$${Math.round(n).toLocaleString('en-US')}`);
const NR = '<i style="font-style:normal;color:var(--dim)">not recorded</i>';

export function tokensHtml(d) {
  if (!d) return '<div class="muted">Counting…</div>';
  if (d.error) return `<div class="muted">${esc(d.error)}</div>`;
  if (!d.live) return '<div class="muted">Not running in Herdr: no session to count.</div>';
  const u = d.usage;
  if (!u) return `<div class="muted">${d.cli && !CLI[d.cli] ? `The office cannot read ${esc(d.cli)}'s logs, so it cannot count its tokens.` : 'Their session log was not found, so there is nothing to count yet.'}</div>`;
  const t = u.total, td = u.today, rec = u.recorded || {};
  const cell = (label, key, title) => {
    if (!rec[key]) return `<div title="${esc(title)}"><span>${label}</span><b>${NR}</b></div>`;
    const today = td && td[key] != null && td.calls !== t.calls ? `<small style="display:block;color:var(--dim);font-size:11px">today ${fmtTok(td[key])}</small>` : '';
    return `<div title="${esc(title)}"><span>${label}</span><b>${fmtTok(t[key] || 0)}</b>${today}</div>`;
  };
  const cost = t.calls && t.unpriced === t.calls ? '<i style="font-style:normal;color:var(--dim)">price unknown</i>' : fmtUsd(t.cost);
  const costToday = td && td.calls !== t.calls ? `<small style="display:block;color:var(--dim);font-size:11px">today ${fmtUsd(td.cost)}</small>` : '';
  const models = (t.models || []).map(esc).join(', ');
  const notes = [
    u.costFrom,
    t.unpriced && t.unpriced !== t.calls ? `${t.unpriced} of ${t.calls} calls have no known price and are left out.` : '',
    u.helpers ? `Includes their helpers: ${u.helpers.calls} calls, ${fmtUsd(u.helpers.cost)}.` : '',
    td === null ? 'Not split by day: this CLI keeps one total per session.' : td && td.calls === t.calls ? 'All of it today.' : '',
    `List prices as of ${esc(u.pricesAsOf)}; estimates.`,
  ].filter(Boolean);
  return `<div class="muted" style="margin-bottom:6px">This session${u.since ? ` (since ${new Date(u.since).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })})` : ''} · ${esc(CLI[u.cli] || u.cli)}${models ? ` · ${models}` : ''} · ${t.calls ?? 'calls not recorded'}${t.calls != null ? ` call${t.calls === 1 ? '' : 's'}` : ''}</div>
    <div class="kv">
      ${cell('Tokens in', 'input', 'Input tokens not read from the cache')}
      ${cell('Tokens out', 'output', 'Output tokens (reasoning included where the CLI counts it there)')}
      ${cell('Cache read', 'cacheRead', 'Input tokens read from the prompt cache')}
      ${cell('Cache write', 'cacheWrite', 'Input tokens written to the prompt cache')}
      ${rec.reasoning ? cell('Reasoning', 'reasoning', 'Reasoning (thinking) tokens') : ''}
      <div title="Estimated cost of this session"><span>Cost</span><b>${cost}</b>${costToday}</div>
    </div>
    <div class="muted" style="margin-top:6px;font-size:11.5px">${notes.map(esc).join(' ')}</div>`;
}

export function tokensSec(name) {
  if (!name) return '';
  const hit = cache.get(name) || { at: 0, html: tokensHtml(null), busy: false };
  cache.set(name, hit);
  if (!hit.busy && Date.now() - hit.at > 30_000 && !document.hidden && window.office && window.office.api) {
    hit.busy = true;
    window.office.api(`/api/chat/tokens?name=${encodeURIComponent(name)}`)
      .then((d) => tokensHtml(d), (e) => tokensHtml({ error: `Could not count: ${e.message}` }))
      .then((html) => {
        Object.assign(hit, { html, at: Date.now(), busy: false });
        for (const el of document.querySelectorAll('[data-tokens]')) if (el.dataset.tokens === name && el.innerHTML !== html) el.innerHTML = html;
      });
  }
  return `<div class="sec"><h3>Tokens and cost</h3><div data-tokens="${esc(name)}">${hit.html}</div></div>`;
}
