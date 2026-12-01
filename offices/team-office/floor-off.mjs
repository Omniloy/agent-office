// Stand-in for a floor that is turned off (`office-floor off <port>`): a few MB instead of the floor and its people.
// Whoever opens the floor (a phone through Tailscale, a bookmark) is sent to the building view of a floor that is
// running, which says this one is off; from there they join another floor or turn this one on with ⏻.
//   PORT=4318 node floor-off.mjs        `office-floor on` stops it before the real floor starts.
// office-floor passes the floors in OFFICE_FLOORS ([[port, name], ...], the same list as the office apps).
import http from 'node:http';

const PORT = Number(process.env.PORT);
const LIST = (() => { try { const l = JSON.parse(process.env.OFFICE_FLOORS || ''); if (Array.isArray(l) && l.length) return l; } catch { /* the default floors */ } return [[4317, 'Dev'], [4318, 'Business'], [4322, 'Miscelaneous']]; })();
const FLOORS = LIST.map(([p]) => Number(p));
const NAMES = Object.fromEntries(LIST.map(([p, n]) => [Number(p), String(n)]));
if (!PORT) { console.error('PORT is needed'); process.exit(2); }

async function running() { // the first floor that answers as a real office
  for (const p of FLOORS) {
    if (p === PORT) continue;
    try { const r = await fetch(`http://127.0.0.1:${p}/health`, { signal: AbortSignal.timeout(1500) }); if ((await r.json()).ok === true) return p; } catch { /* off or down */ }
  }
  return null;
}
const page = (body) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${NAMES[PORT] || 'Floor'} is off</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#0c0e16;color:#e8eaf2;font:16px/1.5 system-ui,sans-serif;text-align:center;padding:16px">
<div><p style="font-size:20px;font-weight:600;margin:0 0 8px">${NAMES[PORT] || 'This floor'} is turned off</p><p style="color:#9aa4bd;margin:0">${body}</p></div>`;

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
