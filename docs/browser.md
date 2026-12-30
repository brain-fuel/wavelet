# Browser programming

Use `wvl page App files... -o out.html` for a complete document with a main element named `app`. Use `wvl app App files... -o out.mjs` to mount in an existing page. Both commands load the browser standard library. For a legacy page, they call the public `main() -> Bool` when the document is ready. Return true on success. A public `event(kind: Text, id: Text, x: Float64, y: Float64, value: Text) -> Bool` receives subscribed events. Returning true requests cancellation of the browser's default action.

## Keep one model per mount

[CounterApp](../examples/browser/mount.rs.wvl) is a small retained application. Import [Application](../stdlib/browser/application.rs.wvl). Define a private Model and a Transition containing `model: Model` and `commands: Commands`. Export these functions.

| Entry | Responsibility |
| --- | --- |
| `init(Environment) -> Transition` | Read the initial size, display scale and query, and build the model once |
| `update(Model, Event) -> Transition` | Share unchanged fields and return the next model and a command list |
| `view(Model) -> Html` or `render(Model) -> Bool` | Describe a UI tree or paint a canvas |
| Optional `inspect(Model) -> Text` | Report stable application state for replay tests |

The page entry mounts automatically. An app module exports `mount(root, options)`. Each mount owns a separate runtime and has `send(kind,id,x,y,value)`, `flush()`, `inspect()` and `dispose()`. With `manual` set, flush explicitly after a batch. With `headless` set, pass a null root, provide environment values in options and replay recorded completions. Headless replay requires a pure initializer and update. It skips drawing, timers and effect callbacks.

The driver installs each transition before interpreting its commands. Nested dispatch queues events. Drawing coalesces on the animation frame. A timer delivers a `timer` event and an effect callback reports `effect`. Reusing a timer ID replaces it. Disposal cancels timers, drops the model, disconnects subscriptions, releases resources and clears the root. Browser event details and cancellation are available during synchronous dispatch through [DOMEvents](../stdlib/browser/dom_events.rs.wvl).

## Load and draw

[Assets](../stdlib/browser/assets.rs.wvl) gives each request a slot and generation. Replacing a slot retires its previous generation. Read `current(id)` when an asset event arrives and check readiness before accessing the result. Policy bounds bytes, timeout, retries, cache lifetime and decoded pixels. The pixel limit is checked after image decode. Release the request when finished. `rgba` returns a separate row-major snapshot through a temporary canvas. Browser color conversion applies.

To bundle a local file, pass `--embed /preview.webp=FILE` to `page` or `app` and request the exact path through Assets. The generated module contains the bytes. Linked reads respect the same limits and need no network. This option does not rewrite arbitrary DOM URLs.

[Packed](../stdlib/browser/packed.rs.wvl) offers a checked writer, immutable publication, slices and numeric transforms. GPU conversion returns independent arrays. Zero-copy worker ownership transfer remains open. [DOMPage](../stdlib/browser/dom_page.rs.wvl) handles history, focus, modal dialogs and keyed children. [CanvasPaths](../stdlib/browser/dom_paths.rs.wvl) supplies retained geometry, fill rules, hit tests, dashes and pixel access. [GLTextures](../stdlib/browser/gl_textures.rs.wvl) covers single-channel and depth targets. Subscribe to loss and restore, cancel loss while handling it, and rebuild invalidated GPU objects on restoration.

## Choose a layer

| API | Use | Working example |
| --- | --- | --- |
| [UI](../stdlib/browser/ui.rs.wvl) | Describe elements, styles and listeners as typed trees. Replace a subtree and restore focus. | [Counter](../examples/browser/counter.rs.wvl) |
| [DOM](../stdlib/browser/dom.rs.wvl) | Element handles, local pointer coordinates, window events, frames, focus, subscriptions and scaled Canvas 2D drawing | [DOM and Canvas checks](../tests/browser/dom.rs.wvl) |
| [Browser](../stdlib/browser/browser.rs.wvl) | Floating point, math, bytes and typed buffers | [Packed buffer checks](../tests/browser/packed.rs.wvl) |
| [WebGL2](../stdlib/browser/gl.rs.wvl) | Contexts, programs, vertex and index buffers, textures, uniforms, instancing, pixel reads and resource disposal | [Triangle](../examples/browser/triangle.rs.wvl) |
| [RasterDSL](../stdlib/browser/glsl.rs.wvl) and [ShaderInputs](../stdlib/browser/gl_inputs.rs.wvl) | Build shader expressions and attributes in Wavelet | [Texture checks](../tests/browser/gl_textures.rs.wvl) |

WebGL2 is the current browser graphics profile. Desktop OpenGL and a matching Wasm host API remain open. Applications should handle an unavailable context, release resources when done and recreate them after context loss. Use DOMPage.reconcile for keyed children and UI.replace for whole subtrees.

## Package interoperation

The browser compiler resolves the built-in packages `wavelet:dom`, `wavelet:webgl2`, `wavelet:packed` and `wavelet:assets`. A Wavelet [foreign declaration](../examples/packages/path.rs.wvl) can also describe a synchronous ES module. Compile the [label example](../examples/packages/label.rs.wvl) against the Node path library.

```sh
out=$(mktemp -d)
wvl web Labels examples/packages/*.wvl -o "$out/labels.mjs"
```

Use `web` for a library. It emits ES exports without calling main. Bare package names require the host's resolver or a bundler. The page command packages its module as a data URL, so use a separate module for relative imports. External package code runs with the host's authority. Only import trusted libraries. Int uses BigInt. Float64 uses number. F64Buffer uses Float64Array, and U8Buffer and Bytes use Uint8Array. Results are checked at the boundary.
