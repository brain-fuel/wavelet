# Checked ownership across scalar targets

The [transfer module](transfer.rs.wvl) moves a linear amount between
helpers and passes a linear identity through a recursive call. Its
[caller](main.rs.wvl) takes both branches of a transfer, moves a ticket
to a different local name, and redeems one amount on either path. It
expects the identity to survive every move and a separately allocated
ticket to have a different identity.

From the checkout, run the suite with a compiler rebuilt from this tree.
Omit the target names to include all nine targets. The native targets
require the [platform tools](../../../docs/targets.md).

```sh
bash tests/resources/portable/check.sh "$WVL"
bash tests/resources/portable/check.sh "$WVL" go wasm
"$WVL" run --target wasm --entry MoveTrace.main \
    tests/resources/portable/transfer.rs.wvl tests/resources/portable/main.rs.wvl
```

## What is enforced

Wavelet's checker tracks a linear binding until it is consumed, passed
or returned. It checks every branch before lowering. The intermediate
representation already removes the linear wrapper from checked expressions.
The scalar backends can now use the same underlying representation in
helper arguments and results for `linear Int` and `linear ResourceId`.
Program entry points still require an ordinary supported result and no
parameters. A linear argument or result cannot cross this boundary.

The script requires every target to return 42 and to reject duplicate
use, abandoned values, mismatched paths, raw values in place of owners,
wrong payload types, nested owners, direct comparisons, missing effects,
and linear entry interfaces. It checks for a diagnostic and the absence
of an output file. The eight scalar backends must also reject helper
signatures involving borrows, one-use closures or linear records.

This is static ownership of checked Wavelet bindings. A raw integer or
identity may be copied before wrapping or after consumption. The
generated representation adds no runtime tracking for foreign callers,
and it provides no scheduling, physical cleanup or synchronization.
