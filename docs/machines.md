# Rooms on any machine

There is one building. A room (a floor) runs on this computer or on another machine of __OWNER__'s, and either way it
is an ordinary room: it is in the same list, opens at its port like the others, and is started, stopped and talked to
with the same tools. Creating a room asks one extra thing: on which machine.

This page is the contract for that. It replaces everything the office had for "other buildings".

## What is removed

The office used to treat a second machine as another building: `team-peer` (request, accept, pause, disconnect,
per-floor switches, `ask`, `chats`, `own`, `home`), the link that found buildings and served their doors
(`peer-link.mjs`), the guest side for visitors from another building (`peers.mjs`), the Buildings panel and travel
between buildings (`public/js/peers.js` and what calls it), requests that land in another building's box, and the
files `peers.json`, `peers-seen.json`, `peer-slots.json`. All of it goes, with its tests, its docs and its lines in
the protocols and the handbook. Nothing is kept "for later".

What stays: the office terminal's tab for another machine (a shell there, `term.mjs`), and anything a guest listener
does that is not about other buildings (check before removing a listener: remove only what exists for buildings).

## A room on a machine

- **Registry.** `~/.omniloy-team/floors.json` gets one optional field per floor: `"machine": "<name>"`, a name from
  `hc machine ls`. No `machine` means this computer. `dir` is then the room's folder under that machine's home.
  `"machinePort"` is the room's port on its machine when it is not the same as `port` (the port it has here); it is
  only written when the two differ. On its own machine the room is a plain floor of that machine's registry.
- **Where it lives.** The room's folder, its people's terminals, its tools and its own files (the jobs board, requests,
  notes, checkouts) are on that machine, and so is its office server. The machine has the same tools and the same
  office app as this computer; `office-machine prepare <machine>` puts them there and `office-machine status` says
  whether they match.
- **How it shows here.** The room's port answers on this computer like any other room's. The server process this
  computer runs for that port works in *remote mode*: the building's routes (the floor list, For you, the new-room
  wizard, building settings) are answered here as for every room, and everything that belongs to the room (state,
  events, chat, the board, setup, shape, files) is passed to the room's own server on its machine through an ssh
  tunnel this process holds on a private local port. A tunnel that drops is opened again; while it is down the room
  shows as unreachable, with the reason, and nothing else in the building is affected.
  The page itself (its HTML and scripts, the floor list in it) is this computer's too, so it opens even when the
  machine is off and says why the room is not there.
- **A mirror for the tools.** The same process keeps two things on this computer so that every tool that lists rooms
  and people sees the room: `~/.omniloy-team/push/local-<port>.json` (what waits for __OWNER__ there, the file every
  room's server writes) and a read-only copy of the room's `team.json` and `temps.json` in `~/.omniloy-<id>/`, marked
  by a file `.machine` holding the machine's name. No tool writes into a folder that has `.machine`.
- **Terminals.** A person or worker of a machine room is addressed in Herdr as `<machine>/<name>` (`hc get`,
  `hc read`, `hc send`); the bare name is not found from here. `teamlib` gives the address of anyone
  (`address(name)`), and tools use that instead of the bare name.
- **Acting on it from here.** A tool here that acts on a room or on its people, and finds the room has a machine,
  runs the same command there: `hc exec --on <machine> <tool> <args>`. That covers `office-restart <port>`,
  `office-floor on|off`, `office-up`, `team-start` and stopping people, the `omniloy-<id>` launcher and
  `team-starter start`. The output is shown as it came. A room has two servers, so `office-restart <port>` restarts
  both (the room's own there, then this computer's for its port; `--here` only the second), and `office-floor
  off|on` turns the room off or on there first and then stops or starts this computer's server for it. The programs
  that act by themselves on this computer (the watchdog, the starter, office-up's resume of people) leave a machine
  room's people alone: that machine's own copies act on them.
- **Creating one.** The wizard asks "Which machine?": this computer, or one of the machines Herdr is connected to.
  `office-new-floor --machine <name>` prepares the machine when needed, builds the room there (the builder runs
  there, so the folder, personas and board are made where they will be used), and registers it here with `machine`.
  Everything else about the room (mode, shape, people, look) is asked as for any room.
- **Removing or turning off.** `office-floor off` and `office-floors remove` work as for any room; the room's folder
  on its machine is not touched.

## How it is built

- **`offices/*/remote.mjs`** is remote mode (one file, the same in both apps; `server.mjs` of each app asks it at
  start whether its port's floor has a `machine`). Answered here: `/`, the page's files, `/health`,
  `/api/attention`, `/api/floors/*` (the wizard, on and off), `/api/push/*` and `/api/theme`. Every other `/api/`
  route goes to the room's server, the event stream included.
- **The tunnel** is `ssh -N -L 127.0.0.1:<local>:127.0.0.1:<the room's port there> <target>`, where `<target>` is what
  `hc machine ls --json` gives for the machine and `<local>` is a free port the system picks each time it is opened.
  It is retried after 2 seconds, then slower, up to once a minute. Its process ends with the server, and a server
  that was killed leaves a note (`~/.omniloy-team/logs/office-<port>.tunnel.pid`) so the next one ends the old
  tunnel first. `/health` of the room's port says `machine`, `reachable` and `why`.
- **The room's token.** The room's server has its own page token, as every office server. This computer's process
  reads it from the room's own page through the tunnel, keeps it in memory only, and puts it on each request it
  passes on in place of this page's token; it reads it again when the room's server was restarted with a new one. It
  is never written to a file, a log or a page. The browser only ever has this computer's token.
- **What waits there.** Every five seconds this computer's process asks the room's server what waits for
  __OWNER__ and who works, and writes `push/local-<port>.json` from it. An item keeps its id with `@<machine>` added
  (two machines number their requests alone), and a terminal menu loses its buttons here: it is answered in the
  room's own page, which is where a tap on it leads. The copy of `team.json` and `temps.json` comes from the room's
  server too (`GET /api/mirror`), written only when it changed.
- **`office-machine`** sends files through `hc exec --on <machine> -i` (a tar, a few megabytes a call): this
  computer's installed tools to `~/.local/bin` (not the other floors' `omniloy-<id>` launchers), the two office apps
  without `node_modules` to `~/.omniloy-office/`, and the part of the repo the builder reads (`bin`, `setup`, `teams`,
  `mstack`) to `~/.omniloy-office/repo`. It writes `~/.omniloy-office/machine.json` there: the sha256 of each file
  sent and one version made from all of them. "The same version" compares that version with what this computer
  would send now; the next `prepare` sends only the files that differ and deletes the ones this computer no longer
  has. A machine without an `install.json` of its own gets this computer's (the owner's name, the language, the
  runtimes), with the repo's path set to the copy there.
- **`office-new-floor --machine`** (or `"machine"` in the spec, which is how the wizard says it) checks the spec here
  first (the room's name, id, port, people and launcher must be free on this computer too), prepares the machine
  when its version is not this computer's, runs the same builder there with the names and port chosen here, and then
  writes the registry's entry, the launcher and the copy here. When the port is taken on the machine the room gets
  another one there (`machinePort`).

## Limits in this version

- A message from an agent to an agent on another machine (`team-ask` to a lead there) is not carried. People in a
  machine room reach __OWNER__ (For you, the board's questions) and __OWNER__ reaches them, like in any room.
- A machine room keeps its own cards and requests on its machine.
- The machine needs `hc`, `node` (22.5 or newer, for the board) and `python3` (3.9 or newer); `office-machine
  prepare` says what is missing and installs none of those three itself. It needs no npm packages.
- The machine must be one Herdr reaches over ssh (`hc machine add <name> <ssh target>`): the tunnel uses that target,
  with keys and no password prompt. A machine added another way (`--via`) can be prepared but its room cannot be
  opened from here.
- What this computer's office does for the building is not shown in a machine room's page as this computer's: the
  drafts tray, uploads, the voice note transcriber, artifacts and the chat with the admin answer from the machine
  (they are routes of the room's server). Open them from a room of this computer.
- The copy of the room's files here is for reading. A tool that changes a team (`team-person`, `team-temp`, a
  runtime switch) refuses to write into it; run it on the machine (`hc exec --on <machine> ...`), or use the room's
  page, which writes there.
- Nothing starts a machine room's server after that machine reboots unless its owner set that up there; from here
  `office-up` (or `office-restart <port>`) brings it back. A classic (not jobs) room on a machine has no watchdog
  unless one runs on that machine.
- A room whose cards are in Jira needs Jira set up on its machine.

## Tests

Every test runs with a fake `hc` and a fake `ssh` (`bin/tests/machines.py`): nothing in the suite reaches another
machine. The "other machine" is a second fake home folder on the same computer, and the fake `ssh` is a plain
forward between two local ports.

- `bin/tests/office-remote.test.py`: remote mode end to end against a second office server (the page, state, events,
  a write, the building's routes, the copy and the push file, a server restarted with a new token, a dropped tunnel
  said and opened again, a business room).
- `bin/tests/office-machine.test.py`: the registry's field and `address`, `office-machine`, the tools that act there
  with `hc exec --on`, and the installer's removal of what the old link left.
- `bin/tests/office-new-floor-machine.test.py`: the machine question and `office-new-floor --machine`, up to a room
  that is built there and opened from here.
