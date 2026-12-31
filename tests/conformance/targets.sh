#!/usr/bin/env bash
set -euo pipefail
wvl=$(command -v "${1:-wvl}")
case "$wvl" in /*) ;; *) wvl="$PWD/$wvl";; esac
cd "$(dirname "$0")/../.."
"$wvl" targets check
for suite in semantics/check adversarial characters artifacts; do
    bash "tests/targets/$suite.sh" "$wvl"
done
