// Agent limits: per account (Claude work, Claude personal, Codex, Antigravity, opencode, pi, Hermes) session/weekly
// usage, time to reset, and spend. CLIs billed per token show what they are billed through, never a made-up quota. Accounts come from ~/.omniloy-team/team.json. After each fetch the percentages
// and reset times (no token, no money) are saved to ~/.omniloy-team/limits.json for the office's Usage panel.
// Open: herdr-app do tab.new --name Limits --mod agent-limits
//   or: herdr-app do pane.split --direction right --mod agent-limits

import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, home, readTextFile, theme } from "herdr";

const POLL_MS = 3 * 60 * 1000; // refetch
const TICK_MS = 60 * 1000;     // recompute countdowns only

const DEFAULT_ACCOUNTS = [
  { id: "claude", name: "Claude", kind: "claude", configDir: "~/.claude" },
  { id: "codex", name: "Codex", kind: "codex", home: "~/.codex" },
];

const expand = (p) => (p ?? "").replace(/^~(?=$|\/)/, home());
const user = () => home().split("/").filter(Boolean).pop();

function until(ts, now) {
  if (ts == null) return null;
  const ms = ts - now;
  if (ms <= 0) return "reset due";
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${m % 60}m`;
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}
function ago(ts, now) {
  const m = Math.round((now - ts) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
}
const money = (minor, cur, exp = 2) =>
  minor == null ? "—" : `${(minor / 10 ** exp).toFixed(exp)} ${cur ?? ""}`.trim();

// ---------- Claude ----------
async function claudeService(configDir) {
  const dir = expand(configDir);
  if (dir === `${home()}/.claude`) return "Claude Code-credentials";
  const r = await exec("sh", ["-c", 'printf %s "$1" | (sha256sum 2>/dev/null || shasum -a 256)', "sh", dir]);
  return `Claude Code-credentials-${r.stdout.trim().slice(0, 8)}`;
}

async function claudeToken(configDir) {
  const service = await claudeService(configDir);
  let raw = null;
  const linux = (await exec("uname", ["-s"])).stdout.trim() === "Linux";
  const r = linux ? null : await exec("security", ["find-generic-password", "-s", service, "-a", user(), "-w"]).catch(() => null);
  if (r && r.code === 0) raw = r.stdout;
  if (!raw) raw = await readTextFile(`${expand(configDir)}/.credentials.json`).catch(() => null);
  if (!raw) return null;
  try {
    return JSON.parse(raw).claudeAiOauth ?? null;
  } catch {
    return null;
  }
}

async function loadClaude(acc) {
  const cred = await claudeToken(acc.configDir);
  if (!cred?.accessToken) return { state: "logout", note: `Not logged in. Run ${acc.id === "claude-personal" ? "claude-personal" : "claude"} and /login.` };
  const plan = [cred.subscriptionType, (cred.rateLimitTier ?? "").replace(/^default_claude_/, "")].filter(Boolean).join(" · ");
  if (cred.expiresAt && cred.expiresAt < Date.now())
    return { state: "expired", plan, note: "Token expired. Open that Claude to refresh it." };
  const res = await fetch("https://api.anthropic.com/api/oauth/usage", {
    headers: { Authorization: `Bearer ${cred.accessToken}`, "anthropic-beta": "oauth-2025-04-20" },
  });
  if (res.status === 401) return { state: "expired", plan, note: "Token rejected. Open that Claude to refresh it." };
  if (res.status === 429) return { state: "busy", plan, note: "Usage API busy (429)" };
  if (!res.ok) return { state: "error", plan, note: `Usage API ${res.status}` };
  const u = await res.json();
  const rows = [];
  const ts = (s) => (s ? Date.parse(s) : null);
  if (u.five_hour) rows.push({ label: "Session (5h)", pct: u.five_hour.utilization ?? 0, reset: ts(u.five_hour.resets_at) });
  else rows.push({ label: "Session (5h)", pct: null, reset: null, note: "not reported" });
  if (u.seven_day) rows.push({ label: "Weekly", pct: u.seven_day.utilization ?? 0, reset: ts(u.seven_day.resets_at) });
  for (const [k, name] of [["seven_day_opus", "Weekly · Opus"], ["seven_day_sonnet", "Weekly · Sonnet"]])
    if (u[k]) rows.push({ label: name, pct: u[k].utilization ?? 0, reset: ts(u[k].resets_at), sub: true });
  for (const l of u.limits ?? [])
    if (l.kind === "weekly_scoped" && l.scope?.model?.display_name)
      rows.push({ label: `Weekly · ${l.scope.model.display_name}`, pct: l.percent ?? 0, reset: ts(l.resets_at), sub: true });

  const sp = u.spend;
  const ex = u.extra_usage;
  let spend;
  if (sp) {
    const cur = sp.used?.currency ?? sp.limit?.currency;
    spend = {
      used: money(sp.used?.amount_minor, cur, sp.used?.exponent),
      limit: sp.limit ? money(sp.limit.amount_minor, cur, sp.limit.exponent) : "no cap",
      pct: sp.percent ?? 0,
      status: sp.enabled ? "extra usage on" : `extra usage off${sp.disabled_reason ? ` (${sp.disabled_reason.replace(/_/g, " ")})` : ""}`,
    };
  } else if (ex) {
    spend = {
      used: ex.used_credits != null ? `${ex.used_credits} ${ex.currency ?? ""}` : "—",
      limit: ex.monthly_limit != null ? `${ex.monthly_limit / 100} ${ex.currency ?? ""}` : "no cap",
      pct: ex.utilization ?? 0,
      status: ex.is_enabled ? "extra usage on" : "extra usage off",
    };
  }
  return { state: "ok", plan, rows, spend, asOf: Date.now() };
}

// ---------- Codex ----------
const SCAN = `cd "$1" 2>/dev/null || exit 3
for f in $(ls -t sessions/*/*/*/rollout-*.jsonl 2>/dev/null | head -30); do
  l=$(grep '"rate_limits"' "$f" | tail -1)
  if [ -n "$l" ]; then stat -c %Y "$f" 2>/dev/null || stat -f %m "$f"; printf '%s\\n' "$l"; exit 0; fi
done
exit 4`;

function findKey(o, key) {
  if (!o || typeof o !== "object") return null;
  if (key in o) return o[key];
  for (const v of Object.values(o)) {
    const r = findKey(v, key);
    if (r) return r;
  }
  return null;
}
const windowName = (m) => (m === 300 ? "Session (5h)" : m === 10080 ? "Weekly" : m >= 1440 ? `${Math.round(m / 1440)}d window` : `${Math.round(m / 60)}h window`);

async function loadCodex(acc) {
  const dir = expand(acc.home ?? "~/.codex");
  const auth = await readTextFile(`${dir}/auth.json`).catch(() => null);
  if (!auth) return { state: "logout", note: "Not logged in. Run codex login." };
  const r = await exec("sh", ["-c", SCAN, "sh", dir]);
  if (r.code !== 0) return { state: "error", note: "No Codex session with limits yet. Run any codex prompt." };
  const [mtime, ...rest] = r.stdout.split("\n");
  let rl;
  try {
    rl = findKey(JSON.parse(rest.join("\n")), "rate_limits");
  } catch {
    return { state: "error", note: "Could not parse Codex session log" };
  }
  const rows = [];
  for (const w of [rl?.primary, rl?.secondary].filter(Boolean))
    rows.push({ label: windowName(w.window_minutes), pct: w.used_percent ?? 0, reset: w.resets_at ? w.resets_at * 1000 : null, mins: w.window_minutes });
  rows.sort((a, b) => (a.mins ?? 0) - (b.mins ?? 0));
  if (!rows.some((x) => x.mins === 300)) rows.unshift({ label: "Session (5h)", pct: null, reset: null, note: "not on this plan" });
  const c = rl?.credits;
  const spend = c
    ? { used: c.unlimited ? "unlimited" : `${c.balance ?? 0} credits left`, limit: c.has_credits ? "credits on" : "no credits", pct: null, status: rl.spend_control_reached ? "spend cap reached" : rl.rate_limit_reached_type ? `limited: ${rl.rate_limit_reached_type}` : "within limits" }
    : null;
  return { state: "ok", plan: rl?.plan_type ?? "", rows, spend, asOf: Number(mtime) * 1000, stale: true };
}

// ---------- Antigravity ----------
// What agy itself reports: `agy usage --json`, with the sign-in agy already has (no new login, no token read here),
// run with the env the office starts agy with (team.json runtimes.antigravity.env, e.g. AGY_ADC_AUTH=true) and its log
// sent to /dev/null so the poll leaves no log files and does not move ~/.gemini/antigravity-cli/cli.log.
// On Google Cloud ADC agy has no plan quota ("no quota summary is available"): tokens are billed to the ADC quota
// project, which is shown instead of made-up percentages.
const AGY_BIN = "~/.local/bin/agy";

// The office's accounts list may not name Antigravity: when the team has an antigravity runtime, it goes right after Codex.
export function withAntigravity(accounts, team) {
  const list = Array.isArray(accounts) ? accounts.slice() : [];
  const rt = team?.runtimes?.antigravity;
  if (!rt || list.some((a) => a.kind === "antigravity")) return list;
  const acc = { id: "antigravity", name: "Antigravity", kind: "antigravity", env: rt.env ?? {} };
  let at = -1;
  list.forEach((a, i) => { if (a.kind === "codex") at = i; });
  list.splice(at < 0 ? list.length : at + 1, 0, acc);
  return list;
}

const agyTime = (v) => (v == null ? null : typeof v === "string" ? Date.parse(v) || null : typeof v === "number" ? (v < 1e12 ? v * 1000 : v) : v.seconds != null ? Number(v.seconds) * 1000 : null);

// Quota buckets anywhere in agy's JSON: an object with remainingFraction (protobuf drops it at 0, so a bucket with an
// id and a reset time but no fraction is used up) or a used percent. A group ({name, buckets}) names its buckets.
// Signed in with a Google plan, agy reports groups of models that share a 5-hour and a weekly limit: the first group
// (Gemini) gives the card's main "Session (5h)" and "Weekly" rows, like Claude and Codex; other groups are sub rows.
// A reset time at the epoch (an untouched bucket) is no reset time.
const AGY_WINDOW = { "5h": "Session (5h)", weekly: "Weekly" };
export function parseAgyUsage(json) {
  const found = [];
  const walk = (o, group) => {
    if (Array.isArray(o)) return o.forEach((x) => walk(x, group));
    if (!o || typeof o !== "object") return;
    const name = o.displayName ?? o.display_name ?? (Array.isArray(o.buckets) ? o.name : undefined);
    const frac = o.remainingFraction ?? o.remaining_fraction;
    const used = o.usedPercent ?? o.used_percent;
    const reset = o.resetTime ?? o.reset_time ?? o.quotaResetTime ?? o.quota_reset_time;
    const isBucket = typeof frac === "number" || typeof used === "number" || ((o.bucketId ?? o.bucket_id ?? (o.window != null ? o.id : null)) != null && reset != null);
    if (isBucket && o.disabled === true) return;   // a bucket that does not apply now (the group's weekly limit is hit): its 0% would read as room left
    if (isBucket) {
      const pct = typeof used === "number" ? used : Math.round((1 - (typeof frac === "number" ? frac : 0)) * 1000) / 10;
      const r = agyTime(reset);
      const row = { pct: Math.max(0, Math.min(100, pct)), reset: r && r > 0 ? r : null };
      const window = AGY_WINDOW[String(o.window ?? "").toLowerCase()];
      if (window) return found.push({ ...row, group, window });
      const win = o.refreshWindowLabel ?? o.refresh_window_label;
      const base = name ?? o.bucketId ?? o.bucket_id ?? group ?? "Quota";
      found.push({ ...row, label: [group && name && group !== name ? `${group} · ${base}` : base, win ? `(${win})` : ""].filter(Boolean).join(" ") });
      return;
    }
    for (const v of Object.values(o)) walk(v, name ?? group);
  };
  walk(json, null);
  const first = found.find((b) => b.window)?.group;
  const rows = found.map(({ group, window, ...r }) => !window ? r
    : group === first ? { label: window, ...r } : { label: `${window} · ${group ?? "Other models"}`, ...r, sub: true });
  if (first === undefined) return rows;
  const order = (r) => (r.sub ? 2 : 0) + (String(r.label).startsWith("Session (5h)") ? 0 : 1);
  return rows.sort((x, y) => order(x) - order(y));
}

async function adcProject(env) {
  if (env.GOOGLE_CLOUD_PROJECT) return env.GOOGLE_CLOUD_PROJECT;
  const f = env.GOOGLE_APPLICATION_CREDENTIALS || `${expand(env.CLOUDSDK_CONFIG || "~/.config/gcloud")}/application_default_credentials.json`;
  const raw = await readTextFile(expand(f)).catch(() => null);
  try {
    return (raw && JSON.parse(raw).quota_project_id) || null; // only the project id is kept, nothing else from that file
  } catch {
    return null;
  }
}

export async function loadAntigravity(acc) {
  const env = acc.env ?? {};
  const bin = expand(acc.bin ?? AGY_BIN);
  const adc = String(env.AGY_ADC_AUTH ?? "") === "true";
  const pairs = Object.entries(env).map(([k, v]) => `${k}=${v}`);
  const r = await exec("env", [...pairs, bin, "--log-file", "/dev/null", "usage", "--json"]).catch((e) => ({ code: 127, stdout: "", stderr: String(e?.message ?? e) }));
  const err = (r.stderr || r.stdout || "").trim().replace(/^Error:\s*/, "").split("\n")[0].slice(0, 120);
  if (r.code === 0) {
    let j;
    try {
      j = JSON.parse(r.stdout);
    } catch {
      return { state: "error", note: "Could not parse agy usage" };
    }
    const rows = parseAgyUsage(j);
    const plan = adc ? "Google Cloud ADC" : (j.tier ?? j.plan ?? j.userTier ?? "Google account · plan quota");
    if (rows.length) return { state: "ok", plan: typeof plan === "string" ? plan : "", rows, asOf: Date.now() };
    return { state: "ok", plan: typeof plan === "string" ? plan : "", rows: [], info: "agy reports no quota buckets for this account.", asOf: Date.now() };
  }
  if (/no quota summary/i.test(err) && adc) {
    const project = await adcProject(env);
    return { state: "ok", plan: "Google Cloud ADC", rows: [], asOf: Date.now(),
      info: `Billed per token to GCP project ${project ?? "(ADC quota project)"}; no plan quota to show.` };
  }
  if (/sign in/i.test(err)) return { state: "logout", note: "Not signed in. Run agy and sign in (or use Google Cloud ADC: AGY_ADC_AUTH=true)." };
  if (r.code === 127 || /no such file|not found/i.test(err)) return { state: "logout", note: "agy not installed (~/.local/bin/agy)." };
  return { state: "error", note: err ? `agy usage: ${err}` : `agy usage exited ${r.code}` };
}

// ---------- Per-token CLIs: opencode, pi, Hermes ----------
// None of them has a plan quota: each is billed per token through the provider it is set up with. The card says which
// provider and model; for OpenRouter it also shows the key's spend and the account's credits, read with the key that
// CLI already has (never printed, never saved, never sent anywhere but OpenRouter). One OpenRouter read per key per
// 10 minutes, whatever the number of cards and refreshes.
const OR_TTL = 10 * 60 * 1000;
const orCache = new Map(); // key -> { at, p }
const usd = (n) => (n == null ? "—" : `$${Number(n).toFixed(2)}`);

// A key as these CLIs store it: the key itself, "!command" that prints it (pi), or an environment variable's name.
export async function resolveKey(v) {
  if (!v || typeof v !== "string") return null;
  if (v.startsWith("!")) {
    const r = await exec("sh", ["-c", v.slice(1)]).catch(() => null);
    return r && r.code === 0 ? r.stdout.trim() || null : null;
  }
  if (/^[A-Z_][A-Z0-9_]*$/.test(v)) {
    const r = await exec("printenv", [v]).catch(() => null);
    return r && r.code === 0 ? r.stdout.trim() || null : null;
  }
  return v.trim();
}

async function openRouterFetch(key) {
  const get = async (path) => {
    const res = await fetch(`https://openrouter.ai/api/v1/${path}`, { headers: { Authorization: `Bearer ${key}` } });
    if (!res.ok) {
      let msg = "";
      try { msg = (await res.json())?.error?.message ?? ""; } catch {}
      return { status: res.status, msg };
    }
    return { status: 200, data: (await res.json())?.data ?? {} };
  };
  const k = await get("key");
  if (k.status !== 200) return { error: `OpenRouter key rejected (${k.status}${k.msg ? `: ${k.msg}` : ""})` };
  const c = await get("credits");
  return { key: k.data, credits: c.status === 200 ? c.data : null };
}
export function openRouter(key, now = Date.now()) {
  const hit = orCache.get(key);
  if (hit && now - hit.at < OR_TTL) return hit.p;
  const p = openRouterFetch(key).catch((e) => ({ error: `OpenRouter: ${String(e?.message ?? e).slice(0, 80)}` }));
  orCache.set(key, { at: now, p });
  return p;
}

// OpenRouter's numbers as a card: spend of this key, credits left on the account, and the key's own cap if it has one
// (the only real percentage there is).
export function openRouterCard(or, base) {
  if (or.error) return { ...base, state: "error", note: or.error };
  const k = or.key ?? {}, c = or.credits;
  const rows = [];
  if (k.limit != null && k.limit > 0)
    rows.push({ label: `Key cap ${usd(k.limit)}${k.limit_reset ? ` (${k.limit_reset})` : ""}`, pct: Math.min(100, ((k.limit - (k.limit_remaining ?? 0)) / k.limit) * 100), reset: null });
  const left = c && c.total_credits != null ? c.total_credits - (c.total_usage ?? 0) : null;
  return { ...base, state: "ok", rows, asOf: Date.now(),
    spend: { used: `${usd(k.usage_weekly)} this week`, limit: left != null ? `${usd(left)} credits left` : "credits not shown", pct: null,
      status: `key: ${usd(k.usage_daily)} today · ${usd(k.usage_monthly)} this month · ${usd(k.usage)} all time${k.limit == null ? " · no key cap" : ""}` } };
}

const readJson = async (f) => {
  const raw = await readTextFile(expand(f)).catch(() => null);
  if (raw == null) return null;
  try {
    return JSON.parse(raw.replace(/^\s*\/\/.*$/gm, ""));
  } catch {
    return null;
  }
};
const PROVIDER = { openrouter: "OpenRouter", anthropic: "Anthropic", openai: "OpenAI", google: "Google", nous: "Nous Portal" };
const perToken = (provider, model) => `Billed per token through ${PROVIDER[provider] ?? provider}${model ? ` (${model})` : ""}; no plan quota.`;

async function viaProvider(auth, provider, model, plan) {
  const base = { plan, info: perToken(provider, model) };
  if (provider === "openrouter") {
    const key = await resolveKey(auth?.openrouter?.key ?? auth?.openrouter?.apiKey);
    if (!key) return { ...base, state: "error", note: "OpenRouter key not readable" };
    return openRouterCard(await openRouter(key), base);
  }
  return { ...base, state: "ok", rows: [], asOf: Date.now() };
}

export async function loadOpencode(acc) {
  const auth = await readJson(acc.auth ?? "~/.local/share/opencode/auth.json");
  const cfg = (await readJson(`${acc.configDir ?? "~/.config/opencode"}/opencode.json`)) ?? (await readJson(`${acc.configDir ?? "~/.config/opencode"}/opencode.jsonc`)) ?? {};
  const model = typeof cfg.model === "string" ? cfg.model : "";
  const providers = Object.keys(auth ?? {});
  const provider = (model.includes("/") && model.split("/")[0]) || (providers.includes("openrouter") ? "openrouter" : providers[0]);
  if (!provider) return { state: "logout", note: "Not set up on this Mac (no provider: opencode auth login)." };
  return viaProvider(auth, provider, model.split("/").slice(1).join("/"), provider === "openrouter" ? "OpenRouter · per token" : `${provider} · per token`);
}

export async function loadPi(acc) {
  const dir = acc.home ?? "~/.pi/agent";
  const auth = await readJson(`${dir}/auth.json`);
  const settings = (await readJson(`${dir}/settings.json`)) ?? {};
  const providers = Object.keys(auth ?? {});
  const provider = settings.defaultProvider || (providers.includes("openrouter") ? "openrouter" : providers[0]);
  if (!provider) return { state: "logout", note: "Not set up on this Mac (no provider: /login inside pi, or a provider key)." };
  return viaProvider(auth, provider, settings.defaultModel ?? "", provider === "openrouter" ? "OpenRouter · per token" : `${provider} · per token`);
}

export async function loadHermes(acc) {
  const dir = expand(acc.home ?? "~/.hermes");
  const yml = await readTextFile(`${dir}/config.yaml`).catch(() => null);
  if (yml == null) return { state: "logout", note: "Not set up on this Mac (no ~/.hermes/config.yaml: run hermes setup)." };
  const pick = (k) => (yml.match(new RegExp(`^\\s+${k}:\\s*["']?([^"'\\s#]+)`, "m")) ?? [])[1] ?? "";
  const provider = pick("provider") || "its configured provider", model = pick("default");
  let auth = null;
  if (provider === "openrouter") {
    const env = await readTextFile(`${dir}/.env`).catch(() => "");
    const m = (env ?? "").match(/^OPENROUTER_API_KEY=["']?([^"'\s]+)/m);
    auth = { openrouter: { key: m ? m[1] : "OPENROUTER_API_KEY" } };
  }
  return viaProvider(auth, provider, model, provider === "openrouter" ? "OpenRouter · per token" : `${provider} · per token`);
}

export async function loadAccount(a) {
  switch (a.kind) {
    case "codex": return loadCodex(a);
    case "antigravity": return loadAntigravity(a);
    case "opencode": return loadOpencode(a);
    case "pi": return loadPi(a);
    case "hermes": return loadHermes(a);
    case "claude": case undefined: return loadClaude(a);
    default: return { state: "error", note: `No limits reader for ${a.kind}.` };
  }
}

// A busy usage API (429) keeps the last good numbers instead of blanking the card.
export function keepOnBusy(prev, next) {
  if (next?.state === "busy") return prev?.state === "ok" ? { ...prev, busy: next.note } : { ...next, state: "error" };
  return next;
}

// ---------- Snapshot for the office ----------
// The office's Usage panel shows the same numbers without asking anyone again: after each fetch, the percentages and
// reset times (never a token, never money) go to ~/.omniloy-team/limits.json. Written whole, then renamed.
export function snapshot(accounts, data, now = Date.now()) {
  return {
    asOf: now,
    accounts: accounts.map((a) => {
      const d = data[a.id] || {};
      return { id: a.id, name: a.name, kind: a.kind, state: d.state || "unknown", plan: d.plan || "", asOf: d.asOf || null, stale: !!d.stale,
        ...(d.info ? { note: d.info } : {}),
        rows: (d.rows || []).map((r) => ({ label: r.label, pct: r.pct ?? null, reset: r.reset ?? null, ...(r.sub ? { sub: true } : {}) })) };
    }),
  };
}
async function saveSnapshot(accounts, data) {
  const f = `${home()}/.omniloy-team/limits.json`;
  await exec("sh", ["-c", 'umask 077; printf %s "$2" > "$1.tmp" && mv "$1.tmp" "$1"', "sh", f, JSON.stringify(snapshot(accounts, data))]);
}

// ---------- View ----------
export default class Limits extends View {
  init(_props, cx) {
    this.accounts = DEFAULT_ACCOUNTS;
    this.data = {};
    this.loading = false;
    this.refresh(cx);
    cx.timer.every(POLL_MS, (cx) => this.refresh(cx));
    cx.timer.every(TICK_MS, (cx) => cx.notify());
  }

  refresh(cx) {
    if (this.loading) return;
    this.loading = true;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const raw = await readTextFile(`${home()}/.omniloy-team/team.json`).catch(() => null);
        const team = raw ? JSON.parse(raw) : null;
        const acc = team?.accounts;
        this.accounts = withAntigravity(Array.isArray(acc) && acc.length ? acc : DEFAULT_ACCOUNTS, team);
      } catch {}
      await Promise.all(
        this.accounts.map(async (a) => {
          try {
            this.data[a.id] = keepOnBusy(this.data[a.id], await loadAccount(a));
          } catch (e) {
            this.data[a.id] = { state: "error", note: String(e?.message ?? e).slice(0, 120) };
          }
          cx.notify();
        }),
      );
      this.loading = false;
      this.fetched = Date.now();
      await saveSnapshot(this.accounts, this.data).catch(() => {});
      cx.notify();
    });
  }

  bar(t, pct) {
    const p = Math.max(0, Math.min(100, pct ?? 0));
    const color = p >= 90 ? t.blocked : p >= 70 ? t.done : t.working;
    return div().h(6).w_full().rounded(3).bg(t.raised).child(div().h(6).rounded(3).bg(color).w(`${p}%`));
  }

  row(t, r, now, i) {
    return v_flex().id(`row-${i}`).gap(4).pl(r.sub ? 10 : 0)
      .child(h_flex().justify_between().text_size(r.sub ? 11.5 : 12.5)
        .child(h_flex().gap(8).items_center()
          .child(div().text_color(r.sub ? t.muted : t.foreground).child(r.label))
          .when(!!r.note, (el) => el.child(div().text_size(11).text_color(t.dim).child(`· ${r.note}`))))
        .child(h_flex().gap(10).flex_none()
          .child(div().text_color(t.foreground).font_semibold().child(r.pct == null ? "n/a" : `${Math.round(r.pct)}%`))
          .when(!!r.reset, (el) => el.child(div().text_color(t.dim).w(80).child(`↻ ${until(r.reset, now)}`)))))
      .when(r.pct != null, (el) => el.child(this.bar(t, r.pct)));
  }

  card(t, a, now) {
    const d = this.data[a.id];
    const head = h_flex().justify_between().items_center()
      .child(div().text_size(14).font_semibold().text_color(t.foreground).child(a.name))
      .child(div().text_size(11).text_color(t.dim).child(d?.plan ?? ""));
    let body;
    if (!d) body = div().text_color(t.dim).text_size(12).child("Loading…");
    else if (d.state !== "ok")
      body = div().text_size(12).text_color(d.state === "error" ? t.blocked : t.muted).child(d.note ?? d.state);
    else {
      body = v_flex().gap(10)
        .children(d.rows.map((r, i) => this.row(t, r, now, `${a.id}-${i}`)))
        .when(!!d.spend, (el) => el.child(
          v_flex().gap(2).pt(6).border_t(1).border_color(t.border).text_size(12)
            .child(h_flex().justify_between()
              .child(div().text_color(t.muted).child("Spend"))
              .child(div().text_color(t.foreground).child(d.spend.pct != null ? `${d.spend.used} / ${d.spend.limit}` : `${d.spend.used} · ${d.spend.limit}`)))
            .child(div().text_size(11).text_color(t.dim).child(d.spend.status))))
        .when(!!d.info, (el) => el.child(div().text_size(12).text_color(t.muted).child(d.info)))
        .child(div().text_size(10.5).text_color(t.dim).child(d.stale ? `From last Codex session · ${ago(d.asOf, now)}` : d.busy ? `${d.busy} · numbers from ${ago(d.asOf, now)}` : `Updated ${ago(d.asOf, now)}`));
    }
    return v_flex().id(`card-${a.id}`).gap(10).p(12).rounded(8).bg(t.background).border(1).border_color(t.border).child(head).child(body);
  }

  render(cx) {
    const t = theme();
    const now = Date.now();
    return v_flex().id("root").size_full().bg(t.surface).p(12).gap(12).overflow_y_scrollbar()
      .child(h_flex().justify_between().items_center()
        .child(div().text_size(15).font_semibold().text_color(t.foreground).child("Agent limits"))
        .child(div().id("refresh").px(10).py(4).rounded(6).text_size(12).bg(t.raised).text_color(t.foreground)
          .hover((s) => s.bg(t.hover))
          .on_click((_e, cx) => this.refresh(cx))
          .child(this.loading ? "Refreshing…" : "Refresh")))
      .children(this.accounts.map((a) => this.card(t, a, now)));
  }
}
