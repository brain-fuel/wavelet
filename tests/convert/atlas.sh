#!/usr/bin/env bash
# Run on a fixed source snapshot of the Atlas Wavelet application.
set -euo pipefail
wvl=${1:?Pass an installed compiler}
atlas=${2:?Pass a snapshot of the Atlas wavelet directory}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export WVL_REFERENCE="$work/disabled"
for view in rs logo py ml ex lisp; do
    "$wvl" convert "$atlas" --to "$view" -o "$work/$view"
    if test "$view" = rs; then
        "$wvl" project "$work/rs" classic --out "$work/reference"
    else
        "$wvl" convert "$work/$view" --to rs -o "$work/back-$view"
        diff -qr "$work/rs" "$work/back-$view"
        "$wvl" project "$work/back-$view" classic --out "$work/site-$view"
        test -s "$work/site-$view/classic.html"
    fi
done
