# Distributing Wavelet programs

The [Wavelet compiler release](release.md) ships the Node compiler, standard library and source. A program built with it has a separate runtime and release process. Choose an artifact for the recipient's platform from the [target table](targets.md). None of the checks here uploads an artifact, creates a registry account or signs a release.

## Reproduce the local checks

Run [tests/targets/artifacts.sh](../tests/targets/artifacts.sh) with an absolute compiler path from the matching checkout. It builds into a fresh directory, verifies that a repeated build cannot overwrite the output, then invokes each platform's tools without using `wvl run`. It removes the scratch files on exit.

```sh
bash tests/targets/artifacts.sh "$(command -v wvl)" js ts go
bash tests/targets/artifacts.sh "$(command -v wvl)" beam jvm clr wasm
bash tests/targets/artifacts.sh "$(command -v wvl)" arm64-macos x86_64-linux
```

For all nine on Apple Silicon, first configure the [Linux toolchain](targets.md#checking-the-compiler). The tests compare exact UTF-8 bytes for a string containing a combining mark and an astral character. Native and Wasm checks compare the six ordered Console events and final result of [Edges.main](../tests/targets/scalar/edges.rs.wvl).

## Delivery options and blockers

### JavaScript

Ship `main.cjs` with a supported Node version. The generated code uses CommonJS, `node:fs` and BigInt. Use the browser page build for web delivery. A Node CLI on npm needs package metadata, an executable command with a Node shebang, a `bin` entry, and tested runtime dependencies. Run [npm pack](https://docs.npmjs.com/cli/v11/commands/npm-pack/) in the packaging directory, examine the archive and install the actual tarball in a clean project. Exercise the installed command from outside that directory. Public release requires the intended [scope and access](https://docs.npmjs.com/creating-and-publishing-scoped-public-packages/) and an authorized publisher. A configured [trusted publisher](https://docs.npmjs.com/trusted-publishers/) is an option for CI.

### TypeScript

The retained `main.ts` is executable program source. Test `tsc --target ES2020 --module commonjs --skipLibCheck main.ts` followed by `node main.js`. Keep the package in CommonJS mode or give the emitted file a `.cjs` suffix. Distribute the compiled JS using the Node route. A reusable npm library requires a deliberate public API and matching [type declarations](https://www.typescriptlang.org/docs/handbook/declaration-files/publishing.html). This emitter invokes a program entry on load.

### Go

For a standalone download, compile `go build -trimpath -o demo main.go` with a pinned local Go toolchain and test the resulting executable on the advertised OS and architecture. Check `go version -m demo` for build settings. For `go install` delivery, put the command in a versioned module with an owned path, test the module from a clean consumer and publish an immutable semantic version tag as described by the [Go module workflow](https://go.dev/doc/modules/publishing) and [module reference](https://go.dev/ref/mod). The generated main package needs module metadata before this route is available.

### Erlang and BEAM

Use [erlc](https://www.erlang.org/doc/apps/erts/erlc_cmd.html) on `wavelet_program.erl` and run `erl -noshell -pa . -s wavelet_program main -s erlang halt` with a compatible [OTP runtime](https://www.erlang.org/doc/apps/erts/erl_cmd.html). Ship the module and a launcher for a tested OTP release. A [Hex package](https://hex.pm/docs/rebar3-publish) needs an OTP application, `.app.src` metadata, version, licensing information and authorized namespace. The generated module name is fixed, so packaging multiple programs together requires distinct module names and a collision test.

### JVM

Run `javac WaveletMain.java`, then `jar --create --file demo.jar --main-class WaveletMain WaveletMain.class` and `java -jar demo.jar`. This follows the [JDK jar tool](https://docs.oracle.com/en/java/javase/25/docs/specs/man/jar.html). Choose and test a minimum Java version using an appropriate `javac --release` value before promising compatibility. For Maven Central, prepare owned coordinates, a POM, source and Javadoc archives, checksums and signatures per [Central requirements](https://central.sonatype.org/publish/requirements/). The emitter uses one fixed, unqualified main class. A library release needs package names and a public API. Test large generated programs against JVM method-size limits.

### CLR

Put `Program.cs` in a .NET 10 executable project. The artifact check writes an offline NuGet configuration, disables the platform app host, and invokes `dotnet publish -c Release --self-contained false`. Ship the **entire publish directory** and launch `dotnet Demo.dll` on a compatible runtime. For a self-contained package, select a runtime identifier and test that output independently using the [publish options](https://learn.microsoft.com/en-us/dotnet/core/tools/dotnet-publish). A [dotnet tool](https://learn.microsoft.com/en-us/dotnet/core/tools/global-tools-how-to-create) additionally needs `PackAsTool`, a package identity and a command name. Test the `.nupkg` from a local feed before any [NuGet publication](https://learn.microsoft.com/en-us/nuget/nuget-org/publish-a-package).

### WebAssembly

Ship the module with a small versioned host binding, for example as web assets or an npm package. The test program exports `Edges.main` and imports `wavelet.print`. Its public ABI uses i64 and therefore JavaScript BigInt. Check `WebAssembly.Module.imports` and `WebAssembly.Module.exports` for each actual binary. The host must supply the exact imports and call the qualified entry. Preserve integer precision and convert Bool or suppress Unit according to the Wavelet signature. For browser [streaming instantiation](https://developer.mozilla.org/en-US/docs/WebAssembly/Reference/JavaScript_interface/instantiateStreaming_static), serve `application/wasm` and test the real site's content policy. The checked ABI has no WASI command entry. The local smoke test uses [JavaScript instantiation](https://developer.mozilla.org/en-US/docs/WebAssembly/Reference/JavaScript_interface/instantiate_static) in Node.

### Apple Silicon macOS

Use a plain executable name. A raw Mach-O with the suffix `.app` was killed on the test host. Inspect the binary with `file`, `otool -L` and `codesign -dv`. The local executable linked `/usr/lib/libSystem.B.dylib` and carried a linker-generated ad hoc signature. For public direct download, prepare [Developer ID distribution signing](https://developer.apple.com/documentation/xcode/creating-distribution-signed-code-for-the-mac/), enable the hardened runtime, timestamp the signature and submit the supported archive for [Apple notarization](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution/). Confirm the result, verify signatures and test a freshly downloaded copy under Gatekeeper. Developer credentials, notarization and testing on the minimum supported macOS version remain release work.

### Linux x86-64

Use `file` and [readelf](https://man7.org/linux/man-pages/man1/readelf.1.html) with `-l` and `-d` to inspect the interpreter and libraries. The checked ELF was dynamically linked to `libc.musl-x86_64.so.1` and requested `/lib/ld-musl-x86_64.so.1`. A glibc-only host may lack that loader. Ship a tarball labeled with its architecture and libc, or package the executable in a [Linux amd64 image](https://docs.docker.com/build/building/multi-platform/) with a matching runtime. Test each advertised libc separately. The local build and smoke test used a pre-existing [Podman image](https://docs.podman.io/en/latest/markdown/podman-run.1.html) without pulling or networking. Physical Linux x86-64 validation remains open.

## Local qualification and release evidence

The isolated compiler built from `90e020f` with the target patches `bfcfbf3` and `d9f1267` rebuilt byte for byte using the beta.7 seed. The [target checks](targets.md#checking-the-compiler) passed 47 matrix cases, 126 adversarial cases and nine retained-artifact executions on 2026-12-31. This run used Node 26.8.1, TypeScript 7.0.2, Go 1.26.5, Erlang/OTP 29, JDK 25.0.4.1, .NET SDK 10.0.401 and Apple clang 21 on Apple Silicon. Podman used emulation for amd64 with local image ID `d0ef6a8c14a7`.

Requalify a final release from its actual installable archives. Record source revision, package and compiler hashes, platform tool versions, target, entry, runtime dependencies, artifact digest and test output. Verify the exact downloaded artifact in a clean consumer environment. Review licenses and package contents, then check the relevant registry ownership, signing and authentication requirements before publishing.
