---
name: team-queues
description: Set up and manage shared queues (team-queue) for things only one job can use at a time - a GPU, a game install, a device, a licence seat. Use when someone asks to create a queue, assign people to one, run a job in one, see who is waiting, clear or remove a queue, or when jobs collide on a shared resource. Also tells you when NOT to make a queue.
user_invocable: true
---

# team-queues

A queue gives people turns on something that breaks or gives wrong results when two jobs use it at once.
The office shows each queue as a machine with a line in front of it. Whoever holds the queue stands at the
machine (several side by side when it takes more than one at a time), and the people waiting stand in line in
order. Their desk says "in queue", and the watchdog does not nudge them while they wait. Everything runs through
one tool, `team-queue` (`team-queue --help`).

The machine's light shows the state: green when it is free, blue while in use, red when a turn is over its
max-hold, and amber when it is free but paused (its own rules let nobody in yet; the label says why). Clicking the
machine or its label opens its details: why it exists, who is using it (job, how long), the whole line in order
with each wait, who it is for, and when it was last used. The panel is read-only; changes go through
`team-queue`.

## Make a queue only when it is needed

A queue makes people wait. Make one only when **all** of these are true:

1. **The resource is real and limited.** One GPU or Metal compiler, one game install, one phone, one licence seat,
   a rate-limited API key.
2. **Two jobs at once actually break or spoil each other.** A crash, a wrong measurement or a corrupted install, not
   just "it would be a bit slower".
3. **At least two people use it.** One person can just run their jobs one after another.

These are not reasons for a queue:
- building or compiling (build outside, queue only the run)
- tests that are only slow
- "to be safe"
- ordering work between people (that is what cards and hand-overs are for)

If a queue has nobody in it for a week, remove it.

## Set one up (the floor's lead, or the admin)

```bash
team-queue create gpu --title "GPU" --why "one GPU: two training runs at once run out of memory" \
  --slots 1 --floor ~/.omniloy-<floor> --people ana,bob --max-hold 60 --by <your name>
```

- `--why` is required. It is shown to everyone and in the office. If you cannot write it, do not make the queue.
- `--slots N`: how many jobs may use it at once (usually 1).
- `--people a,b` lists who may use it. `--people '*'` means everyone on `--floor` (or everyone in the building
  without `--floor`). Anyone not listed is refused, with a message that names the floor they are on and the command
  that lets them in.
- `--floors DIR,DIR` (or later `team-queue set <id> floors=...`): with `--people '*'`, the other floors whose people
  may use it too; `--floors '*'` for every floor. Use it for a queue several floors share (a full test suite, a
  browser recording): `--floor` is where the office shows it, `--floors` who else may use it.
- A job's worker (`j<id>-<floor>`) counts as on its floor while the job is open on that board, also after its
  session ended and it left `temps.json`: a turn it queued, or a script it left running, keeps its place.
- `--max-hold MIN`: how long one turn should take. A turn over this is shown in red in the office and reported by
  `team-queue doctor`. It is never killed.
- Building is refused inside a queue (cargo build, npm install, make...). A compiler started while holding the queue
  is flagged. Pass `--allow-compile` only if compiling **is** the scarce thing.
- `--forbid REGEX` (repeatable) refuses other commands that must not hold the queue.

Then tell the people on it, in their PROTOCOL or with a message, the one command they use:
`team-queue run <id> -- <command>`.

### A queue some script already runs

If a floor already has its own lock or queue script, adopt it instead of rewriting it. The office then shows its
line and `team-queue run` uses it. The script keeps all its own rules:

```bash
team-queue adopt metal --layout metal-slot --dir <its state dir> --runner <its script> \
  --title "Metal slot" --why "..." --floor ~/.omniloy-<floor>
```

The layouts it can read:
- **`metal-slot`**: a state dir with `holder` + `lock/`, `light/<pid>` and `wait/<order>-<pid>`, one line each:
  `label pid date time ... class`. When the slot is free but its script still lets nobody in, because a game run
  is measuring, the queue says so (`paused: ...`).
- **`game-queue`**: a game-runs dir with the lock `.wineprefix-play.lock/info` (`label pid=N since DATE`), the
  running job in `queue/running/` and the waiting ones in `queue/pending/`, in file-name order. Each job file starts
  with its owner, script, label and timeout, one per line.

To read a new kind of script, add a reader to `LAYOUTS` (and, if it can be free but closed, a reason to `NOTES`)
in `bin/team-queue`, with a test in `bin/tests/team-queue.test.py`.

## Assign and unassign people

```bash
team-queue assign gpu carla        # carla may use it now
team-queue unassign gpu bob        # bob no longer
team-queue set gpu slots=2 maxHold=90 why="..."
```

Only add someone who runs jobs that need the resource. `team-queue doctor` lists people who are on a queue and
never use it; unassign them.

## Use one (everyone)

```bash
team-queue run gpu --label MSC-12-gate -- ./target/release/gate --all
```

- **Build first, outside the queue**, then queue only the part that needs the resource.
- Give a `--label` (the card key and what it is). It is what the office and `team-queue ls` show.
- It waits its turn, runs, and gives the turn back on any exit, including a crash or Ctrl-C. The exit code is your
  command's, 75 if you gave up waiting (`--wait-max S`), and 77 if you are not allowed or the command builds.
- A run started inside a job that already holds the same queue starts at once (it never waits for itself).
- The command runs with `~/.local/bin` (hc, team-evidence...), Homebrew's folders and the owner's shell PATH on its
  PATH, and with `TEAM_PERSON` set to whoever queued it, even when the queue was started from `hc run`.
- A turn waits in the terminal that asked for it. A terminal started with `hc run` ends when its parent session ends;
  start a long wait with `hc run --outlive-parent` so the turn outlives your session.
- Long waits are fine: you are "in queue", not idle. Do other work in the meantime, and do not queue the same job
  twice.

## Watch and fix

```bash
team-queue ls              # every queue: who holds it, for how long, who waits, in order
team-queue show gpu --json
team-queue doctor          # clears dead entries; lists turns over max-hold, unused queues, people who never use one
team-queue remove gpu      # refused while someone holds or waits (--force only if they are gone)
```

- **A long line:** the resource is the bottleneck. Tell the lead. The fixes are shorter turns (split the job, build
  outside), more slots if the resource allows, or fewer jobs queued at once. Never several queues for one resource.
- **A turn over max-hold:** ask the holder what it is doing. Never kill another person's job without asking them or
  the owner.
- **A queue nobody uses:** remove it.

Files: `~/.omniloy-team/queues.json` (the list) and `~/.omniloy-team/queues/<id>/` (the line, `log`, `flags.log`,
`stats.json`). `team-activity` and the office read them; you never edit them by hand.
