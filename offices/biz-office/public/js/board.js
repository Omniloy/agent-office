// The Board of a floor in jobs mode (docs/jobs.md): what waits for you, what is running against its limits, what is
// ready, what waits on other jobs, what finished today and what went wrong, read from the floor's jobs.db through
// /api/jobs (jobs-api.mjs). From here the owner answers a question (or closes it without an answer: nobody is told and
// its job is parked as a draft), adds a job, cancels one and marks a problem as seen;
// everything else on the board is moved by the starter and the workers. Only a jobs floor has it: the room's state says
// which the floor is (team.mode), and a floor of roles keeps its top bar and its phone tabs as they were.
if (!new URLSearchParams(location.search).has('embed')) start();

function start() {
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const root = document.documentElement, PHONE = root.classList.contains('phone');
  const office = () => window.office || {};
  const api = (p, body) => window.office.api(p, body);
  const css = document.createElement('style');
  css.textContent = `
#jobs { position: fixed; inset: 0; z-index: 30; display: none; background: rgba(5, 7, 14, .6); -webkit-backdrop-filter: blur(4px); backdrop-filter: blur(4px); font-family: var(--sans, system-ui, sans-serif); color: var(--text, #e8eaf2); }
#jobs.on { display: flex; align-items: center; justify-content: center; }
#jobs .pp { width: min(760px, 100vw); height: min(90vh, 960px); display: flex; flex-direction: column; background: var(--panel, #141824); border: 1px solid var(--line, rgba(255,255,255,.1)); border-radius: 16px; overflow: hidden; box-shadow: 0 20px 60px rgba(0, 0, 0, .5); }
html.phone #jobs { top: var(--bar, 44px); bottom: var(--tab, 54px); z-index: 19; background: none; -webkit-backdrop-filter: none; backdrop-filter: none; } /* a tab: the bars stay in reach */
html.phone #jobs .pp { width: 100vw; height: 100%; border-radius: 0; border: 0; box-shadow: none; }
#jobs header { flex: none; display: flex; align-items: center; gap: 6px; padding: 8px 8px 8px 16px; border-bottom: 1px solid var(--line, rgba(255,255,255,.1)); }
#jobs header h3 { flex: 1; min-width: 0; margin: 0; font-size: 16px; font-weight: 600; }
#jobs header button { height: 40px; min-width: 40px; border: 0; border-radius: 12px; background: transparent; color: inherit; font-size: 13px; padding: 0 12px; cursor: pointer; }
#jobs header button.x { font-size: 20px; padding: 0; } #jobs header button.new { background: rgba(255,255,255,.07); } #jobs header button.cards { color: var(--muted, #98a2b8); }
#jobs .body { flex: 1 1 auto; min-height: 0; overflow-y: auto; overflow-x: hidden; -webkit-overflow-scrolling: touch; overscroll-behavior: contain; padding: 4px 16px 24px; }
#jobs h4 { margin: 20px 0 6px; font-size: 13px; letter-spacing: .04em; text-transform: uppercase; color: var(--muted, #8d97b0); font-weight: 600; display: flex; align-items: baseline; gap: 8px; }
#jobs h4 b { font-weight: 600; color: var(--dim, #6b7489); font-variant-numeric: tabular-nums; } #jobs h4.you { color: var(--needs, #fbbf24); }
#jobs .note { margin: 2px 0 8px; font-size: 12.5px; color: var(--muted, #8d97b0); line-height: 1.45; } #jobs .note.bad { color: #fca5a5; }
#jobs .day { margin: 12px 0 2px; } #jobs .day .l { display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap; font-size: 13px; color: var(--muted, #98a2b8); } #jobs .day .l b { color: var(--text, #e8eaf2); font-weight: 600; font-variant-numeric: tabular-nums; }
#jobs .bar { height: 4px; border-radius: 3px; background: rgba(255,255,255,.08); margin: 5px 0 3px; overflow: hidden; } #jobs .bar i { display: block; height: 100%; border-radius: 3px; background: #4ade80; }
#jobs .bar i.w { background: #fbbf24; } #jobs .bar i.r { background: #f87171; }
#jobs .jr { display: block; padding: 10px 0; border-top: 1px solid var(--line, rgba(255,255,255,.07)); min-width: 0; }
#jobs .t { display: flex; align-items: baseline; gap: 4px 8px; flex-wrap: wrap; min-width: 0; }
#jobs .t b { font-size: 14.5px; font-weight: 600; overflow-wrap: anywhere; } #jobs .t .k { font-size: 12px; color: var(--muted, #98a2b8); } #jobs .t .sp { flex: 1; }
#jobs .t code { font: 11.5px var(--mono, ui-monospace, monospace); color: var(--dim, #6b7489); }
#jobs .t a, #jobs .t button { font-size: 12.5px; color: var(--accent, #7c9cff); background: none; border: 0; padding: 4px 0; text-decoration: none; cursor: pointer; white-space: nowrap; } #jobs .t button.quiet { color: var(--dim, #6b7489); } #jobs .t button.sure { color: #fca5a5; }
#jobs .jr p { margin: 4px 0 0; font-size: 13.5px; line-height: 1.45; white-space: pre-wrap; overflow-wrap: anywhere; } #jobs .jr p.g { color: var(--muted, #98a2b8); font-size: 13px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
#jobs .use { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 18px; margin-top: 6px; } #jobs .use .l { display: flex; justify-content: space-between; gap: 8px; font-size: 12.5px; color: var(--muted, #98a2b8); font-variant-numeric: tabular-nums; } #jobs .use .l b { color: var(--text, #e8eaf2); font-weight: 500; }
#jobs .q { padding: 12px 14px; margin: 8px 0; border-radius: 12px; background: rgba(251, 191, 36, .07); border: 1px solid rgba(251, 191, 36, .25); min-width: 0; }
#jobs .q p { margin: 6px 0 10px; font-size: 14px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
#jobs .opts { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 8px; }
#jobs .opts button, #jobs .ans button, #jobs form .acts button { min-height: 36px; padding: 0 14px; border-radius: 10px; border: 1px solid var(--line, rgba(255,255,255,.14)); background: rgba(255,255,255,.06); color: inherit; font-size: 13.5px; cursor: pointer; }
#jobs .opts button.pri, #jobs form .acts button.pri { background: var(--accent, #7c9cff); border-color: transparent; color: #0b1020; font-weight: 600; }
#jobs button:disabled { opacity: .5; cursor: default; }
#jobs .ans { display: flex; gap: 8px; } #jobs .ans input { flex: 1; min-width: 0; }
#jobs input[type=text], #jobs textarea { width: 100%; min-height: 36px; padding: 7px 10px; border-radius: 10px; border: 1px solid var(--line, rgba(255,255,255,.14)); background: rgba(0,0,0,.25); color: inherit; font: inherit; font-size: 14px; }
html.phone #jobs input[type=text], html.phone #jobs textarea { font-size: 16px; } /* smaller text makes a phone zoom the page in */
#jobs textarea { resize: vertical; line-height: 1.4; display: block; }
#jobs :is(button, input, textarea, a):focus-visible { outline: 2px solid var(--accent, #7c9cff); outline-offset: 1px; }
#jobs form { display: none; padding: 12px 14px; margin: 12px 0 0; border-radius: 12px; background: rgba(255,255,255,.04); border: 1px solid var(--line, rgba(255,255,255,.1)); }
#jobs form.on { display: block; } #jobs form label { display: block; margin: 0 0 10px; font-size: 12.5px; color: var(--muted, #98a2b8); } #jobs form label small { color: var(--dim, #6b7489); margin-left: 6px; } #jobs form label small.bad { color: #fca5a5; }
#jobs form label > input, #jobs form label > textarea { margin-top: 4px; } #jobs form .two { display: grid; grid-template-columns: 1fr 1fr; gap: 0 12px; }
#jobs form .chk { display: flex; gap: 8px; align-items: flex-start; color: var(--text, #e8eaf2); font-size: 13.5px; line-height: 1.4; } #jobs form .chk input { margin-top: 3px; flex: none; }
#jobs form .acts { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; } #jobs form .msg { font-size: 12.5px; color: #fca5a5; }
#jobs .empty { padding: 8px 0 2px; font-size: 13px; color: var(--dim, #6b7489); }
@media (max-width: 520px) { #jobs .use, #jobs form .two { grid-template-columns: 1fr; } #jobs .body { padding: 4px 14px 24px; } }
#btn-jobs b { margin-left: 6px; padding: 0 6px; border-radius: 99px; background: var(--needs, #fbbf24); color: #201600; font-size: 11px; font-weight: 700; } #btn-jobs b:empty { display: none; }
body.embed #jobs { display: none !important; }`;
  document.head.appendChild(css);
  // The button that zooms to the wall is called Board on a floor of roles. On a jobs floor that word is the jobs', so
  // the wall's button takes another name meanwhile: Cards, or what the page says its wall holds (data-jobs-name).
  const wall = $('#btn-board'), wallText = wall ? wall.textContent : '', WALL = (wall && wall.dataset.jobsName) || 'Cards';
  const el = document.createElement('div'); el.id = 'jobs';
  el.innerHTML = `<div class="pp" role="dialog" aria-label="Board"><header><h3>Board</h3>${PHONE ? `<button type="button" class="cards" title="What is on the wall, as a list">${esc(WALL)}</button>` : ''}<button type="button" class="new">New job</button><button type="button" class="x" title="Close">✕</button></header><div class="body">
    <form autocomplete="off">
      <label>Label <small data-words>three words or less: what the job, and its worker, is called</small><input type="text" name="label" maxlength="60" required></label>
      <label>Goal <small>what is wanted</small><textarea name="goal" rows="2" maxlength="4000" required></textarea></label>
      <div class="two"><label>Why <small>so the worker can judge trade-offs</small><textarea name="why" rows="2" maxlength="4000"></textarea></label>
      <label>Done when <small>what can be checked, one per line</small><textarea name="done_when" rows="2" maxlength="4000"></textarea></label></div>
      <label>Repo <small>OWNER/NAME, or empty when it touches no repo</small><input type="text" name="repo" maxlength="200" spellcheck="false" autocapitalize="off"></label>
      <label class="chk"><input type="checkbox" name="risky"><span>Risky: the worker shows you its plan and waits for your answer before it changes anything</span></label>
      <div class="acts"><button type="submit" class="pri">Add job</button><button type="button" data-cancel>Cancel</button><span class="msg" role="status"></span></div>
    </form><div class="list"><p class="note">Loading…</p></div></div></div>`;
  document.body.appendChild(el);
  const list = $('.list', el), form = $('form', el);
  const isOpen = () => el.classList.contains('on');

  // ---------------------------------------------------------------- words and numbers
  const usd = (x) => (x == null ? '' : `$${Number(x) >= 100 || Number.isInteger(Number(x)) ? Math.round(x).toLocaleString('en-GB') : Number(x).toFixed(2)}`);
  const dur = (s) => { s = Math.max(0, Math.round(Number(s) || 0)); const m = Math.round(s / 60); return s < 60 ? `${s} s` : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; };
  const hm = (t) => (/T\d\d:\d\d/.test(String(t)) ? String(t).slice(11, 16) : ''); // the board's times are local time already
  const pct = (used, limit) => (limit > 0 ? Math.max(0, Math.min(100, (Number(used) || 0) / limit * 100)) : 0);
  const bar = (p) => `<div class="bar"><i class="${p >= 90 ? 'r' : p >= 70 ? 'w' : ''}" style="width:${p.toFixed(1)}%"></i></div>`;
  const of = (used, limit, fmt) => (limit == null ? `<b>${fmt(used)}</b> used, no limit` : `<b>${fmt(used)}</b> of ${fmt(limit)}`);
  const prLink = (u) => { if (!/^https?:\/\//.test(u || '')) return ''; const n = /\/(\d+)\/?$/.exec(u); return `<a href="${esc(u)}" target="_blank" rel="noopener">Pull request${n ? ` #${n[1]}` : ''} ›</a>`; };
  const KIND = { question: 'asks you', plan: 'its plan, before it changes anything', approval: 'checked and passed: yours to approve', limit: 'reached its limit' };
  const END = { done: 'done', failed: 'failed', cancelled: 'cancelled' };
  // What a worker wrote for the owner: its lines are kept, a link opens, and a command between backticks (`$ command`,
  // `machine$ command`, or anything that reads as a command) is a Run button: it opens the office terminal with the
  // command ready (term.js), so what a check claims can be seen in one press.
  function rich(t) {
    const held = [], hold = (h) => `\u0000${held.push(h) - 1}\u0000`, run = window.termRun;
    let x = esc(String(t || '').trim()).replace(/`([^`\n]+)`/g, (_, c) => {
      const m = /^([a-z0-9][a-z0-9._-]*)?\$ (\S.*)$/i.exec(c);
      return hold(run && m ? run.chip(m[2], m[1] || '') : run && run.looks(c) ? run.chip(c, '') : `<code>${c}</code>`);
    });
    x = x.replace(/https?:\/\/[^\s<]*[^\s<.,;:!?)\]]/g, (u) => hold(`<a href="${u}" target="_blank" rel="noopener">${u.replace(/^https?:\/\/(www\.)?/, '')}</a>`));
    return x.replace(/\n{2,}/g, '\n').replace(/\n/g, '<br>').replace(/\u0000(\d+)\u0000/g, (_, i) => held[Number(i)]);
  }
  const agentOf = (worker) => (office().agents ? office().agents() : []).find((a) => a.herdrName === worker);

  // ---------------------------------------------------------------- the board
  let data = null, sig = '', timer = 0, sure = 0, busy = false;
  const cancelBtn = (id) => `<button type="button" class="${sure === id ? 'sure' : 'quiet'}" data-cancel-job="${id}">${sure === id ? 'Press again to cancel it' : 'Cancel'}</button>`;
  function paint() {
    const d = data;
    if (!d) return;
    if (!d.board) { list.innerHTML = `<p class="note">${esc(d.mode === 'jobs' ? d.why || 'This floor has no board yet.' : 'This floor is not in jobs mode: it has no board.')}</p>`; return; }
    // what is being typed must outlive the next refresh
    const typed = new Map([...list.querySelectorAll('input[data-q]')].map((i) => [i.dataset.q, i.value])), at = document.activeElement && document.activeElement.matches('input[data-q]') ? { q: document.activeElement.dataset.q, a: document.activeElement.selectionStart, b: document.activeElement.selectionEnd } : null;
    const b = d.board, parts = [], sp = b.spend || {}, head = (cls, title, n) => parts.push(`<h4 class="${cls}">${title}<b>${n || ''}</b></h4>`), none = (t) => parts.push(`<div class="empty">${t}</div>`);
    parts.push(`<div class="day"><div class="l"><span>Spent today ${sp.dailyBudgetUsd == null ? `<b>${usd(sp.today_usd)}</b>` : `<b>${usd(sp.today_usd)}</b> of ${usd(sp.dailyBudgetUsd)}`}</span><span><b>${b.running.length}</b> running${b.ceiling == null ? '' : `, ${b.ceiling} at most at once`}</span></div>${sp.dailyBudgetUsd == null ? '' : bar(pct(sp.today_usd, sp.dailyBudgetUsd))}</div>`);

    head('you', 'Waiting for you', b.questions.length);
    if (!b.questions.length) none('Nothing waits for you.');
    for (const q of b.questions) {
      const opts = [...(q.kind === 'approval' ? ['<button type="button" class="pri" data-answer="approve">Approve</button>'] : []), ...q.options.filter((o) => !(q.kind === 'approval' && o.trim().toLowerCase() === 'approve')).map((o) => `<button type="button" data-answer="${esc(o)}">${esc(o)}</button>`)].join(''); // the approval question's own "approve" option is the Approve button
      parts.push(`<div class="q" data-q="${q.id}" data-kind="${esc(q.kind)}"><div class="t"><b>${esc(q.label || 'The floor')}</b><span class="k">${KIND[q.kind] || 'asks you'}</span><span class="sp"></span>${prLink(q.pr)}<span class="k">${hm(q.at)}</span><button type="button" class="quiet" data-close-q title="Close it without answering: nobody is told, and its job is parked as a draft">Close</button></div>
        <p>${rich(q.text)}</p>${opts ? `<div class="opts">${opts}</div>` : ''}
        <div class="ans"><input type="text" data-q="${q.id}" maxlength="4000" placeholder="${q.kind === 'approval' ? 'Or say what to change: it goes back to be reworked' : 'Your answer'}" aria-label="Your answer to ${esc(q.label || 'the floor')}"><button type="button" data-send>Answer</button></div></div>`);
    }

    head('', 'Running', b.running.length);
    if (!b.running.length) none('No worker is running.');
    for (const j of b.running) {
      const a = agentOf(j.worker);
      parts.push(`<div class="jr"><div class="t"><b>${esc(j.label)}</b><span class="k">${j.kind === 'check' ? `check${j.of ? ` of ${esc(j.of)}` : ''}` : 'work'}</span>${j.worker ? `<code>${esc(j.worker)}</code>` : ''}<span class="k">${hm(j.started_at) ? `since ${hm(j.started_at)}` : ''}</span><span class="sp"></span>${a ? `<button type="button" data-desk="${esc(a.slug)}">Go to its desk</button>` : ''}${prLink(j.pr)}${cancelBtn(j.id)}</div>
        <div class="use"><div><div class="l"><span>Time</span><span>${of(j.spent_s, j.time_limit_s, dur)}</span></div>${bar(pct(j.spent_s, j.time_limit_s))}</div><div><div class="l"><span>Spent</span><span><b>${usd(j.spent_usd)}</b></span></div></div></div></div>`);
    }

    const ready = [...b.ready, ...(b.drafts || []).map((j) => ({ ...j, draft: true }))];
    head('', 'Ready', b.ready.length);
    if (!ready.length) none('No job is waiting for a worker.');
    for (const j of ready) parts.push(`<div class="jr"><div class="t"><b>${esc(j.label)}</b><span class="k">${[j.kind === 'check' ? `check${j.of ? ` of ${esc(j.of)}` : ''}` : '', j.draft ? 'a draft: not started until it is made ready' : '', j.risky ? 'risky: shows you its plan first' : '', j.rounds ? `sent back ${j.rounds === 1 ? 'once' : `${j.rounds} times`} by its check` : ''].filter(Boolean).join(' · ')}</span><span class="sp"></span>${cancelBtn(j.id)}</div>${j.goal ? `<p class="g">${esc(j.goal)}</p>` : ''}</div>`);

    const waits = b.waiting.filter((j) => j.why !== 'you'); // a job that waits for the owner is under "Waiting for you"
    head('', 'Waiting on other jobs', waits.length);
    if (!waits.length) none('No job waits on another.');
    for (const j of waits) parts.push(`<div class="jr"><div class="t"><b>${esc(j.label)}</b><span class="k">${j.why === 'check' ? 'being checked' : j.why === 'jobs' ? `waits for ${esc(j.on.join(', '))}` : j.why === 'closing' ? 'approved: closing now' : 'about to go on'}</span><span class="sp"></span>${prLink(j.pr)}${cancelBtn(j.id)}</div></div>`);

    head('', 'Finished today', b.finished.length);
    if (!b.finished.length) none('Nothing has finished today yet.');
    for (const j of b.finished) parts.push(`<div class="jr"><div class="t"><b>${esc(j.label)}</b><span class="k">${[END[j.state] || 'ended', j.verdict === 'pass' ? '✓ passed its check' : j.verdict === 'fail' ? '✗ failed its check' : '', hm(j.ended_at)].filter(Boolean).join(' · ')}</span><span class="sp"></span>${prLink(j.pr)}</div>${j.summary ? `<p class="g">${rich(j.summary)}</p>` : ''}</div>`);

    head('', 'Problems', b.problems.length);
    if (!b.problems.length) none('No problems.');
    for (const p of b.problems) parts.push(`<div class="jr"><div class="t"><b>${esc(p.label || 'The floor')}</b><span class="k">${[hm(p.at), p.by ? `from ${esc(p.by)}` : ''].filter(Boolean).join(' · ')}</span><span class="sp"></span><button type="button" data-seen="${p.id}">Seen</button></div><p>${rich(p.text)}</p></div>`);
    list.innerHTML = parts.join('');
    for (const i of list.querySelectorAll('input[data-q]')) if (typed.has(i.dataset.q)) i.value = typed.get(i.dataset.q);
    if (at) { const i = list.querySelector(`input[data-q="${at.q}"]`); if (i) { i.focus(); try { i.setSelectionRange(at.a, at.b); } catch { /* not a text field any more */ } } }
  }
  async function load() {
    let d; try { d = await api('/api/jobs'); } catch (e) { if (!data) list.innerHTML = `<p class="note bad">Could not read the board: ${esc(e.message)}</p>`; return; }
    data = d; count(d);
    const s = JSON.stringify([d.mode, d.why, d.board && { ...d.board, at: '' }, sure, (office().agents ? office().agents() : []).length]);
    if (s !== sig && isOpen()) { sig = s; paint(); } // nothing new: what is on screen (and being read) stays as it is
  }
  const tick = () => { clearTimeout(timer); timer = setTimeout(async () => { if (mode) await load(); tick(); }, isOpen() ? 5000 : 20000); }; // closed, it only keeps the count on the tab
  async function act(path, body, okText) { // one write of the owner's, then the board again
    if (busy) return false; busy = true;
    try { await api(path, body); if (okText && office().toast) office().toast(okText); return true; }
    catch (e) { if (office().toast) office().toast(`<i class="dot blocked"></i><span>${esc(e.message)}</span>`); return false; }
    finally { busy = false; sig = ''; await load(); for (const ms of [1500, 4000]) setTimeout(() => { if (mode) load(); }, ms); } // the starter acts on it in a moment: look again soon
  }
  // What the owner is told once an answer is taken: the question leaves the list, and without a word it looks as if nothing happened.
  const answered = (q, answer) => (q.dataset.kind === 'approval' ? (String(answer).trim().toLowerCase() === 'approve' ? 'Approved. The job closes in a moment; merging stays with you.' : 'Not approved. It goes back to a worker with your answer as a note.') : 'Answered. The job goes on in a moment.');
  list.addEventListener('click', async (e) => {
    const t = e.target.closest('button'); if (!t) return;
    const q = t.closest('.q');
    if (t.hasAttribute('data-close-q') && q) { t.disabled = true; await act('/api/jobs/close', { question: Number(q.dataset.q) }, 'Closed without an answer. Nobody was told; its job is parked as a draft.'); }
    else if (t.dataset.answer !== undefined && q) { t.disabled = true; await act('/api/jobs/answer', { question: Number(q.dataset.q), answer: t.dataset.answer }, answered(q, t.dataset.answer)); }
    else if (t.hasAttribute('data-send') && q) { const i = $('input', q), v = i.value.trim(); if (!v) return i.focus(); t.disabled = true; if (await act('/api/jobs/answer', { question: Number(q.dataset.q), answer: v }, answered(q, v))) i.value = ''; }
    else if (t.dataset.cancelJob) { const id = Number(t.dataset.cancelJob); if (sure !== id) { sure = id; sig = ''; paint(); setTimeout(() => { if (sure === id) { sure = 0; sig = ''; paint(); } }, 6000); return; } sure = 0; await act('/api/jobs/cancel', { job: id }, 'Cancelled. Its worker, if it has one, is stopped in a moment.'); }
    else if (t.dataset.seen) await act('/api/jobs/problem-seen', { problem: Number(t.dataset.seen) });
    else if (t.dataset.desk) { close(); if (office().select) office().select(t.dataset.desk); }
  });
  list.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input[data-q]')) { e.preventDefault(); const b = $('[data-send]', e.target.closest('.q')); if (b) b.click(); } });

  // ---------------------------------------------------------------- a new job
  const words = (v) => v.trim().split(/\s+/).filter(Boolean).length, hint = $('[data-words]', form), msg = $('.msg', form);
  form.elements.label.addEventListener('input', () => { const n = words(form.elements.label.value); hint.classList.toggle('bad', n > 3); hint.textContent = n > 3 ? `${n} words: a label is three words or less` : 'three words or less: what the job, and its worker, is called'; });
  const showForm = (on) => { form.classList.toggle('on', on); msg.textContent = ''; if (on) { $('.body', el).scrollTop = 0; form.elements.label.focus(); } };
  $('.new', el).onclick = () => showForm(!form.classList.contains('on'));
  $('[data-cancel]', form).onclick = () => showForm(false);
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); const f = form.elements, send = $('[type=submit]', form);
    if (words(f.label.value) > 3) { msg.textContent = 'A label is three words or less.'; return f.label.focus(); }
    send.disabled = true; msg.textContent = '';
    try { await api('/api/jobs/add', { label: f.label.value, goal: f.goal.value, why: f.why.value, done_when: f.done_when.value, repo: f.repo.value.trim(), risky: f.risky.checked }); form.reset(); showForm(false); sig = ''; await load(); }
    catch (err) { msg.textContent = err.message; }
    send.disabled = false;
  });

  // ---------------------------------------------------------------- the tab: only on a jobs floor
  let mode = '';
  function open() { if (!mode) return; el.classList.add('on'); root.classList.add('jobs-on'); sig = ''; if (data) paint(); load(); tick(); }
  function close() { el.classList.remove('on'); root.classList.remove('jobs-on'); sure = 0; tick(); }
  const toggle = () => (isOpen() ? close() : open());
  $('.x', el).onclick = close; el.addEventListener('click', (e) => { if (e.target === el) close(); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && isOpen()) { e.stopPropagation(); if (form.classList.contains('on')) showForm(false); else close(); } }, true);
  // desktop: a Board button in the top bar, before the wall's
  let btn = null;
  if (!PHONE && $('.tools')) { btn = document.createElement('button'); btn.type = 'button'; btn.id = 'btn-jobs'; btn.hidden = true; btn.innerHTML = 'Board<b></b>'; btn.title = 'The jobs of this floor: what waits for you, what is running, what is ready, what finished today'; btn.onclick = toggle; $('.tools').insertBefore(btn, wall || $('.tools').firstChild); }
  // phone: the Board tab is this board on a jobs floor (phone.js asks office.jobs); the cards list is one press away
  if (PHONE) $('.cards', el).onclick = () => { close(); const t = $('#tabbar [data-t=board]'); if (t) t.dispatchEvent(new CustomEvent('click', { bubbles: true, detail: 'cards' })); };
  function count(d) { // how many questions wait for the owner, on the tab
    const n = mode && d && d.board ? d.board.questions.length : 0, s = n ? String(n) : '';
    if (btn) { const b = $('b', btn); if (b.textContent !== s) b.textContent = s; }
    const tab = PHONE && $('#tabbar [data-t=board]'); if (tab) { const i = $('i', tab); if (i && i.textContent !== s) i.textContent = s; tab.classList.toggle('has', !!n); }
  }
  function follow() { // the room's state says whether the floor is in jobs mode
    const s = office().state && office().state(), m = s && s.team && s.team.mode === 'jobs' ? 'jobs' : '';
    if (!s || m === mode) return;
    mode = m;
    if (btn) btn.hidden = !mode;
    if (wall && !PHONE) wall.textContent = mode ? WALL : wallText;
    if (mode) { load(); tick(); } else { clearTimeout(timer); close(); data = null; count(null); }
  }
  setInterval(follow, 1000); follow();
  if (window.office) window.office.jobs = { open, close, toggle, isOpen, on: () => mode === 'jobs' };
}
