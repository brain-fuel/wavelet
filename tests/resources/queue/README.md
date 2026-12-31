# Bounded checkout and cancellation

[LiveQueue](main.rs.wvl) is an executable Wavelet caller. It opens one
slot, queues two requests, cancels the first waiter and returns the lease.
The surviving waiter gets a new generation. A late attempt to retire the
old lease cannot affect the new holder.

Run these checks with a compiler rebuilt from the checkout. The worker
test uses Node's synchronous SQLite API in two worker threads and writes
only to a temporary database.

```sh
bash tests/resources/queue/check.sh "$WVL"
bash tests/resources/race/check.sh "$WVL"
bash tests/property/check.sh "$WVL"
```

## Owner protocol

Import ResourcePool with pool_protocol.rs.wvl and pool.rs.wvl as inputs.
Use `openQueue(label, capacity, limit)` with 1 to 256 slots and 0 to 256
waiting places. These bounds limit recursive scans in this implementation.
The label is descriptive. The live opening allocates a fresh identity.

Feed every event to one owner in order. Each call consumes the previous
owner. Use `inspectQueue(owner, callback)` to receive the successor and a
Dispatch containing the status, request id, waiting count, held count,
stopped flag and receipt. Only a grant issues a new usable ticket.
Manual checkout and release on a queued owner fail their preconditions.

| Call | Result |
| --- | --- |
| submit(owner, id) | A free slot yields granted. Otherwise the request is queued or refused as full. Closed queues refuse admission. |
| cancel(owner, id) | Removes a waiting request and reports cancelled. Reports absent once assigned or already removed. |
| settle(owner, ticket, false) | Returns a clean slot. The oldest remaining waiter takes it immediately with a new generation. |
| settle(owner, ticket, true) | Permanently retires a slot with an uncertain outcome. Other slots keep serving. Losing the last slot stops the queue. |
| claimTask(owner, worker) | Transfers completion authority for the current grant to a one-use [task](../tasks/README.md). |
| complete(owner, task, clean) | Returns a confirmed clean connection and retires an uncertain one. |
| stopQueue(owner) | Clears waiting requests, rejects new admissions and reports draining until all holders settle. |
| finishQueue(owner) | Consumes a drained live owner and returns the last event. A live holder prevents finishing. |

Use strictly increasing positive request numbers per queue. A refusal
because the queue is full still consumes that number. A supervisor should
issue new numbers, serialize transitions, resolve outstanding promises
on shutdown and retain the mapping from a slot to a trusted connection.
Cancelling a holder cannot release a connection in use. The holder must
finish or roll back before settlement. Retire the slot if the adapter
cannot confirm a clean connection. Never retry an uncertain commit.

## Evidence and limits

The property suite installs its npm test dependencies in a temporary
directory. It runs all ten laws through Hegel with seed 42 and a count of
512. The direct queue check also runs seeds 42 and 7331 and requires the
four deliberately broken implementations to fail.

Ten [LawSpec properties](queue.lawspec) replay the real queue functions
through [bindings](bindings.rs.wvl). A replay uses a logical identity
and permits inspection of an unfinished trace. Its receipts cannot
operate on a live opening. Reversing waiter order, disabling cancellation,
restoring a refused request number or choosing a higher free slot must
each fail a specific law.

## Slot selection

The dispatcher scans in increasing index order once it knows there is
capacity. It skips occupied and retired slots, treating an absent entry
as never used. A grant increments the chosen slot's generation.
[Layout tests](scan.mjs) construct each combination of occupied, returned
and retired slots in a previously issued prefix followed by a never-used
suffix. They fill every opening, check exhaustion and drain the pool.
This covers 1,635 layouts at capacities 1 through 6 and each position
as the only opening at capacity 256.

## How long can a request wait?

Let `p` be the number of waiters ahead of the request, and `u` the number
of slots that have not retired. A waiter that stays queued sees its
`p + u` decrease on each accepted completion. Either a slot retires or the
first waiter takes the returned slot. Cancellation ahead can only help.
New arrivals append or are refused. The dispatcher checks remaining
capacity before scanning slots, so a saturated pool skips that scan.

Within `p + u` accepted completions the request receives a grant or the
queue closes, unless the request is itself cancelled. [The boundary
test](progress.mjs) puts the last waiter behind 255 others with 256 slots.
It forces 255 retirements, interleaves new arrivals and stale receipts,
and observes the grant on completion 511. A stalled holder can prevent
completions indefinitely. See the [proof assumptions](../pool/proof/README.md).

[Schedule checks](schedules.mjs) start two holders and one waiter, then
enumerate every length-five suffix over seven commands. An independent
model tracks occupants and waiting order. Further cases exercise zero
waiting places, the implementation bounds, foreign tickets and the last
generation. This is finite coverage.

The [worker test](../race/run.mjs) drives the compiled web module through
real asynchronous suspensions. It aborts before grant, after assignment
but before use, and with a staged write. A worker commits and disconnects
before acknowledgement. Only its slot retires. The survivor verifies the
durable rows, and shutdown rejects waiting work without taking the active
connection away. The JavaScript harness owns task scheduling and abort
delivery. The queue itself is Wavelet. There is no production write driver,
general structured task cleanup or guarantee that a stalled holder yields.
