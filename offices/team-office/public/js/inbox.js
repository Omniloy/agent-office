// "For you": one button in the top bar and one panel for everything the team has waiting for the
// person. Three tabs: Requests (questions and messages, answered right here), Drafts (messages the
// business team wrote in the person's name, to check before they go out) and Pull requests (which
// are approved, which wait). The button counts what needs an answer or a check and beats while
// there is any; a toast says when something new arrives. The room shows the same on the desks:
// main.js hands the counts to the world.
const TOKEN = window.__TOKEN__;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ago = (iso) => { const m = Math.max(0, (Date.now() - new Date(iso).getTime()) / 60000); return m < 1 ? 'now' : m < 60 ? `${Math.round(m)}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`; };
const api = async (path, body) => {
  const r = await fetch(path, { method: body ? 'POST' : 'GET', headers: { 'x-office-token': TOKEN, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || `Request failed (${r.status})`); return d;
};
const office = () => window.office || {};
const toast = (html, kind, ms) => office().toast && office().toast(html, kind, ms);
const APP = { gmail: 'Gmail', whatsapp: 'WhatsApp', slack: 'Slack', calendar: 'Google Calendar' };
const PR_TEXT = { approved: 'Approved', changes: 'Changes requested', failing: 'Checks failing', review: 'Waiting for review', draft: 'Draft' };
const PR_ORDER = ['approved', 'changes', 'failing', 'review', 'draft'];

const style = document.createElement('style');
style.textContent = `
.tools #btn-drafts { display: none !important; } /* the drafts view opens from the For you panel */
.tools button.inbox b { display: none; margin-left: 6px; padding: 0 6px; border-radius: 99px; font-size: 11px; font-weight: 700; background: var(--needs, #fbbf24); color: #201600; }
.tools button.inbox.has b { display: inline-block; }
.tools button.inbox.has { color: var(--text); animation: inbox-beat 1.6s ease-in-out infinite; }
@keyframes inbox-beat { 0%, 100% { box-shadow: inset 0 0 0 1px rgba(251, 191, 36, .35); background: rgba(251, 191, 36, .08); } 50% { box-shadow: inset 0 0 0 1px rgba(251, 191, 36, .9), 0 0 14px rgba(251, 191, 36, .35); background: rgba(251, 191, 36, .2); } }
@media (prefers-reduced-motion: reduce) { .tools button.inbox.has { animation: none; background: rgba(251, 191, 36, .16); } }
#inbox { position: fixed; top: calc(var(--bar, 44px) + 8px); right: 12px; width: min(500px, calc(100vw - 24px)); max-height: calc(100vh - var(--bar, 44px) - 84px); display: none; flex-direction: column; z-index: 12;
  background: var(--panel, #12151f); border: 1px solid var(--line, rgba(255,255,255,.12)); border-radius: var(--r, 10px); box-shadow: var(--shadow, 0 18px 50px rgba(0,0,0,.45)); font-size: 13px; }
#inbox.show { display: flex; }
#inbox header { display: flex; align-items: center; gap: 2px; padding: 8px 8px 0 10px; border-bottom: 1px solid var(--line, rgba(255,255,255,.12)); }
#inbox header .tab { border: 0; background: transparent; color: var(--muted, #a9b3c9); font: inherit; font-size: 13px; padding: 7px 10px 9px; border-bottom: 2px solid transparent; margin-bottom: -1px; cursor: pointer; white-space: nowrap; }
#inbox header .tab:hover { color: var(--text, #e8ecf5); }
#inbox header .tab.on { color: var(--text, #e8ecf5); border-bottom-color: var(--accent, #7c9cff); font-weight: 600; }
#inbox header .tab b { margin-left: 6px; padding: 0 6px; border-radius: 99px; font-size: 11px; font-weight: 700; background: rgba(255,255,255,.1); color: var(--muted, #a9b3c9); }
#inbox header .tab b.hot { background: var(--needs, #fbbf24); color: #201600; }
#inbox header .tab b.ok { background: rgba(34,197,94,.2); color: #4ade80; }
#inbox header .x { margin-left: auto; border: 0; background: transparent; color: var(--muted, #a9b3c9); font-size: 15px; padding: 4px 8px; cursor: pointer; }
#inbox .list { overflow: auto; padding: 10px; display: flex; flex-direction: column; gap: 8px; }
#inbox .empty { color: var(--dim, #7f8aa3); padding: 26px 14px; text-align: center; line-height: 1.5; }
#inbox .grp { color: var(--dim, #7f8aa3); font-size: 11.5px; font-weight: 600; padding: 6px 2px 0; }
#inbox .it { padding: 10px 12px; border-radius: 8px; background: rgba(255,255,255,.045); border-left: 3px solid var(--c, #888); user-select: text; }
#inbox .it .h { display: flex; align-items: baseline; gap: 7px; min-width: 0; }
#inbox .it .h .who { border: 0; background: transparent; padding: 0; color: var(--text, #e8ecf5); font: inherit; font-weight: 650; cursor: pointer; flex: none; }
#inbox .it .h .who:hover { text-decoration: underline; }
#inbox .it .h i { font-style: normal; font-size: 11px; padding: 1px 7px; border-radius: 99px; background: rgba(251,191,36,.16); color: #fbbf24; flex: none; }
#inbox .it.note .h i, #inbox .it.draft .h i { background: rgba(255,255,255,.1); color: var(--muted, #a9b3c9); }
#inbox .it .h time { margin-left: auto; color: var(--dim, #7f8aa3); font-size: 11.5px; flex: none; }
#inbox .it .t { margin-top: 5px; font-weight: 600; line-height: 1.4; overflow-wrap: anywhere; }
#inbox .it .m { margin-top: 3px; color: var(--dim, #7f8aa3); font-size: 12px; overflow-wrap: anywhere; }
#inbox .it .b { margin-top: 5px; color: var(--muted, #a9b3c9); line-height: 1.45; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 170px; overflow: auto; }
#inbox .acts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
#inbox .acts button[data-answer] { max-width: 100%; white-space: normal; text-align: left; line-height: 1.3; overflow-wrap: anywhere; }
#inbox .acts button, #inbox .acts a { font: inherit; font-size: 12.5px; padding: 5px 11px; border-radius: 7px; border: 1px solid rgba(255,255,255,.18); background: rgba(255,255,255,.07); color: var(--text, #e8ecf5); cursor: pointer; text-decoration: none; }
#inbox .acts button:hover, #inbox .acts a:hover { background: rgba(255,255,255,.14); }
#inbox .acts .pri { background: var(--accent, #7c9cff); border-color: var(--accent, #7c9cff); color: var(--on-accent, #0b1022); font-weight: 600; }
#inbox .acts input { flex: 1; min-width: 120px; font: inherit; font-size: 12.5px; padding: 5px 9px; border-radius: 7px; border: 1px solid rgba(255,255,255,.18); background: rgba(0,0,0,.25); color: var(--text, #e8ecf5); }
#inbox a.prow { display: grid; grid-template-columns: auto 1fr auto; gap: 2px 9px; align-items: baseline; padding: 8px 10px; border-radius: 8px; background: rgba(255,255,255,.045); color: inherit; text-decoration: none; }
#inbox a.prow:hover { background: rgba(255,255,255,.09); }
#inbox .pfs { flex: none; display: flex; flex-wrap: wrap; gap: 5px; align-items: center; padding: 2px 0 4px; }
#inbox .pfs > i { width: 1px; height: 16px; background: rgba(255,255,255,.14); margin: 0 3px; }
#inbox .pf { font: inherit; font-size: 11.5px; padding: 3px 9px; border-radius: 99px; border: 1px solid rgba(255,255,255,.14); background: transparent; color: var(--muted, #a9b3c9); cursor: pointer; }
#inbox .pf.on { background: rgba(124,156,255,.2); border-color: var(--accent, #7c9cff); color: #fff; }
#inbox .pfs .upd { margin-left: auto; font-size: 11px; color: var(--dim, #7f8aa3); display: flex; gap: 6px; align-items: center; }
#inbox .st.merged { background: rgba(167,139,250,.2); color: #c4b5fd; }
#inbox a.prow b { font: 600 12px var(--mono, Menlo, monospace); color: var(--muted, #a9b3c9); }
#inbox a.prow em { font-style: normal; color: var(--dim, #7f8aa3); font-size: 11.5px; }
#inbox a.prow span { grid-column: 1 / -1; font-size: 12.5px; overflow-wrap: anywhere; }
#inbox .st { font-style: normal; font-size: 11px; font-weight: 600; padding: 1px 8px; border-radius: 99px; background: rgba(251,191,36,.16); color: #fbbf24; white-space: nowrap; }
#inbox .st.approved { background: rgba(34,197,94,.18); color: #4ade80; } #inbox .st.changes, #inbox .st.failing { background: rgba(248,113,113,.18); color: #f87171; } #inbox .st.draft { background: rgba(255,255,255,.1); color: var(--muted, #a9b3c9); }
/* terminal menus: what the agent asks, as written (also used by the person panel, #asks, and the chat card) */
#inbox .it.tmenu { border-left-color: var(--needs, #fbbf24); }
.menuctx { margin: 6px 0 0; padding: 7px 9px; border-radius: 7px; background: rgba(0,0,0,.28); border: 1px solid rgba(255,255,255,.08); font: 12px/1.45 var(--mono, Menlo, ui-monospace, monospace); color: var(--text, #e8ecf5); white-space: pre-wrap; overflow-wrap: anywhere; max-height: 160px; overflow: auto; user-select: text; }
.menuctx i { color: var(--dim, #7f8aa3); font-style: normal; }
.mq { margin-top: 3px; color: var(--muted, #a9b3c9); font-size: 12px; }
.msaid { margin-top: 6px; color: var(--muted, #a9b3c9); font-size: 12px; line-height: 1.4; overflow-wrap: anywhere; }
.msaid b { color: var(--text, #e8ecf5); font-weight: 600; }
.mnew { font-style: normal; font-size: 11px; padding: 1px 7px; border-radius: 99px; background: rgba(124,156,255,.22); color: #b9c8ff; margin-left: 6px; }
.it.busy, .ask.busy { opacity: .6; pointer-events: none; }
.mhint { margin-top: 6px; color: var(--muted, #a9b3c9); font-size: 12px; line-height: 1.4; }
.acts button.sure { background: #ef4444 !important; border-color: #ef4444 !important; color: #fff !important; }
.acts button.quiet { margin-left: auto; background: transparent !important; border-color: transparent !important; opacity: .6; }
.acts button.quiet:hover { opacity: 1; }
.acts button.on { border-color: #4ade80 !important; background: rgba(74, 222, 128, .18) !important; }
.acts button.mlive { font-size: 12px; opacity: .85; }
.acts[hidden] { display: none !important; } /* the box for your own words shows when you pick that option */
.acts button.runans code { font: 12px var(--mono, Menlo, monospace); margin-left: 6px; padding: 0 5px; border-radius: 5px; background: rgba(0,0,0,.25); color: inherit; }
#inbox .grp.fold { cursor: pointer; user-select: none; }
#inbox .done { padding: 7px 12px; border-radius: 8px; background: rgba(255,255,255,.03); border-left: 3px solid var(--c, #888); font-size: 12.5px; }
#inbox .done .h { display: flex; gap: 7px; align-items: baseline; } #inbox .done .h b { font-weight: 650; } #inbox .done .h time { margin-left: auto; color: var(--dim, #7f8aa3); font-size: 11.5px; }
#inbox .done .t { margin-top: 3px; overflow-wrap: anywhere; } #inbox .done .a { margin-top: 3px; color: #4ade80; overflow-wrap: anywhere; }
#inbox .done .h i { font-style: normal; font-size: 11px; color: var(--dim, #7f8aa3); }
.toast.ok { border-color: rgba(74, 222, 128, .5); }
.toast .go { border: 0; background: transparent; color: var(--accent, #7c9cff); font: inherit; font-weight: 600; padding: 0 0 0 4px; cursor: pointer; }
body.embed #inbox { display: none !important; }
`;
document.head.append(style);

const btn = document.createElement('button');
btn.id = 'btn-reqs'; btn.className = 'inbox'; btn.title = 'Questions, drafts and pull requests waiting for you (R)';
btn.innerHTML = 'For you<b></b>';
($('#btn-more') || $('.tools').lastElementChild).before(btn);
const pop = document.createElement('section');
pop.id = 'inbox';
pop.innerHTML = '<header></header><div class="list"></div>';
document.body.append(pop);

let tab = 'requests', items = [], sig = '', itemSeen = null, answered = [], doneOpen = false;
const menus = () => office().menus || {}, answers = () => office().answers || {}; // both from main.js
const hhmm = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); };
let drafts = [], people = {}, draftSeen = null, draftsOn = true, readOnly = false;
const prs = () => { const s = office().state && office().state(); return (s && s.prs) || []; };
const agentOf = (name) => (office().agents ? office().agents() : []).find((x) => x.herdrName === name);
const hasPrs = () => { const s = office().state && office().state(); return !!(s && Array.isArray(s.prs)); };

// Someone on this floor stopped on a question the page cannot read (a long list, a plan to approve, an app it does not
// know): no buttons for it, but it is waiting for you all the same, so it is listed with the way to their screen.
const stuck = () => (office().agents ? office().agents() : []).filter((a) => a.status === 'blocked' && a.statusSince && Date.now() - a.statusSince > 15000
  && !items.some((x) => x.menu && x.from === a.herdrName));
const stuckSig = () => stuck().map((a) => a.herdrName).join(',');
const show = (on, which) => { if (which) tab = which; pop.classList.toggle('show', on); btn.classList.toggle('on', on); render(true); if (on && tab === 'prs') refreshPrs(); };
function render(force) {
  const reqs = items.filter((x) => x.kind === 'request').length, notes = items.length - reqs, open = drafts.length;
  const list = prs(), teamPrs = list.filter((x) => x.owner), approved = teamPrs.filter((x) => x.state === 'approved').length;
  const held = stuck(), waiting = items.length + held.length + open; // messages count too: a note left for the person is also waiting to be read
  btn.querySelector('b').textContent = waiting || '';
  btn.classList.toggle('has', waiting > 0);
  if (!pop.classList.contains('show')) return;
  const typing = pop.contains(document.activeElement) && document.activeElement.tagName === 'INPUT';
  if (typing && !force) return;
  const tabs = [['requests', 'Requests', items.length + held.length, reqs || held.length ? 'hot' : ''], ['drafts', 'Drafts', open, open ? 'hot' : '']];
  if (hasPrs()) tabs.push(['prs', 'Pull requests', approved ? `${approved} approved` : teamPrs.length, approved ? 'ok' : '']);
  pop.querySelector('header').innerHTML = tabs.map(([id, name, n, cls]) => `<button type="button" class="tab ${tab === id ? 'on' : ''}" data-tab="${id}">${name}${n ? `<b class="${cls}">${n}</b>` : ''}</button>`).join('') + '<button type="button" class="x" data-close title="Close (Esc)">✕</button>';
  const body = pop.querySelector('.list');
  if (tab === 'requests') {
    const menuBody = menus().body || ((x) => ((x.context || []).length ? `<pre class="menuctx">${esc(x.context.slice(0, 6).join('\n'))}</pre>` : ''));
    const done = answered.length ? `<div class="grp fold" data-fold>${doneOpen ? '▾' : '▸'} Respondidas hoy · ${answered.length}</div>${doneOpen ? answered.map((x) => `
      <div class="done" style="--c:${esc(x.color)}"><div class="h"><b>${esc(x.name)}</b><i>${x.menu ? 'terminal' : x.kind === 'note' ? 'message' : 'request'}${x.answeredVia ? ` · ${esc(x.answeredVia)}` : ''}</i><time>${esc(hhmm(x.answeredAt))}</time></div>
        <div class="t">${esc(x.title || '')}</div>${x.answer ? `<div class="a">✓ ${esc(x.answer)}</div>` : x.status === 'read' ? '<div class="a">✓ read</div>' : ''}</div>`).join('') : ''}` : '';
    body.innerHTML = (items.length + held.length ? items.map((x) => `
      <div class="it ${x.kind === 'request' ? 'request' : 'note'}${x.menu ? ' tmenu' : ''}" data-id="${esc(x.id)}" data-from="${esc(x.from)}"${x.menu ? ` data-menu-id="${esc(x.menuId)}" data-terminal-id="${esc(x.terminalId)}"` : ''} style="--c:${esc(x.color)}">
        <div class="h"><button type="button" class="who" data-who="${esc(x.from)}" title="Go to their desk">${esc(x.name)}</button><i>${x.menu ? `esperando en el terminal${x.floor ? ` · ${esc(x.floor)}` : ''}` : x.kind === 'request' ? 'needs your answer' : 'message'}</i>${x.menu && menus().isNew && menus().isNew(x.menuId) ? '<i class="mnew">pregunta nueva</i>' : ''}<time>${esc(ago(x.created))}</time></div>
        <div class="t">${x.menu ? esc(x.title || '') : ((window.office || {}).rich || esc)(x.title || '')}</div>${x.menu ? menuBody(x) : x.body ? `<div class="b">${((window.office || {}).md || (window.office || {}).rich || esc)(x.body)}</div>` : ''}
        ${answers().acts ? answers().acts(x) : ''}
      </div>`).join('') + held.map((a) => `
      <div class="it request tmenu" data-id="stuck:${esc(a.herdrName)}" data-from="${esc(a.herdrName)}" style="--c:${esc(a.color || '#888')}">
        <div class="h"><button type="button" class="who" data-who="${esc(a.herdrName)}" title="Go to their desk">${esc(a.name.split(' ')[0])}</button><i>esperando en el terminal</i><time>${esc(ago(a.statusSince))}</time></div>
        <div class="t">${esc(a.statusMsg || a.nowDoing || 'Espera una respuesta en su terminal')}</div>
        <div class="mhint">No se puede contestar desde aquí: míralo en Live screen.</div>
        <div class="acts"><button type="button" class="pri" data-live="${esc(a.herdrName)}">Live screen ›</button></div>
      </div>`).join('') : `<div class="empty">No questions or messages are waiting for you.${notes ? '' : '<br>When someone on the team needs an answer, it shows up here.'}</div>`) + done;
  } else if (tab === 'drafts') {
    body.innerHTML = open ? drafts.map((x) => {
      const p = people[x.from] || {}, app = APP[x.channel] || x.channel || 'the app';
      if (x.channel === 'calendar') { // an event to create or an invitation to answer: he decides in the full view
        const rsvp = x.kind === 'rsvp', n = (x.guests || []).length, d = new Date((x.start || '').length === 10 ? x.start + 'T00:00' : x.start);
        const when = isNaN(d) ? '' : d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) + ((x.start || '').length === 10 ? ', all day' : ` · ${x.start.slice(11, 16)} to ${(x.end || '').slice(11, 16)}`);
        return `<div class="it draft" style="--c:${esc(p.color || '#2dd4bf')}">
        <div class="h"><button type="button" class="who" data-who="${esc(x.from)}" title="Go to their desk">${esc((p.name || x.from).split(' ')[0])}</button><i>${rsvp ? 'invitation to answer' : 'event to create'}</i><time>${esc(ago(x.updated || x.created))}</time></div>
        <div class="t">${esc(x.title || 'Event')}</div>
        <div class="m">${esc(when)}${rsvp ? ` · from ${esc(x.organizer || 'the organiser')} · proposed answer: ${esc({ accepted: 'accept', declined: 'decline', tentative: 'maybe' }[x.response] || '')}` : n ? ` · invites ${n}: ${esc(x.guests.map((g) => g.split('@')[0]).join(', '))}` : ' · no guests'}${x.meet && !rsvp ? ' · with Meet' : ''}</div>
        ${x.why ? `<div class="b">${esc(x.why)}</div>` : ''}
        <div class="acts">${readOnly ? '' : `<button type="button" class="pri" data-full="${esc(x.id)}">${rsvp ? 'Review and answer' : 'Review and create'}</button>`}${x.link ? `<a href="${esc(x.link)}" target="_blank" rel="noopener">Open in Calendar</a>` : ''}</div>
      </div>`;
      }
      return `<div class="it draft" style="--c:${esc(p.color || '#2dd4bf')}">
        <div class="h"><button type="button" class="who" data-who="${esc(x.from)}" title="Go to their desk">${esc((p.name || x.from).split(' ')[0])}</button><i>${esc(app)}</i><time>${esc(ago(x.updated || x.created))}</time></div>
        <div class="t">${esc(x.subject || x.to || 'Draft')}</div>
        <div class="m">To ${esc(x.to || x.chat || x.phone || '—')}${x.why ? ` · ${esc(x.why)}` : ''}</div>
        <div class="b">${esc(x.body || '')}</div>
        <div class="acts">${readOnly ? '' : `<button type="button" class="pri" data-full="${esc(x.id)}">${(x.channel === 'gmail' && x.draftId) || x.channel === 'slack' ? 'Review, edit or send' : 'Review or edit'}</button>`}${x.link ? `<a href="${esc(x.link)}" target="_blank" rel="noopener">Open in ${esc(app)}</a>` : ''}</div>
      </div>`;
    }).join('') + (readOnly ? '<div class="grp">To edit a draft or ask its author about it, open the Business office.</div>' : '')
      : `<div class="empty">No drafts are waiting for you.<br>When the business team writes a message in your name, it shows up here to check before it goes out.${readOnly ? '' : '<div class="acts" style="justify-content:center"><button type="button" data-full>See sent and older drafts</button></div>'}</div>`;
  } else {
    const st = office().state ? office().state() || {} : {};
    const merged = st.prsMerged || [], projects = [...new Set([...list, ...merged].flatMap((x) => x.projects || []))];
    if (prF.proj !== 'all' && !projects.includes(prF.proj)) prF.proj = 'all';
    const inProj = (x) => prF.proj === 'all' || (x.projects || []).includes(prF.proj);
    const inState = (x) => prF.state === 'any' || (prF.state === 'failing' ? ['failing', 'changes'].includes(x.state) : x.state === prF.state);
    const open = list.filter((x) => (prF.who === 'all' || (prF.who === 'me' ? x.mine : x.owner)) && inProj(x) && inState(x));
    const done = prF.state === 'any' && prF.who !== 'me' ? merged.filter((x) => (prF.who === 'all' || x.team) && inProj(x)) : [];
    const chip = (g, id, label) => `<button type="button" class="pf ${prF[g] === id ? 'on' : ''}" data-pf="${g}:${esc(id)}">${esc(label)}</button>`;
    const row = (x) => { const a = agentOf(x.owner); return `<a class="prow" href="${esc(x.url)}" target="_blank" rel="noopener"><b>${esc(x.repo)} #${x.number}</b><em>${a ? esc(a.name.split(' ')[0]) : x.mergedAt ? '' : 'nobody on the team'}${x.ticket ? `${a || !x.mergedAt ? ' · ' : ''}${esc(x.ticket)}` : ''}</em><i class="st ${x.mergedAt ? 'merged' : x.state}">${x.mergedAt ? `Merged ${esc(ago(x.mergedAt))}` : PR_TEXT[x.state] || x.state}</i><span>${esc(x.title)}</span></a>`; };
    const sorted = (l) => [...l].sort((a, b) => PR_ORDER.indexOf(a.state) - PR_ORDER.indexOf(b.state));
    body.innerHTML = `<div class="pfs">${chip('who', 'team', 'Team')}${chip('who', 'me', 'I review')}${chip('who', 'all', 'All')}<i></i>${chip('state', 'any', 'Any state')}${chip('state', 'review', 'To review')}${chip('state', 'approved', 'Approved')}${chip('state', 'failing', 'Failing')}${chip('state', 'draft', 'Draft')}
      ${projects.length > 1 ? `<i></i>${chip('proj', 'all', 'All projects')}${projects.map((p) => chip('proj', p, p)).join('')}` : ''}
      <span class="upd">${prBusy ? 'Reading GitHub…' : st.prsAt ? `Updated ${esc(ago(st.prsAt))}` : ''} <button type="button" class="pf" data-prrefresh title="Read GitHub now">↻</button></span></div>`
      + (st.prsError ? `<div class="grp" style="color:#f87171">${esc(st.prsError)}</div>` : '')
      + (open.length ? `<div class="grp">Open · ${open.length}</div>${sorted(open).map(row).join('')}` : '<div class="empty">No open pull requests match.</div>')
      + (done.length ? `<div class="grp">Merged today · ${done.length}</div>${done.map(row).join('')}` : '');
  }
}
let prF = { who: 'team', state: 'any', proj: 'all' }, prBusy = false, prAsked = 0;
try { prF = { ...prF, ...JSON.parse(localStorage.getItem('office.prf') || '{}') }; } catch {}
async function refreshPrs(force) { // read GitHub now: when the tab opens, and from the ↻ button
  if (prBusy || (!force && Date.now() - prAsked < 20000)) return;
  prBusy = true; prAsked = Date.now(); render();
  try { await api('/api/prs/refresh', {}); } catch (err) { toast(esc(err.message), 'err', 6000); }
  prBusy = false; setTimeout(render, 1200);
}

// ---------------------------------------------------------------- requests
// main.js reads /api/requests every 3 s and hands each answer here ("office-requests"): one reader for the page.
addEventListener('office-requests', (e) => take(e.detail));
const poll = () => (office().refreshAsks ? office().refreshAsks() : null);
function take(d) {
  const hidden = menus().hidden || (() => false);
  const next = (d.items || []).filter((x) => !(x.menu && hidden(x.menuId))), s = JSON.stringify([next, d.answered || []]);
  if (s === sig) return;
  sig = s; items = next; answered = d.answered || [];
  if (itemSeen) for (const x of next) { // say so when something new arrives, question or message
    if (itemSeen.has(x.notifyId || x.id) || x.kind === 'request') continue; // questions are already announced by the main page
    toast(`<i class="dot" style="background:${esc(x.color || '#fbbf24')}"></i><b>${esc(x.name || x.from)}</b> ${x.kind === 'request' ? 'needs your answer' : 'left you a message'}: ${esc(String(x.title || '').slice(0, 90))}<button type="button" class="go" data-go="requests">Open</button>`, x.kind === 'request' ? 'err' : '', 14000);
    if (office().chime) office().chime(x.kind === 'request' ? [880, 660] : [660, 784]);
  }
  itemSeen = new Set(next.map((x) => x.notifyId || x.id));
  render();
}
btn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (pop.classList.contains('show')) return show(false);
  show(true, items.length ? 'requests' : drafts.length ? 'drafts' : tab); // open on whatever is waiting
});
pop.addEventListener('click', async (e) => {
  if (e.target.closest('[data-close]')) return show(false);
  const t = e.target.closest('[data-tab]');
  if (t) { tab = t.dataset.tab; if (tab === 'prs') refreshPrs(); return render(true); }
  const pf = e.target.closest('[data-pf]');
  if (pf) { const [g, id] = pf.dataset.pf.split(/:(.*)/); prF[g] = id; try { localStorage.setItem('office.prf', JSON.stringify(prF)); } catch {} return render(true); }
  if (e.target.closest('[data-prrefresh]')) return refreshPrs(true);
  if (e.target.closest('[data-fold]')) { doneOpen = !doneOpen; return render(true); }
  const full = e.target.closest('[data-full]');
  if (full) { show(false); const id = Number(full.dataset.full); if (id && window.__openDraft) window.__openDraft(id); else { const b = $('#btn-drafts'); if (b) b.click(); } return; }
  const who = e.target.closest('[data-who]');
  if (who) { const a = agentOf(who.dataset.who); if (a && office().select) { show(false); office().select(a.slug); } return; }
  const card = e.target.closest('.it');
  if (!card || !card.dataset.id || !answers().click) return;
  try { // the same answering as the person panel (main.js); a Live screen or a chat opening over this list closes it
    if (await answers().click(e, card, items, () => show(false))) { if (document.activeElement) document.activeElement.blur(); sig = ''; poll(); }
  } catch (err) { answers().failed(err, card); }
});
pop.addEventListener('keydown', (e) => {
  e.stopPropagation();
  if (e.key === 'Escape') show(false);
  if (answers().key) answers().key(e);
});
addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'r' || e.key === 'R') { e.preventDefault(); pop.classList.contains('show') ? show(false) : show(true); }
  else if (e.key === 'Escape' && pop.classList.contains('show')) show(false);
});
addEventListener('pointerdown', (e) => { if (pop.classList.contains('show') && !e.target.closest('#inbox, #btn-reqs, .toast')) show(false); });
document.addEventListener('click', (e) => { const go = e.target.closest('.toast .go:not([data-live])'); if (go) show(true, go.dataset.go === 'drafts' ? 'drafts' : 'requests'); });
setInterval(() => { if (pop.classList.contains('show') && tab === 'prs') render(); }, 5000);
let lastStuck = ''; setInterval(() => { const s = stuckSig(); if (s !== lastStuck) { lastStuck = s; render(); } }, 3000);

// ---------------------------------------------------------------- drafts
async function pollDrafts() {
  if (!draftsOn) return;
  let d;
  try { d = await api('/api/drafts'); } catch (e) { if (/404|not found/i.test(e.message)) draftsOn = false; return; }
  people = d.people || {}; readOnly = !!d.readOnly;
  const open = (d.drafts || []).filter((x) => x.status === 'open'), by = {};
  for (const x of open) by[x.from] = (by[x.from] || 0) + 1;
  const changed = JSON.stringify(open) !== JSON.stringify(drafts);
  drafts = open;
  if (JSON.stringify(by) !== JSON.stringify(window.__officeDrafts || {})) { window.__officeDrafts = by; if (office().applyAsks) office().applyAsks(); }
  if (draftSeen) for (const x of open) {
    if (draftSeen.has(x.id)) continue;
    toast(`<i class="dot" style="background:#2dd4bf"></i><b>${esc(((people[x.from] || {}).name || x.from).split(' ')[0])}</b> has a draft for you to check<button type="button" class="go" data-go="drafts">Open</button>`, '', 12000);
    if (office().chime) office().chime([784, 988]);
  }
  draftSeen = new Set(open.map((x) => x.id));
  if (changed) render();
}
pollDrafts(); setInterval(pollDrafts, 4000);
