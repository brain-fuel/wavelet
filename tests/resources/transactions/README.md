# A scoped write through a live lease

Run this check from a Wavelet checkout with a rebuilt compiler and Node
with synchronous SQLite support. The test uses two connections to one
temporary database and accepts no external database path.

```sh
bash tests/resources/transactions/check.sh /absolute/path/to/wvl
```

[ScopedTransaction](../../../stdlib/resources/transaction.rs.wvl) accepts
a trusted driver and one operation. A positive begin result names the
active transaction. Zero means busy before any work began. A negative
result means the connection is unavailable. A driver must validate its
current transaction identifier and prevent reuse of old identifiers.

The operation receives a borrowed view. It can call `stage` to request
the driver's designated write. The view provides no choice of SQL or
destination. The operation returns true to request commit or false to
request rollback. Cancellation is sampled before and after the operation.
Once observed, cancellation prevents the commit request.

| Outcome | Driver evidence | Caller action |
| --- | --- | --- |
| Done | Commit acknowledged | Return clean lease |
| Busy | Begin refused before work | Return lease, consider a bounded retry |
| Refused | Operation declined and rollback succeeded | Return clean lease |
| Interrupted | Cancellation observed and rollback succeeded | Return clean lease |
| Retired | Driver unavailable, commit uncertain or rollback failed | Keep connection out of circulation, reconcile any uncertain write |

The driver must confirm retirement or the contract fails. It must also
handle traps thrown across the host boundary. The test host rolls back
an active transaction on unwind. A production host would also have to
quarantine any connection that failed that cleanup. A failed commit
acknowledgement can coexist with durable data. Retrying the operation
could duplicate that data.

The [pooled example](transactions.rs.wvl) holds a lease from a one-slot
live ResourcePool. On a clean outcome it checks out a new generation
and runs a separate operation against the same database connection.
On retirement it stops the pool before releasing the receipt and checks
that the slot cannot be acquired. The peer checks visible rows, real
lock contention at both begin and commit, and release of the write lock.
The harness injects lost acknowledgements and refused rollbacks.

The compiler must reject returning, storing or capturing the view,
calling stage without its effect, and accessing the private identifier.
State is an effect declaration. A driver supplies the authority and must
stay within the trusted adapter. An operation with independent host
imports could bypass this API. The SQLite adapter is a test fixture.
The standard Node host retains its read-only policy. Concurrent checkout
queues, task cancellation during I/O and distributed recovery are open.
