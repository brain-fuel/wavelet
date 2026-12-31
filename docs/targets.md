# Packaged targets

This development checkout adds nine explicit targets. The publicly released beta.3 compiler predates this feature. From the checkout root, use a compiler built with the target transport.

```sh
wvl run --target wasm examples/armboot/six.rs.wvl
wvl run --target jvm tests/targets/answer.rs.wvl
wvl run --target go --entry Answer.changed tests/targets/answer.rs.wvl
wvl run --target beam --entry Answer.broken tests/targets/answer.rs.wvl
```

Expect 42, 42, 12 and a nonzero exit. [Answer](../tests/targets/answer.rs.wvl) calls [DoubleValue](../tests/targets/twice.rs.wvl) through a sibling import. The changed entry takes the opposite branch. The broken entry calls `twice(0)` and violates its precondition.

## Choose an output

Use `wvl build --target TARGET FILE -o OUTPUT` to retain an artifact. Choose a new path. The CLI refuses to overwrite a file. The table lists what `run` executes and what `build` saves. All commands require the Node compiler host. Generating a hosted source file needs no separate platform SDK.

| Target | Runner | Saved artifact |
| --- | --- | --- |
| `js` | Node | CommonJS program, use `main.cjs` |
| `ts` | TypeScript compiler with ES2020 and Node | TypeScript source |
| `go` | Go compiler and the resulting executable | Go main package |
| `beam` | `erlc` and `erl` | Erlang source, use `wavelet_program.erl` |
| `jvm` | `javac` and `java` | Java source, use `WaveletMain.java` |
| `clr` | .NET 10 SDK, offline project build, then `dotnet` | C# source, use `Program.cs` |
| `wasm` | Node WebAssembly engine | Binary Wasm module |
| `arm64-macos` | Apple Silicon macOS with `cc` | Mach-O executable |
| `x86_64-linux` | Linux x64 with `cc`, or the Podman path below | ELF executable linked against the build environment's libc |

For a macOS command-line executable, use a plain output name such as `answer`. The `.app` suffix denotes a bundle. On the test host a raw Mach-O file with this suffix was killed at launch. The same bytes ran under a plain name.

Wavelet generates native instructions and relocation records. The assembler inserts the calls, and `cc` compiles the small runtime and links the executable. JVM and CLR use generated source and installed platform compilers. Wasm exports the qualified entry such as `Answer.main` or `Flat.main` with an i64 result. A program using Console imports `wavelet.print` with a single i64 argument. A Bool result is 0 or 1. The runner suppresses the Unit result.

## Scope

The shared profile covers signed 64-bit Int, Bool, Unit, checked arithmetic, lexically bound values, direct calls, recursion, short-circuiting, conditionals, contracts and integer Console output. Supply one exported zero-argument entry or a flat main. Use explicit files to limit sibling discovery. Flat source accepts all six views. Structured modules use the Rust-like view.

All functions in selected modules must fit the target profile. The native emitter allows six parameters and 510 total frame slots per function. Recursion depth depends on the runtime. JavaScript retains its broader language support. Go additionally supports [Text and 56 typed Go library functions](go.md). The other non-JS targets reject Text. General collections still require JavaScript. The scalar checks do not establish standard library parity, rich LawSpec unit support or a self-hosted compiler on every platform.

The explicit target path never invokes the reference compiler. A missing tool, an unsupported target, an invalid source and a runtime trap all stop the command. No target emulator is silently selected.

## Check a package

Run from the matching source checkout. `targets check` starts a fresh CLI process for every test, points `WVL_REFERENCE` at a nonexistent path, clears `WVL_STDLIB` and checks the result or trap. It tests both modules, the six-view program and a portable LawSpec campaign with seed 42 and 100 trials. Go adds a library test and a Unicode result check.

```sh
wvl targets check js wasm
wvl targets check ts go beam jvm clr
wvl targets check arm64-macos
```

On a non-Linux-x64 machine, explicitly select a trusted, locally available Linux amd64 image containing `cc`, a system assembler, linker and C headers. Podman mounts a fresh working directory, disables the network and never pulls. Omit the variable on physical Linux x64. Use `wvl targets check` with no names for all nine on a Mac with this image.

```sh
export WVL_AMD64_IMAGE=localhost/lawspec-native-toolchain:ghc-9.14.1-amd64
wvl targets check x86_64-linux
```

## Rebuild from the beta.3 seed

Run once with the original beta.3 `wvl` on PATH at this patch's revision. The [platform adapter](../tools/targets/transport.rs.wvl) belongs in the trusted Node frame. Ordinary rebuilds preserve this frame. The bootstrap command explicitly supplies the modules that beta.3 does not yet know. If integrating other compiler patches, include their new bootstrap files in the first rebuild too.

```sh
set -eu
out=$(mktemp -d)
export WVL_REFERENCE="$out/missing" WVL_STDLIB="$PWD/stdlib"
wvl run tools/targets/transport.rs.wvl > "$out/transport"
for part in options link project laws; do
  wvl exec DependencyTransport."$part" tools/targets/bundle.rs.wvl > "$out/$part"
done
wvl rebuild compiler/wasm/*.rs.wvl compiler/native/*.rs.wvl compiler/hosted/*.rs.wvl \
  compiler/driver/targets.rs.wvl stdlib/lawspec/structured/applications.rs.wvl \
  stdlib/lawspec/numbers.rs.wvl -o "$out/base"
awk -v dir="$out/" '
  function insert(name, line, file) {
    file = dir name
    while ((getline line < file) > 0) print line
    close(file)
    count++
  }
  /^  if\(args\[0\]===.run.\)\{/ { insert("transport") }
  /^  const maps=\[.page.,.app.,.web.\]/ { insert("options") }
  /^  if\(mode===.page.\)bytes=M/ { insert("link") }
  /^  let target=.*,list=false,root=.*,preview=false,maps=false,options=/ { insert("project") }
  /invalid or duplicate target/ {
    sub(/!patterns.length/, "!(kind===\047spec\047||patterns.length)")
    sub(/.test.\].includes\(kind/, "\047test\047,\047spec\047].includes(kind")
    count++
  }
  /^  if\(kind===.test.\)\{/ { insert("laws") }
  /transport\(\[.page.,entry,\.\.\.sources/ { sub(/html,\.\.\.\(maps/, "html,...dependencies,...(maps"); count++ }
  { sub(/\[--source-map\] \[--preview\]/, "[--source-map] [--bundle] [--dependency NAME=FILE] [--preview]"); print }
  END { if (count != 7) exit 1 }
' "$out/base" > "$out/stage1"
chmod +x "$out/stage1"
"$out/stage1" rebuild -o "$out/wvl"
"$out/wvl" rebuild -o "$out/check"
cmp "$out/wvl" "$out/check"
"$out/wvl" targets check js wasm
echo "$out"
```

Use `"$out/wvl"` as the release seed. On later builds from this paired seed, `wvl rebuild -o FILE` supplies the full module list. Use the first-stage procedure again only when starting from an unmodified beta.3 frame.

## Local qualification on 2026-12-30

Source commit `356faad3cebc451ab1849da6fcb62c00691a6ed9` incorporates the browser bindings from `4ccf0bf`. The local verification build retained the beta.3 version field. These hashes identify the development artifacts only. The public package remains unchanged.

| Artifact | SHA-256 |
| --- | --- |
| Compiler, both rebuilt stages and installed CLI | `4cc1ec4bc955c1257dac7f09c61715601526dfb9c1be5a648acf157343db5e54` |
| Development ZIP | `bd840e7d6b108a4fe9643096f9e19a5925826adb43688d4778d47ff86a537a42` |
| Development npm tarball | `a464d4413867a3fee09946a63faf0dffbc4052ebd4aa6b612111b624fb797500` |

The release checks passed for both archives. An isolated offline npm installation passed all 45 checks below. Each saved artifact also returned 42 after independent execution with its platform tools. The [shared WebGL device check](browser.md) passed in Chrome with no page errors.

The build used Node 26.8.1, TypeScript 7.0.2, Go 1.26.5, Erlang/OTP 29, JDK 25.0.4.1, .NET SDK 10.0.401 and Apple clang 21 on Apple Silicon. The Linux image ID was `d0ef6a8c14a76a14e5ef248d8416d471153e493870ef73385652123bc4074d67`. Podman ran the x86-64 build with QEMU. Physical x86-64 Linux qualification remains open.

For an independent negative specification check, generate the [two-law regression](../tests/lawspec/portable.rs.wvl) into an empty temporary directory. Each target returned 2, the index of the deliberately false second law. An unknown target, an unsupported Wasm text signature and a missing Go compiler each produced a nonzero exit.

```sh
out=$(mktemp -d)
export WVL_REFERENCE="$out/disabled"
wvl exec LawPortableChecks.failing stdlib/parsing/*.wvl \
  stdlib/lawspec/{reader,portable,finite,finite_reader}.rs.wvl \
  tests/lawspec/portable.rs.wvl > "$out/failing.rs.wvl"
for target in js wasm ts go beam jvm clr arm64-macos x86_64-linux
do
  test "$(wvl run --target "$target" "$out/failing.rs.wvl")" = 2 || exit 1
done
```

<details>
<summary>Installed CLI results for all nine targets</summary>

```text
run --target js tests/targets/answer.rs.wvl => 42
run --target js --entry Answer.changed tests/targets/answer.rs.wvl => 12
run --target js --entry Answer.broken tests/targets/answer.rs.wvl => trap
run --target js examples/armboot/six.rs.wvl => 42
spec test examples/lawspec/model.rs.wvl --seed 42 --count 100 --target js => js seed=42 count=100 passed
run --target wasm tests/targets/answer.rs.wvl => 42
run --target wasm --entry Answer.changed tests/targets/answer.rs.wvl => 12
run --target wasm --entry Answer.broken tests/targets/answer.rs.wvl => trap
run --target wasm examples/armboot/six.rs.wvl => 42
spec test examples/lawspec/model.rs.wvl --seed 42 --count 100 --target wasm => wasm seed=42 count=100 passed
run --target ts tests/targets/answer.rs.wvl => 42
run --target ts --entry Answer.changed tests/targets/answer.rs.wvl => 12
run --target ts --entry Answer.broken tests/targets/answer.rs.wvl => trap
run --target ts examples/armboot/six.rs.wvl => 42
spec test examples/lawspec/model.rs.wvl --seed 42 --count 100 --target ts => ts seed=42 count=100 passed
run --target go tests/targets/answer.rs.wvl => 42
run --target go --entry Answer.changed tests/targets/answer.rs.wvl => 12
run --target go --entry Answer.broken tests/targets/answer.rs.wvl => trap
run --target go examples/armboot/six.rs.wvl => 42
spec test examples/lawspec/model.rs.wvl --seed 42 --count 100 --target go => go seed=42 count=100 passed
run --target beam tests/targets/answer.rs.wvl => 42
run --target beam --entry Answer.changed tests/targets/answer.rs.wvl => 12
run --target beam --entry Answer.broken tests/targets/answer.rs.wvl => trap
run --target beam examples/armboot/six.rs.wvl => 42
spec test examples/lawspec/model.rs.wvl --seed 42 --count 100 --target beam => beam seed=42 count=100 passed
run --target jvm tests/targets/answer.rs.wvl => 42
run --target jvm --entry Answer.changed tests/targets/answer.rs.wvl => 12
run --target jvm --entry Answer.broken tests/targets/answer.rs.wvl => trap
run --target jvm examples/armboot/six.rs.wvl => 42
spec test examples/lawspec/model.rs.wvl --seed 42 --count 100 --target jvm => jvm seed=42 count=100 passed
run --target clr tests/targets/answer.rs.wvl => 42
run --target clr --entry Answer.changed tests/targets/answer.rs.wvl => 12
run --target clr --entry Answer.broken tests/targets/answer.rs.wvl => trap
run --target clr examples/armboot/six.rs.wvl => 42
spec test examples/lawspec/model.rs.wvl --seed 42 --count 100 --target clr => clr seed=42 count=100 passed
run --target arm64-macos tests/targets/answer.rs.wvl => 42
run --target arm64-macos --entry Answer.changed tests/targets/answer.rs.wvl => 12
run --target arm64-macos --entry Answer.broken tests/targets/answer.rs.wvl => trap
run --target arm64-macos examples/armboot/six.rs.wvl => 42
spec test examples/lawspec/model.rs.wvl --seed 42 --count 100 --target arm64-macos => arm64-macos seed=42 count=100 passed
run --target x86_64-linux tests/targets/answer.rs.wvl => 42
run --target x86_64-linux --entry Answer.changed tests/targets/answer.rs.wvl => 12
run --target x86_64-linux --entry Answer.broken tests/targets/answer.rs.wvl => trap
run --target x86_64-linux examples/armboot/six.rs.wvl => 42
spec test examples/lawspec/model.rs.wvl --seed 42 --count 100 --target x86_64-linux => x86_64-linux seed=42 count=100 passed
```

</details>
