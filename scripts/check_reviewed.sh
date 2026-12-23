#!/usr/bin/env bash
# A major release (X.Y.0) needs the privacy and terms pages, and the help,
# reviewed for it (docs/RELEASING.md). Both bump_version.sh (before it tags)
# and release.sh ask this.
#
#   scripts/check_reviewed.sh 0.6.0
set -euo pipefail

version="${1:?usage: scripts/check_reviewed.sh X.Y.Z}"
[[ "$version" == *.0 ]] || exit 0
cd "$(dirname "${BASH_SOURCE[0]}")/.."
want="${version%.*}"
missing=0
check() { # what, the version it was reviewed for, how to mark it
  [[ "$2" == "$want" ]] && return
  echo "$1 was reviewed for ${2:-no version}, not $want: review it (docs/RELEASING.md) and set $3" >&2
  missing=1
}
for page in site/privacy.html site/terms.html; do
  check "$page" "$(sed -n 's/.*<meta name="reviewed-for" content="\([^"]*\)".*/\1/p' "$page")" "its reviewed-for"
done
check "the help" "$(sed -n 's/.*"reviewedFor": "\([^"]*\)".*/\1/p' docs/help/contents.json)" "reviewedFor in docs/help/contents.json"
exit "$missing"
