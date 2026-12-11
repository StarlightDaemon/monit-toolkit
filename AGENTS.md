# Monit Toolkit

Monit Toolkit is one dependency-free browser userscript, `monit-toolkit.user.js`, that refines the built-in web page of Monit 6.1.0 (the process monitor, port 2812). It adds a dark theme and a settings panel of switches (status pills, filters, keyboard shortcuts, a refresh countdown and others). It is used by installing the script in a userscript manager (Violentmonkey or Tampermonkey; Firefox first).

## Run and test

- Install: nothing. The script has no dependencies and no build step.
- Syntax check: `node --check monit-toolkit.user.js`
- Test: `node tests/browser.mjs` from the repository root, with Node 24 and with `CHROME_PATH` set to a Chrome for Testing executable. It takes about 160 seconds, exits 0 and prints one line starting with `Passed`. Run it twice back to back before calling a version good. If Chrome fails to start, set `TMPDIR` to a short path on a disk with free space.
- The tests use the pages in `tests/fixtures/`, which carry Monit 6.1.0's real page shell and stylesheet. They never contact a real Monit.

## Key rules

- Main branch is `main`. Agent work goes on `<agent>/<task>` branches in their own worktrees beside this checkout (`../mt-<agent>-<task>`).
- No `Co-Authored-By` lines or other agent attribution in commits; the `commit-msg` hook enforces this. Never bypass it. A new clone needs the hook copied into `.git/hooks/`.
- This repository is to be public (`DECISIONS.md`, D-001) and is licensed under MIT. Do not add a remote, push, tag or release without the owner's approval for that step.
- Keep personal names, private addresses, host names, absolute local paths and private tool names out of every file and every commit message. Fixtures hold synthetic data only.
- Releases: a milestone is a pushed tag `v<version>` on that version's commit, a line in `docs/releases/index.txt` and a notes file beside it; the workflow in `.github/workflows/` then creates the pre-release. Tags and releases need the owner's approval.
- One small change per patch version. Each version bumps `@version` and `VERSION` in the script, adds a `CHANGELOG.md` entry and updates the feature tables in `README.md` and `docs/features.md`. Keep `README.md` short: long detail goes in `docs/` or in a folded `<details>` section. Version 1.0 is reserved for when the owner calls the toolkit finished.
- Every feature is a switch in the `FEATURES` table that can be turned on and off without a reload, and cleans up after itself when turned off.
- Do not run anything against a live Monit without the owner's approval for that action. Never press "Stop Monit http server" on a live dashboard.

## Project records

- Claims and handover notes: `../../HANDOFF.md`. It is outside Git, so every worktree and every tool sees the same copy.
- Roadmap and status of each version: `../../docs/toolkit-roadmap.md`.
- Choices and open questions for the owner: `DECISIONS.md`.
- What each version changed: `CHANGELOG.md`.
- Outside this repository, in `../../testing/`: the version folders the history was imported from, a Firefox bench and a bench that runs the script against a real local Monit 6.1.0. Both benches take a folder that holds `monit-toolkit.user.js`.

## Working in parallel

One agent per worktree. Before starting, read the Claims section of `../../HANDOFF.md` and `git worktree list`, then add your claim line there. Separate tasks may run in parallel only when both claims are listed. The owner, or the agent the owner names, merges branches. Releases, hooks and Git config are one-at-a-time work.
