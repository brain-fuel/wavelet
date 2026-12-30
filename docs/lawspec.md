# LawSpec in Wavelet

The design decision `DEC-wavelet-lawspec` puts specification, verification and property testing in the standard library. [LawCommand](../compiler/driver/lawspec.rs.wvl) calls the same operations available to Wavelet programs. The kit's `lawspec` executable is an alias for `wvl spec`. It needs no standalone LawSpec installation, npm project or adapter generator.

## Generate a Wavelet library

With the rewritten kit on your path, run the following from the source root.

```sh
out=$(mktemp -d)
lawspec generate compiler/lawspec/rules.lawspec --target wavelet --module LawRules -o "$out/rules.rs.wvl"
cmp compiler/lawspec/rules.rs.wvl "$out/rules.rs.wvl"
wvl spec test compiler/lawspec/rules.lawspec
wvl project . lawspec
```

[The compiler rules](../compiler/lawspec/rules.lawspec) define operator precedence, floating point operator selection, numeric compatibility and container naming. The LawSpec parser and code generator import the [generated module](../compiler/lawspec/rules.rs.wvl) directly. Edit the specification, regenerate into a new file and review the difference before replacing the checked-in output. Rebuild the compiler, repeat generation, and require the same bytes. The checked-in output lets a prior compiler build the new reader before it can regenerate those rules itself.

The kit's `lawspec generate`, `wvl spec generate` and `wvl spec emit FILE --target wavelet` share one generator. Wavelet is the default and only library target. The default module name is `LawModel`. With no output path, the CLI writes source to stdout. A plain `spec emit FILE` still produces a runnable test program. Library generation does not execute the laws.

A structured library exposes the last unit's visible functions as `spec_NAME` to avoid collisions with Wavelet primitives such as `read`. Each law becomes a numbered `lawCaseN` in source order starting at 1. Pass its quantified inputs in declaration order. The `LawVerdict` variants are `LawHolds()`, `LawFails()` and `LawDiscarded()`. A discarded input failed the guard. Callers choose their inputs directly, so a library has no sampler or DOM entry point. Floating point modules need the browser target. External implementations and opaque handles still require the corresponding `Bindings` module. Without bindings the library declares its own data types.

The original scalar models export functions under the same prefix. Their checked results are `LawInt32` or `LawBool`. The constructors `LawInteger` and `LawBoolean` carry valid values. `LawIntError()` and `LawBoolError()` preserve arithmetic failure, including an out-of-range Int32 input. Use `spec test` for the scalar property runner.

These independent consumers each return 42.

```sh
u=tests/lawspec/units
c=tests/lawspec/consumers
lawspec generate "$u/data.lawspec" --module DataExample -o "$out/data.rs.wvl"
wvl exec UseData.main "$c/data.rs.wvl" "$out/data.rs.wvl"
lawspec generate "$u/counter.lawspec" -o "$out/counter.rs.wvl"
wvl exec UseCounter.main "$c/counter.rs.wvl" "$out/counter.rs.wvl" "$u/counter.rs.wvl"
lawspec generate examples/lawspec/model.rs.wvl --module Volume -o "$out/volume.rs.wvl"
wvl exec UseVolume.main "$c/volume.rs.wvl" "$out/volume.rs.wvl"
```

## Run structured LawSpec units

The Wavelet driver also accepts a subset of standalone LawSpec syntax. It reads typed units with handles, records, nullary variants, model functions, external declarations and named laws. It emits ordinary Wavelet. No standalone LawSpec executable is needed for these units.

Start in the source root with the local development compiler that supports mixed syntax directories. Supply the four additional LawSpec modules on the first rebuild. Once the compiler knows about them, omit the extra paths on subsequent rebuilds. The published beta.2 seed predates both the mixed syntax driver and the structured reader.

```sh
out=$(mktemp -d)
export WVL_STDLIB="$PWD/stdlib"
wvl rebuild compiler/driver/law_*.rs.wvl compiler/lawspec/rules.rs.wvl -o "$out/wvl"
"$out/wvl" rebuild -o "$out/again"
cmp "$out/wvl" "$out/again"
"$out/wvl" project . lawspec
u=tests/lawspec/units
"$out/wvl" spec test "$u/imports.lawspec"
"$out/wvl" spec test "$u/data.lawspec"
"$out/wvl" spec test "$u/lists.lawspec"
"$out/wvl" spec test "$u/counter.lawspec" --bindings "$u/counter.rs.wvl"
"$out/wvl" spec build "$u/counter.lawspec" --bindings "$u/counter.rs.wvl" --bindings stdlib/lawspec/property.rs.wvl -o "$out/counter.cjs"
```

`check` validates declarations and law expressions without loading an implementation. `emit` writes a test program. `test` compiles and runs the tests, returning failure for a false law or a quantified guard that never holds. Quantified cases use eight directed trials and the requested number of seeded trials. All arguments share the boundary index. Text and finite floating point samples cover a small subset of possible inputs. Use the same `--seed` and `--count` to replay. A passing run gives sampled evidence.

To use imports, supply a single stream of units ordered with dependencies first. See [the import fixture](../tests/lawspec/units/imports.lawspec). Each unit selects names from prior units. The driver checks every law in the stream. Unit names, law titles, external names and emitted type names must be distinct across the stream. Automatic project loading from EDN, cyclic imports and namespace disambiguation remain open.

### Connect an implementation

`spec emit FILE --view bindings` gives a starting module with exports and the record, variant and collection definitions. Supply the opaque handle representations and implement each exported `bind_` function in declaration order of its arguments. A nullary external takes no arguments. A model parameter of type `()` is encoded as zero. Handles and named data types have a `Data_` prefix. Nullary alternatives use `Tag_`. Lists use Wavelet vectors. `Maybe` and `Either` use tagged variants. Pair fields are named `first` and `second`. The generated module needs the implementations before it can compile. See [the counter](../tests/lawspec/units/counter.rs.wvl).

Use a separate `--bindings FILE.rs.wvl` for each source. Quantified builds need the explicit standard library property module, as shown above. For Float64, use the browser target. The local runner uses the JS target for other structured units.

```sh
"$out/wvl" spec emit "$u/divider.lawspec" --view bindings
"$out/wvl" spec emit "$u/divider.lawspec" -o "$out/divider.rs.wvl"
"$out/wvl" page Properties "$out/divider.rs.wvl" "$u/divider.rs.wvl" -o "$out/divider.html"
"$out/wvl" test-page "$out/divider.html" --expect 'LawSpec passed 1 law'
```

For quantified browser laws include `stdlib/lawspec/property.rs.wvl` among the page sources. All integer representations use Wavelet's signed 64-bit `Int`. The driver checks literal bounds and draws inputs from the declared ranges. Narrow integer overflow, conversions and arbitrary precision arithmetic lack full standalone semantics. The reader supports a subset of the prelude and pattern matching. In particular UInt64, sets, general payload variants, standalone project backends, structured proof generation and shrinking remain unsupported. The unary model, formatter, solver and suite described below retain their existing scope.

The new reader reuses Wavelet's scanner, token positions, type utilities, formatter and property sampler. The existing unary reader uses a different grammar and stays available for the original profile.

## Write one model

[VolumeLaws](../examples/lawspec/model.rs.wvl) constructs a specification using [LawSpec](../stdlib/lawspec/api.rs.wvl). A Wavelet module exports a zero-argument main returning the serialized unit. The driver infers that entry or accepts `--entry Module.function`. A text unit in the supported LawSpec syntax can also be read directly. Treat a Wavelet model as executable code.

```sh
wvl spec check examples/lawspec/model.rs.wvl
wvl spec test examples/lawspec/model.rs.wvl --seed 42 --count 100
wvl spec prove examples/lawspec/model.rs.wvl
out=$(mktemp -d)
wvl spec emit examples/lawspec/model.rs.wvl -o "$out/properties.rs.wvl"
wvl spec emit examples/lawspec/model.rs.wvl --view lisp -o "$out/properties.lisp.wvl"
wvl spec suite examples/lawspec/model.rs.wvl --prove --seed 42 --count 8 -o "$out/suite.json"
wvl spec build examples/lawspec/model.rs.wvl -o "$out/check.cjs"
node "$out/check.cjs"
```

The model clamps a volume level to 0 through 8 and toggles mute. Repeated clamping is idempotent. Flipping twice is an involution. Change `Stable()` to `Twice()` on the clamp to see an incorrect claim fail. Both test and prove return unsuccessful exit codes on that claim.

## Choose a claim

The last argument of `law(draft, label, claim, "f")` always names the forward function. An `example` on that law checks a single call to `f`, even for a guarded law. [LawReader](../stdlib/lawspec/reader.rs.wvl) checks the signatures before any tests run.

| Claim | Required result |
| --- | --- |
| `Stable()` | `f(f(x)) = f(x)` |
| `Twice()` | `f(f(x)) = x` |
| `Satisfies()` | `f(x) = true` |
| `Equivalent("g")` | `f(x) = g(x)` |
| `Recover("g")` | Left inverse, `g(f(x)) = x` |
| `RoundTrip("g")` | Round trip, `g(f(x)) = x` |
| `RecoverWhen("p", "g")` | `g(f(x)) = x` whenever `p(x)` holds |

[The flag codec](../tests/lawspec/format.rs.wvl) demonstrates all seven. The reader accepts closed unary Int32 and Bool definitions, calls to earlier functions, conditionals, comparisons, Boolean logic and checked arithmetic. A guarded check needs at least one eligible input. An unsatisfiable guard cannot prove the claim.

Use `wvl format` for Wavelet modules and `wvl spec fmt --check FILE.lawspec` for serialized LawSpec units. The `emit --view` option presents the generated test program in `rs`, `py`, `ml`, `logo`, `ex` or `lisp`.

## Interpret evidence

* **Check** parses and type-checks the supported unit and runs declared examples. A successful check does not establish its equations.
* **Suite** combines checks across files in one [JSON report](../stdlib/lawspec/suite.rs.wvl). It records examples, finite coverage, integer property trials and optional solver results separately. Locations refer to the serialized unit. The command above produced 278 checks with no failures, including both Z3 proofs.
* **Test** lowers through [LawPortable](../stdlib/lawspec/portable.rs.wvl) to ordinary scalar Wavelet. It checks both Boolean values or eight directed Int32 cases followed by 1 to 512 generated samples. Seeds range from 1 through 2147483646. Reuse a seed and count to replay the campaign. The generated program returns 0 for success or the one-based index of the first failed law.
* **Prove** checks examples, then [LawSMT](../stdlib/lawspec/solver_smt.rs.wvl) builds consistency, definedness and negated equation queries. [LawSolver](../stdlib/lawspec/solver.rs.wvl) accepts only the exact successful three-answer transcript from Z3. An unknown result, unsupported feature, timeout, error or satisfiable negation cannot certify a law. A possible counterexample requires replay. This trusts Z3 and the encoding. There is no independent proof certificate yet.
* **Compare** checks independently implemented operations. [VolumeSpecChecks](../tests/lawspec/api.rs.wvl) compares all 256 volume inputs from −128 through 127 and both flag states against the model. A proof of a model alone gives no guarantee about another implementation.
* **Generate and shrink** arbitrary integer predicate tests through [LawProperty](../stdlib/lawspec/property.rs.wvl). The result carries a seed, trial number, original failure, smaller failing value and shrink count. Shrinking may find a local minimum. [LawFinite](../stdlib/lawspec/finite.rs.wvl) and [LawConcrete](../stdlib/lawspec/finite_reader.rs.wvl) track actual coverage. Exhaustive results extend only to the named domain. Duplicate draws, overflow and insufficient budgets cannot count as full coverage.

```sh
wvl exec VolumeSpecChecks.main stdlib/parsing/*.wvl stdlib/lawspec/{api,format,reader,finite,finite_reader}.rs.wvl examples/lawspec/model.rs.wvl tests/lawspec/api.rs.wvl
wvl exec UnaryLaws.main stdlib/parsing/*.wvl stdlib/lawspec/{reader,portable,finite,finite_reader}.rs.wvl tests/lawspec/unary.rs.wvl
wvl prove-spec UnaryProofs.main stdlib/parsing/*.wvl stdlib/lawspec/{reader,portable,finite,finite_reader,solver_smt,solver}.rs.wvl tests/lawspec/{unary,solver_unary}.rs.wvl
wvl exec PropertyTests.main stdlib/lawspec/property.rs.wvl tests/lawspec/property.rs.wvl
wvl exec PropertyTests.failureMessage stdlib/lawspec/property.rs.wvl tests/lawspec/property.rs.wvl
```

## Targets and boundaries

The compiler routes the same generated Wavelet tests to its normal backend. A new backend needs the scalar calling convention, signed integer operations, conditionals, recursion and a runner. It needs no LawSpec emitter. Verification runs on the build host. The portable kit supplies Node. Other targets currently use the installed reference compiler and its target tools.

```sh
wvl spec test examples/lawspec/model.rs.wvl --target wasm
wvl spec build examples/lawspec/model.rs.wvl --target x86_64-linux -o "$out/check-linux"
```

Development checks covered js, ts, wasm, arm64-macos, jvm, clr, go, beam and x86_64-linux under emulation. [Six regression programs](../tests/lawspec/portable.rs.wvl) exercise correct properties, overflow, seed-dependent failures, bad examples, false laws and guarded arithmetic.

The [unary regression cases](../tests/lawspec/unary.rs.wvl) cover guarded inverses, impossible guards, overflow, round trips and differing predicates on all nine targets. After adding forward-call examples for inverse laws, all nine also accepted the flag codec and rejected a false example outside the guard. Standalone LawSpec 0.31.1 passed 22 JavaScript tests for the same codec with seed 42.

Full parity remains open for multi-argument functions, the rest of the prelude, custom quantified claims, rich data and effects, project workflows, ecosystem adapters, editor integrations and authoring models in every view.
