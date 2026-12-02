---
name: team-queues
description: Set up and manage shared queues (team-queue) for things only one job can use at a time - a GPU, a game install, a device, a licence seat. Use when someone asks to create a queue, assign people to one, run a job in one, see who is waiting, clear or remove a queue, or when jobs collide on a shared resource. Also tells you when NOT to make a queue.
user_invocable: true
---

# team-queues

A queue gives people turns on something that breaks or gives wrong results when two jobs use it at once.
The office shows each queue as a machine with a line in front of it. Whoever holds the queue stands at the
machine, and the people waiting stand in line in order. Their desk says "in queue", and the watchdog does not
nudge them while they wait. Everything runs through one tool, `team-queue` (`team-queue --help`).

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
  without `--floor`). Anyone not listed is refused, with a message telling them to ask the lead.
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

The layouts it can read are listed in `team-queue --help`. To read a new kind of script, add a reader to `LAYOUTS`
in `bin/team-queue` with a test in `bin/tests/team-queue.test.py`.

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
