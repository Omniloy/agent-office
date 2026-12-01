# Lanes

| Lane | What | When | How |
|---|---|---|---|
| A | an `mx-worker` (Agent call or Workflow agent) whose `cwd` is a worktree from `team-lanes` | model work in parallel: verification sweeps, adversaries, arena candidates, perf hypotheses | `team-lanes create --repo OWNER/NAME --base <ref> --slug <KEY>-<role> --role <role> -n N --json` (role `swarm`, `arena`, `verify`; Development's own checkout is `<KEY>-dev`) → pass each `path` as `cwd`, each `port`/`profileDir` in the brief |
| B | a Herdr terminal running a plain CLI, no model | long Bombadil explorations, big TLC models, perf samples, anything over 30 minutes | `hc run --bg --keep --no-parent --name __TEAM_ID__-run-<key>-<n> --cwd <lane> --label team.persona=<your slug> -- env TEAM_DIR=__TEAM_HOME__ team-evidence run KEY ... -- <cmd>`; wait with `hc read __TEAM_ID__-run-<key>-<n>` or Monitor, never sleep; `hc kill` when done |
| C | `claudebox`, another Herdr machine | only when __OWNER__ wrote his go on the card | after Infrastructure's inventory card; code and data leave the Mac |

Rules: at most `verification.maxLanes` (4) lanes at a time, hard cap 8 (`--force-n` above 4). `team-lanes` refuses
under 20 GiB free disk and any path under `~/Omniloy/`. Only the coordinator spawns. Clean up with
`team-lanes remove --slug <KEY>-<role>` (exact slug; it refuses a lane with uncommitted changes); evidence survives.

Agent calls take the lane as `cwd`. Workflow `agent()` calls have no `cwd` option: the templates put the lane path in
the brief and the worker runs `cd <lane> && ...` or `team-evidence run --cwd <lane>`. Workflow agents (Lane A through a template) can only be started under __OWNER__'s standing opt-in in the persona
file, with one line on the card per run.
