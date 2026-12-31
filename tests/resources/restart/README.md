# Reconcile SQLite effects after a supervisor crash

From the Wavelet root, use a rebuilt compiler and Node with synchronous
SQLite support. This test uses POSIX signals and ran on Node 26.8.1.

```sh
bash tests/resources/restart/check.sh /absolute/path/to/wvl
```

The [harness](run.mjs) owns every child and uses a disposable database.
It compiles [Restart](restart.rs.wvl) with the live Wavelet ResourcePool.
Each supervisor opens a fresh pool, claims one task for each durable intent
and retains its one-use tasks locally. No process-local owner or task is
serialized. The [test adapter](store.mjs) exposes fixed SQLite operations
through a [typed import](store.rs.wvl). It leaves the standard read-only
Node service unchanged.

## Failure window

The first supervisor owns generation 1. A separate [worker](actor.mjs)
accepts the third request and pauses. After SQLite confirms a write lock
and the observer sees only the first committed row, the harness kills the
supervisor with `SIGKILL` and joins it. The worker stays alive.

| Intent | State at crash | Result after takeover |
| --- | --- | --- |
| 1 adds 10 | Committed, no acknowledgement | Report the existing receipt |
| 2 adds 20 | Staged, uncommitted | SQLite rolls back, generation 2 commits |
| 3 adds 30 | Worker paused | Old worker fenced, generation 2 commits |

The replacement advances the durable generation before releasing the old
worker. Each operation uses `BEGIN IMMEDIATE` before reading the generation,
intent and receipt. Wavelet rejects a stale generation or mismatched amount.
The SQL account update also requires the matching generation. The write,
effect row and receipt share one transaction. The ID and positive amount
identify the operation in this fixture.

Generation 3 reconciles the same work again. All three operations must
already have receipts. The balance stays 60. The test checks the exact
amounts and generations in both tables, including the effects table which
allows duplicates, and runs `PRAGMA integrity_check`.

## Limits

The harness orders takeover after confirmed supervisor death. The database
serializes writers. Worker processes are trusted to present their assigned
generation. This test covers process loss with one shared SQLite database.
Leader election, hostile workers, power failure and side effects outside
the receipt transaction need separate guarantees.
