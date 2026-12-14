// The draft preview's HTML: cleanMailHtml keeps the formatting an agent writes (bold, lists, rules, links) and drops
// everything that could run or reach out; /api/drafts/body returns it only for a Gmail draft that matches the list.
// Run from this folder: node drafts-api.test.mjs  (fake HOME with fake team-draft and team-gmail; nothing live is read)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const T = fs.mkdtempSync(path.join(os.tmpdir(), 'drafts-api-')), BIN = path.join(T, '.local', 'bin');
fs.mkdirSync(BIN, { recursive: true });
process.env.HOME = T; // read by drafts-api.mjs when it loads: import it after this line
const { cleanMailHtml, draftsRoute } = await import('./drafts-api.mjs');

// --- what is kept
const kept = cleanMailHtml('<div dir="ltr"><p><b>Plan</b></p><ul><li>one</li><li><strong>two</strong></li></ul><hr><p>See <a href="https://example.com/a?b=1&amp;c=2">the page</a>.<br>Thanks</p></div>');
assert.equal(kept.html, '<div dir="ltr"><p><b>Plan</b></p><ul><li>one</li><li><strong>two</strong></li></ul><hr><p>See <a href="https://example.com/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">the page</a>.<br>Thanks</p></div>');
assert.equal(kept.rich, true);
assert.match(cleanMailHtml('<a href="mailto:x@example.com">m</a>').html, /href="mailto:x@example.com"/);
assert.match(cleanMailHtml('<span style="color: red; font-weight: bold">r</span>').html, /style="color: red; font-weight: bold"/);
assert.match(cleanMailHtml('<img src="data:image/png;base64,iVBORw0KGgo=" alt="logo">').html, /<img alt="logo" src="data:image\/png;base64,iVBORw0KGgo=">/);

// --- what is dropped: scripts, handlers, bad links, forms, frames, styles that load things, remote pictures
const bad = cleanMailHtml(`<script>alert(1)</script><p onclick="x()" onmouseover=y>a</p><a href="javascript:alert(1)">j</a><a href="&#106;avascript:alert(1)">k</a>
  <a href=" java\tscript:alert(1)">l</a><img src="https://tracker.example/p.gif" onerror="alert(1)" alt="pic"><form action="https://evil.example"><input name="q"><button>Go</button></form>
  <iframe src="https://evil.example"></iframe><style>body{background:url(https://evil.example)}</style><svg><script>alert(2)</script><a href="https://x">s</a></svg>
  <span style="background: url(https://evil.example/x); color: blue">u</span><div style="width: expression(alert(1))">e</div><object data="x"><param name="a"></object><base href="https://evil.example/">
  <meta http-equiv="refresh" content="0;url=https://evil.example"><link rel="stylesheet" href="https://evil.example/s.css"><!-- <script>alert(3)</script> --><SCRIPT SRC=//evil.example/x.js></SCRIPT>`);
for (const s of ['script', 'onclick', 'onmouseover', 'onerror', 'javascript', 'evil.example', 'tracker.example', '<form', '<input', '<button', '<iframe', '<style', '<svg', 'url(', 'expression', '<object', '<base', '<meta', '<link', 'alert'])
  assert.ok(!bad.html.toLowerCase().includes(s), `${s} survived: ${bad.html}`);
assert.match(bad.html, /<span style="color: blue">u<\/span>/); // the safe half of a style stays
assert.match(bad.html, /\[pic\]/); // a remote picture leaves its alt text
assert.match(bad.html, /Go/); // a dropped tag keeps its text

// --- broken or hostile markup comes out inert
assert.equal(cleanMailHtml('a < b > c & d &amp; e').html, 'a &lt; b &gt; c &amp; d &amp; e');
assert.equal(cleanMailHtml('<p title="x&quot; onload=&quot;y">t</p>').html, '<p title="x&quot; onload=&quot;y">t</p>');
assert.ok(!cleanMailHtml('<p title=\'a" onload="b\'>t</p>').html.includes('onload="b"'));
assert.ok(!/<script/i.test(cleanMailHtml('<scr<script>ipt>alert(1)</script>').html));
assert.ok(!/<img/i.test(cleanMailHtml('<img src="x" onerror="alert(1)"').html)); // an unclosed tag is text, escaped
assert.ok(!/<a\b[^>]*on/i.test(cleanMailHtml('<a href="https://ok.example" onfocus=alert(1) autofocus>x</a>').html));

// --- Gmail's quoted earlier mail goes (the thread column shows it); plain paragraphs are not "rich"
const q = cleanMailHtml('<div dir="ltr">Thanks<div><b>Owner</b></div></div><br><div class="gmail_quote"><div dir="ltr">On Monday X wrote:<br></div><blockquote class="gmail_quote"><div>old</div></blockquote></div>');
assert.equal(q.html, '<div dir="ltr">Thanks<div><b>Owner</b></div></div><br>');
assert.equal(q.rich, false);
assert.equal(cleanMailHtml('<p>Hello</p><p>Bye<br><a href="https://x.example">x</a></p>').rich, false);

// --- the route: the cleaned body of a Gmail draft that matches the list; nothing for the others
const drafts = [
  { id: 1, channel: 'gmail', draftId: 'r-1', synced: true, updated: '2026-12-01T10:00:00', body: 'text' },
  { id: 2, channel: 'gmail', draftId: 'r-2', synced: false, updated: '2026-12-01T10:00:00', body: 'edited, not in Gmail yet' },
  { id: 3, channel: 'whatsapp', synced: true, body: 'hola' },
];
fs.writeFileSync(path.join(BIN, 'team-draft'), `#!/bin/sh\n[ "$1" = json ] && cat <<'EOF'\n${JSON.stringify({ drafts })}\nEOF\n`, { mode: 0o755 });
fs.writeFileSync(path.join(BIN, 'team-gmail'), `#!/bin/sh\necho "$@" >> "${T}/gmail.log"\n[ "$1" = get ] && cat <<'EOF'\n${JSON.stringify({ exists: true, html: '<p><b>Hi</b></p><ul><li>a</li></ul><script>x()</script>' })}\nEOF\n`, { mode: 0o755 });
async function get(url) {
  let code = 0, body = '';
  await draftsRoute({ url, method: 'GET', headers: {} }, { writeHead: (c) => { code = c; }, end: (b) => { body = b; } }, url.split('?')[0]);
  return { code, d: JSON.parse(body) };
}
assert.deepEqual(await get('/api/drafts/body?id=1'), { code: 200, d: { html: '<p><b>Hi</b></p><ul><li>a</li></ul>', rich: true } });
assert.deepEqual(await get('/api/drafts/body?id=2'), { code: 200, d: { html: '', rich: false } }); // Gmail holds the older text
assert.deepEqual(await get('/api/drafts/body?id=3'), { code: 200, d: { html: '', rich: false } });
assert.equal((await get('/api/drafts/body')).code, 400);
await get('/api/drafts/body?id=1'); // cached: Gmail is not asked again
assert.equal(fs.readFileSync(path.join(T, 'gmail.log'), 'utf8').trim().split('\n').length, 1);
assert.equal(fs.readFileSync(path.join(T, 'gmail.log'), 'utf8').trim(), 'get r-1'); // read-only: only `get`, never update or send

// --- Send: a Slack draft is not out when the tool returns, it was handed to an agent, and the page is told to whom;
// a calendar draft answers with its links; a Gmail send with neither; a refusal comes back as the tool said it
fs.writeFileSync(path.join(BIN, 'team-draft'), `#!/bin/sh
echo "$@" >> "${T}/draft.log"
[ "$1" = send ] || exit 0
case "$2" in
  4) echo '{"sent": false, "handed": "ana", "at": "2026-12-01T10:02:03"}' ;;
  5) echo '{"sent": true, "eventLink": "https://cal.example/e", "meetLink": ""}' ;;
  6) echo sent ;;
  *) echo 'nobody can send draft #7 in Slack right now: ana is not running. Nothing was sent or queued.' >&2; exit 1 ;;
esac
`, { mode: 0o755 });
async function post(url, body) {
  const { Readable } = await import('node:stream');
  const req = Readable.from([JSON.stringify(body)]); req.url = url; req.method = 'POST'; req.headers = { 'content-type': 'application/json' };
  let code = 0, out = '';
  await draftsRoute(req, { writeHead: (c) => { code = c; }, end: (b) => { out = b; } }, url);
  return { code, d: JSON.parse(out) };
}
assert.deepEqual(await post('/api/drafts/send', { id: 4 }), { code: 200, d: { ok: true, handed: { by: 'ana', at: '2026-12-01T10:02:03' } } });
assert.deepEqual(await post('/api/drafts/send', { id: 5 }), { code: 200, d: { ok: true, made: { eventLink: 'https://cal.example/e', meetLink: '' } } });
assert.deepEqual(await post('/api/drafts/send', { id: 6 }), { code: 200, d: { ok: true } });
const no = await post('/api/drafts/send', { id: 7 });
assert.equal(no.code, 502); assert.match(no.d.error, /nobody can send draft #7 in Slack right now: ana is not running\. Nothing was sent or queued/);
assert.deepEqual(fs.readFileSync(path.join(T, 'draft.log'), 'utf8').trim().split('\n'), ['send 4 --by-owner', 'send 5 --by-owner', 'send 6 --by-owner', 'send 7 --by-owner']); // always his own send, never another command

fs.rmSync(T, { recursive: true, force: true });
console.log('drafts-api: ok');
