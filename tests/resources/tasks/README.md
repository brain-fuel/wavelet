# One-use completion of a queued lease

[TaskChecks](main.rs.wvl) is an executable example. It claims a grant,
tries to settle it through a copied receipt, passes the slot to a waiter,
then retires it after an unsuccessful cleanup.

Run these checks from a Wavelet checkout with a rebuilt compiler.

```sh
bash tests/resources/tasks/check.sh "$WVL"
bash tests/resources/failure/check.sh "$WVL"
bash tests/resources/deadlines/check.sh "$WVL"
bash tests/property/check.sh "$WVL"
```

## The task contract

1. Serialize operations on the queue owner. When `inspectQueue` reports
   a grant, save the request and slot numbers for dispatch. Call
   `claimTask(owner, worker)` before another operation replaces the event.
2. The callback receives a successor owner and a one-use Task. Claiming
   changes the status to assigned. Even a valid copy of the original lease
   can no longer return or retire that slot through `settle`.
3. Keep the successor with the queue supervisor. Give the task to the
   worker responsible for completion. A checked Wavelet path must transfer
   or consume that task exactly once. A host supervising an asynchronous
   operation must retain the task across suspension and run completion
   from its cleanup boundary.
4. Call `complete(owner, task, clean)` with the latest owner of the same
   pool. Pass true only after confirming a clean connection. A clean
   return can immediately grant the slot to another request. Pass false
   on loss of the connection, failed cleanup or an uncertain outcome.
   The slot retires and any surviving connections remain available.
5. When all slots have retired, notify pending callers that the pool has
   closed. Reconnect by opening a new pool and reconcile uncertain writes
   before deciding whether a retry is safe.

The association between a task and a specific pool is checked at runtime.
Passing the wrong owner can consume the task without releasing the original
slot. The host must keep that association intact. An untrusted foreign caller
can also bypass static linearity or abandon an owner. The [boundary test](boundary.mjs)
deliberately sends old and foreign completions against the latest owner.
The tested runtime refuses them. No guarantee covers a forged host state,
a lost supervisor or a worker that never responds.

## Timed work

Use `claimUntil(owner, deadline, worker)` to claim a grant with a positive
absolute deadline. Supply nonnegative Int ticks from one monotonic clock.
Retain the original lease for timer notifications. Keep the one-use task
with the supervisor until the worker has finished or been stopped.

- Send the latest owner, lease and time to `checkDeadline`. Before the
  deadline it reports `pending`. At the deadline, after it, or on a
  backwards sample it latches `expired`. A stale timer cannot affect a
  later grant. A timer never returns a connection to the queue.
- Stop and join a stalled worker before settling. Call
  `completeAt(owner, task, clean, now)` with a fresh clock reading even
  when the timer has yet to run. Only a clean, unexpired result permits
  handoff. Calling `complete` without a time on a timed task retires the
  slot. Untimed tasks keep their existing behavior.
- If a commit may have occurred, reconcile durable state before any retry.
  The [SQLite test](../deadlines/run.mjs) stalls a child and delays a
  supervisor. It verifies the lock, subsequent cleanup and durable rows.
  Scheduling, clock delivery and joining the worker belong to the host.
  The pool cannot recover the supervisor's state after process loss.

## Evidence

The [seven laws](completion.lawspec) exercise the actual scalar completion
and handoff decisions. The property suite runs them through Hegel. The
direct LawSpec check also requires a broken assignment guard to fail.
The compiler must reject double consumption, abandonment, inconsistent
branches, swapping tasks and receipts, storing a task and forging one.

The [process test](../failure/run.mjs) uses real SQLite connections in
temporary child processes. It needs a POSIX host and Node with synchronous
SQLite and authorizer support. It was tested on Node 26.8.1. The test
kills its own child with a write pending, denies a rollback, and drops an
acknowledgement after a successful commit. Both exit and close events can
arrive. The test host combines those events into one outcome and completes
the task in a finally block. On reconnect it checks the exact durable rows
and database integrity. This harness grants no write capability to the
standard read-only Node host.
