# Inline examples in structured LawSpec

Run `tests/lawspec/examples/check.sh /absolute/path/to/wvl` from the repository
root with `WVL_STDLIB="$PWD/stdlib"` exported.

Each example binds every quantified input once, in any order. Supply concrete
values, including nested records and constructors. The enclosing definition,
its premise and every Boolean `expect` must hold for those inputs. A false
premise makes the example fail. Use literals and constructors in input assignments.

Wavelet counts each example as an additional named, unquantified case immediately
after its law. This shifts later case numbers. Generated libraries expose the
same cases as nullary verdict functions. The fixture checks both execution modes,
including a deliberate premise failure and mutations of the law and expectations.

## Expectation tables

Each row binds the law inputs and expected output columns in header order.
Use `expect f x = result` to introduce `result`, then refer to it in subsequent
checks. The result type comes from `f x`. A fixed literal or Boolean assertion
needs no output column. Tables can interleave with named examples after the
definition. Table rows use one-based source order in diagnostics and in the
generated verdicts. Multiple tables include the table number as well.

The bit-codec test uses the original RC1 table with explicit functions in place
of the original mapping declaration. It checks formatting, standalone verdicts,
wrong result types, malformed headers and false rows.

## Parameterized law declarations

Examples attached to a template declaration are **typechecked only**.
They contribute no executed case, verdict or count. Template parameters
remain symbolic and can appear in expectations. Bind every quantified
variable in the example and leave parameter binding to the application.

Write concrete examples on the law containing `apply law` to execute them.
The application supplies the parameters, so a table supplies only quantified
inputs and expected outputs. The nested template in `templates.lawspec`
checks a parameter-dependent bound, then deliberately violates both the
expected output and the bound in independent negative controls.

## Lists, records and adapter signatures

The segment fixture exercises a typed `::` adapter returning lists of records.
An empty result, two Unicode inputs and a one-character endpoint mutation
check the table's expected-value handling, independent of Atlas.

For optional source coverage, run
`tests/lawspec/examples/atlas.sh /absolute/path/to/wvl /path/to/atlas`.
It reads the pinned Git object for `lawspec/rust/laws/mentions.lawspec` at
`4a292bae7` into a temporary directory. It checks formatting and generation
of 32 cases, including 21 concrete examples, and verifies that the Hebron
endpoint mutation changes only the intended value. It also counts nine
external adapters. The script does not execute those adapters.
