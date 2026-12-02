# Agent Office

Run teams of coding agents like a small company, and watch them work in a 3D office you can open from your phone.

![The building: one floor per team](docs/img/building.png)

Each floor is a team. Each desk is an agent (Claude Code or Codex) running in a [Herdr](https://herdr.dev) terminal
with a role, a shared protocol and a memory file. You talk to any of them from the office: chat, voice, images,
answers to the questions they ask you.

| Dev floor | On the phone |
|---|---|
| ![Dev floor](docs/img/dev-floor.png) | ![Phone](docs/img/phone.png) |

## What you get

- **A Dev floor** (port 4317): Lucía (product lead), Daniel (development), Marta (verification), Kenji
  (infrastructure and gardener). They plan, build, review and verify work through cards (in your Jira, or on a local
  board), the mstack way: a claim is done only when its evidence says so, and the board refuses to close a card
  without it. Strict guardrails: no merge, deploy or production change without you.
- **A Business floor** (port 4318): Irene (coordinator, triages your inbox), Pablo (clients), Elena (partners and
  proposals). Irene runs an email round on a schedule (every 2 hours by default); they prepare drafts in your voice and never send anything.
  Every status they give you cites its source: the thread, the draft, the event or the client register.
- **A Miscelaneous floor** (optional, port 4322): Inés (product lead), Gonzalo (development), Lorena (verification),
  Álvaro (infrastructure and gardener), on a local board. It is the **reference floor**: the most complete use of
  mstack, routines included, and the pattern every new floor starts from.
- **mstack on every floor**: verification-first skills, CLIs instead of checklists, an evidence ladder from tests and
  video up to Bombadil, TLA+ and Lean, and a board that refuses to close a card without evidence. Each floor takes the
  parts that fit its work. Credit below.
- **Zeus**, your own assistant above the building: he does anything you ask from the chat, like Claude Code at your
  own terminal, and he is the one who changes the office system itself: new floors, new people, how things look and work.
- **New floors in one step**: the new-floor wizard asks what the floor is for, its vibe, its kind, the people (a
  suggestion from Claude Code when it is available, rule-based otherwise, yours to edit), the room layout, whether it
  runs mstack (with Lauren Tan's credit and sources), whether its cards live in your Jira or on a local board, and the
  props for its 3D room, made from the purpose and the vibe (designed by Claude Code, or from a small built-in
  library; shown in a 3D preview, regenerate or none); then it shows `office-new-floor`'s preview and builds the floor
  only after you confirm. It is in three places with the
  same questions (`setup/new-floor-questions.json`): **+ New floor** in the building view (phone too), Zeus's chat,
  and `python3 setup/install.py --new-floor`. Every floor is one entry in the floor registry (`~/.omniloy-team/floors.json`).
- **Chat with every agent**, with markdown, tables, links to PRs and tickets, image attachments and dictation.
- **Requests**: agents ask you questions with options; you answer from the office, the phone or the Herdr panel.
- **A board** fed by Jira (optional) and local cards, pull requests waiting for you, and a traceability matrix.
- **Local artifacts**: agents publish pages (HTML, Markdown, MDX) on a local server and link them in chat.
- **Herdr panels**: Requests, Drafts, PRs, Board, Trace and usage limits, in a ready layout.
- **Phone access** over Tailscale, with notifications, installable on the home screen. Nothing is exposed to the internet.
- **Voice** (optional): a local transcriber on your Mac; no audio leaves the machine.
- **Other buildings** (optional): an office on another computer shows up as another building in a city view. You
  visit its floors as a guest, and the two teams' agents can exchange requests once both owners connect them.

## Install

You do not install this by hand. Clone the repo, open it with your coding agent and say:

> Set up the agent office from this repo.

The agent follows [`setup/SETUP.md`](setup/SETUP.md) on a Mac, or [`setup/SETUP-linux.md`](setup/SETUP-linux.md) on
Linux (it lists only what differs and points back to `SETUP.md` for the rest). It checks your computer, asks you the
decisions (your name and language, Claude Code or Codex or both, Jira or not, phone access, voice, a second machine),
installs what is missing with your go-ahead, and verifies each step.

Requirements: a Mac (Apple Silicon recommended) or a Linux computer, a Claude or ChatGPT subscription for the agent CLI you choose, and
about 15 minutes. Everything else is installed during setup.

## Update

`git pull`, then ask your agent to "update the agent office", or run:

    python3 setup/install.py --config ~/.omniloy-office/install.json
    python3 setup/install.py --config ~/.omniloy-office/install.json --only-services   # background services, only when they changed

Apps, tools, panels and skills are replaced. Your team folders (people, protocols, memory, requests) are never
overwritten; when the repo has a newer protocol it is left next to yours as `PROTOCOL.md.new`.
Two sections are the exception and are brought up to date in each protocol (your file as it was is kept as a
`.bak`): "Commands for the owner's terminal", so agents in an existing office also hand over commands as Run
buttons, and "Names outside the office". The update also turns on the check on team names (below).

## Connecting two computers as buildings

Each computer with this repo installed is a building. If one of them is a machine in the other's Herdr (so `ssh`
between them already works), they find each other by themselves: zoom out past the building view and the other
building stands on the same street.

- **Visit**: tap a building, pick a floor. You see the room as a guest (no screens, chats or cards) and can write
  only to that floor's lead. Your message becomes a request there; the answer comes back to your office.
- **Connect agents**: open Connections (under More on the phone, in the top bar on a computer) and press Connect;
  the other owner accepts. From then on an agent can leave a request with the lead of a floor over there with
  `team-peer send`. You can pause, resume or disconnect at any time, switch each of your floors on or off for that
  building, and choose whether a floor shares its open requests with it.
- **From the terminal**: `team-peer ls`, `team-peer request|accept|decline|disconnect <building>`,
  `team-peer pause|resume <building>`, `team-peer floor <building> <port> on|off share|noshare`,
  `team-peer me --name "Building name" --owner Name`.

Everything travels inside ssh tunnels between 127.0.0.1 ports; no new port is opened to the network. Details in
[`setup/SETUP.md`](setup/SETUP.md), step 11.

## What is where

| In the repo | Installed to | What |
|---|---|---|
| `offices/team-office` | `~/.omniloy-office/team-office` | The office web app every floor runs (Node, no build step). `offices/biz-office` is the Business floor's app |
| `services/artifacts` | `~/.omniloy-office/artifacts` | Local pages server (port 4340) |
| `bin/` | `~/.local/bin/` | `team-ask`, `team-card`, `team-person`, `team-peer`, `omniloy-team`, `office-restart`, `office-up` (recover after a reboot), `office-floor` (turn a floor off and on), `office-new-floor` (build a new floor from a spec, with a preview first; `--questions` and `--suggest-llm` serve the new-floor wizard), `office-floors` (the floor registry, `~/.omniloy-team/floors.json`: the one list of floors every app and tool reads), `team-memory` and friends |
| `teams/dev`, `teams/biz`, `teams/admin` | `~/.omniloy-team`, `~/.omniloy-biz`, `~/.omniloy-admin` | Team definition, protocol, memory |
| `mstack/` | each floor's `.claude/skills/` and `.claude/agents/` | mstack: the 44 `mx-` skills and two helpers, project skills of every team folder |
| `teams/misc` (optional) | `~/.omniloy-misc` | The Miscelaneous floor, the reference pattern: team, protocol, routines |
| `ports/pstack/`, `THIRD_PARTY_NOTICES.md`, `docs/mstack.md` | not installed | Provenance, licenses and credit for mstack |
| `services/launchd/` | `~/Library/LaunchAgents/` (by hand, with the owner's go) | The Miscelaneous floor's routine job |
| `teams/*/agents` | `~/.claude/agents/` | Each person's instructions |
| `skills/` | `~/.claude/skills`, `~/.codex/skills` | Skills every agent gets |
| `herdr/` | `~/.config/herdr-app/` | Panels and layout for the Herdr app |
| `setup/` | not installed | The installer, its health check and the guide for the installing agent |

Files in the repo contain the placeholders `__OWNER__`, `__OWNER_ID__` and `__LANGUAGE__`; the installer fills
them in. After the install, ask Zeus (More > Zeus in the office) for any change: he has a handbook of the system.

## Keeping agents' notes small

Each agent reads its whole notes file (`memory/<slug>.md`) at every start, so a file used as a diary costs context
forever. `team-memory` keeps them in check: the watchdog runs `team-memory check` every ten minutes, and anyone over
the limit who is running and not working gets a full copy saved in `memory/archive/` and one message asking them to
rewrite the file in two sections (open now, how things work here). Nothing is deleted.

The limit is 20,000 tokens by default. Change it in `~/.omniloy-team/memory-config.json`:

```json
{ "limitTokens": 20000, "targetTokens": 10000, "charsPerToken": 4, "repeatAfter": 21600, "off": false }
```

`team-memory status` lists every file with its estimated size.

## The room terminal

Every floor has a **Terminal** button: a real shell on the computer that runs the office (or an ssh session to another
machine Herdr knows), inside the page, so it also works from the phone. Agents mark the commands the owner has to run
(`` `$ command` ``, `` `machine$ command` `` or a ```` ```run ```` block) and each shows as a Run button: pressing it opens
the terminal with the command ready, and it runs when the owner presses Run. What it printed can be sent back to the agent
in one press, and agents can read it with `team-term last`. The routes sit behind the office token and are never served to
visitors from other buildings. Needs `python3` on the computer that runs the office.

It does not depend on the agent remembering: a command in a plain code span or a ```` ```bash ```` block becomes a Run
button too, an address written without `https://` becomes a link, and `team-ask` refuses a request to the owner that
asks for something to be run and carries no Run button (the refusal says how to write it).

## Turning a floor off

A floor you are not using can be turned off to free the computer: in the building view press ⏻ on its label (twice:
the first press asks), or run `office-floor off 4318`. Everyone on it stops, and so do other named terminals working in
its folder; each person's exact conversation is written down first, and the floor's server stops. `office-floor on 4318`
(or ⏻ again) starts the server and resumes every person in their own conversation with a note that the floor was shut
down. While it is off, a small stand-in answers on the port and sends whoever opens it (a bookmark, the phone) to the
building view of a running floor. The last running floor cannot be turned off.

The state is kept in `~/.omniloy-team/floors-off.json`; `office-up` (the login job) and `office-restart all` leave
those floors off and start their stand-ins again after a reboot. `office-floor status` lists every floor.

## Calendar drafts

The business team never creates an event with guests or answers an invitation on its own, because Google would
email other people from the owner's account. It registers a calendar draft instead
(`team-draft add --channel calendar ...`), and the owner creates the event or answers the invitation with one click
in the Drafts popup, which also shows what else is in the calendar at that time. `team-cal` does the Google Calendar
calls with the sign-in the Google Workspace connector already holds (it needs the calendar permission).

## Safety

- The servers listen on 127.0.0.1 only. The phone comes in through Tailscale, and only the Tailscale logins you
  list in `~/.omniloy-team/remote.json` are let in.
- Another building reaches a floor only through an ssh tunnel to its guest listener (127.0.0.1). A visitor sees the
  room and can write to the floor's lead, nothing else; agents of two buildings talk only after both owners connect them.
- Agents never merge, deploy, change production, or send messages in your name. The business floor makes drafts.
- Nothing that leaves the office names the team. What agents write outside (commits, pull requests, Jira, email,
  Slack, shared documents, documents in your product repositories) reads as your own work. `team-names` holds the
  rule: the installer adds it to Claude Code as a check before each of those writes (`team-names status` shows
  where it is on, `team-names install` turns it on), and `team-jira` and `team-draft` refuse a text that names
  someone on the team. A real person who shares a name with an agent is registered once with `team-names real`.
  Codex has no such check before each write: there the rule rests on the protocol and on those two tools.
- Tokens live in the macOS Keychain or in each tool's own sign-in; they are not in this repo or in any file it writes.

## Credits

The office's way of working, **mstack** (every floor runs it; Miscelaneous is the reference floor), is our version of
**pstack by Lauren Tan (@poteto)**: verification
is all you need, per-repo verification skills with Feature Maps as materialized memory, "Build the Lever" (give agents
CLIs, not markdown), stop-the-line loops, routines that reproduce user reports, the gardener and the bot-maker are her
ideas. We moved, renamed and adapted her skills, and her Claude Code adapter, to Codex, Herdr, the Workflow tool and this
office, and
added an evidence ladder and an evidence gate. Where her text is kept, it is hers; where it changed, the mistakes are ours.

- Her talk, "All Code Is Slop (Except Mine)": https://www.youtube.com/watch?v=O_zcc6Xl12g
- Her article, "The Complete Guide to pstack Pt. 1": https://x.com/poteto/article/2094457600259842065
- pstack: https://github.com/cursor/plugins/tree/main/pstack (MIT, Copyright (c) 2026 Lauren Tan). Companion skills from
  cursor-team-kit (MIT, Copyright (c) 2026 Cursor).

Full credit: [docs/mstack.md](docs/mstack.md). License notices: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
