# Python Hegel runner

Use Python 3.11 or newer with the
[Hegel Python binding](https://pypi.org/project/hegeltest/0.6.3/).
To generate and run a standalone checker client from the checkout, run

```sh
mkdir -p target/hegel
wvl run --entry PythonHegel.manifest tools/property/python.rs.wvl \
  > target/hegel/requirements.txt
wvl run --entry PythonHegel.main tools/property/python.rs.wvl \
  > target/hegel/runner.py
python3 -m venv target/hegel/env
target/hegel/env/bin/python -m pip install -r target/hegel/requirements.txt
WVL_CHECK="$PWD/check.mjs" WVL_COUNT=100 WVL_SEED=42 \
  target/hegel/env/bin/python target/hegel/runner.py
```

Choose a filename such as `runner.py` so Python can still import `hegel`.
The runner invokes the checker once per signed 32-bit integer drawn by
Hegel. For a `.mjs` checker it uses Node. The decimal argument is passed
in `WVL_CASE`. The checker should exit with 0 on success, 1 on a falsified
law, 2 on a discarded input or 3 and above on errors. The runner returns
1 for a falsification and 3 on infrastructure or health-check errors.
Replay the printed counterexample directly with the checker, for example
`WVL_CASE=7 node check.mjs`.

Run `WVL=/path/to/wvl tests/property/python/check.sh` for regression checks.
Set `PYTHON` to an interpreter with the pinned dependency installed or use
the script's temporary environment with `uv`. Supply `WVL_CHECK` for a
passing compiled law and `WVL_SHRINK` for the compiled `x < 7` law to
exercise both alongside the protocol tests.
