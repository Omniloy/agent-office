# Manual steps for this branch (office-improvements phase 4)

`setup/install.py` keeps files that already exist on an installed office (`keep_existing`): a floor's `PROTOCOL.md`
and `team.json` are not replaced by a reinstall, and only the sections in `SECTIONS` are offered as a diff. These are
the changes a reinstall does NOT bring to an office that is already installed. Each needs a hand edit (or an owner's
yes) after the PR is merged. Everything else (tools in `bin/`, the office apps, agent files, hooks) is installed.

| What | Where (installed) | From the repo | How to apply |
|---|---|---|---|
| Dev: "Your own worktree for a card's PR" bullet and the `team-worktree` lever line (LAB-23) | `~/.omniloy-team/PROTOCOL.md`, sections "Levers" and "Fan-out and lanes" | `teams/dev/PROTOCOL.md` | copy the two passages by hand |
| Dev: "Report: PR descriptions and handovers" (5 headings) (LAB-24) | `~/.omniloy-team/PROTOCOL.md`, before "Traceability matrix" | `teams/dev/PROTOCOL.md` | copy the section by hand |
| Dev: no "Who you may talk to" rule (LAB-22, owner's decision) | nothing to do on this computer: no installed PROTOCOL has it | `teams/dev/PROTOCOL.md` | none (the repo no longer brings it) |
| Dev: "Keep the context small" (LAB-26: quiet commands, long reads to a helper, scripts once, evidence stays) | `~/.omniloy-team/PROTOCOL.md`, before "Report" | `teams/dev/PROTOCOL.md` | copy the section by hand |
| Dev: "Handover when you pass a card or stop" and "Knowledge folder (pilot)" (LAB-27) | `~/.omniloy-team/PROTOCOL.md`, before "Keep the context small" | `teams/dev/PROTOCOL.md` | copy both sections by hand |
| Optional: worktree limits (LAB-23) | `~/.omniloy-team/team.json` → `"worktrees": {"maxPerPerson": 2, "cap": 6, "diskAlarmGiB": 20}` | defaults in `bin/team-worktree` | only to change the defaults |

Context settings (LAB-26), all off until someone decides; nothing to do otherwise:
- a floor's `"context"` in its team.json (`claudeaiConnectors`, `hideSkills`, `bashOutputMaxChars`), then `team-context apply <team dir>`;
- the compaction trial for one person: their `"context": {"autoCompactWindow": 235000, "compactState": true}` in team.json,
  then `team-state install` once (hooks that stay silent for everyone else), then restart that person.

Memory and knowledge (LAB-27), proposed, off until the owner decides:
- lower the notes limit for Dev only: `~/.omniloy-team/memory-config.json` → `{"floors": {"team": {"limitTokens": 15000,
  "targetTokens": 8000}}}`. On 2026-12-03 (file size / 4) one Dev notes file (~18,400 tokens) would get one rewrite
  reminder, another (~10,400) is over the target only, and every other notes file is under 3,000;
- the knowledge pilot on Dev: team.json `"context": {"knowledge": true, "knowledgePruner": "<a Dev person>"}`, then
  `team-knowledge init`.

Not a file to copy, but needed once: the Usage panel's quota numbers come from Herdr's Limits tab (`herdr-app do tab.new
--name Limits --mod agent-limits`). Until that tab has been open once (and while it is closed for long), the panel says so.

Installed by the installer itself (no manual step): `team-skills` (and its SessionStart hook, `team-skills install`),
`team-worktree`, `team-jira`/`team-board search --links`, the wall step and verified mark (`steps.mjs`), the chat tag,
the Skills panel catalogue, `team-usage` and the Usage panel, `team-context`, `team-state` (hooks not installed), `team-handover`, `team-knowledge`, the per-floor memory limit in `team-memory`. New floors made with `office-new-floor` get the repo's text.

Note for the owner: this Mac had 13.1 GiB free on 2026-12-03, under the 20 GiB disk alarm that `team-lanes` and
`team-worktree` both check; they refuse to create checkouts until there is more space (or the alarm is lowered).
