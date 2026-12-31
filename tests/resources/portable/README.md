# Checked ownership across scalar targets

The [transfer module](transfer.rs.wvl) moves a linear amount between
helpers and passes a linear identity through a recursive call. Its
[caller](main.rs.wvl) takes both branches of a transfer, moves a ticket
to a different local name, and redeems one amount on either path. It
expects the identity to survive every move and a separately allocated
ticket to have a different identity.

The [borrow trace](borrow.rs.wvl) passes a pool identity and generation
as read-only views to [receipt helpers](receipt.rs.wvl). They call the
actual [pool protocol](../../../stdlib/resources/pool_protocol.rs.wvl)
for one slot. The trace reuses two views in the same call, forwards them
through 32 recursive calls, checks a stale generation and a foreign key,
then consumes a linear receipt and detects its repeated return. Reading
the old view still yields the original stamp after the caller computes
a new one.

The [record trace](records.rs.wvl) uses [nominal wrappers](wrappers.rs.wvl)
for the pool identity and the slot stamp. It passes an owned key across
32 calls, rejects a different identity, and checks that advancing the
owned stamp leaves the original value unchanged. An immutable view
reads the new stamp twice.

From the checkout, run the suite with a compiler rebuilt from this tree.
Omit the target names to include all nine targets. The native targets
require the [platform tools](../../../docs/targets.md).

```sh
bash tests/resources/portable/check.sh "$WVL"
bash tests/resources/portable/check.sh "$WVL" go wasm
"$WVL" run --target wasm --entry MoveTrace.main \
    tests/resources/portable/transfer.rs.wvl tests/resources/portable/main.rs.wvl
"$WVL" run --target wasm --entry BorrowTrace.main \
    stdlib/resources/pool_protocol.rs.wvl tests/resources/portable/transfer.rs.wvl \
    tests/resources/portable/receipt.rs.wvl tests/resources/portable/borrow.rs.wvl
"$WVL" run --target wasm --entry RecordTrace.main \
    tests/resources/portable/wrappers.rs.wvl tests/resources/portable/records.rs.wvl
```

## What is enforced

Wavelet's checker tracks a linear binding until it is consumed, passed
or returned. It checks every branch before lowering. The intermediate
representation already removes the linear wrapper from checked expressions.
The scalar backends can now use the same underlying representation in
helper arguments and results for `linear Int` and `linear ResourceId`.
Helper arguments can also be `borrow Int` or `borrow ResourceId`.
Each is an immutable view of a plain scalar. Its holder can read the
value repeatedly or pass the view to another checked helper. The
checker forbids returning a view, capturing one in a closure, storing
it in a collection or record, or borrowing a linear owner directly.
Entry points require an ordinary supported result and no parameters.

A struct with exactly one plain `Int` or `ResourceId` field can cross
checked helper boundaries as a value, a linear owner or a borrowed
input. The scalar targets lower a direct constructor or generated
getter to its one operand. They preserve the operand's evaluation and
effects. The compiler indexes actual struct declarations by qualified
type. It checks the nominal types and ownership rules before lowering,
so equal representations do not make two structs interchangeable.
The linear wrapper surrounds the whole record. Storing a linear or
borrowed field inside a record remains invalid.

The script requires all three traces to return 42 on each target. It checks
that compilation fails for escaped borrows, invalid reads, duplicate
use, abandoned values, mismatched paths, raw values in place of owners,
wrong payload types, nested owners, direct comparisons, missing effects,
and invalid entry interfaces. It checks for a diagnostic and the absence
of an output file. The eight scalar backends must also reject helper
signatures involving nested and multi-field structs, enum payloads or
one-use closures. The generated record update function (`with_…`)
remains unsupported on these targets.

This is static ownership of checked Wavelet bindings. A raw integer or
identity can be copied before wrapping, after consumption or by
reading an immutable view. This trace covers scalar pool decisions.
It does not run the full stateful pool on these targets. The generated
representation adds no runtime tracking for foreign callers,
and it provides no scheduling, physical cleanup or synchronization.
