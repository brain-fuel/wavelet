#!/usr/bin/env bash
# Migrate the CLI transport once, then verify self-hosting from that frame.
set -euo pipefail
seed=$(command -v "${1:?pass the beta.8 compiler}")
out=${2:?pass an unused output path}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export WVL_STDLIB=$PWD/stdlib WVL_REFERENCE=$tmp/disabled
"$seed" rebuild -o "$tmp/current"
"$tmp/current" run --entry HegelTransport.main tools/property/transport.rs.wvl > "$tmp/host"
bash tools/property/inject.sh "$tmp/current" "$tmp/host" "$tmp/next"
"$tmp/next" rebuild -o "$tmp/again"
cmp "$tmp/next" "$tmp/again"
(set -C; cat "$tmp/next" > "$out")
chmod +x "$out"
