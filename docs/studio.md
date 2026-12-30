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

## Check the lesson

The [hole navigation module](../tools/studio/holes.rs.wvl) runs independently of the session server. `wvl run tools/studio/holes.rs.wvl` tests selection, wraparound and the active goal decision. It prints `42`. To build the browser helpers, run `wvl web StudioHoles tools/studio/holes.rs.wvl -o /tmp/holes.mjs` with an unused output path.

The reference Studio supplies the session, type checker and browser controls. The standalone npm beta does not include that server.
