# Checking structured LawSpec units

Structured units accept `--` line comments, including before a unit declaration. The reader drops only comment tokens, retaining quoted delimiters and the original diagnostic positions. Both `field :: Text` and `field of type Text` work in records.

## Bounded arithmetic

Generated arithmetic on typed Int8, Int16, Int32, UInt8, UInt16 and UInt32 operands checks intermediate values against their declared range. Wavelet enforces the signed 64-bit range. An out-of-range result fails during execution even when the next operation would bring it back into range. The three fixtures below must pass declaration checks and fail when run.

```sh
for source in tests/lawspec/invalid/{overflow,underflow,multiply}.lawspec
do
    wvl spec check "$source" || exit 1
    if wvl spec test "$source"; then exit 1; fi
done
```
