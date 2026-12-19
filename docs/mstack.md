# mstack: our version of pstack

> **mstack is our version of pstack by Lauren Tan (@poteto).** pstack is her skill set and way of working for
> rigorous agent engineering. The ideas are hers: verification is all you need, the per-repo verification skill and
> its Feature Map as materialized memory, "Build the Lever" (give agents CLIs, not markdown), the create and
> maintain verification pair, stop-the-line loops, routines that reproduce user reports, the gardener, and Dr Eggbot
> the bot-maker. We moved, renamed, rewrote and extended her skills to run on our stack: Claude Code and Codex in
> Herdr terminals, the Workflow tool for fan-out, our local board and team-card, and a local artifacts server. We
> added an evidence ladder with Bombadil, TLA+ and Lean, and an evidence gate on the board. Where her text is kept,
> it is hers. Where it changed, the mistakes are ours.
>
> - Watch her talk, "All Code Is Slop (Except Mine)" (AI Engineer): https://www.youtube.com/watch?v=O_zcc6Xl12g
> - Read her article, "The Complete Guide to pstack Pt. 1": https://x.com/poteto/article/2094457600259842065
> - Also by her: "Loops You Can Trust", https://x.com/poteto/status/2069824386283319343 ; the gardener post,
>   https://x.com/poteto/status/2090546476464451907
> - Source: https://github.com/cursor/plugins/tree/main/pstack (MIT, Copyright (c) 2026 Lauren Tan), read at
>   pstack 0.15.48, pstack commit 9e278fe4, repo commit 41e40093.
> - Companion skills from cursor-team-kit (MIT, Copyright (c) 2026 Cursor): control-ui, control-cli, verify-this,
>   deslop.
> - The shape of a verification kit follows https://github.com/poteto/verification-skill-example (referenced, not
>   copied: it has no license).

License notices: [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md). Pins and how to bump: [ports/pstack/UPSTREAM.md](../ports/pstack/UPSTREAM.md).
What we checked against her primary sources: [ports/pstack/DISCREPANCIES.md](../ports/pstack/DISCREPANCIES.md).

The credit lives here, in `ports/pstack/`, in each floor's PROTOCOL and in every skill footer. It never goes into
product repos, commits, PR bodies or cards: those read as the owner's own work.

## Where it runs

mstack runs on **every floor**. Its source is one folder, `mstack/` (the 44 skills in `mstack/skills/`, the two
helpers in `mstack/subagents/`); `setup/install.py` copies it into each floor's team folder as that floor's **project
skills** (`~/.omniloy-<floor>/.claude/skills/mx-*`, helpers in `.claude/agents/`), filling in the floor's own folder in
every path. A session sees the skills of the floor it was started in, and nothing goes to `~/.claude`.

The skills name roles, not people: **the lead**, **Development**, **Verification** and **Infrastructure** (who is also
the gardener). Each floor's PROTOCOL.md, section "How we work: mstack", says who plays each role and which parts apply.

| Floor | How it uses mstack |
|---|---|
| **Miscelaneous** (`teams/misc/`, optional, port 4322, local board `MSC`) | The reference floor: the whole of mstack, routines included. Inés is the lead, Gonzalo Development, Lorena Verification, Álvaro Infrastructure and the gardener. A new floor starts from its pattern (`teams/admin/HANDBOOK.md`). |
| **Dev** (`teams/dev/`, port 4317) | The same way of working, with its cards in Jira when Jira is set up (moves through `team-jira`, which runs the evidence gate) and on a local board (`DEV`) otherwise. Lucía is the lead, Daniel Development, Marta Verification, Kenji Infrastructure and the gardener. No routines. |
| **Business** (`teams/biz/`, port 4318) | No code: the principles and the evidence rule ("nothing is done without proof": every status cites its thread, draft, event or register entry). Kits, tiers, lanes and the gardener are left out. Irene is the lead. |
| **Admin** (`teams/admin/`) | The skills are installed; Zeus uses them when the owner's request is engineering work on the office. |

## What we kept and what we changed on purpose

pstack ships its own Claude Code adapter ([pstack/docs/harness/claude-code.md](https://github.com/cursor/plugins/blob/main/pstack/docs/harness/claude-code.md); generated tree `harness/pstack/claude-code`, installable with `/plugin install pstack@cursor-plugins`, same MIT license). `mx-mode/adapter.md` starts from it; rows marked (ours) differ on purpose.

| pstack | mstack | Why |
|---|---|---|
| Cloud agents, one VM each | `team-lanes` worktrees passed as `cwd` to Workflow or Agent helpers; Herdr terminals for long CLI runs | her Claude Code adapter maps cloud to `isolation: "worktree"`, which fails from a team folder (not a git repo); cloud VMs take code off the Mac |
| Cursor Automations and routines | `team-routine` plus launchd, nudging people with `hc send` | the office and the board are our control room |
| Slack as the control room | the card (the floor's local board, or Jira), `team-card`, evidence pages on :4340 | cards are the record |
| a Gemini (or Fable/Opus) panel seat | Codex `exec -s read-only` | Codex is our other vendor |
| Model roles in `~/.cursor/rules` | PROTOCOL.md and `mx-mode/adapter.md` | `~/.claude/rules` would load into every floor |
| Screenshot or video as proof | the V0 to V5 ladder, a manifest, `team-evidence check`, the board gate | "show me" becomes something a reviewer reruns and a tool can refuse |
| Shipping and autopilot merge bottom-up | stop at `team-card approval` with the contiguous verified run; the owner merges | release = merge = the owner's |
| Benny on Slack | `mx-triage-issue-reports` + `mx-reproduce-and-fix-issues` on cards labeled `report` and read-only GitHub issues | same stages, our board |
| The gardener (a human role) | the floor's Infrastructure person plus the `smells` lever and a ledger | deterministic and auditable |
| Dr Eggbot on Grok Bot | `mx-bot-maker`: proposals plus a Run button; only the owner adds people or routines | hard-to-undo changes are the owner's |
| 24 principle skills | `mx-principles` with 24 references under her names | fewer skills; citing by name still works |
| `setup-pstack` | `setup/install.py` and setup/SETUP.md | one installer for the office |

Left out: `make-bot-ui`, `setup-pstack`, `setup-benny` (its config is the `reports` block in team.json),
`automate-me`, anything from `x.ai/bot/...`, Cursor custom modes and Bugbot settings.

## Skill map (pstack name → ours)

Names are `mx-` plus her name. Three named after her handle get a neutral name: `poteto-mode` → `mx-mode`,
`poteto-help` → `mx-help`, agent `poteto-agent` → `mx-worker`.

**Loaded with the Skill tool (22):** mx-mode, mx-create-verification-skill, mx-maintain-verification-skill,
mx-verify-plan (ours), mx-verify-this (team-kit), mx-triage-issue-reports (Benny), mx-reproduce-and-fix-issues
(Benny), mx-control-ui (team-kit), mx-control-cli (team-kit), mx-swarm, mx-interrogate, mx-show-me-your-work,
mx-pbt (ours), mx-bombadil (ours), mx-create-formal-verification-skill, mx-maintain-formal-verification-skill,
mx-statechart, mx-gardener (ours), mx-correct, mx-principles, mx-in-your-own-words, mx-unslop.

**Read by path through mx-mode (22, keep `disable-model-invocation`):** mx-help, mx-figure-it-out, mx-tdd,
mx-reflect, mx-bot-maker (ours), mx-architect, mx-arena, mx-blast-radius, mx-benchmark-checklist, mx-how, mx-why,
mx-teach, mx-recall, mx-sharpen, mx-reframe, mx-bro, mx-technical-writing, mx-ketchup, mx-ketchup-video,
mx-no-comments, mx-deslop (team-kit), mx-typescript-best-practices.

**Subagents:** mx-worker, mx-comment-sicko.

**Playbooks inside mx-mode:** investigation, bug-fix, feature, refactoring, prototype, visual-parity, perf-issue,
hillclimb, runtime-forensics, trace-forensics, eval, authoring-a-skill, babysit, shipping, autonomous-run,
autopilot-full, autopilot-stack, multi-phase-plan, session-pickup, pause-safely, worktree-cleanup, opening-a-pr.

## The evidence ladder

| Tier | Required when | Tool | Evidence |
|---|---|---|---|
| V0 | every card | the repo's tsc, lint, test commands | log, exit code |
| V1 | anything a user sees, every repro | the kit's control CLI on Playwright or CDP, video and trace on | `.mp4`, `trace.zip`, screenshots, ARIA snapshot, console and network log, assertion counts |
| V2 | logic with an invariant or an inverse | fast-check, Hypothesis | the property, seed, shrunk counterexample as a named test, a mutation run |
| V3 | stateful UI flows, "it got stuck", Electron, TUIs | Bombadil 0.8.0 | `.trace`, violated property, `--reproduce` command, a mutation run |
| V4 | coordination (two actors, retries, locks, handoffs) | TLA+ (TLC 1.7.4) + mx-statechart | `.tla`, `.cfg`, TLC output, mutation log (a scratch break in the real code, caught by the verify skill), conformance log, chart |
| V5 | only when the lead writes V5 on the card | Lean 4 | `lake build` log, empty `sorry/admit/axiom` grep, the theorem statement approved by the owner |

A green TLC run without the mutation and the conformance steps is a sketch, not evidence. A video alone does not
judge: V1 needs assertions too.

## The levers (CLIs, not markdown)

| Lever | What it does |
|---|---|
| `team-evidence` | one evidence folder and manifest per card; `run` wraps every command and records argv, cwd, SHA, patch-id, exit code and files; `claim` adds a claim row and picks its number under the card's lock; `no-screen` marks a repo with nothing to film (with no kit, V1 is exit 0 against a failing baseline); `check` is the gate rule set; `comment`, `page`, `attach`, `link` (several cards, one folder), `rerun`, `prune`, `df` |
| `team-verify` | the registry of per-repo verification kits; `features-for`, `formal-for`, `ready-check` (the kit rule), and the probes the routines call (`due`, `reports`, `fixes-ready`) |
| `team-lanes` | the only way to make parallel checkouts: worktrees under the team folder with derived ports and profiles, capped, disk-checked |
| `team-routine` | routines with manners: a cheap probe before any nudge, idle check, dedupe, the watchdog's pause switch, self-pause after two failures |
| `team-board`, `team-jira` (evidence gate) | with `localBoard.evidenceGate` (local board) or `verification.evidenceGate` (Jira), moves into Validation, Done and the like run `team-evidence check`; `--override` is the owner's and is logged |
| `smells` | the gardener's detectors over a diff, and the ledger that turns a smell seen twice into a Rule card |
| `mstack-vendor` | keeps the vendored pstack scripts identical to upstream plus our patches |
| the control CLI template | `mx-create-verification-skill/templates/verify-kit/control-app.mjs`: the contract every repo kit's CLI follows |
