# Formatting LawSpec units
Both `lawspec` and `wvl spec` format local inputs before checking, testing,
proving, emitting or building. A suite formats its models. A graph or
`--units` command formats every loaded unit in that directory tree. Explicit
Wavelet models and bindings use their own syntax view. Installed sources in
`node_modules` are left alone. Formatting is silent so generated code and
JSON can be redirected safely. A formatting error stops the batch before
writes. A later type error or a failed law leaves the formatted source
in place.

Use `lawspec fmt --check DIR` for a read-only check or
`lawspec fmt --stdout FILE` for a preview. Both commands preserve the
original files. Run `lawspec fmt DIR` to apply the changes.

Preview a single file with `wvl spec fmt --stdout file.lawspec`. Use
`wvl spec fmt --check laws/` in CI. A clean tree returns 0, pending
changes return 1, and a rejected input returns 2. Apply the changes
with `wvl spec fmt laws/`. An input error stops the batch before writes.

For plain `.lawspec` files the formatter preserves token order, including
comments, titles, punctuation, triple quotes and signed scalar literals.
It puts inline comments on their own lines. It indents blocks by two spaces
and caps indentation at 30 columns to leave room for deeply nested models.
A backslash at the end of a line followed by a bar in column one of the next
line joins the two pieces, even within a title, string or comment. Only the
backslash, line ending and initial bar are removed. This permits physical
lines up to 80 Unicode code points without splitting logical tokens.

The formatter checks block boundaries, balanced delimiters and lexical
errors. It unfolds the printed source and compares its tokens with the
original before returning text. Run `wvl spec check file.lawspec` separately
to validate the grammar, imports, types and definitions. For imported
units add `--units laws/` to that command.

The Wavelet API `LawFormat.checkedFormat(input)` returns a `FormatResult`
with `text` and `error` fields. Failure gives an empty text field and a
diagnostic. The existing `pretty` and `render` functions still print the
unary model tree. Files named for Wavelet syntax views such as
`.py.lawspec` follow their own Wavelet formatter.

Run the CLI checks from the repository root with
`WVL=/path/to/wvl tests/lawspec/formatting/check.sh`. They cover comments,
long Unicode tokens, line endings, idempotence, generation, execution and
batch refusal. They require Python 3 and operate on temporary copies.
