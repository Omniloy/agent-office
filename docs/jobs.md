# Jobs mode: a board of jobs instead of a team of roles

A floor in **jobs mode** has one standing agent, the lead, and a board of jobs. A plain program (the starter) starts a
fresh worker for each ready job. The worker does the whole job, writes notes and ends. One independent check runs on
the finished work. __OWNER__ approves; a change is merged by him, by the lead on his word, or under a merge rule of the board. Nobody is hired, assigned or handed a card, and no agent
waits: a job that needs __OWNER__ has no worker on it until the answer arrives.

Why: fixed roles made every card cross three or more agents, and sessions that never end carried their whole past into
every step. See the measurements and the reasoning in the design note this mode was built from (kept by the owner).

A floor is in jobs mode when its `team.json` has `"mode": "jobs"`. Every other floor works as before; nothing here
changes a floor that does not set it.

## The pieces

| Piece | What it is | Where |
|---|---|---|
| The board | one SQLite file per floor: `<floor>/jobs.db` | `team-jobs` creates it; agents use plain SQL |
| The starter | a plain program, no model: claims ready jobs, starts workers, enforces limits, starts the check | `team-starter` |
| A worker | a fresh agent session for one job, in its own terminal, known by the job's label | `team-worker` starts it |
| The check | a worker of kind `check` that did not write the change | started by the starter |
| The lead | the floor's one named agent: writes jobs, answers __OWNER__ from the board | `team-start <lead>` as before |
| House rules | one page every worker gets | `<floor>/RULES.md` (from `teams/jobs/RULES.md`) |

## Floor settings (`team.json`)

```json
{
  "mode": "jobs",
  "shape": "person",
  "jobs": {
    "ceiling": 12,
    "defaults": { "time_limit_s": 7200, "runtime": "claude", "model": "", "effort": "" },
    "check":    { "time_limit_s": 3600, "runtime": "claude", "model": "", "effort": "" },
    "leadRestartAt": "05:00"
  }
}
```

- `ceiling`: the most workers at once. It is a safety backstop, not a staffing number: the starter starts as many
  workers as there are ready jobs, up to it.
- `dailyBudgetUsd` (optional, not set by default: a floor has no cap on a day's spend unless it sets one, for example
  `"dailyBudgetUsd": 150`): the starter starts no new worker once the day's spend on the floor reaches it, and says so
  once in `problems`. A job has a limit on time only (`time_limit_s`); what it spends is counted and shown, never
  capped.
- `defaults` / `check`: what a job gets when its own columns are empty. `runtime` is a key of `team.json` `runtimes`.
- `leadRestartAt`: local time at which the lead is restarted fresh (see "The lead").
- `shape`: how agents of this floor are drawn in the office, `person` or `computer`. A persona may set its own `shape`.
- `personas`: a jobs floor has one by default, the lead (`team.json` `lead`). More standing agents exist only when
  they are listed here on purpose: each is a paid session that is always there, and workers still come and go with
  the jobs. The new-floor wizard asks on its people step ("Agents that stay", 1 to 6, one unless raised;
  `office-new-floor --suggest "<purpose>" --standing N`): the lead first, then the roles a floor of that kind starts
  with (a business floor: a coordinator, a clients person, a partners person), each with a name.

## The board: `<floor>/jobs.db`

SQLite in WAL mode. `team-jobs init` creates it; the schema version is in `meta`. Times are ISO local time strings
(`YYYY-MM-DDTHH:MM:SS`). Agents may add their own tables; they must not drop or alter these.

```sql
CREATE TABLE jobs (
  id INTEGER PRIMARY KEY,
  label TEXT NOT NULL,                 -- three words or less: what the job, and its worker, is called
  goal TEXT NOT NULL,                  -- what is wanted
  why TEXT NOT NULL DEFAULT '',        -- the reason, so the worker can judge trade-offs
  done_when TEXT NOT NULL DEFAULT '',  -- claims that can be checked, one per line
  kind TEXT NOT NULL DEFAULT 'work',   -- work | check
  parent INTEGER REFERENCES jobs(id),  -- the job this was split from; for a check, the job it judges
  state TEXT NOT NULL DEFAULT 'ready', -- draft | ready | running | waiting | checking | approval | done | failed | cancelled
  repo TEXT NOT NULL DEFAULT '',       -- OWNER/NAME, or '' when the job touches no repo
  card TEXT NOT NULL DEFAULT '',       -- the Jira or local-board key, when there is one
  pr TEXT NOT NULL DEFAULT '',         -- the pull request URL once there is one
  risky INTEGER NOT NULL DEFAULT 0,    -- 1: the worker asks __OWNER__ with its plan before changing anything
  pace TEXT NOT NULL DEFAULT 'thorough', -- quick | thorough
  runtime TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', effort TEXT NOT NULL DEFAULT '',
  time_limit_s INTEGER,                            -- NULL: the floor's default. There is no limit on what a job spends.
  spent_usd REAL NOT NULL DEFAULT 0, spent_s INTEGER NOT NULL DEFAULT 0,  -- kept by the starter, over all runs
  worker TEXT NOT NULL DEFAULT '',     -- the terminal name of the worker on it now
  attempts INTEGER NOT NULL DEFAULT 0, -- times a worker was started on it
  rounds INTEGER NOT NULL DEFAULT 0,   -- times the check failed it
  result TEXT NOT NULL DEFAULT '',     -- one or two lines when it ends
  created_at TEXT NOT NULL, created_by TEXT NOT NULL DEFAULT '', started_at TEXT, ended_at TEXT
);
CREATE TABLE notes     (id INTEGER PRIMARY KEY, job INTEGER NOT NULL REFERENCES jobs(id), at TEXT NOT NULL, by TEXT NOT NULL DEFAULT '', text TEXT NOT NULL);
CREATE TABLE questions (id INTEGER PRIMARY KEY, job INTEGER REFERENCES jobs(id), at TEXT NOT NULL, by TEXT NOT NULL DEFAULT '',
                        kind TEXT NOT NULL DEFAULT 'question',  -- question | plan | approval | limit
                        text TEXT NOT NULL, options TEXT NOT NULL DEFAULT '',   -- choices separated by |
                        answer TEXT, answered_at TEXT, answered_by TEXT);   -- answer '': closed by __OWNER__ without an answer
CREATE TABLE finished  (id INTEGER PRIMARY KEY, job INTEGER NOT NULL REFERENCES jobs(id), at TEXT NOT NULL,
                        verdict TEXT NOT NULL,                  -- pass | fail
                        summary TEXT NOT NULL DEFAULT '', pr TEXT NOT NULL DEFAULT '', commit_sha TEXT NOT NULL DEFAULT '', evidence TEXT NOT NULL DEFAULT '');
CREATE TABLE problems  (id INTEGER PRIMARY KEY, job INTEGER REFERENCES jobs(id), at TEXT NOT NULL, by TEXT NOT NULL DEFAULT '', text TEXT NOT NULL, seen_at TEXT);
CREATE TABLE days      (day TEXT PRIMARY KEY, summary TEXT NOT NULL, at TEXT NOT NULL, by TEXT NOT NULL DEFAULT '');
CREATE TABLE rules     (key TEXT PRIMARY KEY, value TEXT NOT NULL, at TEXT NOT NULL, said TEXT NOT NULL DEFAULT '');
CREATE TABLE runs      (id INTEGER PRIMARY KEY, job INTEGER NOT NULL REFERENCES jobs(id), worker TEXT NOT NULL, session TEXT NOT NULL DEFAULT '',
                        runtime TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', started_at TEXT NOT NULL, ended_at TEXT,
                        ended_why TEXT NOT NULL DEFAULT '', spent_usd REAL NOT NULL DEFAULT 0);
CREATE TABLE meta      (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE needs     (job INTEGER NOT NULL REFERENCES jobs(id), needs INTEGER NOT NULL REFERENCES jobs(id),   -- `job` gets no worker until job `needs` has ended
                        at TEXT NOT NULL DEFAULT '', by TEXT NOT NULL DEFAULT '', met_at TEXT,                  -- met_at: set by the starter when it has
                        PRIMARY KEY (job, needs));
```

`finished.job` is the job that was judged (the parent of the check job), not the check job itself.

### `team-jobs`: a thin door to the board, not a tool per verb

```
team-jobs init [--floor DIR]       create the board if it is not there (safe to repeat)
team-jobs path [--floor DIR]       print the path of jobs.db
team-jobs sql [--floor DIR] "SQL"  run SQL on the board and print the rows (--json for JSON)
team-jobs ls  [--floor DIR]        the board at a glance: waiting for the owner, running, ready, finished today
team-jobs now                      the current time in the board's format
```

The floor is found as the other tools find it (the working folder, `TEAM_DIR`), or given with `--floor`. Everything
else is SQL, by the lead and by workers, with `team-jobs sql` or `sqlite3 "$(team-jobs path)"`.

## The life of a job

| From | To | Who | When |
|---|---|---|---|
| (new) | `ready` (or `draft`) | the lead, __OWNER__ from the office, or a worker splitting its job | a row is inserted |
| `ready` | `running` | the starter | it claims the job and starts a worker; `attempts` + 1 |
| `running` | `checking` | the worker | the change is ready to be judged (`pr` set when there is one) |
| `running` | `waiting` | the worker | it inserted a question for __OWNER__, or split the job into children, and ended |
| `running` | `done` | the worker | a job with nothing to judge (research, a slice of a sweep, a check); `result` set |
| `running` | `ready` | the starter | the worker's terminal is gone and the job is still `running` (third time: `waiting` + a question) |
| `checking` | (a `check` job is inserted, `ready`) | the starter | no open check job exists for it |
| `checking` | `approval` | the starter | the check wrote `finished.verdict = 'pass'`; an `approval` question is opened |
| `checking` | `ready` | the starter | the check wrote `fail`; `rounds` + 1 and the findings are a note (third fail: `waiting` + a question) |
| `waiting` | `ready` | the starter | every question of the job is answered, every child job has ended and every job it waits for (`needs`) has ended |
| `waiting`, `approval` | `draft` | the starter | __OWNER__ closed the job's question without answering it (`answer = ''`): parked, with a note, and nobody is told |
| `approval` | `done` | the starter | the approval question is answered `approve` (anything else: back to `ready` with the answer as a note) |
| any open state | `cancelled` | __OWNER__ or the lead | the worker, if any, is stopped |

- **Splitting (a swarm).** A worker that finds its job too big inserts child jobs (`parent` = its own id, each with its
  own label, goal and `done_when`), writes a note saying how the pieces fit, sets its job `waiting` and ends. The
  starter runs the children side by side. When all have ended, the parent is `ready` again and a fresh worker gathers
  the results. Any child may split again.
- **Waiting for another job.** A row in `needs` (`job`, `needs`) says that a job cannot go on until another job of
  the board has ended: the docs of an API that is not merged yet. The lead writes it with the jobs, a worker that
  finds out writes it and sets its job `waiting`, a check that cannot judge yet writes it for its own job. The starter
  starts no worker and no check on a job with an unmet row, sets `met_at` once the other job has ended (`done`,
  `failed` or `cancelled`) and leaves a note saying how. Two jobs that wait for each other: the wait is dropped and
  said in `problems`.
- **The check** gets the judged job's `goal`, `done_when`, `pr`, `repo` and notes, runs the real thing, inserts one
  `finished` row and sets its own job `done`. It never fixes what it judges.
- **Risky jobs** (`risky = 1`): the first worker writes its plan as a `plan` question and ends. The job runs again
  when __OWNER__ answers.
- **Who merges.** `rules` rows with key `merge:OWNER/NAME` say it: value `owner` (the default when there is no row)
  opens an approval question; value `verified` lets a passed check count as the approval for that repo. The lead
  changes a rule only on __OWNER__'s word and writes that word in `said`. Under `verified` the check is told to merge
  the pull request itself once every claim holds, and the lead may merge there too; under `owner` no worker and no
  check merges. In both cases the lead approves and merges a pull request when __OWNER__ tells it to: his word in the
  conversation is the approval, and the lead then writes it on the board (`approve` on the job's approval question,
  or the job ended as `done`).
- **Which model.** A job's own `model` and `effort` come first. Then the `rules` rows `model:work`, `model:check`,
  `effort:work` and `effort:check`, which the lead sets on __OWNER__'s word. Then the floor's `team.json`
  (`jobs.defaults`, `jobs.check`), then the runtime's own.
- **What __OWNER__ reads.** Questions, summaries and problems are written in plain words (the `mx-bro` skill, when the
  floor has it) and end with a way to see the thing: a full link, or a command between backticks with `$ ` in front.
  The Board shows the link as a link and the command as a Run button that opens the office terminal with it ready.

## The starter: `team-starter`

```
team-starter run             loop over every floor in jobs mode (one at a time on the machine)
team-starter once [--dry]    one pass; --dry prints what it would do and changes nothing
team-starter status          workers, limits and today's spend per floor
team-starter start           start `run` in the Herdr terminal "starter" unless one is running (office-up does this)
```

Each pass, per floor: close what has ended, move states as the table above says, update `spent_usd` and `spent_s`,
enforce limits, then start a worker for each ready job, oldest first, while the floor is under `ceiling` and,
when it sets one, `dailyBudgetUsd`.

- **A limit a worker can see: time, never money.** The worker's first message states its time limit and that there is
  no limit on what the job spends. The starter tells the worker once at half, once at 80% and once at the limit how
  much time the job has used. Five minutes after the limit message it stops the terminal, sets the job `waiting` and
  opens a `limit` question with the options `Same again|Cancel`. Spend is read from the session's transcript for
  Claude runtimes and only shown (the Board, `team-jobs ls`): nobody is stopped or asked because of it.
- **A worker's terminal** is named `j<id>-<floor key>` and is closed by the starter once its job is no longer
  `running` and the terminal has been idle for a minute.
- **The office sees workers** through `<floor>/temps.json`, where the starter keeps one entry per live worker:
  `{"herdrName": "j12-dev", "slug": "job-12", "name": "<label>", "role": "worker", "temp": true, "worker": true,
  "job": 12, "kind": "work", "runtime": "...", "state": "working", "hiredAt": "...", "task": "<goal, cut>"}`.
  The entry is removed when the terminal is closed. `team-temp` leaves entries with `worker: true` alone.
- **Every run is recorded** in `runs`, so what the starter did can be read back later.
- **Limits count over the whole job**, across all its runs. Answering a limit question with anything but `Cancel`
  gives the job the same allowance again on top of what it used. `dailyBudgetUsd` counts the workers and checks
  started today, not the lead.
- **A verdict counts only from the starter's own check job**: it ended `done` and left a new `finished` row. Three
  checks in a row that end without a verdict become a question for __OWNER__.
- **A worker's first message** comes from `<floor>/worker.md` or `<floor>/check.md` when the floor has its own, else
  from `teams/jobs/` in the repo. Claude Code workers get `RULES.md` as `--append-system-prompt` and no persona
  (`--agent` is dropped from the runtime's command); other CLIs get the rules at the top of the first message.
- **The floor's own skills.** A worker has no role file, so the first message is where it learns how the floor works:
  when the floor has skills (`<floor>/.claude/skills`, put there with mstack), the message tells a worker to load
  `mx-mode` before anything else and a check to load `mx-verify-this`, names the floor's own `verify-*` kits, and asks
  for the skills used to be named in the last note. The check judges with the same skills, so work that skipped them
  comes back. A floor without skills gets no such paragraph. A floor's own `worker.md` puts it where it writes
  `{skills}`; one written before the word existed gets it after its first paragraph.
- **Questions reach __OWNER__ as requests.** Every open question of the board is also a request to him in the
  shared store (`team-ask`, in the lead's name), so For you on every floor, the phone and the Herdr panel show it.
  The two stay in step: an answer given in For you is written on the question within one pass; a question answered on
  the Board answers its request; a request closed there without an answer closes the question, and a question closed
  on the Board closes its request.
- **Closing without an answer.** __OWNER__ can close a question (the Board) or any request (For you) without
  answering: no message is typed to anyone. A closed question has `answer = ''`; its job becomes a `draft` with a
  note, so nothing starts on it until someone sets it `ready`.
- **The lead is told.** Workers report to nobody, so at the end of a pass the starter types one message into the
  lead's terminal with what happened: each worker that ended and where that leaves its job (`failed` with its reason,
  `waiting` with what for), a worker that disappeared, was stopped at its time limit, sits on a prompt or went silent,
  each verdict, each new question. Only a lead that is running is told; the board holds the rest.
- **Lanes are tidied.** Once no job of a card is open, the starter removes that card's lanes (`team-lanes sweep`),
  each card once, and only lanes in which nothing would be lost: no changed or untracked file, and standing on a
  commit that is on a remote branch. A lane it leaves is said in `problems` with the reason.
- **A worker's PATH** is the session's own with, after it, the folders only __OWNER__'s login shell has
  (`teamlib.user_path`, asked once every six hours), so a tool a version manager installs (yarn under nvm) is found
  by workers and by the commit hooks they run. A runtime's own `env` in `team.json` still wins.
- **A new floor's folder is trusted once by __OWNER__.** Claude Code asks "do you trust this folder?" on the first
  session in a folder, per account. The starter never answers a question on a worker's screen: until __OWNER__ has
  answered it once (start any session there and say yes), every worker stops at it.

The watchdog (`team-watch`) sends no nudges, check-ins or stuck-work lists to a floor in jobs mode.

## The lead

The lead is the floor's persona named in `team.json` `lead`, started with `team-start` as before, from
`teams/jobs/agents/lead.md`. It writes jobs, answers __OWNER__ from the board and changes `rules` on __OWNER__'s word.
It approves and merges a pull request when __OWNER__ says so, or under a merge rule. It does not assign or start
workers, and approves nothing on its own judgment. The starter tells it what happens on the board (see "The lead is
told"), so it can look into a job that failed or keeps coming back before __OWNER__ has to.

Once a day at `leadRestartAt`, when the lead is idle, the starter asks it to write the day's summary into `days` and
then restarts it with a new conversation that begins with that summary. Every day's summary stays in `days`, so the
lead can look up any past day.

## The office

Both office apps are the office of a jobs floor: `offices/team-office` and `offices/biz-office` (a business floor: its
room has the clients wall). The board's server side is one file, `jobs-api.mjs`, and its page side is one file,
`public/js/board.js`, the same in both apps.

- Workers appear in the room while they run, shown with their job label, and leave it when their job ends. The lead
  keeps its name, has the first desk and stands out; the other standing agents keep their names, roles and desks after
  it; the workers come after them.
- A **Board** tab (jobs floors only) shows: waiting for the owner (each with a Close button beside the answers),
  running (time against its limit, and what it has spent), ready, waiting on other jobs (its pieces, or the jobs a
  `needs` row names), finished today, problems. Its button carries the number of questions waiting for the owner. While it is there, the
  button that zooms to the wall is called Cards (team office) or Wall (business office).
- The wall board in the room (team office; its zoomed view is the Cards button) shows the board the floor tracks **by
  status**, not by person: one column per column of the real board, in the board's order and under its names, each
  card under its status. Nobody has a column, the lead and the workers included; a card a worker is on now carries the
  job's label. A board column that holds several statuses with cards in more than one is shown as one column per
  status, with the board column's name over them, so a board of "To Do / In Progress / Done" still shows what is in
  each status. A column of finished statuses shows the 12 cards changed last and the count of all. A classic floor
  keeps its wall by person.
  - What kind: before its key every card carries the icon of its type, in the look Jira gives it (epic, bug, task,
    sub-task, feature, verification, validation and so on; `public/js/typeicons.js` goes by the type's name, in
    English or Spanish, and gives a plain mark to a type it does not know).
  - Whose cards: on a Jira board, in every column the cards assigned to __OWNER__ come first, then the ones __OWNER__
    reviews, then the rest in the board's order; the first two carry a thin edge and two words ("yours", "you
    review"). "__OWNER__" here is the account the floor's Jira sign-in belongs to, and a reviewer is any user field
    with "review" in its name (`team-jira board ID` gives both, `board ID cards --mine` marks the cards). A Jira that
    will not say who signs in still gives the board, unmarked.
  - Which board: `wall: { "project": "<project id>", "view": "product" | "dev" }` in the floor's `team.json` when set;
    else the project most of the floor's open jobs have their `card` in; else the first project listed with a board;
    else the local board; else the floor's own jobs by state. The view is the product board unless asked. Chips on the
    wall switch project and board; the browser remembers the choice per floor.
  - Where the columns come from: a Jira project's `productBoard` / `devBoard` ids, read with `team-jira board ID` (a
    project with no ids gets the boards Jira lists for it, `team-jira board PROJECT`); the local board's own columns,
    `team-board board product|dev --json`. Both tools must be the ones of this repo.
  - How often Jira is asked: a board's columns once every 6 hours, its cards at most every 2 minutes however many pages
    are open, and not again for a minute after a failed read. When the board cannot be read the wall keeps the last
    good one with its time and the reason; with none yet it shows the reason in one line. The last good board lives in
    the office server's memory.
  - `GET /api/wall?project=&view=` gives it (`offices/team-office/wall-api.mjs`).
- API, on the floor's office server: `GET /api/jobs` (the board), `POST /api/jobs/answer {question, answer}`,
  `POST /api/jobs/close {question}` (closed without an answer: `answer = ''`),
  `POST /api/jobs/add {label, goal, why, done_when, repo, risky}`, `POST /api/jobs/cancel {job}`,
  `POST /api/jobs/problem-seen {problem}`; `POST /api/requests/cancel {id}` closes a request of For you without a
  message (`team-ask cancel`); `GET`/`POST /api/shape` reads and sets the shape of the floor or of one
  persona (team office only, see Shape). Writes are __OWNER__'s only. (`GET /api/jobs?name=` is the team office's
  older per-person commands list and stays; the business office has no such list.)
- An answer, a new job and a cancel take effect at once: after the write the office asks the starter for one pass over
  the floor (`team-starter once --floor <dir>`), which is safe beside `team-starter run`. The page says the answer was
  taken, and a job that was approved shows as "approved: closing now" until the starter has closed it.
- **Shape.** `shape: "person" | "computer"` on the floor (`team.json`) and optionally on a persona chooses how agents
  are drawn. It is asked when a floor is created. In the office the floor's choice is in the Theme menu ("Agents on
  this floor"), and one agent's own is in their chat's Setup ("Drawn as"); a Setup shows only what fits the shape (a
  computer has a name and a colour; skin, hair and glasses stay saved for when it is a person again). A lead created
  with the computer shape gets a computer-like name; names of people are in English. Only the team office draws
  computers: the business office has no `/api/shape` and draws every agent as a person, whatever `shape` says.

## Moving a classic floor

`team-jobs-import --floor DIR [--dry] [--only KEY,...]` turns the cards the floor's agents hold into jobs, from local
stores only (the card store, its log, the handover notes): an active card becomes `ready`, a card that waits becomes
`waiting` with one open question (kind `approval` when it waited for __OWNER__'s approval), a card whose holder is
__OWNER__ or has left becomes `draft`. A card already on the board is skipped, so it is safe to run twice. It writes
only to the board. Stopping the floor's agents and setting `"mode": "jobs"` are done by hand, on __OWNER__'s word each
time (see `teams/admin/HANDBOOK.md`).
