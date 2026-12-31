# Rust Hegel runner

From the checkout, run `WVL=/path/to/wvl tests/property/rust/check.sh`.
This needs Cargo and Rust 1.86 or newer. The first build fetches the pinned
[Hegel Rust binding](https://crates.io/crates/hegeltest/0.54.10) and its
dependencies. Set `WVL_CHECK` to also exercise a passing Wavelet checker.

Generate a standalone Cargo project from Wavelet with

```sh
mkdir -p target/hegel/src
wvl run --entry RustHegel.manifest tools/property/rust.rs.wvl \
  > target/hegel/Cargo.toml
wvl run --entry RustHegel.main tools/property/rust.rs.wvl \
  > target/hegel/src/main.rs
WVL_CHECK="$PWD/check.mjs" WVL_SEED=42 WVL_COUNT=100 \
  cargo run --quiet --manifest-path target/hegel/Cargo.toml
```

The runner launches the checker once per draw, invoking Node for a file
ending in `.mjs`. The decimal `WVL_CASE` is the signed 32-bit argument.
Return 0 for a valid case, 1 for a counterexample, 2 for a discard, or
3 or higher for an execution error. Catch exceptions in the checker so
that a runtime error cannot accidentally exit with code 1.

Hegel generates and shrinks the argument with the database disabled.
The runner exits with 0 on success, 1 on falsification and 3 on errors
including a failed health check. Replay a reported counterexample with
`WVL_CASE=7 node check.mjs`, substituting the reported value.
