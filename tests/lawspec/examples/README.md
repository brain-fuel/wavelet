# Inline examples in structured LawSpec

Run `tests/lawspec/examples/check.sh /absolute/path/to/wvl` from the repository
root with `WVL_STDLIB="$PWD/stdlib"` exported.

Each example binds every quantified input once, in any order. Supply concrete
values, including nested records and constructors. The enclosing definition,
its premise and every Boolean `expect` must hold for those inputs. A false
premise makes the example fail. Arbitrary computations in input assignments
and examples on template declarations are outside this slice.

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
