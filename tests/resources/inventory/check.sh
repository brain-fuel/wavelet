#!/usr/bin/env bash
set -euo pipefail
base=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$base/../../.." && pwd)
compiler=$(command -v "$1")
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export WVL_REFERENCE="$work/disabled" WVL_STDLIB="$root/stdlib"
node "$base/scan.mjs" "$compiler" >"$work/surfaces.tsv"
diff -u "$base/surfaces.tsv" "$work/surfaces.tsv"
cp "$base/access.rs.wvl" "$work/"
cp -R "$root/stdlib" "$work/lib"
printf '\nforeign NewHost "new:io"\n{\n    fn readFile(Text) -> Text\n}\n' >"$work/lib/new.rs.wvl"
if node "$base/scan.mjs" "$compiler" "$work/lib" >"$work/out" 2>"$work/err";then exit 1;fi
grep -q 'Unclassified foreign provider' "$work/err"
mkdir "$work/data"
printf abc >"$work/data/x"
printf de >"$work/arg"
node - "$work" <<'NODE'
const dir = process.argv[2]
const policy = {version:1, maxTransfer:1, directories:{tree:'data'},
  readers:{input:'arg'}, writers:{output:'output'},
  programs:{copy:{executable:process.execPath, prefix:['-e','process.stdin.pipe(process.stdout)'], allow:[['ok']]}}}
function save(name) { require('node:fs').writeFileSync(dir+'/'+name, JSON.stringify(policy)) }
save('allow.json')
policy.programs.copy.allow = [['different']]
save('deny.json')
NODE
reject() {
    local message=$1
    shift
    if "$@" >"$work/out" 2>"$work/err"; then echo "Expected $message" >&2; exit 1; fi
    grep -Fq "$message" "$work/err" || { cat "$work/err" >&2; exit 1; }
}
sed 's/needs { Files, Streams, Process }/needs { Files, Streams }/' \
    "$work/access.rs.wvl" >"$work/missing.rs.wvl"
reject 'undeclared effects' "$compiler" build --target js --entry Authority.main \
    "$work/missing.rs.wvl" -o "$work/rejected.cjs"
test ! -e "$work/rejected.cjs"
for action in main afterRevoke ambient; do
    "$compiler" build --target js --entry Authority.$action "$work/access.rs.wvl" \
        -o "$work/$action.cjs"
done
reject 'permission denied for directories grant tree' node "$work/main.cjs"
reject 'argument vector denied' node "$work/main.cjs" --grants "$work/deny.json"
test ! -e "$work/output"
reject 'grant revoked' node "$work/afterRevoke.cjs" --grants "$work/allow.json"
reject 'use a named reader with grants' node "$work/ambient.cjs" --grants "$work/allow.json"
node "$work/main.cjs" --grants "$work/allow.json" --audit-grants >"$work/out" 2>"$work/stats"
test "$(cat "$work/out")" = 6
test "$(cat "$work/output")" = abcde
node - "$work/stats" <<'NODE'
const audit = JSON.parse(require('node:fs').readFileSync(process.argv[2],'utf8'))
require('node:assert/strict').deepEqual(audit, {schema:'wavelet.grants.audit.1',
  opened:3, closed:3, automatic:0, reads:7, writes:5, launched:1, active:0})
NODE
reject 'EEXIST' node "$work/main.cjs" --grants "$work/allow.json"
test "$(cat "$work/output")" = abcde
reject 'unsupported result type' "$compiler" build --target wasm "$work/access.rs.wvl" -o "$work/not.wasm"
test ! -e "$work/not.wasm"
echo 'Resource inventory, grant boundaries and host audit passed'
