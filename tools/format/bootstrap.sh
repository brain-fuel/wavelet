#!/usr/bin/env bash
# Install the automatic source reader into the bootstrap transport once.
set -euo pipefail
seed=${1:?compiler containing Formatter.logical}
out=${2:?new compiler path}
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
"$seed" run tools/format/reader.rs.wvl > "$stage/read"
awk -v hook="$stage/read" '
  /^    if\(!snapshot.has\(file\)\)snapshot.set\(file,fs.readFileSync\(file\)\);/ {
    while ((getline row < hook) > 0) print row
    close(hook)
    inserted++
    next
  }
  /^function formatTransport\(args,spec=false\)/ {
    sub(/spec=false/,"spec=false,automatic=false")
    quiet++
  }
  /^  if\(files.size\|\|!staged\)console.log/ {
    sub(/\(files.size\|\|!staged\)/,"(!automatic\\&\\&(files.size||!staged))")
    summary++
  }
  {print}
  END {if(inserted!=1 || quiet!=1 || summary!=1)exit 1}
' "$seed" > "$stage/new"
node --check "$stage/new"
(set -C; cat "$stage/new" > "$out")
chmod +x "$out"
