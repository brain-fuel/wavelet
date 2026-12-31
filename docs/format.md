# Formatting Wavelet source

`wvl format` recursively formats the current directory. Supply paths to narrow
the selection. Use `--check` to list changes without writing, or `--stdout` to
preview one file. Version control directories, node_modules, .wavelet, .venv,
.artifacts and target are skipped during discovery. Explicit files work in
those directories. The staged Git hook is optional.

`run`, target builds, browser builds and rebuilds format local source files as
they are read. This includes the manifest and source files used by a project
and Wavelet models and bindings compiled for LawSpec. This can update a file
even when later type checking fails. Formatting errors stop compilation.
Automatic formatting is silent on success. Installed package sources stay
read-only. Use `wvl spec fmt` separately for LawSpec syntax.

All six Wavelet forms use at most 80 Unicode code points per physical line.
The printer prefers ordinary syntax breaks. If the syntax requires a single
logical line, including inside a long literal or comment, a trailing backslash
followed by a newline and a bar in column one joins the two pieces. Only
those three elements disappear. Spaces on either side remain significant.
For example, the value of this expression is `"one two"`.

```text
"one\
| two"
```

The printer checks token preservation and verifies that unfolding the result
recovers the logical source. A UTF-8 byte order mark and uniform CRLF line
endings are preserved. Diagnostics refer to logical lines. Use a matching
compiler when opening a source tree that uses continuations.

## Check the command line

Run `bash tests/format/cli.sh /absolute/path/to/wvl` to check automatic writes,
errors, Unicode strings, CRLF and the six conversions. The formatter suites
are `wvl project . format`, `wvl project . views` and `wvl project . lisp`.

## Bootstrap from the previous npm release

An installed beta.7 compiler can rebuild this source directly. To start
instead from a verified beta.6 installation, run these commands at the
repository root with Bash, Node 26, Perl and npm installed.

```sh
work=$(mktemp -d)
npm install --prefix "$work" --ignore-scripts @goforgedev/wavelet@0.25.0-beta.6
bash tools/format/from-beta6.sh "$work/node_modules/.bin/wvl" "$work/first"
export WVL_STDLIB="$PWD/stdlib"
"$work/first" rebuild -o "$work/second"
cmp "$work/first" "$work/second"
```

The migration unfolds physical lines in temporary copies and installs the
two CLI readers. The next rebuild retains both through the compiler frame.
