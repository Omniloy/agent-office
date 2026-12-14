// The new-floor wizard: "+ New floor" in the building view (floors.js) opens it, on a computer and on the phone.
//   questions  the repo's setup/new-floor-questions.json, through GET /api/floors/questions: the same questions, in the
//              same order, that Zeus asks in his chat and setup/install.py --new-floor asks in the terminal
//   suggest    after the purpose: the builder's rule-based suggestion at once (kind, roles, name, colour, layout);
//              after the vibe: Claude Code's suggestion as a job (names, roles, how the floor works), used when it
//              arrives and the team was not edited yet, offered with a button otherwise. On a jobs floor the people
//              step has "Agents that stay" (the question's `standing` field; 1, the lead alone, unless raised): the
//              rule-based suggestion for that many, the lead first, each one more a paid session that is always there
//   props      the last question: props for the 3D room from the purpose and the vibe, POST /api/floors/props (the
//              built-in library's at once, Claude Code's as a job that replaces them when it arrives), drawn in a small
//              3D preview (props.js, the same code that draws them in the room; a list when 3D is off), with
//              Regenerate and "No props". The chosen recipe is part of the spec, so the preview's confirm covers it
//   preview    POST /api/floors/plan: the builder's own preview, REFUSED lines and all; Create is there only when it
//              would build, and it sends back the confirm token the preview gave for this exact spec
//   create     POST /api/floors/create, a job polled until it ends. The build restarts the floors (this one too): the
//              job id is kept in sessionStorage, so a reloaded page picks the wizard up where it was
// The same file runs in both office apps.
if (!new URLSearchParams(location.search).has('embed')) start();

function start() {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const office = () => window.office || {};
  const api = (p, b) => office().api(p, b);
  const word = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, ''); // the builder's ascii_word
  const RT = { claude: 'Claude Code', codex: 'Codex' };

  const css = document.createElement('style');
  css.textContent = `
#newfloor { position: fixed; inset: 0; z-index: 31; display: none; background: rgba(5, 7, 14, .6); -webkit-backdrop-filter: blur(4px); backdrop-filter: blur(4px); font-family: var(--sans, system-ui, sans-serif); color: var(--text, #e8eaf2); }
#newfloor.on { display: flex; align-items: center; justify-content: center; }
#newfloor .pp { width: min(720px, 100vw); height: min(88vh, 860px); display: flex; flex-direction: column; background: var(--panel, #141824); border: 1px solid var(--line, rgba(255,255,255,.1)); border-radius: 16px; overflow: hidden; box-shadow: 0 20px 60px rgba(0, 0, 0, .5); }
html.phone #newfloor .pp { width: 100vw; height: 100dvh; border-radius: 0; border: 0; padding-top: env(safe-area-inset-top, 0px); }
#newfloor header { flex: none; display: flex; align-items: center; gap: 6px; padding: 8px 8px 8px 6px; border-bottom: 1px solid var(--line, rgba(255,255,255,.1)); }
#newfloor header h2 { flex: 1; margin: 0; font-size: 16px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#newfloor header h2 small { font-weight: 400; opacity: .6; margin-left: 8px; font-size: 13px; }
#newfloor header button { width: 44px; height: 44px; border: 0; border-radius: 12px; background: transparent; color: inherit; font-size: 20px; cursor: pointer; }
#newfloor header button:hover { background: rgba(255, 255, 255, .08); }
#newfloor header .back[hidden] { display: block; visibility: hidden; }
#newfloor .bar { flex: none; height: 3px; background: rgba(255, 255, 255, .06); }
#newfloor .bar i { display: block; height: 100%; background: var(--accent, #7c9cff); transition: width .25s ease; }
#newfloor .body { flex: 1; overflow-y: auto; -webkit-overflow-scrolling: touch; overscroll-behavior: contain; padding: 14px 18px 22px; display: flex; flex-direction: column; gap: 14px; user-select: text; -webkit-user-select: text; }
#newfloor h3 { margin: 4px 0 0; font-size: 19px; font-weight: 600; outline: none; }
#newfloor .help { margin: 0; font-size: 13.5px; line-height: 1.5; color: var(--muted, #98a2b8); }
#newfloor label { display: flex; flex-direction: column; gap: 6px; font-size: 12.5px; color: var(--muted, #98a2b8); }
#newfloor input[type=text], #newfloor select, #newfloor textarea { width: 100%; box-sizing: border-box; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--line, rgba(255,255,255,.14)); background: rgba(255, 255, 255, .05); color: var(--text, #e8eaf2); font: 16px/1.45 var(--sans, system-ui, sans-serif); }
#newfloor textarea { resize: vertical; min-height: 92px; }
#newfloor input:focus-visible, #newfloor select:focus-visible, #newfloor textarea:focus-visible, #newfloor button:focus-visible, #newfloor a:focus-visible, #newfloor summary:focus-visible { outline: 2px solid var(--accent, #7c9cff); outline-offset: 1px; }
#newfloor fieldset { margin: 0; padding: 0; border: 0; display: flex; flex-direction: column; gap: 8px; }
#newfloor legend { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
#newfloor .opt { display: grid; grid-template-columns: 22px 1fr; gap: 2px 10px; align-items: center; min-height: 48px; padding: 9px 12px; border-radius: 12px; border: 1px solid var(--line, rgba(255,255,255,.1)); background: rgba(255, 255, 255, .03); color: var(--text, #e8eaf2); font-size: 15px; cursor: pointer; }
#newfloor .opt:has(input:checked) { border-color: var(--accent, #7c9cff); background: rgba(124, 156, 255, .1); }
#newfloor .opt input { margin: 0; width: 18px; height: 18px; accent-color: var(--accent, #7c9cff); }
#newfloor .opt small { grid-column: 2; font-size: 12.5px; color: var(--muted, #98a2b8); }
#newfloor .opt.dis { opacity: .5; cursor: default; }
#newfloor .person { display: grid; grid-template-columns: 1fr 1fr auto; gap: 8px; align-items: end; padding: 10px; border-radius: 12px; border: 1px solid var(--line, rgba(255,255,255,.1)); background: rgba(255, 255, 255, .03); }
#newfloor .person .rt { grid-column: 1 / 3; }
#newfloor .person .rm { grid-column: 3; grid-row: 1 / 3; align-self: center; }
#newfloor .small, #newfloor .person .rm { min-height: 40px; padding: 0 12px; border-radius: 10px; border: 1px solid var(--line, rgba(255,255,255,.16)); background: transparent; color: inherit; font: 500 13.5px var(--sans, system-ui, sans-serif); cursor: pointer; }
#newfloor .note { padding: 10px 12px; border-radius: 10px; background: rgba(255, 255, 255, .05); font-size: 13px; line-height: 1.45; color: var(--muted, #98a2b8); }
#newfloor .note b { color: var(--text, #e8eaf2); }
#newfloor .note.ai { border-left: 3px solid #a78bfa; }
#newfloor .note .small { margin-top: 8px; }
#newfloor ul.links { margin: 0; padding-left: 18px; font-size: 13.5px; line-height: 1.7; }
#newfloor a { color: var(--accent, #8ea2ff); }
#newfloor details { font-size: 13px; color: var(--muted, #98a2b8); }
#newfloor summary { cursor: pointer; min-height: 32px; line-height: 32px; color: var(--text, #e8eaf2); }
#newfloor pre { margin: 0; padding: 12px; border-radius: 10px; background: rgba(0, 0, 0, .3); color: var(--text, #e8eaf2); font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; white-space: pre-wrap; word-break: break-word; }
#newfloor pre .bad { color: #fca5a5; } #newfloor pre .warn { color: #fcd34d; }
#newfloor .swatches { display: flex; flex-wrap: wrap; gap: 10px; }
#newfloor .sw { position: relative; width: 44px; height: 44px; border-radius: 50%; cursor: pointer; border: 2px solid transparent; }
#newfloor .sw input { position: absolute; inset: 0; opacity: 0; margin: 0; cursor: pointer; }
#newfloor .sw:has(input:checked) { border-color: #fff; box-shadow: 0 0 0 3px rgba(255, 255, 255, .25); }
#newfloor .sw:has(input:focus-visible) { outline: 2px solid var(--accent, #7c9cff); outline-offset: 2px; }
#newfloor input[type=color] { width: 64px; height: 44px; padding: 2px; border-radius: 10px; border: 1px solid var(--line, rgba(255,255,255,.14)); background: transparent; }
#newfloor footer { flex: none; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 10px 14px calc(10px + env(safe-area-inset-bottom, 0px)); border-top: 1px solid var(--line, rgba(255,255,255,.1)); }
#newfloor footer button { min-height: 44px; padding: 0 18px; border-radius: 11px; border: 1px solid var(--line, rgba(255,255,255,.16)); background: transparent; color: inherit; font: 500 14px var(--sans, system-ui, sans-serif); cursor: pointer; }
#newfloor footer button.pri { margin-left: auto; background: var(--accent, #6c7cff); border-color: transparent; color: var(--on-accent, #fff); font-weight: 600; }
#newfloor footer button:disabled { opacity: .5; cursor: default; }
#newfloor footer .msg { flex: 1 1 100%; font-size: 13px; color: var(--muted, #aab3c9); }
#newfloor footer .msg:empty { display: none; }
#newfloor footer .msg.err { color: #fca5a5; }
@media (max-width: 520px) { #newfloor .person { grid-template-columns: 1fr auto; } #newfloor .person .rt { grid-column: 1; } #newfloor .person .rm { grid-column: 2; grid-row: 1 / 4; } }
#newfloor .pv3d { position: relative; height: 240px; border-radius: 12px; overflow: hidden; background: radial-gradient(ellipse at 50% 30%, #2a3147, #141824); touch-action: none; cursor: grab; }
html.phone #newfloor .pv3d { height: 200px; }
#newfloor .pv3d canvas { display: block; width: 100%; height: 100%; }
#newfloor .pv3d[hidden] { display: none; }
#newfloor ul.plist { margin: 0; padding-left: 18px; font-size: 13.5px; line-height: 1.6; color: var(--text, #e8eaf2); }
#newfloor ul.plist small { color: var(--muted, #98a2b8); }
#newfloor .prow { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
#newfloor .prow label { flex-direction: row; align-items: center; gap: 8px; font-size: 14px; color: var(--text, #e8eaf2); min-height: 40px; }
body.embed #newfloor { display: none !important; }`;
  document.head.append(css);

  const el = document.createElement('div');
  el.id = 'newfloor'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-labelledby', 'nf-title');
  el.innerHTML = '<div class="pp"><header><button type="button" class="back" aria-label="Back">‹</button><h2 id="nf-title">New floor</h2><button type="button" class="x" aria-label="Close">✕</button></header><div class="bar" aria-hidden="true"><i></i></div><div class="body"></div><footer><div class="msg" role="status" aria-live="polite"></div></footer></div>';
  document.body.append(el);
  const body = $('.body', el), foot = $('footer', el), title = $('h2', el), backBtn = $('.back', el), bar = $('.bar i', el);

  // ---------------------------------------------------------------- state
  let Q = null, step = 0, spec = {}, sug = null, touched = {}, ai = { job: '', state: '', spec: null, why: '', for: '' }, pv = null, job = null, busy = false, opener = null;
  // How many agents stay, on the people step of a jobs floor (the question's `standing` field): 1 is the lead alone. It is what the suggestion is asked
  // for; the people on the screen are what the builder gets (the number is never sent with the spec).
  let standing = 1;
  const steps = () => [...Q.questions.map((q) => q.id), 'preview', 'build'];
  const qOf = (id) => Q.questions.find((q) => q.id === id);
  const say = (t, err) => { const m = $('.msg', foot); m.textContent = t || ''; m.classList.toggle('err', !!err); };
  const KEEP = 'office.newFloorJob';
  // the props step: what was asked for (purpose, vibe, kind, colour), the draw, the recipe shown, Claude Code's job
  let pr = { key: '', seed: 0, recipe: null, source: '', why: '', state: '', job: '', none: false };

  async function open() {
    opener = document.activeElement;
    el.classList.add('on'); say('');
    let kept = null; try { kept = JSON.parse(sessionStorage.getItem(KEEP) || 'null'); } catch { /* nothing kept */ }
    if (!Q) {
      body.innerHTML = '<p class="help">Reading the questions…</p>'; foot.querySelectorAll('button').forEach((b) => b.remove());
      try { Q = await api('/api/floors/questions'); } catch (e) {
        if (!job && !(kept && kept.id)) { body.innerHTML = `<p class="help">The wizard is not available here: ${esc(e.message)}</p>`; return; }
        Q = { questions: [], runtimes: [], after: {} }; // a build to follow needs no questions (they are asked for again next time)
      }
    }
    if (job) { step = steps().indexOf('build'); render(); return; } // a build under way (its poll is running)
    if (kept && kept.id) { job = kept; step = steps().indexOf('build'); render(); poll(); return; }
    if (!Object.keys(spec).length) reset();
    render();
  }
  function reset() {
    step = 0; sug = null; touched = {}; pv = null; job = null; ai = { job: '', state: '', spec: null, why: '', for: '' }; standing = 1;
    spec = { purpose: '', name: '', vibe: '', kind: '', people: [], layout: '', mstack: true, cards: { localBoard: { prefix: '' } }, color: '', focus: '', props: null };
    pr = { key: '', seed: 0, recipe: null, source: '', why: '', state: '', job: '', none: false };
    for (const q of Q.questions) if ('default' in q) spec[q.field] = q.default;
  }
  function close() {
    if (busy) return;
    el.classList.remove('on');
    if (job && job.state !== 'running') { try { sessionStorage.removeItem(KEEP); } catch {} job = null; spec = {}; }
    if (Q && !Q.questions.length) Q = null;
    if (opener && opener.focus) try { opener.focus(); } catch { /* gone */ }
  }

  // ---------------------------------------------------------------- the spec the builder gets
  function built() {
    const s = { ...spec }, fid = sug && spec.name === sug.name ? sug.id : word(String(spec.name).split(' ')[0]).slice(0, 16);
    if (fid) s.id = fid;
    s.people = spec.people.filter((p) => p.name.trim() || p.role.trim()).map((p) => {
      const h = word(p.name.trim().split(/\s+/)[0]).slice(0, 16);
      return { name: p.name.trim(), role: p.role.trim(), runtime: p.runtime, herdrName: h, slug: `${h}-${fid}`.slice(0, 41), ...(p.mstackRole && p.role.trim() === p.suggestedRole ? { mstackRole: p.mstackRole } : {}) };
    });
    if (!s.focus) delete s.focus;
    if (spec.props && spec.props.props && spec.props.props.length) s.props = { version: 1, palette: spec.props.palette, props: spec.props.props }; // notes like _source stay out of the spec
    else delete s.props;
    return s;
  }
  const personOf = (p, i) => ({ name: /^Person \d+$/.test(p.name) ? '' : p.name, role: p.role, runtime: Q.runtimes.includes(p.runtime) ? p.runtime : Q.runtimes[0], mstackRole: p.mstackRole || '', suggestedRole: p.role, key: `${Date.now()}-${i}` });
  function take(s, from) { // a suggestion fills what the owner has not set himself
    if (!touched.name) spec.name = s.name;
    if (!touched.kind && from !== 'ai') spec.kind = s.kind;
    if (!touched.people) { spec.people = s.people.map(personOf); if (from === 'ai') spec.focus = s.focus || ''; }
    if (!touched.layout) spec.layout = s.layout || spec.layout;
    if (!touched.color) spec.color = s.color;
    if (!touched.cards && s.cards && s.cards.localBoard) spec.cards = { localBoard: { prefix: s.cards.localBoard.prefix } };
    if (from !== 'ai') sug = s; else sug = { ...(sug || {}), name: s.name, id: s.id };
  }
  const standQ = () => { const q = qOf('people'); return spec.mode === 'jobs' && q && q.standing ? q.standing : null; }; // the people question's `standing` field: a jobs floor only
  const standN = () => (standQ() && standing > 1 ? standing : undefined); // what a suggestion is asked for; the lead alone needs no saying
  async function suggestRules(kind) {
    const r = await api('/api/floors/suggest', { purpose: spec.purpose, vibe: spec.vibe, kind: kind || undefined, mode: spec.mode || undefined, shape: spec.shape || undefined, standing: standN() });
    take(r.spec, 'rules');
  }
  // More agents that stay than the lead, or fewer: the builder's suggestion for that many (the rules, at once: no
  // Claude Code run), put next to what is on the screen. A name or a role the owner typed stays; a role that is still
  // the suggested one follows the new suggestion (the lead alone is "Lead", the lead of three a coordinator).
  async function setStanding(n) {
    const st = standQ(); if (!st || busy) return;
    read(qOf('people'));
    n = Math.max(st.min || 1, Math.min(st.max || 6, Math.round(Number(n)) || 1));
    busy = true; say('Suggesting who stays…');
    try {
      const r = await api('/api/floors/suggest', { purpose: spec.purpose, vibe: spec.vibe, kind: spec.kind || undefined, mode: spec.mode, shape: spec.shape || undefined, standing: n });
      const first = (p) => p.name.trim().split(/\s+/)[0].toLowerCase(), had = new Set(spec.people.slice(0, n).map(first).filter(Boolean));
      spec.people = r.spec.people.map(personOf).slice(0, n).map((g, i) => {
        const p = spec.people[i];
        if (!p) return had.has(first(g)) ? { ...g, name: '' } : g; // someone on the screen has that first name already: the owner types another
        const role = !p.role.trim() || p.role.trim() === p.suggestedRole ? { role: g.role, suggestedRole: g.role, mstackRole: g.mstackRole } : {};
        return { ...p, ...role, name: p.name.trim() ? p.name : g.name };
      });
      standing = n; busy = false; render();
      const sel = $('[name=standing]', body); if (sel) sel.focus(); // the screen was drawn again: back to where the owner was
    } catch (e) { busy = false; render(); say(e.message || 'That did not work.', true); }
  }
  async function suggestAI() { // Claude Code's suggestion, in the background
    const key = `${spec.purpose}\n${spec.vibe}\n${spec.mode || ''}\n${spec.shape || ''}\n${standN() || 1}`;
    if (ai.for === key && ai.state) return;
    ai = { job: '', state: 'thinking', spec: null, why: '', for: key }; paintAI();
    try {
      const { job: id } = await api('/api/floors/suggest', { purpose: spec.purpose, vibe: spec.vibe, kind: spec.kind || undefined, mode: spec.mode || undefined, shape: spec.shape || undefined, standing: standN(), llm: true });
      ai.job = id;
      for (let n = 0; n < 60 && ai.job === id; n++) {
        await new Promise((r) => setTimeout(r, 1500));
        let j; try { j = await api(`/api/floors/job?id=${encodeURIComponent(id)}`); } catch { continue; }
        if (j.state === 'running') continue;
        if (ai.job !== id) return;
        const s = j.result;
        if (s && s._source === 'llm') { ai.state = 'ready'; ai.spec = s; if (!touched.people && spec.kind === s.kind && (spec.mode !== 'jobs' || s.people.length === spec.people.length)) { take(s, 'ai'); ai.state = 'used'; if (steps()[step] === 'people') render(); } }
        else { ai.state = 'none'; ai.why = (s && s._why) || 'no answer'; }
        paintAI(); return;
      }
      if (ai.job === id) { ai.state = 'none'; ai.why = 'it took too long'; paintAI(); }
    } catch (e) { ai.state = 'none'; ai.why = e.message; paintAI(); }
  }
  function aiNote() {
    if (!ai.state) return '';
    if (ai.state === 'thinking') return '<div class="note ai" data-ai>Claude is thinking of names and roles for this team… You can go on; it fills in the team if you have not changed it yet.</div>';
    if (ai.state === 'used') return '<div class="note ai" data-ai><b>Suggested by Claude</b> from the purpose: names, roles and how the floor works. Change anything.</div>';
    if (ai.state === 'ready') return '<div class="note ai" data-ai><b>Claude suggested a team.</b> You changed the team already, so it was not put in.<br><button type="button" class="small" data-useai>Use Claude\'s suggestion</button></div>';
    return `<div class="note" data-ai>The team below is the rule-based suggestion (Claude's was not available: ${esc(ai.why)}).</div>`;
  }
  function paintAI() { const n = $('[data-ai]', body); if (n) n.outerHTML = aiNote() || '<div data-ai hidden></div>'; }

  // ---------------------------------------------------------------- one screen per question
  const opts = (q, name, val, disabled = {}) => `<fieldset><legend>${esc(q.ask)}</legend>${q.options.map((o) => `<label class="opt${disabled[o.value] ? ' dis' : ''}"><input type="radio" name="${name}" value="${esc(o.value)}"${o.value === val ? ' checked' : ''}${disabled[o.value] ? ' disabled' : ''}><span>${esc(o.label)}</span><small>${esc(disabled[o.value] || o.help || '')}</small></label>`).join('')}</fieldset>`;
  function screen(q) {
    const head = `<h3 tabindex="-1">${esc(q.ask)}</h3><p class="help">${esc(q.help || '')}</p>`;
    const v = spec[q.field];
    if (q.type === 'text') return `${head}<label>${esc(q.ask)}<input type="text" name="${q.id}" value="${esc(v)}" maxlength="${q.max || 200}" autocomplete="off"></label>`;
    if (q.type === 'longtext') return `${head}<label>${esc(q.ask)}<textarea name="${q.id}" rows="4">${esc(v)}</textarea></label>`;
    if (q.type === 'choice') return head + opts(q, q.id, v) + (q.id === 'layout' ? `<p class="help">The team has ${spec.people.length} ${spec.people.length === 1 ? 'person' : 'people'}.</p>` : '');
    if (q.type === 'machine') { // this computer, or a machine Herdr is connected to (docs/machines.md); a machine it has lost is listed, not offered
      const ms = Q.machines || [], here = q.here || {}, lost = (m) => (m.state === 'connected' ? '' : `Herdr says it is ${String(m.state || 'not connected').replace(/_/g, ' ')}`);
      const options = [{ value: '', label: here.label || 'This computer', help: here.help || '' }, ...ms.map((m) => ({ value: m.name, label: m.name, help: 'a machine Herdr is connected to' }))];
      return head + opts({ ask: q.ask, options }, q.id, v || '', Object.fromEntries(ms.filter(lost).map((m) => [m.name, lost(m)])))
        + (ms.length ? '' : '<p class="help">Herdr is connected to no other machine yet (hc machine add).</p>');
    }
    if (q.type === 'bool') { // mstack: on by default, with her sources and our credit
      return `${head}${opts({ ask: q.ask, options: [{ value: 'on', label: 'Yes, run it with mstack', help: 'recommended' }, { value: 'off', label: 'No, without mstack', help: 'the evidence rule still holds; mstack can be added later' }] }, q.id, v === false ? 'off' : 'on')}
        <ul class="links">${(q.links || []).map((l) => `<li><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a></li>`).join('')}</ul>
        ${Q.creditText ? `<details><summary>Our credit page (${esc(q.credit)})</summary><pre>${esc(Q.creditText)}</pre></details>` : ''}`;
    }
    if (q.type === 'cards') {
      const jira = 'jira' in (v || {}), c = v || {};
      return `${head}${opts(q, 'cardsKind', jira ? 'jira' : 'localBoard', Q.jiraSite ? {} : { jira: 'Jira is not set up on this computer (setup/SETUP.md, step Jira)' })}
        <label data-lb${jira ? ' hidden' : ''}>Board prefix (2 to 6 capitals)<input type="text" name="prefix" value="${esc((c.localBoard || {}).prefix || '')}" maxlength="6" autocapitalize="characters" autocomplete="off"></label>
        <div data-jr${jira ? '' : ' hidden'}><label>Jira project key<input type="text" name="project" value="${esc((c.jira || {}).project || '')}" maxlength="10" autocapitalize="characters" autocomplete="off"></label><p class="help">On ${esc(Q.jiraSite || 'this computer\'s Jira site')}: for now the builder supports only the same Jira site as the Dev floor.</p></div>`;
    }
    if (q.type === 'color') {
      const all = [...new Set([...(q.options || []), ...(v ? [v] : [])])];
      return `${head}<fieldset><legend>${esc(q.ask)}</legend><div class="swatches">${all.map((c) => `<label class="sw" style="background:${esc(c)}" title="${esc(c)}"><input type="radio" name="color" value="${esc(c)}"${c === v ? ' checked' : ''} aria-label="${esc(c)}"></label>`).join('')}</div></fieldset><label>Or any colour<input type="color" name="colorpick" value="${esc(v || '#2563eb')}"></label>`;
    }
    if (q.type === 'people') {
      const st = standQ(), n = spec.people.length, nums = []; // a jobs floor: how many agents stay (what is on the screen, also when one was added by hand)
      if (st) { for (let k = st.min || 1; k <= (st.max || 6); k++) nums.push(k); if (!nums.includes(n)) nums.push(n); }
      const stand = st ? `<div class="prow"><label>${esc(st.label)}<select name="standing" style="width:auto">${nums.map((k) => `<option value="${k}"${k === n ? ' selected' : ''}${k > (st.max || 6) ? ' disabled' : ''}>${k}${k === 1 ? ' (the lead alone)' : ''}</option>`).join('')}</select></label></div>
        <p class="help" data-standhelp>${n > 1 ? `<b>${n} agents stay:</b> the lead and ${n - 1} more. ` : ''}${esc(st.help || '')}</p>` : '';
      return `${head}${stand}${aiNote() || '<div data-ai hidden></div>'}<div data-people>${spec.people.map((p, i) => `<div class="person" data-i="${i}">
          <label>Name<input type="text" name="pname" value="${esc(p.name)}" placeholder="First name and surname" autocomplete="off"></label>
          <label>Role<input type="text" name="prole" value="${esc(p.role)}" placeholder="e.g. Development" autocomplete="off"></label>
          <label class="rt">Runtime<select name="prt">${Q.runtimes.map((r) => `<option value="${esc(r)}"${r === p.runtime ? ' selected' : ''}>${esc(RT[r] || r)}</option>`).join('')}</select></label>
          <button type="button" class="rm" data-rm="${i}" aria-label="Remove ${esc(p.name || `person ${i + 1}`)}"${spec.people.length <= 1 ? ' disabled' : ''}>Remove</button></div>`).join('')}</div>
        ${spec.people.length < (q.max || 8) ? '<button type="button" class="small" data-addp>+ Add a person</button>' : ''}
        ${spec.focus ? `<label>How this floor works (goes into its protocol)<textarea name="focus" rows="5">${esc(spec.focus)}</textarea></label>` : ''}`;
    }
    if (q.type === 'props') {
      return `${head}<div class="note${pr.source === 'llm' ? ' ai' : ''}" data-pnote>${propsNote()}</div>
        <div class="pv3d" data-pv3d aria-hidden="true"${pr.none ? ' hidden' : ''}></div>
        <ul class="plist" data-plist${pr.none ? ' hidden' : ''}></ul>
        <div class="prow"><button type="button" class="small" data-regen${pr.state === 'thinking' && !pr.recipe ? ' disabled' : ''}>Regenerate</button>
          <label><input type="checkbox" name="noprops"${pr.none ? ' checked' : ''}> No props: the room as it is</label></div>`;
    }
    return head;
  }
  // ---------------------------------------------------------------- the props step
  const propsKey = () => `${spec.purpose}\n${spec.vibe}\n${spec.kind}\n${spec.color}`;
  function propsNote() {
    if (pr.none) return 'No props: the floor gets the room as every floor has it. Untick to get them back.';
    if (!pr.recipe) return pr.state === 'thinking' ? 'Making props from the purpose and the vibe…' : 'No props yet.';
    const n = pr.recipe.props.length;
    if (pr.source === 'llm') return `<b>Designed by Claude</b> from the purpose and the vibe: ${n} props. Drag to turn them; Regenerate for another set.`;
    if (pr.state === 'thinking') return `${n} props from the built-in library, for now: Claude is designing a set for this floor (up to two minutes) and it replaces these when it arrives. You can go on with these.`;
    return `${n} props from the built-in library${pr.why ? ` (Claude's were not available: ${esc(pr.why)})` : ''}. Drag to turn them; Regenerate for another set.`;
  }
  async function makeProps() { // the library's set at once, then Claude Code's as a job; the newest request wins
    const mine = { seed: pr.seed, key: propsKey() }, body = { purpose: spec.purpose, vibe: spec.vibe, kind: spec.kind, color: spec.color, seed: pr.seed };
    pr.key = mine.key; pr.state = 'thinking'; pr.why = ''; pr.job = ''; paintProps();
    const live = () => pr.key === mine.key && pr.seed === mine.seed;
    try { const r = await api('/api/floors/props', body); if (live()) { pr.recipe = r.props; pr.source = 'rules'; pr.why = r.props._why || ''; paintProps(); } } catch (e) { if (live()) { pr.state = ''; pr.why = e.message; paintProps(); } return; }
    let id = '';
    try { id = (await api('/api/floors/props', { ...body, llm: true })).job; } catch (e) { if (live()) { pr.state = ''; pr.why = e.message; paintProps(); } return; }
    if (!live()) return;
    pr.job = id;
    for (let n = 0; n < 100 && pr.job === id; n++) {
      await new Promise((r) => setTimeout(r, 1500));
      let j; try { j = await api(`/api/floors/job?id=${encodeURIComponent(id)}`); } catch { continue; }
      if (j.state === 'running') continue;
      if (pr.job !== id) return;
      const r = j.result; pr.state = ''; pr.job = '';
      if (r && r._source === 'llm') { pr.recipe = r; pr.source = 'llm'; } else pr.why = (r && r._why) || 'no answer';
      paintProps(); return;
    }
    if (pr.job === id) { pr.state = ''; pr.job = ''; pr.why = 'it took too long'; paintProps(); }
  }
  function paintProps() {
    if (steps()[step] !== 'props') return; // only the props screen changes the spec: a set arriving after it is not used
    spec.props = pr.none ? null : pr.recipe;
    const note = $('[data-pnote]', body); if (note) { note.innerHTML = propsNote(); note.classList.toggle('ai', pr.source === 'llm' && !pr.none); }
    const list = $('[data-plist]', body), host = $('[data-pv3d]', body), regen = $('[data-regen]', body);
    if (regen) regen.disabled = pr.none || (pr.state === 'thinking' && !pr.recipe);
    if (list) { list.hidden = pr.none || !pr.recipe; list.innerHTML = pr.recipe ? pr.recipe.props.map((p) => `<li>${esc(p.name)} <small>(${esc(p.hint)}${p.about ? `: ${esc(p.about)}` : ''})</small></li>`).join('') : ''; }
    if (host) { host.hidden = pr.none || !pr.recipe; if (!host.hidden) preview3d(host, pr.recipe); }
  }
  // The 3D preview: props.js's buildPreview on a little stage, drawn only when something changes (a new set, a drag).
  // No 3D in this browser: the box hides and the list says what they are.
  let P3 = null;
  const mixHex = (c, t) => { const n = parseInt(String(c || '#5b6ee1').slice(1), 16) || 0x5b6ee1; return [16, 8, 0].reduce((a, sh) => { const x = (n >> sh) & 255; return a * 256 + Math.round(x + (255 - x) * t); }, 0); };
  async function preview3d(host, recipe) {
    try {
      if (!P3) {
        const [THREE, { RoundedBoxGeometry }, { mergeGeometries }, props] = await Promise.all([import('three'), import('three/addons/geometries/RoundedBoxGeometry.js'), import('three/addons/utils/BufferGeometryUtils.js'), import('./props.js')]);
        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(32, 2, 0.1, 200);
        const sun = new THREE.DirectionalLight(0xffffff, 2.4); sun.position.set(5, 10, 7); sun.castShadow = true;
        Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 8, bottom: -8 }); sun.shadow.mapSize.set(1024, 1024);
        const ground = new THREE.Mesh(new THREE.CircleGeometry(12, 40), new THREE.MeshStandardMaterial({ color: 0xead7b4, roughness: 1 }));
        ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;
        scene.add(new THREE.HemisphereLight(0xffffff, 0x7a6a5a, 1.5), sun, ground);
        P3 = { THREE, kit: { RoundedBoxGeometry, mergeGeometries }, props, renderer, scene, camera, ground, group: null, width: 4, turn: 0, from: null };
        const el = renderer.domElement;
        el.addEventListener('pointerdown', (e) => { P3.from = e.clientX; el.setPointerCapture(e.pointerId); });
        el.addEventListener('pointermove', (e) => { if (P3.from == null) return; P3.turn += (e.clientX - P3.from) * 0.01; P3.from = e.clientX; draw3d(); });
        for (const ev of ['pointerup', 'pointercancel']) el.addEventListener(ev, () => { P3.from = null; });
      }
      if (host.firstChild !== P3.renderer.domElement) host.replaceChildren(P3.renderer.domElement);
      if (P3.recipe !== recipe) {
        if (P3.group) { P3.scene.remove(P3.group); P3.group.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } }); }
        const { group, width } = P3.props.buildPreview(P3.THREE, P3.kit, recipe);
        P3.group = group; P3.width = width; P3.recipe = recipe; P3.turn = 0; P3.scene.add(group);
      }
      P3.ground.material.color.setHex(mixHex(spec.color, 0.78));
      draw3d();
    } catch (e) { console.warn('props preview', e); host.hidden = true; }
  }
  function draw3d() {
    const host = P3 && P3.renderer.domElement.parentNode; if (!host || !host.clientWidth) return;
    const w = host.clientWidth, h = host.clientHeight, c = P3.camera;
    P3.renderer.setSize(w, h, false); c.aspect = w / h;
    const dist = Math.max(5, (P3.width * 0.62) / Math.tan((c.fov * Math.PI) / 360) / c.aspect + 1.5);
    c.position.set(0, dist * 0.55 + 1.2, dist); c.lookAt(0, 0.9, 0); c.updateProjectionMatrix();
    P3.group.rotation.y = P3.turn;
    P3.renderer.render(P3.scene, c);
  }
  function read(q) { // the screen's answers into the spec
    if (!q) return;
    const val = (n) => { const x = $(`[name=${n}]`, body); return x ? x.value : ''; };
    const radio = (n) => { const x = $(`[name=${n}]:checked`, body); return x ? x.value : ''; };
    if (q.type === 'text' || q.type === 'longtext') spec[q.field] = val(q.id).trim();
    else if (q.type === 'choice') spec[q.field] = radio(q.id) || spec[q.field];
    else if (q.type === 'bool') spec[q.field] = radio(q.id) !== 'off';
    else if (q.type === 'machine') spec.machine = radio(q.id); // '' is this computer
    else if (q.type === 'cards') spec.cards = radio('cardsKind') === 'jira' ? { jira: { site: Q.jiraSite, project: val('project').trim().toUpperCase() } } : { localBoard: { prefix: val('prefix').trim().toUpperCase() } };
    else if (q.type === 'color') spec.color = radio('color') || spec.color;
    else if (q.type === 'props') spec.props = pr.none ? null : pr.recipe;
    else if (q.type === 'people') {
      body.querySelectorAll('.person').forEach((row) => { const p = spec.people[Number(row.dataset.i)]; if (!p) return; p.name = $('[name=pname]', row).value; p.role = $('[name=prole]', row).value; p.runtime = $('[name=prt]', row).value; });
      if ($('[name=focus]', body)) spec.focus = val('focus').trim();
    }
  }
  function problem(q) { // what must be there before Next (the builder checks everything else in the preview)
    if (q.required && (q.type === 'text' || q.type === 'longtext') && !spec[q.field]) return 'This one needs an answer.';
    if (q.type === 'people') {
      const ps = spec.people.filter((p) => p.name.trim() || p.role.trim());
      if (!ps.length) return 'Add at least one person.';
      const one = spec.shape === 'computer'; // a computer has one name, like Vanta-3
      const bad = ps.find((p) => !p.name.trim() || !p.role.trim() || (!one && p.name.trim().split(/\s+/).length < 2));
      if (bad) return one ? 'Every one needs a name and a role.' : 'Every person needs a first name and surname, and a role.';
    }
    if (q.type === 'cards') {
      if (spec.cards.jira && !/^[A-Z][A-Z0-9]{1,9}$/.test(spec.cards.jira.project)) return 'The Jira project key: capitals and digits, like LAB.';
      if (spec.cards.localBoard && !/^[A-Z][A-Z0-9]{1,5}$/.test(spec.cards.localBoard.prefix)) return 'The board prefix: 2 to 6 capitals and digits, like LAB.';
    }
    return '';
  }

  // ---------------------------------------------------------------- render
  function render() {
    const ids = steps(), id = ids[step], q = qOf(id), n = Q.questions.length;
    backBtn.hidden = step === 0 || id === 'build';
    bar.style.width = `${Math.round(((step + 1) / ids.length) * 100)}%`;
    title.innerHTML = `New floor<small>${q ? `${step + 1} of ${n}` : id === 'preview' ? 'Preview' : job && job.state !== 'running' ? 'Done' : 'Building'}</small>`;
    foot.querySelectorAll('button').forEach((b) => b.remove()); say('');
    if (q) {
      body.innerHTML = screen(q);
      if (q.type === 'props') setTimeout(paintProps); // after layout: the 3D box needs its size
      foot.insertAdjacentHTML('beforeend', `<button type="button" class="pri" data-next>${step === n - 1 ? 'Preview' : 'Next'}</button>`);
    } else if (id === 'preview') {
      const lines = pv ? esc(pv.preview).split('\n').map((l) => (/^REFUSED/.test(l) ? `<span class="bad">${l}</span>` : /^NOTE/.test(l) ? `<span class="warn">${l}</span>` : l)).join('\n') : '';
      body.innerHTML = `<h3 tabindex="-1">${pv && pv.ok ? 'Ready to build' : pv ? 'Not ready yet' : 'Preview'}</h3>
        <p class="help">${esc(Q.after && Q.after.preview || '')}</p>
        ${pv ? `<pre>${lines}</pre>` : '<p class="help">Asking the builder…</p>'}
        ${pv && pv.ok ? `<p class="note"><b>Create</b> ${esc(Q.after && Q.after.create || '')} That starts ${pv.plan.people.length} ${pv.plan.people.length === 1 ? 'person' : 'people'}.</p>` : pv ? '<p class="help">Go back and change what the REFUSED lines name; nothing is built until they are gone.</p>' : ''}`;
      if (pv && pv.ok) foot.insertAdjacentHTML('beforeend', '<button type="button" class="pri" data-create>Create the floor</button>');
    } else {
      const done = job && job.state === 'done', ok = done && job.rc === 0, port = job && job.port;
      body.innerHTML = `<h3 tabindex="-1">${!job ? 'Building' : job.state === 'running' ? `Building ${esc(job.name || 'the floor')}…` : ok ? `${esc(job.name || 'The floor')} is ready` : 'The build stopped'}</h3>
        <p class="help">${job && job.state === 'running' ? 'This takes a minute or two: the floors restart one at a time, this page may reload on the way and picks this up again.' : ok ? 'Its server, phone door and people were started.' : done ? 'See the output: what failed is at the end. Nothing else was changed.' : ''}</p>
        <pre data-out>${esc(job && job.out || '')}</pre>
        ${ok && port ? `<p><a href="${esc(`${location.protocol}//${location.hostname}:${port}/`)}">Open ${esc(job.name || 'the new floor')}</a></p>` : ''}`;
      if (done || (job && job.state === 'lost')) foot.insertAdjacentHTML('beforeend', '<button type="button" class="pri" data-close>Close</button>');
    }
    const h = $('h3', body); if (h) h.focus({ preventScroll: true });
    body.scrollTop = 0;
  }

  async function next() {
    const ids = steps(), id = ids[step], q = qOf(id);
    read(q);
    const bad = q && problem(q); if (bad) { say(bad, true); return; }
    if (busy) return; busy = true;
    try {
      if (id === 'purpose' && (!sug || sug.purpose !== spec.purpose)) { say('Suggesting a floor for that…'); await suggestRules(touched.kind ? spec.kind : ''); }
      if (id === 'vibe') suggestAI(); // in the background
      if (id === 'kind' && sug && spec.kind !== sug.kind && !touched.people) { await suggestRules(spec.kind); }
      if ((id === 'mode' || id === 'shape') && sug && !touched.people && (spec.mode !== (sug.mode || 'classic') || spec.shape !== (sug.shape || 'person'))) { await suggestRules(spec.kind); if (spec.vibe) suggestAI(); } // who is on the floor, and what the lead is called, follow these two
      if (id === 'props') pr.job = ''; // what is shown is what goes into the preview: a set arriving later is not used
      if (ids[step + 1] === 'props' && pr.key !== propsKey()) { pr.seed = 0; pr.recipe = null; pr.source = ''; makeProps(); } // in the background
      if (id === 'people' && !touched.layout) { const n = spec.people.length; spec.layout = n <= 3 ? 'studio' : n <= 6 ? 'pods' : 'rows'; }
      step++;
      if (ids[step] === 'preview') { pv = null; render(); pv = await api('/api/floors/plan', { spec: built() }); }
    } catch (e) { busy = false; render(); say(e.message || 'That did not work.', true); return; }
    busy = false; render();
  }
  async function create() {
    if (busy || !pv || !pv.ok) return; busy = true;
    $('[data-create]', foot).disabled = true; say('Starting the build…');
    try {
      const r = await api('/api/floors/create', { spec: built(), confirm: pv.confirm });
      job = { id: r.job, name: pv.plan.floor.name, port: pv.plan.floor.port, state: 'running', out: '' };
      try { sessionStorage.setItem(KEEP, JSON.stringify(job)); } catch { /* private mode: no resume after a reload */ }
      step = steps().indexOf('build'); busy = false; render(); poll();
    } catch (e) { busy = false; say(e.message || 'That did not work.', true); const b = $('[data-create]', foot); if (b) b.disabled = false; }
  }
  async function poll() {
    while (job && job.state === 'running') {
      try {
        const j = await api(`/api/floors/job?id=${encodeURIComponent(job.id)}`);
        Object.assign(job, { state: j.state, rc: j.rc, out: j.out });
        const o = $('[data-out]', body); if (o && j.state === 'running') { o.textContent = j.out; } else render();
      } catch (e) { if (/no such job/.test(e.message || '')) { job.state = 'lost'; job.out = `${job.out || ''}\n${e.message}`; render(); } } // the floor is restarting: ask again
      if (job && job.state !== 'running') { try { sessionStorage.removeItem(KEEP); } catch {} break; }
      await new Promise((r) => setTimeout(r, 1500));
    }
  }

  // ---------------------------------------------------------------- events
  el.addEventListener('input', (e) => {
    const n = e.target.name;
    if (['pname', 'prole', 'prt', 'focus'].includes(n)) touched.people = true;
    else if (n === 'standing') return; // the change below asks for the suggestion
    else if (n === 'colorpick') { touched.color = true; spec.color = e.target.value; body.querySelectorAll('[name=color]').forEach((r) => { r.checked = false; }); }
    else if (n === 'cardsKind') { touched.cards = true; const j = e.target.value === 'jira'; $('[data-lb]', body).hidden = j; $('[data-jr]', body).hidden = !j; }
    else if (n === 'prefix' || n === 'project') { touched.cards = true; e.target.value = e.target.value.toUpperCase(); }
    else if (n) touched[n === 'color' ? 'color' : n] = true;
  });
  el.addEventListener('change', (e) => {
    if (e.target.name === 'prt') touched.people = true;
    if (e.target.name === 'standing') setStanding(e.target.value);
    if (e.target.name === 'noprops') { pr.none = e.target.checked; paintProps(); }
  });
  el.addEventListener('click', (e) => {
    const t = e.target;
    if (t === el || t.closest('.x') || t.closest('[data-close]')) return close();
    if (t.closest('.back')) { if (busy) return; read(qOf(steps()[step])); step = Math.max(0, step - 1); render(); return; }
    if (t.closest('[data-next]')) return next();
    if (t.closest('[data-create]')) return create();
    if (t.closest('[data-regen]')) { pr.seed += 1; makeProps(); return; }
    if (t.closest('[data-addp]')) { read(qOf('people')); touched.people = true; spec.people.push({ name: '', role: '', runtime: Q.runtimes[0], mstackRole: '', suggestedRole: '', key: String(Date.now()) }); render(); const last = [...body.querySelectorAll('[name=pname]')].pop(); if (last) last.focus(); return; }
    const rm = t.closest('[data-rm]'); if (rm) { read(qOf('people')); touched.people = true; spec.people.splice(Number(rm.dataset.rm), 1); render(); return; }
    if (t.closest('[data-useai]') && ai.spec) { read(qOf('people')); touched.people = false; touched.name = false; take(ai.spec, 'ai'); ai.state = 'used'; render(); }
  });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('input[type=text]')) { e.preventDefault(); next(); }
    if (e.key === 'Tab') { // keep the focus inside the dialog
      const f = [...el.querySelectorAll('button:not([disabled]):not([hidden]), input:not([disabled]), select, textarea, a[href], summary, [tabindex="0"]')].filter((x) => x.offsetParent !== null);
      if (!f.length) return; const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && el.classList.contains('on')) { e.stopPropagation(); close(); } }, true);

  if (window.office) window.office.newFloor = { open, isOpen: () => el.classList.contains('on') };
  // a build was running when the page reloaded (the floors restart during a build): open the wizard on it again
  try { if (JSON.parse(sessionStorage.getItem(KEEP) || 'null')) { const go = (n = 0) => { if (!office().api || !office().ready) { if (n < 75) setTimeout(() => go(n + 1), 200); return; } open(); }; go(); } } catch { /* nothing kept */ }
}
