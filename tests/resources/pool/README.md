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

## Shared slot protocol

Include [PoolProtocol](../../../stdlib/resources/pool_protocol.rs.wvl)
alongside ResourcePool in explicit input lists. From the checkout you can
run the owner example or the standalone slot trace with

```sh
pool=stdlib/resources/pool.rs.wvl
protocol=stdlib/resources/pool_protocol.rs.wvl
"$WVL" exec PoolSmoke.main "$protocol" "$pool" tests/resources/pool/main.rs.wvl
"$WVL" run --target wasm --entry PoolTrace.main "$protocol" tests/resources/pool/protocol.rs.wvl
```

PoolProtocol computes the decisions and counts used by the live pool and
the replay model. Zero means the slot has never been used. A positive
stamp is the current generation. Returning the lease negates the stamp,
so the next successful checkout advances to a new generation. Returning
generation 9223372036854775807 permanently retires that slot. Remaining
capacity excludes both held and retired slots and drops to zero during
shutdown. Callers can still return leases until the pool drains.

The protocol operates on scalar values supplied by the owning layer. It
cannot mint a lease or update a pool. ResourcePool retains the slot map,
checks the private receipt scope and label, and threads the linear owner
through each operation.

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

The [scalar suite](identities.sh) runs two identity programs, the
[slot trace](protocol.rs.wvl) and thirteen rejection cases on all nine
targets. The trace tests bounds, busy slots, wrong identities, lease
aliases, stale generations, retirement, remaining capacity and shutdown.
It starts at the penultimate generation for the exhaustion case. The
[owner boundary test](exhaustion.rs.wvl) seeds a temporary copy of the
pool map at that same point and checks that a second slot remains usable.
The full owner API requires closures, linear values and collections and
is exercised on JavaScript and web.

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
