#!/bin/bash
# Runs every mstack lever test (T1, T3 to T10b). MSTACK_LIVE_CODEX=1 also runs the Codex seat once (spends tokens). Nothing here touches the live boards, team folders or ~/.local/bin.
cd "$(dirname "$0")/../.." || exit 1
S=mstack/skills; rc=0
step() { echo "== $1"; shift; "$@" || { echo "FAILED: $*"; rc=1; }; }
step "T1 vendored scripts" bin/mstack-vendor check
step "T1 license byte for byte" cmp ports/pstack/LICENSE "$S/mx-statechart/LICENSE-pstack"
step "T1 every skill has upstream: and a footer" bash -c 'for f in '"$S"'/*/SKILL.md; do grep -q "^upstream:" "$f" && tail -3 "$f" | grep -qE "Adapted from|Our own skill" || { echo "missing in $f"; exit 1; }; done'
step "T3 log.sh neutralizes formulas" bash -c 'f=$(mktemp); '"$S"'/mx-show-me-your-work/scripts/log.sh "$f" p "=1+1" w e r && grep -q "'"'"'=1+1" "$f"'
step "T4 team-evidence" python3 bin/tests/team-evidence.test.py
step "T5 team-verify" python3 bin/tests/team-verify.test.py
step "T6 team-board gate" bash bin/tests/team-board-gate.test.sh
step "T6b team-board comment: 'text' or --file PATH, anything else refused" bash bin/tests/team-board-comment.test.sh
step "team-names: Herdr names with a number or in a path, ordinary words left alone, the office's own paths in a command" python3 -W ignore bin/tests/team-names.test.py
step "team-gmail: an edited reply keeps the mail it quotes, whoever wrote the draft; edit then send from the panel" python3 -W ignore bin/tests/team-gmail.test.py
step "T7 team-lanes" bash bin/tests/team-lanes.test.sh
step "T8 team-routine" python3 bin/tests/team-routine.test.py
step "T9 smells" node --test "$S/mx-gardener/scripts/smells/smells.test.mjs"
step "verify-kit template" node --test "$S/mx-create-verification-skill/templates/verify-kit/control-app.test.mjs"
step "T1 every relative link in the skills resolves" python3 bin/tests/skill-links.test.py
step "kit templates name no office tool or path" bash -c '! grep -rnE "mstack|mx-|omniloy-|__TEAM_|MSC-|team-evidence" '"$S"'/mx-create-verification-skill/templates'
step "install.py: mstack on every floor (Dev and Business included), scripts executable, Dev board follows Jira, runtime fallback" python3 bin/tests/install-misc.test.py
step "install.py on a connected machine: only the Dev floor, an existing team kept with its own people, other floors and mail refused" python3 -W ignore bin/tests/install-connected.test.py
step "team-jira: the evidence gate on Jira moves; team-evidence uses team-jira on a Jira floor" python3 bin/tests/team-jira-gate.test.py
step "T10b team-office on a floor with a local board and no jira" bash bin/tests/team-office-misc.test.sh
step "office-floor: status, stand-ins, refusals (fake HOME, free ports)" bash bin/tests/office-floor.test.sh
step "floor registry: one list for the apps and the tools; a registry-only floor is listed, restarted, off and on" bash bin/tests/floor-registry.test.sh
step "office-new-floor: suggest, plan, apply (local board + mstack, Jira without mstack), refusals" python3 bin/tests/office-new-floor.test.py
step "new-floor wizard: one question file; LLM suggestion and its fallback; hub plan/create need the confirm token; installer --new-floor" python3 bin/tests/new-floor-wizard.test.py
step "wizard live fixes: repo found without install.json; --start leaves off floors off; floorList keeps look.dark; the stand-in reads the registry; suggestions pick an unused colour" python3 bin/tests/wizard-live-fixes.test.py
step "floor props: one recipe validator (Python = page), library and Claude Code with fallback, written on apply, covered by the confirm token, served to the room" python3 bin/tests/floor-props.test.py
step "watchdog: conversation and background subagents count as work, card grace, person then lead, per-card daily limit, owner after an hour, lead check-in once per idle spell" python3 bin/tests/team-watch.test.py
step "team-queue: turns in order, N at a time, only the people on it, builds refused, re-entrant, dead entries cleared, unused queues reported, an adopted metal-slot queue, an open job keeps its turn, a shared queue names your floor and lets it in, office tools on the PATH" python3 bin/tests/team-queue.test.py
step "team-start: anyone on any runtime their team lists, saved where they live, never ending a session without --restart, resuming their own conversation" python3 -W ignore bin/tests/team-start.test.py
step "team-skills: what each CLI loads for one person, one skill off or on for them only, team-start passes each CLI's own switch" python3 -W ignore bin/tests/team-skills.test.py
step "the office reads every CLI's conversation (Codex, opencode, pi, Hermes), finds the one that is theirs and tells working from idle where Herdr cannot" node --no-warnings --test offices/team-office/convo.test.mjs
step "For you lists the drafts in the owner's name from every floor, each opening on its author's floor" node --no-warnings --test offices/team-office/drafts-foryou.test.mjs
step "stopped with nothing to answer (a quota, a rate limit, an API error): a stop card with carry on and the floor's other runtimes with their use, one id while the countdown runs, carry on types a message, a runtime runs team-start --restart" node --no-warnings --test offices/team-office/stop.test.mjs
step "the questions in a terminal: what is asked, its context and title, secrets masked, the id that tells two apart and stays while a countdown runs" node --no-warnings offices/team-office/menu.test.mjs
step "a question that closes itself, in both apps: one id and one alert while its time runs, and an answer never lands on another prompt" python3 -W ignore bin/tests/office-menu-timer.test.py
step "Overview tokens and cost: every CLI's counts (Claude Code, Codex, pi, Antigravity, opencode, Hermes), list prices, not recorded stays not recorded" node --no-warnings --test offices/team-office/tokens.test.mjs
step "Herdr Limits tab: Antigravity after Codex from agy usage (ADC: the billed GCP project), opencode/pi/Hermes billed per token (OpenRouter spend and credits, one read per 10 min), no Claude reader for them, 429 keeps the last numbers, no \"This week:\" line" node --no-warnings --test bin/tests/agent-limits-mod.test.mjs
step "wall clock: the floor's time and cost by person and window (every Claude account and CLI, temps, released temps, the floor's folder), the panel never invents a number" node --no-warnings --test offices/team-office/roomcost.test.mjs
step "team-activity: the command as typed out of the runtime's wrapper shell, a log's last lines as a terminal shows them" python3 bin/tests/team-activity.test.py
step "watchdog settings popup API: values, defaults and limits; only known fields within limits; on/off and the stuck-work check per office" bash bin/tests/watchdog-config.test.sh
step "watchdog stuck-work check: verified and left open, free hands, circular and stalled waits, cards nobody holds; one digest to the lead, each item once a day, capped" python3 -W ignore bin/tests/team-watch-stuck.test.py
step "a person's chat: whose each message is (the owner, a teammate, a program, no name), and the earlier parts the page asks for" python3 -W ignore bin/tests/office-chat.test.py
step "team-card pass: the hand-over is typed in now, or waits in the new holder's outbox (on a menu, not running) and is typed in later; pass says which; dropped once the card has moved on" python3 bin/tests/team-card-pass.test.py
step "team-memory check: over the limit gets one reminder naming the limit and the target (the floor's own where set), one saved copy, the state saved, no crash" python3 bin/tests/team-memory.test.py
step "team-jobs: the board's schema, SQL as one change, values, the guard on its own tables" python3 -W ignore bin/tests/team-jobs.test.py
step "team-worker: one fresh worker per job, its first message, the claim, the launch" python3 -W ignore bin/tests/team-worker.test.py
step "team-starter: a job's whole life, checks, limits, ceilings, dry, the lead's daily restart, the lead told of every ending, questions as requests in For you, closing without an answer, a job that waits for another, lanes of finished cards" python3 -W ignore bin/tests/team-starter.test.py
step "team-recall: an agent finds itself, its job and its whole conversation after a compaction, on all six CLIs; the floor's page and what may go on it" python3 -W ignore bin/tests/team-recall.test.py
step "jobs mode in the older tools: no watchdog messages, workers are not temps" python3 -W ignore bin/tests/team-jobs-mode.test.py
step "a jobs floor in the office: the board's API and owner-only writes, workers under their job's label, people or computers" python3 -W ignore bin/tests/office-jobs.test.py
step "team-jira board: who reads it, which fields name a reviewer, whose each card is" python3 -W ignore bin/tests/team-jira-board.test.py
step "office-floor on: people who left the floor while it was off are not started again" python3 -W ignore bin/tests/office-floor-left.test.py
step "Slack drafts: Send hands the exact text to one agent, refused when nobody is free, sent and unsend, a second Send refused" python3 -W ignore bin/tests/team-draft-slack.test.py
step "the drafts API: a Slack send answers who it was handed to" bash -c "cd offices/team-office && node --no-warnings drafts-api.test.mjs"
step "the wall of a jobs floor: the tracked board by status (Jira board columns, local board, jobs), nobody's column, one Jira read for many polls, the reason when it fails, classic unchanged" python3 -W ignore bin/tests/office-wall.test.py
step "the wall draws the icon of each card's type: epic, bug, task, verification and the rest" node --no-warnings --test offices/team-office/typeicons.test.mjs
step "the wall of a jobs floor, its cache: columns six hours, cards two minutes, the last good board with its time when a read fails" node --no-warnings --test offices/team-office/wall-api.test.mjs
step "new floor in jobs mode: mode and shape questions, one named lead, rules and lead files from teams/jobs, the board, classic unchanged" python3 -W ignore bin/tests/new-floor-jobs.test.py
step "team-jobs-import: held cards become jobs; --dry touches nothing; a second run inserts nothing; a classic floor is refused" python3 -W ignore bin/tests/team-jobs-import.test.py
step "a room on another machine, the tools: the registry's machine and the address of its people; office-machine prepare, status, ls; restart, off/on, office-up, team-start, launcher and starter run there (hc exec --on); the installer removes the old link" python3 -W ignore bin/tests/office-machine.test.py
step "a room on another machine, the office: the page is this building's, state, events and writes are the room's, For you and the wizard answered here, the tools' copy, a dropped tunnel said and opened again; a business room the same" python3 -W ignore bin/tests/office-remote.test.py
step "new room on another machine: the machine question, the plan here and there, prepare then build there and register here, a machine lacking hc refused, a port taken there, --start opens it end to end" python3 -W ignore bin/tests/office-new-floor-machine.test.py
if [ "${MSTACK_LIVE_CODEX:-}" = 1 ]; then
  step "T13 Codex seat in a non-git folder" bash -c 'd=$(mktemp -d); codex exec -s read-only --skip-git-repo-check -C "$d" "Reply with the single word OK." < /dev/null > "$d/out" 2>/dev/null && grep -q OK "$d/out"'
fi
exit $rc
