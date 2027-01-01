# Named and dependent LawSpec input constraints

Run `tests/lawspec/refined/check.sh /path/to/wvl` with
`WVL_STDLIB="$PWD/stdlib"` exported. It includes the checks in `named.sh`.

A named refinement declares a total Boolean predicate over a primitive
carrier or a previously declared record. Wavelet checks its definition even
if no law uses it. Quantified inputs and record fields can refer to that
name directly. Record validation descends through supported containers.
A rejected sampled input is discarded. A rejected concrete example fails.
The generated library uses the underlying Wavelet representation and exposes
the same distinction through law verdicts.

External adapter parameters use the carrier type. The law's input guard
does not prove that arbitrary calls to an adapter satisfy a precondition.
The compiler rejects named refinements in unsupported positions such as
adapter result types and direct `List Year` element types. A `List Span`
where a `Span` contains a `Year` field is supported.

Arithmetic mixing signed 8-, 16- or 32-bit operands with `Integer` widens the
bounded operand before the operation. A signed operand cannot implicitly
become `UInt64`. Quoted multiline prose is supported inside a LawSpec
description. Ordinary expression strings remain single-line.

## Pinned Atlas replay

Run `tests/lawspec/refined/atlas.sh /path/to/wvl /path/to/atlas`.
The script reads Git objects at `4a292bae7` into a temporary directory.
The three complete units check and generate 44 cases across 28 adapter
signatures. The script independently executes the original pure `yearsFrom`
definition against five cases, including the transition from 1 BC to AD 1
and distances beyond the unsigned 64-bit limit. Running the complete suites
requires their adapters.
