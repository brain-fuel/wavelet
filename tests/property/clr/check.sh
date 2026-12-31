#!/usr/bin/env bash
set -euo pipefail
compiler=$1
good=${2:-${WVL_CHECK:-}}
bad=${3:-}
base=$(cd "$(dirname "$0")/../../.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export WVL_REFERENCE="$work/disabled" WVL_SEED=42 WVL_COUNT=100
export DOTNET_NOLOGO=1 DOTNET_CLI_TELEMETRY_OPTOUT=1
cp "$base/tools/property/clr.rs.wvl" "$work/"
"$compiler" run --entry ClrHegel.manifest "$work/clr.rs.wvl" >"$work/HegelTest.csproj"
"$compiler" run --entry ClrHegel.main "$work/clr.rs.wvl" >"$work/Program.cs"
cd "$work"
dotnet build HegelTest.csproj -c Release --nologo
dll=bin/Release/net10.0/HegelTest.dll
cat >fixture <<'CHECK'
#!/bin/sh
case "$SCENARIO" in
    discard) if [ "$WVL_CASE" -lt 0 ]; then exit 2; fi ;;
    shrink) if [ "$WVL_CASE" -ge 7 ]; then exit 1; fi ;;
    filtered) exit 2 ;;
    broken) exit 9 ;;
    *) exit 3 ;;
esac
exit 0
CHECK
chmod +x fixture
run() {
    local status=0
    WVL_CHECK="$1" dotnet "$dll" >log 2>&1 || status=$?
    cat log
    [[ $status == "$2" ]]
    grep -Fq "$3" log
    if [[ $status == 1 ]]; then
        grep -Fxq "$3" log
        grep -Fq "ReproduceFailure =" log
    elif grep -Fq 'Wavelet falsified' log; then
        exit 1
    fi
}
SCENARIO=discard run "$work/fixture" 0 'Hegel passed WVL_SEED=42 WVL_COUNT=100'
SCENARIO=shrink run "$work/fixture" 1 'Wavelet falsified WVL_CASE=7'
SCENARIO=filtered run "$work/fixture" 3 'FilterTooMuch'
SCENARIO=broken run "$work/fixture" 3 'exit status 9'
if [[ -n "$good" ]]; then
    run "$good" 0 'Hegel passed WVL_SEED=42 WVL_COUNT=100'
fi
if [[ -n "$bad" ]]; then
    run "$bad" 1 'Wavelet falsified WVL_CASE=7'
fi
