# Checking structured LawSpec units

Structured units accept `--` line comments, including before a unit declaration. The reader drops only comment tokens, retaining quoted delimiters and the original diagnostic positions. Both `field :: Text` and `field of type Text` work in records.

## Bounded arithmetic

A byte with value 255 can participate in an equation where `x + 1 = 256`. A function returning a byte must check that the value fits the return type. The same rule applies to signed and unsigned 8-, 16- and 32-bit results. The scalar path uses Wavelet's checked signed 64-bit arithmetic for intermediate operations. Use explicit `Integer` inputs for arbitrary precision. The `UInt64` arithmetic path also uses exact digits and checks the unsigned bound on a return to `UInt64`. The three fixtures below must pass declaration checks and fail when run.

```sh
for source in tests/lawspec/invalid/{overflow,underflow,multiply}.lawspec
do
    wvl spec check "$source" || exit 1
    if wvl spec test "$source"; then exit 1; fi
done
```

## Quantified inputs

A `where` condition on a quantified parameter may use that parameter and earlier parameters. It must return Bool. Consecutive `for all` groups keep argument order and contribute their conditions to the same property. A failed condition or implication guard produces `LawDiscarded()`. The runner rejects a property when no generated sample meets its conditions. It samples from the declared type and filters by the condition, so a sparse domain may require a larger budget or direct calls.

The [quantified fixture](../tests/lawspec/units/quantified.lawspec) uses a parameterized template and two nested domains. The independent [consumer](../tests/lawspec/consumers/quantified.rs.wvl) checks accepted and discarded cases directly.

```sh
out=$(mktemp -d)
wvl project compiler/lawspec quantified
wvl spec generate tests/lawspec/units/quantified.lawspec --module Ranges -o "$out/ranges.rs.wvl"
wvl exec UseRanges.main tests/lawspec/consumers/quantified.rs.wvl "$out/ranges.rs.wvl"
if wvl spec test tests/lawspec/invalid/empty_domain.lawspec; then exit 1; fi
```

## Ordered collections

`Set` preserves first occurrence order. `SortedSet` stores distinct keys in ascending order. This path supports integral, Boolean, text and unit keys for sorted sets. Text comparison uses Unicode scalar values. Floating point and composite sorted keys are rejected. Both kinds support membership, insertion, removal, union, intersection, difference, size, emptiness, equality and iteration via `toList`. Property inputs are constructed by insertion, so generated sorted sets preserve their order and uniqueness. The implementation scans vectors and suits small test inputs.

```sh
wvl project compiler/lawspec sorted
wvl project compiler/lawspec offsets
if wvl spec check tests/lawspec/invalid/unordered.lawspec; then exit 1; fi
```

The offset regression checks an unsigned byte modulo a positive list bound. Its remainder retains the unsigned type, allowing safe widening to a UInt64 argument.
