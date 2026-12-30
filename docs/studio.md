# Finding a hole in Wavelet Studio

Run `wvl studio` with the local reference toolchain. If Studio was already open, copy any unsent text and reload the page. Submitted cells stay in the running session.

**Find a hole** stays beside the editor after the welcome card closes. It opens the exercise when the editor is empty, selects successive labels such as `?step` in unsent code, and takes you to the choices for a submitted goal. **Start with a hole** also appears under **Try a command** after the first cell.

1. Run `inc(41)` in the initial Rust-like view. Expect `42 : Int`.
2. Choose **Find a hole**. Look at the definition of `inc` and predict what should replace `?step`.
3. Select **Fill 1**. Call `inc(41)` again. Try the same exercise in Lisp with `(inc 41)`.
4. Enter a new definition with a missing expression. Click **Find a hole** to select it. **Run cell** asks the type checker for values that fit.

```text
fn twice(x: Int) -> Int { x + ?other }
```

Choose **Fill x**. Run `twice(21)` and compare the result with `inc(41)`. Export the notebook before stopping Studio.

## Try another value

A fill completes the definition when it closes the last hole. **Try another fill** puts the command back in the editor. You can also repeat the command directly, even after evaluating the function.

```text
:fill step 0
:fill step 865
inc(41)
```

The second fill goes back to the same unfinished expression and produces a new definition. The call returns `906 : Int`. The replacement must type-check. A failed attempt leaves the working version in place. A different definition, branch change, undo, redo or discard ends the shortcut. Use **Reuse** on the cell with the hole to start that exercise again.

## JSON lab

Start a fresh `wvl studio` with the updated local reference server. Choose **JSON lab** on the welcome card or expand **JSON lab · Find a hole** under **Source**. Choose a syntax before opening a hole. **Custom…** puts the fill command in the editor. Write your own expression after it and run the cell.

### 1. Serialize a turtle

Select **Find a hole · ?escape**. The writer asks `jsonEscape(code)` about each Unicode scalar in the name. Write a Boolean rule that escapes controls, the double quote and the backslash. Leave ordinary text readable. Try a name with a line break, quotes and an emoji. Change the step count and pen setting, then choose **Serialize and check**.

A value can fit the type and still break JSON. Try a constant first and use the counterexample to improve your rule. Select **Use this JSON as input** to copy the actual output to the reader.

### 2. Deserialize JSON

Select **Find a hole · ?combine**. Each `\u` escape contains four hexadecimal digits. The reader starts at zero and calls `jsonHex(total, digit)` as it consumes each digit. How do you make room for a new digit in base 16? Try this input with **Deserialize and check**.

```text
{"name":"Pip \uD83D\uDC22","steps":-7,"penDown":false}
```

Change a digit. Then remove the second half of the surrogate pair. What happens? Restore a valid input and choose **Check round trip**. This compares all three typed fields after reading, writing and reading again. It also checks both directions independently.

### What runs

The lab compiles the current session definitions and their dependencies with the [Wavelet exercises](../tools/studio/json_lab.rs.wvl). The editable sample travels separately as data. The writer checks every ASCII code and a Unicode fixture. The reader tests independent escape examples and all 65,536 possible combinations of a three-digit hexadecimal prefix and one more digit. A complete proof of the codec remains open.

The [turtle codec](../tools/studio/json.rs.wvl) accepts one JSON object containing exactly one string `name`, one exact signed 64-bit integer `steps` and one Boolean `penDown`, in any order. The Studio input limit is 8,192 UTF-8 bytes. Definitions and fills belong to notebook history. Sample text stays in the browser tab. Lab checks do not create notebook cells.

Run `wvl project . json` from the repository root to exercise the codec without Studio. It should print `42`. The [browser panel](../tools/studio/json_panel.rs.wvl) is compiled separately from the session server.

## Check the lesson

The [hole navigation module](../tools/studio/holes.rs.wvl) runs independently of the session server. `wvl run tools/studio/holes.rs.wvl` tests selection, wraparound and the active goal decision. It prints `42`. To build the browser helpers, run `wvl web StudioHoles tools/studio/holes.rs.wvl -o /tmp/holes.mjs` with an unused output path.

The reference Studio supplies the session, type checker and browser controls. The standalone npm beta does not include that server.
