#!/usr/bin/env bash
set -euo pipefail
compiler=$1
passing=${2:-${WVL_CHECK:-}}
shrinking=${3:-}
base=$(cd "$(dirname "$0")/../../.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export WVL_REFERENCE="$work/disabled"
sourceFile="$base/tools/property/java.rs.wvl"
"$compiler" run --entry JavaHegel.main "$sourceFile" > "$work/LawCheck.java"
"$compiler" run --entry JavaHegel.manifest "$sourceFile" > "$work/pom.xml"
cd "$work"
mvn -q -B org.apache.maven.plugins:maven-dependency-plugin:3.8.1:build-classpath \
    -Dmdep.outputFile=classpath
cp=$(cat classpath)
javac -cp "$cp" LawCheck.java
cat > fixture <<'CHECK'
#!/bin/sh
echo "$WVL_CASE" >> draws
case "$SCENARIO" in
    shrink) if [ "$WVL_CASE" -ge 7 ]; then exit 1; fi ;;
    discard) if [ "$WVL_CASE" -lt 0 ]; then exit 2; fi ;;
    vacuous) exit 2 ;;
    broken) exit 9 ;;
    *) exit 3 ;;
esac
exit 0
CHECK
chmod +x fixture
export WVL_CHECK="$work/fixture" WVL_COUNT=32 WVL_SEED=42
check() {
    java --enable-native-access=ALL-UNNAMED -cp ".:$cp" LawCheck
}
expect() {
    local status=0
    check > output 2>&1 || status=$?
    if [[ "$status" != "$1" ]] || ! grep -Eq "$2" output; then
        cat output >&2
        exit 1
    fi
    if [[ "$status" == 3 ]] && grep -q 'falsified' output; then
        cat output >&2
        exit 1
    fi
    head -1 output
}
SCENARIO=discard expect 0 'passed=32 discarded=[1-9][0-9]* seed=42'
mv draws first
SCENARIO=discard expect 0 'passed=32 discarded=[1-9][0-9]* seed=42'
cmp draws first
rm draws
SCENARIO=shrink expect 1 'hegel falsified seed=42 WVL_CASE=7$'
awk '$1 > 7 { larger = 1 } END { exit !larger }' draws
grep -F 'reproduction blob:' output
SCENARIO=vacuous expect 3 'FilterTooMuch'
SCENARIO=broken expect 3 'infrastructure error: exit 9'
WVL_COUNT=0 expect 3 'positive Int32'
WVL_SEED=invalid expect 3 'infrastructure error'
WVL_CHECK=relative expect 3 'absolute executable'
if [[ -n "$passing" ]]; then
    WVL_CHECK="$passing" expect 0 'passed=32 .*seed=42'
fi
if [[ -n "$shrinking" ]]; then
    WVL_CHECK="$shrinking" expect 1 'hegel falsified seed=42 WVL_CASE=7$'
fi
