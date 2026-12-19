#!/usr/bin/env bash
# Offline check of the publisher. Use a temporary gh stub and no network.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export calls="$tmp/calls"
cat > "$tmp/gh" <<'STUB'
#!/usr/bin/env bash
set -euo pipefail
case "$1 $2" in
    "api repos/StarlightDaemon/monit-toolkit/releases")
      [[ "$3" == --paginate && "$4" == --jq && "$5" == '.[].tag_name' ]] || exit 8
      cut -d'|' -f1 docs/releases/index.txt | tail -n +2
      # Simulate failure after a partial listing.
      [[ "$mode" == success ]] || exit 9
      ;;
    "release create")
      printf '%s\n' "$3" >> "$calls"
      [[ " $* " == *" --verify-tag --prerelease "* ]] || exit 10
      git show "refs/tags/$3:monit-toolkit.user.js" | cmp - "$4" || exit 11
      ;;
    *) exit 12 ;;
esac
STUB
chmod +x "$tmp/gh"
export PATH="$tmp:$PATH"
[[ "$(command -v gh)" == "$tmp/gh" ]] || exit 1
export mode=failure
if bash tools/publish-releases.sh > /dev/null; then
  echo 'Expected a failed listing to abort publication' >&2
  exit 1
fi
[[ ! -e "$calls" ]] || { echo 'Attempted creation after a failed lookup' >&2; exit 1; }
mode=success
bash tools/publish-releases.sh > /dev/null
head -n 1 docs/releases/index.txt | cut -d'|' -f1 | cmp - "$calls"
echo 'Passed offline release lookup, skip and tagged asset checks'
