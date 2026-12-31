#!/usr/bin/env bash
set -euo pipefail
(set -C; awk -v host="$2" '
  /^function specTransport\(args\)/ {
    while ((getline line < host)>0) print line
    close(host)
    found++
  }
  /^  const \[,report,bad,tasks,code\]=job;/ {
    print
    print "  if(!bad&&verb===\"hegel\")return hegelTransport(opts,job,invoke);"
    route++
    next
  }
  {print}
  END {if(found!=1||route!=1)exit 1}
' "$1" >"$3")
chmod +x "$3"
