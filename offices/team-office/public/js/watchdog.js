// The watchdog's settings, in a popup (the Watchdog button in the top bar). On/off is for this office's team; the
// values are for the whole building (one ~/.omniloy-team/watch-config.json, read by team-watch at every check).
// GET/POST /api/watchdog/config; the server checks every value against its limits again.

const FIELDS = [ // [key, label, help, unit]  unit: 'min' (stored in seconds), 's', or '' (a count)
  ['idleAfter', 'Idle after', 'How long someone can sit stopped while it is their move (a card or a teammate\'s request) before the watchdog notices.', 'min'],
  ['activeWithin', 'Recent conversation', 'A conversation written this recently counts as working, whatever the terminal says.', 'min'],
  ['subagentWithin', 'Background helpers', 'A background subagent still running counts as working while its own transcript was written this recently.', 'min'],
  ['graceAfter', 'Grace for a new card', 'A card someone just took or was passed is not counted for this long.', 'min'],
  ['repeatAfter', 'Time between nudges', 'The least time between two nudges about the same person.', 'min'],
  ['maxPings', 'Nudges per card a day', 'The first nudge goes to the person, the next to the floor\'s lead. Then no more about that card until tomorrow.', ''],
  ['ownerAfter', 'Tell me after', 'You get a note only when the lead was told and the person has still shown no sign of work for this long.', 'min'],
  ['leadCheckInAfter', 'Lead check-in after', 'With the check-in on: once someone (not the lead) has been caught stopped this long, their lead is asked once to check in with them. Counts from when they stopped, so it never comes before Idle after.', 'min'],
  ['quietAfter', 'Quiet floor after', 'When the whole floor is stopped with nothing pending for this long, the lead is asked whether a hand-over was lost.', 'min'],
  ['interval', 'Check every', 'How often the watchdog looks.', 's'],
  ['stuckAfter', 'Stuck work after', 'For the stuck-work check: how long something must have been that way (a verdict left open, free hands, a stalled wait, a card nobody holds) before it counts.', 'min'],
];

const CSS = `
#wd-pop { position: fixed; inset: 0; z-index: 59; display: grid; place-items: center; background: rgba(4, 6, 12, .55); }
#wd-pop .box { width: min(560px, calc(100vw - 24px)); max-height: calc(100vh - 40px); overflow: auto; background: var(--panel); border: 1px solid var(--line); border-radius: var(--r); box-shadow: var(--shadow); padding: 16px 18px 14px; color: var(--text); font-size: 13px; }
#wd-pop h3 { margin: 0 0 2px; font-size: 16px; }
#wd-pop .sub { color: var(--muted); margin: 0 0 12px; }
#wd-pop .row { display: grid; grid-template-columns: 1fr auto; gap: 2px 12px; align-items: center; padding: 8px 0; border-top: 1px solid var(--line); }
#wd-pop .row label { font-weight: 600; }
#wd-pop .row small { grid-column: 1 / -1; color: var(--muted); line-height: 1.35; }
#wd-pop .row .in { display: flex; align-items: center; gap: 6px; color: var(--muted); }
#wd-pop input[type=number] { width: 72px; padding: 4px 6px; background: var(--glass-2); color: var(--text); border: 1px solid var(--line); border-radius: var(--r-s); font: inherit; text-align: right; }
#wd-pop input[type=number].changed { border-color: var(--accent); }
#wd-pop .scope { margin: 14px 0 4px; font: 600 11px/1 system-ui, sans-serif; letter-spacing: .06em; text-transform: uppercase; color: var(--dim); }
#wd-pop .foot { display: flex; gap: 8px; justify-content: flex-end; margin-top: 12px; }
#wd-pop .foot .left { margin-right: auto; }
#wd-pop button { padding: 6px 12px; border-radius: var(--r-s); border: 1px solid var(--line); background: var(--glass-2); color: var(--text); font: inherit; cursor: pointer; }
#wd-pop button.primary { background: var(--accent); color: var(--on-accent); border-color: var(--accent); font-weight: 600; }
#wd-pop .err { color: #f87171; min-height: 1em; margin-top: 8px; }
#wd-pop .row small b.cost { color: #fbbf24; font-weight: 600; }
#wd-pop .state { padding: 6px 10px; border-radius: var(--r-s); background: var(--glass-2); margin-bottom: 8px; }
`;

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const shown = (v, unit) => (unit === 'min' ? Math.round((v / 60) * 10) / 10 : v);
const stored = (v, unit) => (unit === 'min' ? Math.round(Number(v) * 60) : Math.round(Number(v)));

export async function openWatchdog({ api, toast, status, onSaved }) {
  if (document.getElementById('wd-pop')) return;
  if (!document.getElementById('wd-css')) { const st = document.createElement('style'); st.id = 'wd-css'; st.textContent = CSS; document.head.append(st); }
  let cfg;
  try { cfg = await api('/api/watchdog/config'); } catch (e) { toast(esc(e.message), 'err'); return; }
  const v = cfg.values, lim = cfg.limits;
  const pop = document.createElement('div'); pop.id = 'wd-pop';
  const num = ([k, label, help, unit]) => {
    const l = lim[k], mn = shown(l.min, unit), mx = shown(l.max, unit);
    return `<div class="row"><label for="wd-${k}">${esc(label)}</label><span class="in"><input type="number" id="wd-${k}" data-k="${k}" data-unit="${unit}" min="${mn}" max="${mx}" step="${unit === 'min' ? 0.5 : 1}" value="${shown(v[k], unit)}"> ${unit === 'min' ? 'min' : unit === 's' ? 's' : ''}</span><small>${esc(help)} <span style="color:var(--dim)">(${mn}–${mx}${unit ? ' ' + unit : ''}; default ${shown(cfg.defaults[k], unit)})</span></small></div>`;
  };
  const h = v.hours || ['', ''];
  pop.innerHTML = `<div class="box" role="dialog" aria-modal="true" aria-labelledby="wd-title">
    <h3 id="wd-title">⚡ Watchdog</h3>
    <p class="sub">It notices when someone stops while it is their move, and nudges them.</p>
    ${status ? `<div class="state">${status}</div>` : ''}
    <div class="row"><label for="wd-on">On for this office (${esc(cfg.team)})</label><span class="in"><input type="checkbox" id="wd-on" ${cfg.on ? 'checked' : ''}></span><small>Off: nobody on this floor is watched or nudged. The other floors keep their own switch.</small></div>
    <div class="row"><label for="wd-stuck">Stuck-work check for this office</label><span class="in"><input type="checkbox" id="wd-stuck" ${cfg.stuck !== false ? 'checked' : ''}></span><small>Besides people who stopped, it reads the floor's cards, waits, verdicts and local board for work nobody is moving: a verified card left open, free hands while a teammate's cards queue, circular or stalled waits, cards nobody holds. Reading is free (local files). <b class="cost">The check that finds the most, and potentially the most expensive:</b> what it finds goes to the lead as one message, and every message is a whole turn of the lead, also while the floor is busy. Kept down to one message per floor, each item once a day, at most 6 messages a day, never closer together than Time between nudges.</small></div>
    <div class="scope">For the whole building</div>
    ${FIELDS.slice(0, 7).map(num).join('')}
    <div class="row"><label for="wd-lci">Lead check-in on idle</label><span class="in"><input type="checkbox" id="wd-lci" ${v.leadCheckIn !== false ? 'checked' : ''}></span><small>When someone has been stopped on their own move for the time below, their lead gets one message for that idle spell: who, for how long, what they hold and the last thing they wrote, asking the lead to see whether they are blocked or done, give them the next thing or tell them to stop, and teach them how not to get stuck that way again.</small></div>
    ${FIELDS.slice(7, 8).map(num).join('')}
    <div class="row"><label for="wd-quiet">Quiet-floor check</label><span class="in"><input type="checkbox" id="wd-quiet" ${v.quiet ? 'checked' : ''}></span><small>Ask the lead when the whole floor has gone quiet with nothing pending (a lost hand-over looks like that).</small></div>
    ${FIELDS.slice(8).map(num).join('')}
    <div class="row"><label>Send only between</label><span class="in"><input type="number" id="wd-h0" min="0" max="24" step="1" value="${h[0]}" placeholder="–"> and <input type="number" id="wd-h1" min="0" max="24" step="1" value="${h[1]}" placeholder="–"> h</span><small>Outside these hours people are still marked as stopped in the office, but nobody is messaged. Leave both empty to send at any hour.</small></div>
    <div class="err" id="wd-err"></div>
    <div class="foot"><button class="left" id="wd-def">Defaults</button><button id="wd-cancel">Cancel</button><button class="primary" id="wd-save">Save</button></div>
  </div>`;
  document.body.append(pop);
  const $ = (s) => pop.querySelector(s), err = $('#wd-err');
  const close = () => { pop.remove(); removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  addEventListener('keydown', onKey);
  pop.addEventListener('click', (e) => { if (e.target === pop) close(); });
  pop.querySelectorAll('input[type=number][data-k]').forEach((i) => i.addEventListener('input', () => i.classList.toggle('changed', stored(i.value, i.dataset.unit) !== v[i.dataset.k])));
  $('#wd-cancel').onclick = close;
  $('#wd-def').onclick = () => {
    for (const [k, , , unit] of FIELDS) { const i = $(`#wd-${k}`); i.value = shown(cfg.defaults[k], unit); i.classList.toggle('changed', cfg.defaults[k] !== v[k]); }
    $('#wd-stuck').checked = true; $('#wd-quiet').checked = true; $('#wd-lci').checked = cfg.defaults.leadCheckIn !== false; $('#wd-h0').value = ''; $('#wd-h1').value = '';
  };
  $('#wd-save').onclick = async () => {
    err.textContent = '';
    const values = {};
    for (const [k, label, , unit] of FIELDS) {
      const i = $(`#wd-${k}`), n = stored(i.value, unit), l = lim[k];
      if (i.value === '' || !Number.isFinite(n) || n < l.min || n > l.max) { err.textContent = `${label}: between ${shown(l.min, unit)} and ${shown(l.max, unit)}${unit ? ' ' + unit : ''}.`; i.focus(); return; }
      values[k] = n;
    }
    values.quiet = $('#wd-quiet').checked;
    values.leadCheckIn = $('#wd-lci').checked;
    const a = $('#wd-h0').value, b = $('#wd-h1').value;
    if ((a === '') !== (b === '')) { err.textContent = 'Give both hours, or leave both empty.'; return; }
    values.hours = a === '' ? null : [Number(a), Number(b)];
    const btn = $('#wd-save'); btn.disabled = true;
    try {
      const r = await api('/api/watchdog/config', { on: $('#wd-on').checked, stuck: $('#wd-stuck').checked, values });
      close(); toast(`⚡ Watchdog settings saved${r.on ? '' : ' (off for this office)'}`); if (onSaved) onSaved(r);
    } catch (e) { err.textContent = e.message; btn.disabled = false; }
  };
}
