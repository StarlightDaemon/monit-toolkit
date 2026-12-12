# Decisions

IDs never change. Status words: `open`, `held: <who>`, `closed`.

## D-001: Public repository (closed)

Decided by the owner on 2026-12-11: this repository is public. It was created on that day as a local repository; creating the hosted repository and the first push are separate steps that need the owner's approval. It was published on 2026-12-11 as `StarlightDaemon/monit-toolkit`.

## D-002: History imported from version folders, with private details replaced (closed)

Before this repository existed, each version was a folder kept outside it. On 2026-12-11 every version from 0.3.0 to 0.3.31 was imported as one commit, in version order. The author date of each commit is the time of the newest file in its folder; the commit date is the day of the import.

Because the repository is public, three kinds of private detail were replaced during the import, and nothing else was changed:

- a private network address in the files of 0.3.0 and 0.3.1, replaced by the documentation address `192.0.2.10`;
- the name of the host the script was first written for, in two `CHANGELOG.md` lines;
- the owner's first name in two `CHANGELOG.md` entries, replaced by "the owner".

`CHANGELOG.md` mentions two test benches (a Firefox bench and one that runs the script against a real local Monit). They are not in this repository.

## D-003: MIT licence (held: owner, confirmed by approving the first push)

On 2026-12-11 the owner asked for a licence to be ready for publication. MIT was chosen because the owner's other public repositories use it; `LICENSE` is the same text. Approving the first push confirms the choice. The pages in `tests/fixtures/` reproduce the page structure and stylesheet that Monit 6.1.0 serves, with synthetic data; `README.md` says so and names Monit's own licence.

## D-004: The legacy storage key keeps its old name (closed)

The script reads one legacy storage key, written by the script it replaced, so that a theme saved by that script is still found. The key's name begins with the label of the host the old script was written for. It is kept because renaming it would stop that lookup from working. The owner can decide to drop the legacy lookup in a later version; the key would then also have to be replaced in the history before publication, or accepted as it is.

On 2026-12-12 the owner decided that no one else has installed the script or its predecessor. The fallback was therefore removed in 0.3.33, and no backwards compatibility is kept until the owner declares the script publicly in use.

## D-005: Script metadata for publication (open)

`@license`, `@homepageURL` and `@supportURL` were added in 0.3.32. `@updateURL` and `@downloadURL` are still open. The hosting site's "latest release" address does not serve pre-releases, so they wait for the first release that is not a pre-release.

## D-006: Pre-releases at feature milestones (closed)

Decided by the owner on 2026-12-11: every major feature jump gets a tagged pre-release, including the ones already in the history; none is a 1.0-style release. The milestones are listed in `docs/releases/index.txt`, with the notes for each beside it. Each tag sits on the commit of its version on `main`, and each release carries the userscript as it was at that tag. `tools/publish-releases.sh` creates the releases from those files. The workflow `.github/workflows/releases.yml` runs that script on the hosting site whenever those files change on `main`; it only adds releases that are missing and never touches a tag. To publish a later milestone: push its tag, then add its line to the list and its notes file.

