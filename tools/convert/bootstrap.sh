#!/usr/bin/env bash
set -euo pipefail
seed=${1:?Pass an installed compiler or rebuilt seed}
output=${2:?Pass a new output file}
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
export WVL_STDLIB="$PWD/stdlib" WVL_REFERENCE="$stage/disabled"
"$seed" run tools/convert/transport.rs.wvl > "$stage/hook"
base=${3:-"$stage/base"}
if test "$#" -lt 3; then
    "$seed" rebuild compiler/convert/*.rs.wvl -o "$base"
fi
awk -v hook="$stage/hook" '
  /^function transport\(args\) \{/ {
    print
    while ((getline row < hook) > 0) print row
    close(hook)
    inserted++
    next
  }
  /^  if\(args\[0\]===.convert.\)\{/ {found++}
  /wvl format \[--check\] / {
    start=index($0,"wvl format [--check] ")
    prefix="wvl convert --to FORM [--from FORM] [--check] [-o NEW_DIRECTORY] [PATH]"
    $0=substr($0,1,start-1) prefix sprintf("%c",92) "n  " substr($0,start)
    help++
  }
  {print}
  END { if(inserted!=1 || found || help!=1)exit 1 }
' "$base" > "$stage/next"
chmod +x "$stage/next"
"$stage/next" convert --help >/dev/null
(set -C; cat "$stage/next" > "$output")
chmod +x "$output"
