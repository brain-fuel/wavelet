#!/usr/bin/env bash
# Seed the first 80-column compiler from the unmodified npm beta.6 compiler.
set -euo pipefail
seed=$(command -v "${1:?installed beta.6 wvl}")
output=${2:?new executable path}
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
case "$seed" in /*) ;; *) seed="$PWD/$seed";; esac
case "$output" in /*) ;; *) output="$PWD/$output";; esac
mkdir "$stage/source"
cp -R compiler stdlib "$stage/source/"
mkdir "$stage/source/tools"
cp -R tools/{format,convert} "$stage/source/tools/"
cd "$stage/source"
# The previous scanner predates explicit physical continuations.
find . -type f -name '*.wvl' -exec perl -0777 -pi -e 's/\\\r?\n\|//g' {} +
export WVL_STDLIB="$PWD/stdlib" WVL_REFERENCE="$stage/disabled"
bash tools/convert/bootstrap.sh "$seed" "$stage/convert"
bash tools/format/bootstrap.sh "$stage/convert" "$output"
