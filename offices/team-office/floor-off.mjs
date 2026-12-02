// Stand-in for a floor that is turned off (`office-floor off <port>`): a few MB instead of the floor and its people.
// Whoever opens the floor (a phone through Tailscale, a bookmark) is sent to the building view of a floor that is
// running, which says this one is off; from there they join another floor or turn this one on with ⏻.
//   PORT=4318 node floor-off.mjs        `office-floor on` stops it before the real floor starts.
// Where it sends people: the floor registry (~/.omniloy-team/floors.json, the same rules as `office-floors`), read on
// every visit, so a floor created after the stand-in started is in its list too. Without a usable registry, the list
// office-floor passed in OFFICE_FLOORS ([[port, name], ...]) when it started the stand-in, else the built-in floors.
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { readFileSync, existsSync } from 'node:fs';

const PORT = Number(process.env.PORT);
const HOME = os.homedir();
// the built-in floors (bin/office-floors DEFAULTS): an optional one only where its team folder is set up
const BUILTIN = [{ name: 'Dev', port: 4317, dir: '.omniloy-team' }, { name: 'Business', port: 4318, dir: '.omniloy-biz' }, { name: 'Miscelaneous', port: 4322, dir: '.omniloy-misc', optional: true }];
const present = (dir) => existsSync(path.join(HOME, dir, 'team.json'));
const ENV_LIST = (() => { try { const l = JSON.parse(process.env.OFFICE_FLOORS || ''); if (Array.isArray(l) && l.length) return l.map(([p, n]) => [Number(p), String(n)]); } catch { /* not given */ } return null; })();
function floors() { // [[port, name], ...], ground floor first
  try {
    const l = JSON.parse(readFileSync(path.join(HOME, '.omniloy-team', 'floors.json'), 'utf8'));
    if (Array.isArray(l) && l.length && l.every((x) => x && typeof x === 'object' && x.port && x.dir)) {
      return l.filter((x) => { const base = BUILTIN.find((d) => d.dir === String(x.dir)) || {}; return !(x.optional ?? base.optional) || present(String(x.dir)); })
        .map((x) => [Number(x.port), String(x.name || (BUILTIN.find((d) => d.dir === String(x.dir)) || {}).name || x.port)]);
    }
  } catch { /* no registry */ }
  if (ENV_LIST) return ENV_LIST;
  const have = BUILTIN.filter((d) => present(d.dir)); return (have.length ? have : BUILTIN.slice(0, 1)).map((d) => [d.port, d.name]);
}
const nameOf = (p) => (floors().find(([q]) => q === p) || [])[1] || (ENV_LIST && (ENV_LIST.find(([q]) => q === p) || [])[1]);

async function running() { // the first floor that answers as a real office
  for (const [p] of floors()) {
    if (p === PORT) continue;
    try { const r = await fetch(`http://127.0.0.1:${p}/health`, { signal: AbortSignal.timeout(1500) }); if ((await r.json()).ok === true) return p; } catch { /* off or down */ }
  }
  return null;
}
const page = (body, name = nameOf(PORT)) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${name || 'Floor'} is off</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0c0e16;color:#e8eaf2;font:16px/1.5 system-ui,sans-serif;text-align:center;padding:16px">
<div><p style="font-size:20px;font-weight:600;margin:0 0 8px">${name || 'This floor'} is turned off</p><p style="color:#9aa4bd;margin:0">${body}</p></div>`;

if (!PORT) { console.error('PORT is needed'); process.exit(2); }

http.createServer(async (req, res) => {
  const head = { 'cache-control': 'no-store' };
  if (req.url === '/health') { res.writeHead(200, { ...head, 'content-type': 'application/json' }); return res.end(JSON.stringify({ ok: false, off: true, port: PORT })); }
  const to = await running();
  if (!to) { res.writeHead(503, { ...head, 'content-type': 'text/html; charset=utf-8' }); return res.end(page('Every floor is off right now. On the Mac, run <code>office-floor on 4317</code>.')); }
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '127.0.0.1').replace(/:\d+$/, '');
  const proto = req.headers['x-forwarded-proto'] || (host.endsWith('.ts.net') ? 'https' : 'http');
  res.writeHead(302, { ...head, location: `${proto}://${host}:${to}/#floors-off=${PORT}` });
  res.end();
}).listen(PORT, '127.0.0.1');
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(0));
