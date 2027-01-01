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

## Sampling guarded domains

The standalone Wavelet sampler retains its eight boundary draws and the
requested number of seeded attempts. For a list of refined elements, an
invalid candidate gets up to eight additional boundary draws in a seeded
order. A valid candidate is kept. No element is removed. Child retries are
disabled during a retry, limiting the cost for nested records and lists.
The enclosing law's domain and guard must still accept the entire input.

Guarded laws with several inputs or a structured input also try the 56
ordered pairs of distinct boundary indices. Adjacent arguments and fields
alternate those indices. These extra trials use two-element lists so a
record can be checked with nonempty siblings. They exercise strict ordering
where identical boundary values always fail the guard. They do not enumerate
all combinations of fields, sizes or possible values. A law with no eligible
sample still fails. Evidence is sampled and gives no proof of completeness.

The main check includes JavaScript and browser coverage. Run
`tests/lawspec/refined/engines.sh /path/to/wvl` for all nine code targets
and the browser, or append individual target names. The scalar suite checks
one positive law, a contradiction at the directed pair (-1, 2), and an
impossible guard. The browser also checks nested structures and a false
ordering claim. Scalar backends cannot run the full record fixture.

For the Atlas integration, run `tests/lawspec/refined/atlas-sampling.sh`
with three arguments, the Wavelet executable, the Atlas checkout and a
self-contained Wavelet Bindings module for the seven `named_ranges`
adapters. The script tests the pinned laws at seeds 42, 7331, 1, 2 and 3
in JavaScript and Chrome. It separately requires rejection of a false law,
an impossible guard and a wrong explicit example.

Hegel uses its own draws. Its current runner rejects record domains, and
broad integer draws can trigger its filtering health check on narrow
refinements. The standalone sampler does not override that result.
