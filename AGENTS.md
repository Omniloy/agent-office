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
