# Inline examples in structured LawSpec

Run `tests/lawspec/examples/check.sh /absolute/path/to/wvl` from the repository
root with `WVL_STDLIB="$PWD/stdlib"` exported.

Each example binds every quantified input once, in any order. Supply concrete
values, including nested records and constructors. The enclosing definition,
its premise and every Boolean `expect` must hold for those inputs. A false
premise makes the example fail. Arbitrary computations in input assignments,
tables, and template examples are outside this slice.

Wavelet counts each example as an additional named, unquantified case immediately
after its law. This shifts later case numbers. Generated libraries expose the
same cases as nullary verdict functions. The fixture checks both execution modes,
including a deliberate premise failure and mutations of the law and expectations.
