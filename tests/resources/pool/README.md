# Bounded slot ownership

Run `tests/resources/pool/check.sh /path/to/wvl` from the checkout. The
script checks and generates the laws, runs the Wavelet bindings and a
continuation example, checks five invalid callers and tests that ignoring a
generation causes a property failure. Each LawSpec plan holds a sequence of
requests. The adapter replays it from a fresh owner whenever a law observes
a result. All slot transitions execute the library code.

[ResourcePool](../../../stdlib/resources/pool.rs.wvl) tracks exclusive rights
to numbered slots. The application supplies a nonnegative capacity and a
fresh integer identity per pool incarnation. Never reuse an identity while
old receipts could be presented. The library does not allocate globally
unique identities.

The checker requires a single use of each owner. Moving it to another binding
invalidates the old name. A one-use closure captures the linear state. Its
argument and the proof inside a lease are private to the module. The
[example](main.rs.wvl) shows how `inspect` hands the callback its next owner
and a copyable report. Only a granted checkout issues a new live lease.

At runtime the pool checks bounds, occupancy, pool identity and generation.
Returning a lease invalidates every copy. Reuse increments the generation
without wrapping. Shutdown prevents new grants immediately and permits live
leases to drain. A stopped report with zero held slots indicates completion.
Calling `finish` retires the token and returns the last observation, even
when slots are occupied. Explicit shutdown and draining are caller duties.

The owner serializes logical operations. It provides neither a scheduler
nor a lock across threads or processes. Applications remain responsible for
the underlying resources and should mediate access through `probe`.
