# For the agent reading this repo

This repo installs an "agent office" on a Mac: teams of coding agents that run in the Herdr app, each with a role,
a protocol and tools, plus 3D office web apps to watch and talk to them (also from a phone).

**If the user asks you to set it up, configure it, install it or update it: follow `setup/SETUP.md` from the top,
in order.** It tells you what to check, what to ask the user, what to install and how to verify each step.
Do not improvise the install from the folder names: the files here contain placeholders that only
`setup/install.py` fills in.

Rules that hold for the whole setup:
- Ask the user before every decision listed in `setup/SETUP.md` and before installing any program.
- Secrets (API tokens, passwords, page tokens) are typed by the user in their own terminal. You never see, print,
  log or store them.
- Never start the team's agents without the user's go-ahead: each one is a paid agent session.
- Say plainly what you did, what you verified and what you could not verify.

Rules and what enforces them (a rule here is either enforced by code or a test, or it is a judgment call):

| Rule | Enforced by |
|---|---|
| A card comment's text is the argument, or a file's text with `--file PATH`; nothing else is taken as text | `team-board` refuses any other option and an empty or missing file; `bin/tests/team-board-comment.test.sh` |
| In a person's chat a message is the owner's only when it came from the office (typed, spoken, an answer to a request); a teammate's, a program's and one with no name on it each look different | `userMessage` and `senderOf` in the office's `hub.mjs`; `bin/tests/office-chat.test.py` |
| The stuck-work check tells only the floor's lead, in one message, each item once in 24 hours, at most `stuckMax` messages a day, and never about cards that wait for the owner | `team-watch`; `bin/tests/team-watch-stuck.test.py` |
| A floor whose `team.json` has `"mode": "jobs"` is a jobs floor: one standing agent, the lead, a board of jobs (`<floor>/jobs.db`) and a fresh worker per job. `docs/jobs.md` is its contract and its names are kept as written there (`mode`, `shape`, the `jobs` settings, the board's tables). A new floor is one unless the owner chooses the classic team | `office-new-floor` writes those fields, one persona unless the spec lists more, `RULES.md` and the lead's role file from `teams/jobs/`, and refuses when those are missing; `bin/tests/new-floor-jobs.test.py` |
| On a jobs floor a job changes state only as `docs/jobs.md` says ("The life of a job"): the starter claims, checks, limits and closes; the lead and the workers write SQL on the board (`team-jobs sql`), and no tool is added per verb | `team-starter` and `team-jobs`; what an agent writes on the board is a judgment call |
| A floor is either jobs or classic, never both. Moving one is the owner's decision each time, and the cards its agents held become jobs only through `team-jobs-import`: local stores only, written to the board only, `cards.json` never touched | `team-jobs-import` refuses a floor that is not in jobs mode or has no board and skips a card that is already a job; `bin/tests/team-jobs-import.test.py` |
| A floor whose registry entry has `"machine"` runs on that machine and is a room like any other: its port answers here in remote mode (the building's routes here, the room's own passed through a tunnel), tools that act on it run the same command there (`hc exec --on`), its people are `<machine>/<name>` to Herdr (`teamlib.address`), and no tool writes into its read-only copy here (the folder with `.machine`). `docs/machines.md` is the contract; the room's page token never leaves the server's memory | `offices/*/remote.mjs` (one file, both apps), `teamlib.save` refuses the copy; `bin/tests/office-remote.test.py`, `office-machine.test.py`, `office-new-floor-machine.test.py` (fake `hc` and `ssh`: no test reaches a machine) |
