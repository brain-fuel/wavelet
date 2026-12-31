# Convert Wavelet source trees

Run these commands in a Wavelet project. The first lists the files the
converter would produce. The second writes the Python-like Wavelet view in
a new `wavelet-py` directory.

```sh
wvl convert --to py --check
wvl convert --to py
```

The input defaults to the current directory. To select a file or directory,
pass its path. Use `--from` to select one input form and `-o` to choose a
fresh destination. For example, run these commands in this checkout.

```sh
wvl convert examples/armboot --to lisp -o demo-lisp
wvl run demo-lisp
wvl convert demo-lisp --from lisp --to rs -o demo-rs
wvl run demo-rs
```

Both runs print `42`. The supported form names are `rs`, `py`, `ml`, `logo`,
`ex` and `lisp`. These are six syntaxes for Wavelet. For example, the file
`demo-lisp/one.lisp.wvl` is a Wavelet module. To generate a platform artifact,
use the [target commands](targets.md).

## File handling

The command walks directories recursively in sorted order. It preserves
the directory tree, replaces a recognized suffix such as `.logo.wvl`, and
treats other `.wvl` files as Rust-like Wavelet. A single input file also
goes inside a new directory. The default directory is `wavelet-FORM` under
the working directory. Its parent must exist.

The converter skips symlinks, other file types, version control directories,
virtual environments, `.wavelet`, `.cache`, `.artifacts`, `.next`, `.tox`,
`__pycache__`, `node_modules`, `vendor`, `target`, `build`, `dist`, `coverage`
and the six default output directories. You can select a skipped directory
explicitly. Put custom output directories outside the source tree if you
will convert the input again.

Both modes reject an existing output path, an empty selection, invalid UTF-8,
and collisions after Unicode normalization and lowercasing. For example,
`read.rs.wvl` and `read.py.wvl` would both become `read.ml.wvl`.
Use `--from rs` to select the first file. No output is created until all
selected files pass. New files are opened exclusively. The converter
preserves a UTF-8 BOM and uniform CRLF line endings.

## What conversion checks

The Wavelet implementation uses the six existing front ends to read the
source, emits the requested view and applies the Wavelet formatter. It
parses the output again and compares the normalized declaration and
expression trees, common module header and comment text. A failed parse
or mismatch stops the batch. Comments are collected in source order at
the top of the output with the appropriate comment marker. Source locations,
layout and spelling of equivalent operators may change.

The converter handles flat programs, scripts, module headers, declarations,
contracts, effects, bindings and the extended examples with generic
functions, Option matches, laws and stack transitions. Bare Logo calls use
sibling declarations to find argument boundaries. A parenthesized call
provides its own boundary and can reference an imported procedure. A quoted
procedure head such as `([minus] :x :y)` names the user function even when
it shares a name with a built-in Logo operator or a special form.

Conversion checks syntax. It does not run a type checker, resolve all imports,
or execute the program. A view without a representation for a construct
can fail, for example a nested match in a Python-like expression. The
packaged runner accepts flat programs in all six views. Convert a named
module tree back to `rs` before using the structured project, browser or
build commands. Include project data and other non-Wavelet files separately.
Manifest strings, import literals and asset references are preserved.

## Verify the compiler

A compiler with `convert` retains the command during a normal
`wvl rebuild`. To verify a matching compiler from this checkout, run
these commands with a fresh scratch directory.

```sh
work=$(mktemp -d)
export WVL_STDLIB="$PWD/stdlib"
wvl rebuild -o "$work/wvl"
"$work/wvl" rebuild -o "$work/again"
cmp "$work/wvl" "$work/again"
bash tests/convert/check.sh "$work/wvl"
```

The test checks the six-view program, all 36 extended source and destination
pairs, a named Unicode module, collision handling, filtering and malformed
input.

See [bootstrap from beta.6](format.md#bootstrap-from-the-previous-npm-release) for the one-time compiler upgrade.

To check the Atlas browser application, pass a fixed copy of the
application's `wavelet` directory to the integration test.

```sh
bash tests/convert/atlas.sh "$work/wvl" /path/to/atlas/wavelet
```

The test converts each view back to Rust-like Wavelet, compares the resulting
files with a direct `rs` conversion and builds the classic page from each
tree. It writes only to a temporary directory.
