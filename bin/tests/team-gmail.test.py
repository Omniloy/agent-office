#!/usr/bin/env python3
"""team-gmail update against a fake Gmail on localhost, in a scratch HOME: an edited reply keeps the mail it quotes,
whichever tool wrote the draft and however it wrote the signature's links, and a draft that cannot be told apart is
left as it was. team-draft then sends it. Run: python3 bin/tests/team-gmail.test.py"""
import base64, email, email.policy, json, os, shutil, subprocess, sys, tempfile, threading, unittest
from email.message import EmailMessage
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
S = {"raw": b"", "puts": 0, "sent": 0}
class G(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def out(self, b):
        b = json.dumps(b).encode(); self.send_response(200); self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b)
    def do_GET(self): self.out({"id": "d1", "message": {"id": "m1", "threadId": "t1", "raw": base64.urlsafe_b64encode(S["raw"]).decode()}})
    def body(self): return self.rfile.read(int(self.headers.get("Content-Length") or 0))
    def do_PUT(self):
        m = json.loads(self.body())["message"]; S["raw"] = base64.urlsafe_b64decode(m["raw"]); S["puts"] += 1; S["thread"] = m["threadId"]; self.out({"message": {"id": "m2"}})
    def do_POST(self):
        self.body()
        if self.path == "/token": return self.out({"access_token": "x"})
        S["sent"] += 1; self.out({"id": "m3", "threadId": "t1"})
srv = ThreadingHTTPServer(("127.0.0.1", 0), G); threading.Thread(target=srv.serve_forever, daemon=True).start(); URL = f"http://127.0.0.1:{srv.server_port}"
SIG_TEXT = "Sam Example\nFounder\nLinkedIn: https://www.linkedin.com/in/sam/ Acme: https://www.acme.example/"
def sig(wrap=lambda u: u, attrs=""): return f'<p><b>Sam Example</b><br>Founder<br><a href="{wrap("https://www.linkedin.com/in/sam/")}"{attrs}>LinkedIn</a> <a href="{wrap("https://www.acme.example/")}"{attrs}>Acme</a></p>'
REDIRECT = lambda u: f"https://www.google.com/url?q={u}&amp;source=gmail&amp;ust=1797414137431000&amp;sa=E"
ENCODED = lambda u: "https://www.google.com/url?q=" + u.replace(":", "%3A").replace("/", "%2F") + "&amp;sa=D"
LONG = "<p>" + "An older line of the thread. " * 40 + "</p>" + sig()   # what is quoted carries the same signature
GMAIL = f'<br><div class="gmail_extra"><div>On Tue, Dec 15, 2026, Pat wrote:<br><blockquote class="gmail_quote">{LONG}</blockquote></div></div>'
WEB = f'<br><div class="gmail_quote gmail_quote_container"><div dir="ltr" class="gmail_attr">On Tue, Pat wrote:<br></div><blockquote class="gmail_quote">{LONG}</blockquote></div>'
class T(unittest.TestCase):
    def setUp(self):
        H = self.H = tempfile.mkdtemp(prefix="gmail-"); self.addCleanup(shutil.rmtree, H, True); B = f"{H}/.local/bin"; os.makedirs(B); D = f"{H}/.omniloy-biz"; os.makedirs(D); os.makedirs(f"{H}/.omniloy-team")
        C = f"{H}/.google_workspace_mcp/credentials"; os.makedirs(C)
        for f in os.listdir(f"{ROOT}/bin"):
            if os.path.isfile(f"{ROOT}/bin/{f}"): shutil.copy(f"{ROOT}/bin/{f}", B)
        s = open(f"{B}/team-gmail").read(); self.assertIn("https://gmail.googleapis.com/gmail/v1/users/me", s)
        open(f"{B}/team-gmail", "w").write(s.replace("https://gmail.googleapis.com/gmail/v1/users/me", URL)); os.chmod(f"{B}/team-gmail", 0o755)
        json.dump({"name": "Biz", "gmailAccount": "sam@acme.example", "lead": "", "personas": []}, open(f"{D}/team.json", "w")); json.dump([], open(f"{H}/.omniloy-team/floors.json", "w"))
        json.dump({"name": "Sam Example", "title": "Founder", "links": [{"label": "LinkedIn", "url": "https://www.linkedin.com/in/sam/"}, {"label": "Acme", "url": "https://www.acme.example/"}], "appSeparator": " ", "ownSeparator": " | "}, open(f"{D}/signature.json", "w"))
        json.dump({"client_id": "c", "client_secret": "s", "refresh_token": "r", "token_uri": f"{URL}/token"}, open(f"{C}/sam@acme.example.json", "w"))
        S.update(raw=b"", puts=0, sent=0); self.env = {**os.environ, "HOME": H, "PATH": f"{B}:/usr/bin:/bin:" + os.path.dirname(sys.executable)}; self.B = B; self.D = D
    def draft(self, html, plain=None):
        m = EmailMessage(); m["To"] = "pat@example.com"; m["Subject"] = "Re: Hi"; m["In-Reply-To"] = "<a@b>"
        if plain is None: m.set_content(html, subtype="html")
        else: m.set_content(plain); m.add_alternative(html, subtype="html")
        S["raw"] = m.as_bytes()
    def update(self, text):
        f = f"{self.H}/t.txt"; open(f, "w").write(text); return subprocess.run([sys.executable, f"{self.B}/team-gmail", "update", "d1", f, "Re: Hi"], env=self.env, capture_output=True, text=True)
    def now(self, kind="html"):
        m = email.message_from_bytes(S["raw"], policy=email.policy.default); self.assertEqual(m["In-Reply-To"], "<a@b>"); p = m.get_body((kind,)); return p.get_content().replace("\r", "") if p else None
    def test_the_quote_stays_however_the_signature_is_written(self):
        for wrap in (lambda u: u, REDIRECT, ENCODED):
            for quote in (GMAIL, WEB):
                for attrs in ("", ' target="_blank"'):
                    self.draft("<p>Old text.</p><p>Best,</p>" + sig(wrap, attrs) + quote); r = self.update("New text.\n\nBest,\n\n" + SIG_TEXT); self.assertEqual(r.returncode, 0, r.stderr)
                    h = self.now(); self.assertTrue(h.startswith("<p>New text.</p>")); self.assertNotIn("Old text", h); self.assertIn(quote[4:], h); self.assertEqual(h.count("Sam Example"), 2, "his and the quoted one")
    def test_no_signature_and_a_signature_only_in_the_quote(self):
        self.draft("<p>Old text.</p>" + GMAIL); r = self.update("New text."); self.assertEqual(r.returncode, 0, r.stderr)
        h = self.now(); self.assertNotIn("Old text", h); self.assertIn(GMAIL[4:], h, "cut at the quote, never at the signature inside it")
    def test_a_bare_quote_keeps_the_line_above_it(self):
        self.draft(f"<p>Old text.</p><p>On Tue, Pat wrote:</p><blockquote>{LONG}</blockquote>"); self.assertEqual(self.update("New text.").returncode, 0)
        h = self.now(); self.assertNotIn("Old text", h); self.assertIn("<p>On Tue, Pat wrote:</p><blockquote>", h)
    def test_a_plain_mail_made_much_shorter(self):
        self.draft("<p>" + "Old text. " * 90 + "</p>"); self.assertEqual(self.update("New.").returncode, 0); self.assertEqual(self.now().strip(), "<p>New.</p>")
    def test_the_plain_text_keeps_its_quote(self):
        self.draft("<p>Old text.</p>" + sig(REDIRECT) + GMAIL, "Old text.\n\nOn Tue, Dec 15, 2026, Pat <pat@example.com>\nwrote:\n\n> An older line.\n> Another.\n"); self.assertEqual(self.update("New text.").returncode, 0)
        self.assertEqual(self.now("plain").strip(), "New text.\n\nOn Tue, Dec 15, 2026, Pat <pat@example.com>\nwrote:\n\n> An older line.\n> Another.")
    def test_what_cannot_be_told_apart_is_left_alone(self):
        self.draft("<p>Old text.</p><p>---------- Forwarded message ---------<br>From: Pat<br>" + "A line. " * 90 + "</p>"); was = S["raw"]; r = self.update("New text.")
        self.assertNotEqual(r.returncode, 0); self.assertIn("not replacing it", r.stderr); self.assertEqual((S["puts"], S["raw"]), (0, was))
    def test_edit_then_send_from_the_panel(self):
        def td(*a): return subprocess.run([sys.executable, f"{self.B}/team-draft", *a], env=self.env, capture_output=True, text=True)
        self.draft("<p>Old text.</p>" + sig(REDIRECT) + GMAIL); f = f"{self.H}/b.txt"; open(f, "w").write("Old text.\n\n" + SIG_TEXT)
        r = td("add", "--from", "someone", "--channel", "gmail", "--to", "pat@example.com", "--subject", "Re: Hi", "--body-file", f, "--thread", "t1", "--draft-id", "d1"); self.assertEqual(r.returncode, 0, r.stderr)
        store = lambda: json.load(open(f"{self.D}/drafts.json"))["drafts"][0]
        d = json.load(open(f"{self.D}/drafts.json")); d["drafts"][0]["syncError"] = "an earlier one"; json.dump(d, open(f"{self.D}/drafts.json", "w"))
        open(f, "w").write("His text.\n\n" + SIG_TEXT); r = td("edit", "1", "--body-file", f); self.assertEqual(r.returncode, 0, r.stderr); self.assertTrue(store()["synced"]); self.assertNotIn("syncError", store())
        self.assertEqual(S["sent"], 0); r = td("send", "1", "--by-owner"); self.assertEqual(r.returncode, 0, r.stderr); self.assertEqual((S["sent"], store()["status"]), (1, "sent")); self.assertIn("His text", self.now()); self.assertIn("older line", self.now())
if __name__ == "__main__": unittest.main()
