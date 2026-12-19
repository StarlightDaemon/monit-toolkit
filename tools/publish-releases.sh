#!/usr/bin/env bash
# Creates the GitHub pre-releases for the milestone tags listed in docs/releases/index.txt.
# Each release gets its notes from docs/releases/<tag>.md and the userscript as it was at that tag.
# Needs the GitHub CLI (gh) signed in with write access to the repository, and the tags already pushed.
# Safe to run again: a release that already exists is skipped.
set -euo pipefail
repo=StarlightDaemon/monit-toolkit
cd "$(git rev-parse --show-toplevel)"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# Finish every page of the lookup before creating anything. A failed request
# must never be interpreted as a missing release.
gh api "repos/$repo/releases" --paginate --jq '.[].tag_name' > "$tmp/releases"
while IFS='|' read -r tag title; do
  [ -n "$tag" ] || continue
  if grep -Fxq -- "$tag" "$tmp/releases"; then
    echo "exists:  $tag"
    continue
  fi
  git show "refs/tags/$tag:monit-toolkit.user.js" > "$tmp/monit-toolkit.user.js"
  gh release create "$tag" "$tmp/monit-toolkit.user.js" --repo "$repo" --verify-tag --prerelease \
    --title "$title" --notes-file "docs/releases/$tag.md"
  echo "created: $tag"
done < docs/releases/index.txt
