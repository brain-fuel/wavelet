#!/bin/sh
# Run from the checkout with WVL pointing to the rebuilt tool.
set -eu
wvl=${WVL:-wvl}
suite=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/valid" "$work/invalid"
demo=$work/valid/demo.lawspec
cp "$suite"/units/*.lawspec "$work/valid/"
cp "$suite"/project/*.lawspec "$work/valid/"
cp "$suite"/../../compiler/lawspec/rules.lawspec "$work/valid/"
cp "$suite/formatting/demo.lawspec" "$demo"
"$wvl" spec fmt --stdout "$demo" > "$work/preview"
cmp "$demo" "$suite/formatting/demo.lawspec"
"$wvl" spec generate "$demo" --target wavelet > "$work/before"
# Generation formats the input. Restore the raw fixture for the read-only check.
cmp "$work/preview" "$demo"
cp "$suite/formatting/demo.lawspec" "$demo"
if "$wvl" spec fmt --check "$work/valid" > "$work/list"; then
    echo 'missing pending changes' >&2
    exit 1
else
    test "$?" = 1
fi
grep -q 'demo.lawspec' "$work/list"
cmp "$demo" "$suite/formatting/demo.lawspec"

# Exercise a logical title, comment and text constant longer than 80 columns.
python3 - "$work/valid/long.lawspec" <<'PY'
import sys
from pathlib import Path
text = "😀λ朝" * 41
title = "Any supplied string " * 9
body = f'''unit long
-- {text}
law "|{title}| is definition: "{text}" = "{text}" end definition end law
end unit
'''
Path(sys.argv[1]).write_bytes(body.replace('\n', '\r\n').encode('utf-8-sig'))
PY
"$wvl" spec fmt "$work/valid"
"$wvl" spec fmt --check "$work/valid"
cmp "$work/preview" "$demo"
grep -q 'The second call must use' "$demo"
grep -Fq '"""||"""' "$demo"
grep -Fq '"-- dashes"' "$demo"
"$wvl" spec generate "$demo" --target wavelet > "$work/after"
cmp "$work/before" "$work/after"
"$wvl" spec test "$demo" --seed 42 --count 64
python3 - "$work/valid" <<'PY'
import sys
from pathlib import Path
root = Path(sys.argv[1])
for file in root.glob('*.lawspec'):
    lines = file.read_text(encoding='utf-8-sig').splitlines()
    assert max(map(len,lines)) <= 80, file
file = root / 'long.lawspec'
raw = file.read_bytes()
assert raw.startswith(b'\xef\xbb\xbf')
assert b'\n' not in raw.replace(b'\r\n',b'')
source = file.read_text(encoding='utf-8-sig')
assert source.replace('\\\n|','').count("😀λ朝" * 41) == 3
# Execute on LF input so the reader need not handle an optional BOM.
file.write_text(source)
PY
"$wvl" spec test "$work/valid/long.lawspec"

# A single broken file must suppress all changes in a formatting batch.
bad=$work/invalid/broken.lawspec
peer=$work/invalid/peer.lawspec
cp "$suite/formatting/demo.lawspec" "$peer"
while IFS= read -r line; do
    printf '%s\n' "$line" > "$bad"
    cp "$bad" "$work/save"
    if "$wvl" spec fmt "$work/invalid" > "$work/log" 2>&1; then
        echo "accepted malformed source $line" >&2
        exit 1
    fi
    grep -q 'broken.lawspec' "$work/log"
    cmp "$work/save" "$bad"
    cmp "$peer" "$suite/formatting/demo.lawspec"
    if "$wvl" spec fmt --stdout "$bad" > "$work/out" 2> "$work/err"; then
        exit 1
    fi
    test ! -s "$work/out" && test -s "$work/err"
done <<'BAD'
unit empty end unit
unit u handle Open
unit u function f (x :: Bool) -> is x end function end unit
unit u law "|bad| is definition: x = end definition end law end unit
unit u law "|bad| is definition: (x] end definition end law end unit
unit u law "|bad| is definition: "unfinished
unit u law "|bad| is definition: x end law end unit
unit u law "|bad| is definition: true end definition end law end unit junk
BAD
