# Setting up the agent office: guide for the installing agent

You are an agent (Claude Code, Codex or similar) and a person asked you to set up this repo on their Mac. Follow
this guide from the top. It is written for you, not for them: talk to them in their language, in short plain
sentences, and only about what they need to decide or do.

## Ground rules

1. **Ask, do not assume.** Every item marked **ASK** is the user's decision. Ask the open ones together, early, so
   they are not interrupted ten times. Recommend an option when you have a reason.
2. **Do the work yourself.** The user asked you to set this up: install the programs it needs (Node, Herdr, the
   agent CLIs, Tailscale) and run the sign-in commands yourself, saying in one line what you are installing as you
   go. Hand something to the user only when you cannot do it: a command that needs their Mac password, a sign-in
   that needs their browser or a code on their phone, or a secret. Then give them the exact command to paste in
   their terminal (in Claude Code they can type `! <command>` in the prompt) and continue when they say it is done.
   Downloads over 1 GB (voice) still get a question first.
3. **Secrets are the user's hands only.** Tokens and passwords are typed by the user in their own terminal. You
   never ask them to paste a secret in the chat, and you never print, log or write one to a file.
4. **Do not start the team's agents without a go-ahead.** Each person on a floor is an agent session that spends
   the user's subscription.
5. **Verify each step** with the command given, and tell the user what you verified and what you could not.
   Never say "should work".
6. **Stop on anything surprising**: an existing install you did not expect, a port in use by something else, a
   refusal from a security tool. Say what you found and ask.
7. This package is built for **macOS** (it uses launchd and the Keychain). On Linux, follow `setup/SETUP-linux.md`
   instead: it lists only the steps that differ and points back here for the rest. On Windows, tell the user it
   is not supported yet and stop, unless they only want a second machine (step 11).

## Step 1. Look, change nothing

Run these and keep the answers:

    uname -sm; sw_vers -productVersion; sysctl -n hw.memsize
    which node npm brew claude codex tailscale hc herdr-app; node --version
    ls -d ~/.omniloy-team ~/.omniloy-admin ~/.omniloy-office ~/.config/herdr-app 2>/dev/null
    python3 setup/install.py --check

- If `~/.omniloy-office/install.json` exists, this is an **update**: go to "Updating an existing install".
- If team folders exist but `install.json` does not, stop and ask: someone set this up by hand, and the installer
  will keep their team folders but replace apps, tools and panels.
- Check ports 4317, 5317 (its guest listener) and 4340 are free or already ours: `lsof -nP -iTCP:4317 -sTCP:LISTEN` (same for the
  others). If another program holds one, stop and ask.

## Step 2. Ask the decisions

Ask these in one go (use your question tool if you have one). Skip what step 1 already answered.

| # | ASK | Notes for you |
|---|---|---|
| 1 | Their first name as the agents should call them, and the language to answer them in | The id is the first name in lowercase letters (`ana`). It cannot be one of: lucia, daniel, marta, kenji, irene, pablo, elena, zeus. If it clashes, add an initial (`danielr`). |
| 2 | Which agent CLI the team runs on: Claude Code, Codex, or both | Offer only what makes sense from step 1. See "Claude Code, Codex or both" below. |
| 3 | Which floors they want people on from day one: Dev, Business, or both | Both floors are always installed; this only decides who you start in step 8. |
| 4 | Do they use Jira for the dev work? | If yes: site URL, their Atlassian email, and for each project a name, the Jira project key and the GitHub repos (`org/repo`). If no: cards live locally and Jira steps are skipped. |
| 6 | Do they want the office on their phone? | Needs Tailscale (free for personal use; a company network needs an invite from its admin). |
| 7 | Do they want to talk to the office by voice? | Local transcription. On Apple Silicon with 16 GB it downloads about 2 GB. |
| 8 | Is there another computer (a server, a second Mac) whose terminals they want inside Herdr? | Needs ssh access to it already working. If that computer has its own agent office, the two can also show up to each other as buildings (step 11). An office installed on such a connected machine gets only the Dev floor: `"machine": "connected"` in its config (`SETUP-linux.md`, "A connected machine"). |
| 9 | Do they want the optional **Miscelaneous floor** (port 4322): a verification-first dev team on a local board, the reference floor for mstack (our version of Lauren Tan's pstack, which every floor runs)? | Only with Claude Code. If yes: `"floors": ["misc"]` in the config, then the section "Miscelaneous floor (optional)" after step 11. Its people names (ines, gonzalo, lorena, alvaro) cannot be the owner id. |

### Claude Code, Codex or both

- **Only Claude Code installed or wanted**: everyone runs on `claude`.
- **Only Codex**: everyone runs on `codex`. Tell the user one difference: the office chat shows a Codex agent's
  screen text instead of its message log.
- **Both**: recommend Claude Code for Lucía, Daniel, Marta and Zeus, and Codex for Kenji, then
  ask if they want a different split. Put the exceptions in `assign` in the config.
- **Neither installed**: ask which they have a subscription for, and install it in step 3.
- If the user has the Claude in Chrome extension, after the install add `"--chrome"` right after `"claude"` in
  `runtimes.claude.argv` of each `team.json`: Marta verifies in the browser with it.

## Step 3. Install what is missing

Install these yourself, in this order, and verify each. Only stop for the user where a line says so.

1. **Homebrew** (only if you need it for Node or Tailscale and it is missing): the official command from
   https://brew.sh. It asks for the Mac password, which you cannot type: give the user the command to paste.
   If they would rather not install Homebrew, install Node from the official installer package or with nvm instead.
2. **Node 20 or newer**: `brew install node`. Verify: `node --version`.
3. **Herdr**: `curl -fsSL https://releases.herdr.dev/app/install.sh | sh`, then open it once (`open -a Herdr`) so
   it writes `~/.config/herdr-app` and installs its core. Verify: `hc ls` answers (if `hc` is not found, the
   installer in step 4 links it; rerun this check after).
4. **Agent CLI(s)** chosen in ASK 2, if missing. Use the vendor's current official instructions; at the time of
   writing: Claude Code `curl -fsSL https://claude.ai/install.sh | bash`, Codex `npm install -g @openai/codex`.
   **Sign in**: check first whether it is already signed in (`claude auth status` or a quick
   `claude -p "say ok"`; `codex login status`). If not, start the sign-in yourself (`claude auth login`,
   `codex login`): it opens the browser and the user only has to approve there. If your environment cannot open
   a browser or the command needs an interactive screen you do not have, give the user the one command to paste
   in their terminal. The same goes for `gh auth login` if the dev floor will work with GitHub and `gh auth status`
   says it is not signed in. Verify each sign-in with its status command before moving on.
5. Make sure `~/.local/bin` is on PATH for new shells: if `echo $PATH` lacks it, add
   `export PATH="$HOME/.local/bin:$PATH"` to `~/.zshrc` (tell the user you did).

## Step 4. Write the config and run the installer

Copy `setup/office.config.example.json` to `office.config.json` in the repo root (it is git-ignored) and fill it
from the answers. Leave out what does not apply: no Jira means no `jira` key and `"projects": []`; no phone means
no `tailscale` key (you add it in step 9). `runtimes` lists only the CLIs that are installed.

    python3 setup/install.py --config office.config.json --dry-run    # read what it would do
    python3 setup/install.py --config office.config.json
    python3 setup/install.py --config office.config.json --only-services   # the background services, with the user's yes
    python3 setup/install.py --check

Read the `NOTE:` lines the installer prints and act on them. The check will still say NO for the floors answering
until step 6; everything above that should be ok.

The installer looks at every destination before it writes anything. If it says live files were edited since the
last install, nothing was changed: read the diffs it points to with the user, and only with their yes run it again
with `--force` (each replaced file is backed up first) or `--keep <file>` for a file to leave as it is.

What the installer did (so you can tell the user): apps in `~/.omniloy-office`, tools in `~/.local/bin`, the team
folders, the floor registry `~/.omniloy-team/floors.json` (the one list of floors every app and tool reads; on a
computer that already runs floors the repo does not know, it is not written and a `NOTE:` says how to write it), role
instructions in `~/.claude/agents`, skills, Herdr panels and layout. With `--only-services` (the user's yes):
`com.omniloy.artifacts`, `com.omniloy.peer-link` and `com.omniloy.watchdog` (started now). Only if the user also wants
it, `--only-services --login-resume` writes `com.omniloy.office-up`: it runs `office-up` at the next login, where it
starts the floors and the watchdog and brings back the people who were running when the Mac went down, each in their
own previous conversation (paid sessions), so they pick up where they were.

## Step 5. Herdr layout

    herdr-app do layout.switch --name omniloy

The window gets a tab bar with Requests, Drafts, PRs, Board, Trace and Limits on the right. If the command is
refused, tell the user to pick the "omniloy" layout from Herdr's layout menu. The team spaces ("Dev Team",
"Olimpo") are created by the launchers in step 8; do not create them by hand.

## Step 6. Start the floors

    office-restart all
    office-restart status
    python3 setup/install.py --check

Open http://127.0.0.1:4317 (Dev) for the user (`open <url>`). Everyone shows as offline until step 8: that is
expected. Other floors (CRM 4319, Web 4320, Lab 4321, or the ones in `~/.omniloy-team/floors.json`) answer only once
their team folder exists; Zeus creates new floors.

## Step 7. Jira (only if ASK 4 was yes)

1. The user creates an API token at https://id.atlassian.com/manage-profile/security/api-tokens.
2. The user stores it in the Keychain **in their own terminal** (it prompts for the token, nothing is echoed):

       security add-generic-password -s herdr-jira -a <their Atlassian email> -w

3. Verify without printing anything secret: `team-jira search "project = <KEY> ORDER BY updated DESC" 3`.
4. Board ids (`productBoard`, `devBoard`) in `~/.omniloy-team/team.json` are optional; leave them `null` unless the
   user wants the two-board flow described in the Dev protocol. Tell them Lucía can fill them in later.

If the search fails with 401, the email or token is wrong: ask the user to repeat step 2. Never ask for the token.

## Step 8. Start the people (go-ahead required)

Tell the user what will start and that each is an agent session, then, for what they chose in ASK 3:

    omniloy-admin start        # Zeus, the superadmin: recommended always
    omniloy-team start         # Dev floor: lucia daniel marta kenji   (or name some: omniloy-team start lucia daniel)
    team-start gonzalo8 --runtime codex --restart   # anyone (a person or a temp), on any runtime in their team.json (`team-start --help`)

Every floor's team.json lists these runtimes: claude, codex, opencode, pi, hermes and antigravity. Each CLI other than Claude Code
needs its own install and sign-in, which the user does in their own terminal. Ask before installing any of them:
- opencode: `npm i -g opencode-ai`, then `opencode auth login`. So that it does not stop to ask for permission, allow
  its tools in `~/.config/opencode/opencode.json` (`"permission": {"bash": "allow", "edit": "allow"}`).
- pi: `npm i -g @mariozechner/pi-coding-agent`, then `/login` inside pi, or a provider key. For OpenRouter, the
  `openrouter` entry of `~/.pi/agent/auth.json` may be a command that reads the key where it already lives
  (`"key": "!<command>"`), so the key is never copied. Models OpenRouter has but pi does not list yet go in
  `~/.pi/agent/models.json` under `providers.openrouter.models`, with a `thinkingLevelMap` that hides the levels the
  model ignores (team-start and the office's Setup tab offer only the levels left) and
  `compat.openRouterRouting: {"sort": "throughput"}` for the fastest provider.
- Antigravity (`agy`): `curl -fsSL https://antigravity.google/cli/install.sh | bash`, then run `agy` once in your own
  terminal and sign in with the Google account that has the plan (Google AI Pro/Ultra): sessions run on its 5-hour and
  weekly quota (Herdr's Limits tab shows them) with no per-token bill. Do not set `AGY_ADC_AUTH=true`
  (`runtimes.antigravity.env`) unless you mean to bill a Google Cloud project per token through the gcloud ADC
  (`gcloud auth application-default login --project <id>`, Vertex AI enabled); signed in, it would override the plan. `agy models` lists the models it can use; agy names each one
  once per level (gemini-4-neon-high), and team-start offers it as one model with those levels (`--effort`).
  Its first interactive run shows a one-time setup (theme, then Google's terms): the user runs `agy` once in their own
  terminal and finishes it, or every session started by team-start waits on that screen.
- Hermes: `uv tool install --python 3.12 hermes-agent`, then `hermes setup` to choose the model.
The office reads each one's conversation (the SQLite stores of opencode and Hermes, the session files of pi and Codex),
so its chat shows the conversation for every runtime, not a copy of their terminal.

Verify: `omniloy-team ls` shows them running, Herdr shows the new spaces, and the office shows them at their desks
within a few seconds. Each agent reads its protocol and reports a short status; nobody changes code or tickets
until the user gives a task.

## Step 9. Phone (only if ASK 6 was yes)

1. **Tailscale on the Mac**: `brew install --cask tailscale` or the Mac App Store. The user opens it and signs in;
   to join a company network they accept the admin's invite. Verify: `tailscale status` (the CLI may be
   `/Applications/Tailscale.app/Contents/MacOS/Tailscale`).
2. HTTPS must be enabled for the tailnet (admin console: DNS > MagicDNS on, HTTPS certificates on). If
   `tailscale serve` complains, this is why; on a company network only the admin can switch it on.
3. Open the doors, one per port (the servers keep listening on 127.0.0.1 only):

       tailscale serve --bg --https=4317 http://127.0.0.1:4317     # and one line like it for each other floor with a team
       tailscale serve --bg --https=4340 http://127.0.0.1:4340

4. Who may come in: write `~/.omniloy-team/remote.json` as
   `{"host": "<this Mac's name>.<tailnet>.ts.net", "logins": ["<the user's Tailscale login>"]}`.
   Host: `tailscale status --json` (field `Self.DNSName`, without the final dot). Login: the account they signed in
   with. Add it to `office.config.json` under `tailscale` too, so updates keep it. Then `office-restart all` and
   `launchctl kickstart -k gui/$(id -u)/com.omniloy.artifacts`.
5. **On the phone**: install Tailscale, sign in with the same account, open `https://<host>:4317/` in Safari,
   Share > Add to Home Screen, open it from the new icon, and in More switch notifications on.
6. Verify from the Mac: `curl -s -o /dev/null -w "%{http_code}" https://<host>:4317/` gives 200. You cannot test the
   phone itself: ask the user to confirm it opens.

Never widen the door: no `tailscale funnel`, no listening on 0.0.0.0, no extra logins the user did not name.

## Step 10. Voice (only if ASK 7 was yes)

Follow `~/.omniloy-office/team-office/voice/SETUP.md` on this Mac. It picks the engine from the hardware (Apple
Silicon with 16 GB: Qwen3-ASR through mlx; weaker machines: Whisper on CPU), installs it as a background service
on 127.0.0.1:4330 and tests it. Say the download size before starting. When `install.py --check` shows the voice
line ok, tell the user to open More > Voice in the office and switch the Speak button on for that device.

## Step 11. Another computer in Herdr (only if ASK 8 was yes)

1. The machine must be a named host in `~/.ssh/config` that the user can already reach with `ssh <name>`
   without a password prompt. If it is not, help them add the `Host` entry; creating keys or accounts on the
   server is their call.
2. `hc machine add <name>`, then `hc machine ls`. If it says the machine needs a login, the user runs
   `hc machine login <name>` in their terminal. Herdr installs its core on that machine.
3. In Herdr, a new space can now be created on that machine (New space, pick the machine). Its terminals keep
   running there when the Mac sleeps.
4. The office teams themselves run on the Mac where this repo is installed. Agents started in a space on the
   other machine are ordinary Herdr agents: they appear in Herdr, not at a desk in the office.

### Two offices as two buildings

If the other computer runs its own agent office (this repo installed there too), the two show up to each other as
**buildings**: zoom out past the building view to the city, tap the other building, and visit its floors as a guest.
A guest sees the room but no screens, chats or cards, and can write only to that floor's lead: the message becomes
a request there and the answer comes back. Agents of the two buildings can talk the same way once both owners agree.

1. Both computers have the office installed and their floors running, and step 11 above is done on the computer
   that links (machine added in Herdr, `ssh <name>` works without a prompt). Nothing else is opened: every floor
   has a guest listener on its port + 1000 on 127.0.0.1 only, and the link is ssh tunnels between those.
2. Give each building a name, on each computer: `team-peer me --name "Ana's office" --owner Ana`.
3. The link itself is `com.omniloy.peer-link`, installed by `install.py` (it runs
   `~/.omniloy-office/team-office/peer-link.mjs`, log `~/.omniloy-team/logs/peer-link.log`). It looks at Herdr's
   connected machines every 30 seconds and links to each one that has an office. Only the computer whose Herdr
   lists the other machine needs it; the link works in both directions.
4. Verify: `team-peer ls` on both sides names the other building and its floors, and the log says `linked to
   <machine>`. In the office, the city view shows the other building.
5. Connecting agents is the two owners' decision (**ASK**), never yours: one side presses Connect in the
   Connections screen (under More on the phone, in the top bar on a computer) or runs `team-peer request <building>`;
   the other side gets a request in the office and accepts (`team-peer accept <building>`). After that:
   - `team-peer pause <building>` / `resume` stops and restarts the exchange without disconnecting;
   - `team-peer disconnect <building>` ends it;
   - `team-peer floor <building> <your floor port> on|off share|noshare` decides, per floor of yours, whether its
     agents may talk with that building and whether its open requests are shown to (and answerable by) a visitor
     from it. The same switches are in the Connections screen.
6. Phone: with step 9 done, each foreign floor's door (ports from 7100 up, printed in the log) is also served
   through Tailscale with the same `remote.json` check as the offices.

The installer and its services are for macOS. On a Linux computer the same files work, but you place them and keep
them running yourself: the floors (`PORT=4317 node server.mjs` in the app folder) under a service, and, only if
that computer is the one whose Herdr lists the other machine, `node peer-link.mjs` too, for example as a systemd
user unit with `ExecStart=<node> %h/.omniloy-office/team-office/peer-link.mjs`, `Restart=always` and
`~/.local/bin` on its `PATH`. The floors are the ones in the floor registry, `~/.omniloy-team/floors.json`
(`office-floors ls`; the installer writes it, `office-floors --help` documents it). More floors are built with
`office-new-floor` (`office-new-floor --help`): a spec in, a preview first, then `--apply`.

## New floors: the wizard

The user adds floors with the **new-floor wizard**, which asks the questions in `setup/new-floor-questions.json`
(purpose, name, vibe, kind, people, layout, mstack, cards, colour, props), shows `office-new-floor`'s preview and builds only
after the user confirms it. It is in three places: **+ New floor** in the building view (on the phone too: the floor
list's top button), Zeus's chat (teams/admin/HANDBOOK.md, "New floor wizard"), and the terminal:

    python3 setup/install.py --new-floor

A first install ends by offering it (only in an interactive terminal). The suggested team comes from Claude Code
headless (`office-new-floor --suggest-llm`: `claude -p` with a strict JSON answer, 45 seconds at most) when `claude`
is installed and signed in, and from simple rules otherwise; either way it passes the builder's validation and the
user edits it. The props for the floor's 3D room come the same way (`office-new-floor --props-llm`: Claude Code
designs them from the purpose and the vibe, two minutes at most; the built-in library otherwise); they are a recipe of
simple shapes written to the floor's `look/props.json`, and `office-new-floor --set-props` changes them later. Building it and starting its people (paid sessions) is the user's call: the building view's Create
runs `--apply --start` once the preview is confirmed; the terminal asks about starting separately.

## mstack on every floor

Every floor works with **mstack**, our version of Lauren Tan's (@poteto) pstack (credit and license: `docs/mstack.md`,
`THIRD_PARTY_NOTICES.md`). The installer copies its 44 `mx-*` skills and two helpers from `mstack/` into each floor's
folder (`.claude/skills/`, `.claude/agents/`), and `install.py --check` counts them per floor. Dev uses it fully: its
cards stay in Jira when Jira is set up (status changes through `team-jira move`, which refuses to close a card without
evidence) and live on a local board (`team-board`, prefix `DEV`) otherwise. Business takes the principles and the
rule that every status cites its source. The higher evidence tiers need the toolchain: `bash setup/verify-tools.sh`
(downloads only) when the user wants Bombadil and TLA+ on Dev or Miscelaneous.

## Miscelaneous floor (optional, only if ASK 9 was yes)

A fourth floor on port 4322 with Inés (product lead), Gonzalo (development), Lorena (verification) and Álvaro
(infrastructure and gardener). Its cards live on a local board (`team-board`, prefix `MSC`), never in Jira, and it
works with **mstack**, our version of Lauren Tan's (@poteto) pstack (credit and license: `docs/mstack.md`,
`THIRD_PARTY_NOTICES.md`). Every claim is proved with evidence through `team-evidence`, and the board refuses to move
a card to Validation or Done until the evidence is complete. The installer (with `"floors": ["misc"]`) already
copied the floor's folder `~/.omniloy-misc` (team.json, protocol, routines, memory, and mstack's 44 `mx-*` skills in
`.claude/skills/` and two helpers in `.claude/agents/`, as on every floor), the four people into `~/.claude/agents` (and linked into
`~/.claude-personal/agents` when that account exists), and the levers into `~/.local/bin` (`team-board`,
`team-evidence`, `team-verify`, `team-lanes`, `team-routine`, `omniloy-misc`). Then:

1. **Toolchain** (downloads only, no go needed): `bash setup/verify-tools.sh`. It downloads Bombadil 0.8.0 into
   `~/.local/bin` and `tla2tools.jar` 1.7.4 into `~/.local/share/tla/`, checks the jar's sha256 against the pin, and
   checks Java, Node, ffmpeg, Bun and Playwright. Verify: `bash setup/verify-tools.sh --check` exits 0.
2. **Board**: `cd ~/.omniloy-misc && team-board info` shows prefix `MSC`. If the user's Jira already has a project
   `MSC`, change `localBoard.prefix` to `MSL` (or `MIX`) in `~/.omniloy-misc/team.json` before any card exists.
3. **Start the floor**: `office-restart 4322`, then `office-restart status`. The floor runs on the team-office app.
   Note for this repo's copy of the app: the office's own board view lists Jira and local cards only where the app
   supports `localBoard`; the cards themselves always work from the terminal with `team-board`.
4. **Phone** (if step 9 was done, and with the user's go): `tailscale serve --bg --https=4322 http://127.0.0.1:4322`.
   Then restart the other floors one at a time (`office-restart 4317`, ...) so they list Miscelaneous.
5. **Check skill discovery once** (a paid call, ask first):
   `cd ~/.omniloy-misc && claude -p "List the skills and agents you can use, names only"` must list the `mx-` skills
   and `mx-worker`, `mx-comment-sicko`. If it does not, copy `~/.omniloy-misc/.claude/skills/mx-*` into the
   account's `skills` folder and ask again.
6. **Routines** (only with the user's go, and best after the first repo has a kit): they nudge people on a schedule
   with a cheap probe first. Until then only `team-routine tick --dry-run`. To turn them on:

       cp services/launchd/com.omniloy.team-routine.plist ~/Library/LaunchAgents/
       launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.omniloy.team-routine.plist

7. **Workflow fan-out** is paid: the user writes their own opt-in under the heading "standing opt-in for Workflow
   use" in the persona files of whoever may use it (Lorena, Álvaro, Gonzalo). Do not write it for them.
8. **Repos**: the user lists the floor's repos in `projects[0].repos` of `~/.omniloy-misc/team.json` (a low-risk
   pilot first). Inés then opens `Verification kit for <repo>` as each repo's first card.
9. **People** (go-ahead required, each is a paid session): `omniloy-misc start`. Verify with `omniloy-misc ls`.

Tests of the floor's tools, safe to run on any machine (temporary folders only): `bash bin/tests/run-all.sh`.

## Step 12. Hand over

Run `python3 setup/install.py --check` one last time and give the user a short summary:

- what is installed and running, with the addresses (Dev http://127.0.0.1:4317, any other floor that has a team,
  and the phone address if set up);
- who is started and on which CLI;
- what you could not verify (always: the real phone, and whether agents are signed in to their connectors);
- what is left for them: any sign-in, the Jira token, the signature, the voice switch;
- that from now on they ask **Zeus** (More > Zeus in the office, or the figure above the building) for changes to
  the office: new people, new floors, how things look and work.

## Updating an existing install

    git pull
    python3 setup/install.py --config ~/.omniloy-office/install.json --dry-run
    python3 setup/install.py --config ~/.omniloy-office/install.json
    office-restart all

Team folders are never overwritten. If the installer says a `PROTOCOL.md.new` or `HANDBOOK.md.new` was left next
to the user's file, show the user what changed and merge it only with their yes (Zeus learns the new-floor wizard
from the admin `HANDBOOK.md`, so that merge is what gives him it on an existing install). The protocol sections that follow
the repo are never changed without a yes either: the installer asks when run in a terminal, otherwise it leaves
`PROTOCOL.md.proposed` next to the file (show the user the diff; `--protocol-sections` applies them).
Every file it replaces is copied first to `~/.omniloy-office/backups/<date>/` (same path under the home folder).
A live file that was edited by hand since the last install is not replaced: the installer checks every destination
first and, if one differs like that, stops before writing anything (exit code 1), with the list and a diff of each in
that backups folder. Bring the edits worth keeping into the repo, then rerun; `--force` replaces them anyway (after
the backup), and `--keep <file>` leaves one file as it is. The first update with this check counts every differing
file as edited. It never writes through a symbolic link (a skill folder linked to another repo is listed and left
alone). The background services are a separate step: a normal run never touches them, and only with the user's
yes `--only-services` installs or updates them (a LaunchAgent is reloaded only if its file changed; `office-up` is
never started from here).
npm dependencies are installed again when an app's `package.json` or `package-lock.json` changed.
People who are running keep their old instructions until their next session.

## When something goes wrong

| What you see | What to do |
|---|---|
| `office-restart` says a floor DID NOT COME BACK | Run it by hand to read the error: `cd ~/.omniloy-office/team-office && PORT=4317 node server.mjs`. Usual causes: Node older than 20, `npm install` did not run (no `node_modules`), the port is taken. |
| After a reboot or a crash a floor is down, the watchdog stopped, or people sit at a plain shell | `office-up` (safe to run any time; `office-up --dry` shows what it would do). It runs by itself at login once Herdr answers. If a fresh shift was started after the crash, `office-up --before <time of the crash>` after stopping them resumes the conversation from before it. |
| A floor is down and `office-restart all` leaves it alone, or its page jumps to the building view saying it is off | It was turned off on purpose (`office-floor status`). `office-floor on <port>` brings it and its people back; `office-restart <port>` alone starts only the server. |
| The office says "Herdr is not answering" | The Herdr app is closed or `hc` is not on PATH for the server. Open Herdr; check `hc ls`; `office-restart all`. |
| Everyone is offline after `omniloy-team start` | `omniloy-team ls`. A FAILED line shows the CLI's error: not signed in, or the CLI is not on PATH inside Herdr. |
| `team-jira` says Jira is not set up | Expected without Jira. With Jira: `jira.site` and `jira.email` in `~/.omniloy-team/team.json`, then step 7. |
| Owner id clashes with a persona | Pick another id in the config and rerun the installer before anything is started. |
| The user's name was installed wrong | Fix `owner` in the config, delete nothing, rerun the installer: tools, apps and role files are rewritten. The three `PROTOCOL.md` and `team.json` files are kept, so edit the name in those by hand. |
| An Intel Mac or 8 GB of memory | Everything works except the preferred voice engine; the voice guide picks a lighter one. |
| `team-peer ls` says "No other buildings found" | The other machine must be `connected` in `hc machine ls` and have `~/.omniloy-team/building.json` (written when its floors start). Read `~/.omniloy-team/logs/peer-link.log`; `ssh <name>` must work without a prompt. |
| A security tool blocks a command | Do not work around it. Tell the user what was blocked. |
