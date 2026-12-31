# Bounded slot ownership

Run `bash tests/resources/pool/check.sh /path/to/wvl` with a compiler
rebuilt from this checkout. The live identity checks postdate beta.11.

## Opening and using a live pool

[ResourcePool](../../../stdlib/resources/pool.rs.wvl) tracks numbered slots.
`openPool(label, capacity)` now requires `needs { State }`. The label can be
reused. Each opening allocates an independent `ResourceId`. No receipt from
another pool can return a slot, even when the label, slot number and checkout
generation all match. The key stays inside the private state and lease.

Each operation consumes the old owner and issues one successor. A one-use
function holds the state. Its argument and the proof in a lease are private.
The [example](main.rs.wvl) uses `inspect` to receive a successor and a
copyable report. Use `inspectOnce` when the continuation already holds a
linear resource, such as a second pool owner in the
[incarnation test](incarnation.rs.wvl).

A successful checkout issues a lease. The runtime checks occupancy, pool
identity, bounds and generation. A returned ticket stays invalid when the
slot is reused. Generation exhaustion cannot wrap the counter. Shutdown
prevents new grants and permits outstanding leases to drain. A stopped
report with zero held slots indicates completion. Finishing a live pool
with an outstanding checkout fails a runtime precondition.

This model serializes logical operations. It does not schedule tasks, handle
cancellation or close a physical connection. Callers still need to manage
the underlying resources and mediate access through `probe`.

## Tests and replay

The [laws](pool.lawspec) describe deterministic plans. Each observation
replays the plan from the beginning with `modelPool`. Replays of the same
label intentionally use the same logical identity. Only the model can
finish a partial schedule for observation. Live and model tickets are
mutually incompatible. The two modes share the slot transition code.

The regression suite exercises live identities in the structured JavaScript
runner and runs the compiled web module 512 times. It checks that disabling
identity comparison or stale-generation detection breaks the relevant
test. Invalid callers cover duplication, abandonment, forgery, missing
effects, integer conversion and premature shutdown.

The [scalar identity suite](identities.sh) runs the same two positive
programs and thirteen rejection cases on all nine targets. It checks
allocation through calls and branches, 512 recursive steps, copying,
equality and the effect boundary. The full pool also requires closures,
linear values and collections. Scalar identity coverage alone does not
establish support for that API.

```sh
bash tests/resources/pool/identities.sh "$WVL"
bash tests/resources/pool/identities.sh "$WVL" ts go wasm
WVL_CHECK_BOUNDARY=1 bash tests/resources/pool/check.sh "$WVL"
```

The full suite checks Wasm exhaustion in a disposable module. Enabling
`WVL_CHECK_BOUNDARY` additionally rebuilds an isolated native test
compiler with one identity left. Each native target must allocate that
identity and trap on the next request. The installed compiler is unchanged.
See [target setup](../../../docs/targets.md) for Linux emulation.
