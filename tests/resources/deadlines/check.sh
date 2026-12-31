#!/usr/bin/env bash
set -euo pipefail
wvl=$(command -v "${1:-wvl}")
case "$wvl" in /*) ;; *) wvl="$PWD/$wvl";; esac
cd "$(dirname "$0")/../../.."
export WVL_STDLIB="$PWD/stdlib" WVL_REFERENCE="$PWD/.disabled"
node tests/resources/deadlines/run.mjs "$wvl"
