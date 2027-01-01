# Pool slot protocol checks with Z3

Run this optional check from a Wavelet checkout with Node.js, npm, Z3
and a compiler that supports ResourceId.

```sh
bash tests/resources/pool/proof/check.sh /absolute/path/to/wvl
```

The script installs Acorn 8.15.0 with package scripts disabled in a fresh
temporary directory. It needs the npm cache or network access. It compiles
the [actual protocol](../../../../stdlib/resources/pool_protocol.rs.wvl)
with `wvl web` and reads the emitted functions with Acorn. No second copy
of the transition functions is maintained. The checker translates the
scalar expression trees and preconditions into quantifier-free SMT-LIB.
It expands direct calls, represents branches with `ite`, guards checks
in lazy branches, and checks each reached `word` for signed overflow.

For each obligation the exact required Z3 answers are `sat` for the
assumptions and `unsat` for a violation of the claim, an unmet contract
or a possible overflow. Integer variables range over all signed 64-bit
values. The SMT arithmetic itself is mathematical integer arithmetic.
Resource identities have an uninterpreted sort with equality. The resource
allocator and its freshness guarantee are outside this check.

## Inputs and claims

The base assumptions are nonnegative held and retired counts, their sum
at most capacity, and a stamp other than the most-negative signed word.
No signed generation can be negated to produce that excluded stamp.
The checker names capacity, held and retired counts `c`, `h` and `r`.
It uses `i` for slot index, `n` for the current signed stamp and `g` for
the presented generation. The precise premise for each case is next to
its claim in [check.cjs](check.cjs).

- Successful checkout of an available, unoccupied slot increases the held
  count within capacity and issues the next positive generation.
- Full, busy, retired, out-of-range and stopped requests are refused.
  Foreign, stale, malformed and duplicate receipts are refused. A probe
  with a current receipt succeeds without changing occupancy.
- A matching return with positive occupancy negates the stamp, decrements
  occupancy and retires the slot exactly at the final generation.
- Remaining capacity accounts for retirement and shutdown. The drain and
  finish predicates distinguish a live holder from replay.
- For a validated receipt and a nonnegative queue length, retirement
  and generation exhaustion preclude handoff. Shutdown or an empty queue
  leaves an ordinary return. With an eligible waiter the composed return
  and reissue preserve the held count, increment the generation and reject
  the previous receipt.

## Induction and scope

For an arbitrary selected slot, its contribution to the held count is one
if its stamp is positive. Its contribution to the retired count is one at
the exhausted negative stamp. Subtracting these contributions gives the
counts in the other slots. The base check uses an empty pool. Admission,
return, handoff and quarantine each preserve the contributions of all
other slots and the capacity bounds. Thus the count relation extends to
sequences of these scalar changes starting from the empty representation,
assuming each update changes only the selected slot.

The checker also verifies the completion guard against pool identity,
generation and assignment. For request numbers, filtering removes exactly
the withdrawn number. A later accepted request must exceed the greatest
number seen. Once withdrawn, that number cannot be admitted again.
Removing the head preserves a later waiter ahead of a fresh arrival.
These conclusions assume the supervisor uses the current owner, pushes at
the tail, filters in order and selects the head, as exercised by the
[queue tests](../../queue/README.md).

The first 31 scalar checks include monotone deadline samples, irreversible
expiry and the requirement for a timely clean acknowledgement.
[Collection checks](collections.cjs) add seven obligations. The checker
recognizes selected map writes, vector operations, queue filtering and
handoff in the generated ResourcePool module. It models the collections
as arrays and checks the updated key, preservation of other keys, the
empty prefix, length and termination, stable order, selection of the
head and the rank change for a surviving waiter. The queue argument
assumes unique request numbers, a bounded queue and a successful handoff.
Eight further checks compose the scalar decisions for admission,
cancellation, shutdown and validated completion. The induction starts
with an empty queue. It preserves the queue limit, emptiness on shutdown
and saturation whenever anyone is waiting. For an arbitrary surviving
waiter, the number of predecessors plus the number of unretired slots
decreases on each accepted completion. The maximum initial value is 511.
This measures completions, with no assumption about the time between them.

The collection checker matches the web module's calls and branches for
admission, removal, handoff and retirement to the scalar decisions. The
argument uses the slot count relation above. It assumes a current serialized owner,
correct host delivery, a validated receipt and stable queue operations.
Failed attempts do not count as completions. The [boundary test](../../queue/progress.mjs)
exercises the maximum through the compiled public API.

## Search and map counts

Six more collection checks connect a single map update to total counts.
Treat an absent stamp as zero. For every prefix ending before index i,
the change in the held count is zero if the updated slot is outside that
prefix. Otherwise it is the new slot's contribution minus its old one.
The same relation holds for retired slots. The checker verifies the base,
inductive step and full prefix for both counts, plus the zero and disjoint
contributions. Together with the slot transitions, this justifies the
reported counts for sequences of recognized writes.

Five search checks use these counts. At index i, all earlier slots were
held or retired. Their held and retired counts sum to i. Skipping a slot
increases that sum by one and decreases the remaining search bound.
With free capacity the sum can never reach capacity. At index held plus
retired, the next stamp must be reusable. The chosen slot issues a fresh
positive generation. The checker matches the emitted scan's initial index,
guard, lookup, decision arguments, step and return against this argument.
[Layout tests](../../queue/scan.mjs) exercise the compiled public API.

These are conditional claims about the recognized code fragments. They do not
verify map or vector implementations, scheduling code or all possible
source-level calls. They do not verify owner linearity, real
resource release, concurrent execution, fairness or equivalence of code
generated by other backends.

## Dispatcher state preservation

[The wrapper checker](frames.cjs) adds 29 obligations over the same web
module. It translates the dispatcher call trees, including the scalar
decisions they invoke. It recovers getter and immutable update indices from
the generated functions. Z3 compares the entire resulting record with the
input plus the specified changes. Unmentioned fields must stay equal.
For example, a full queue records the fresh request number and reports
a refusal. It keeps its limit, waiters, assignment map, held count,
retirement count and stamps. A closed queue keeps its previous high water
mark as well.

| Operation | Cases |
| --- | --- |
| Initialization | Empty bounded dispatcher |
| Submission | Closed, invalid, full, queued, granted |
| Cancellation | Absent, present |
| Shutdown | Closed, draining |
| Assignment | Ordinary, timed |
| Resolution | Foreign, invalid, already returned, stale, wrong assignment, return, handoff, retirement with capacity remaining, final retirement |
| Deadline check | Foreign, invalid, already returned, stale, unassigned, untimed, expired, pending |

Each obligation also checks that the listener passed to `inspectQueue`
receives the same state and the expected six report fields, including the
public getters. Assignment checks the worker's task evidence and updated
owner. Resolution expands `settle`, `complete` and `completeAt` down to
the shared resolver. The checker covers the implicit clock value of -1
as well as explicit timestamps. Each refusal has a separate satisfiable
premise, including stale and duplicate generation cases. The encoding
checks reached preconditions, signed arithmetic wrappers, queue reads
and claim lookups in the translated calls.

The checker counts direct owner and task invocations using each call's
path condition. Each transition from an existing owner must resume it
exactly once, even on refusal. Each inspection consumes one successor.
Task completion must also resume one task. Settlement using a receipt
and all other operations must resume none. These counts concern calls
inside the recognized wrappers with typed arguments and normal returns.
They assume a host supplies the latest owner and uses a task only once.
An attempted completion on a foreign owner consumes the supplied task,
so the host must keep that task with its own pool.

The argument assumes the count and saturation invariants, a valid queue
bound, a matching stamp contributing to occupancy, and correct pool key
equality. It models receipts and owners by their resumed values. It uses
the earlier scan result as an arbitrary reusable slot, and the stable
filter as a function of the input queue and withdrawn ID. Absence leaves
the queue unchanged. A unique removal decreases its length by one.
Vectors have a length and integer array. Maps use zero for missing stamps
and a distinct missing constructor for absent claims. The claims concern
record contents at the callback boundary. They do not establish JavaScript
object identity, linear consumption, callback execution or host delivery.

## Nested callback execution

[QueueDelivery](delivery.rs.wvl) is a compiled Wavelet caller. Its three
listeners and two workers run synchronously in a nested chain. One task
stays live through a full queue, a retried number, a cancellation and
a refused settlement. It hands the slot to the next waiter. The timed
worker receives a stale timer and a stale settlement before shutdown and
completion. A timer preserves the current request ID. Settlement clears it.

The [observer](delivery.mjs) compares twenty successive owner states with
an independent expected event sequence. It tries six cancellation targets,
five clock readings and both cleanup outcomes. Each of the sixty cases
runs against the original web artifact and a temporary copy exposing the
private function table. JavaScript proxies in the copy preserve function
arity. They check callback delivery and result propagation, one resume per
owner and task, sequential ownership, task evidence and final drain. The
suite requires 1,200 owner resumes, 120 task resumes, 180 listener calls
and 120 worker calls in the observed runs. Seven altered artifacts must
trigger specific diagnostics for repeated or omitted callbacks, lost
results, skipped cancellation, stale acceptance and repeated resumes.

These are finite execution tests. They rely on the generated function
table, Node's proxy behavior and trusted Wavelet callers. The observer
does not add checks to production code. An arbitrary JavaScript host can
still copy or discard a closure.

## Asynchronous worker notifications

A [test supervisor](supervisor.mjs) retains the queue owner and its
assigned tasks on one Node event loop. It gives each worker an opaque
channel. A private table binds that channel to an opening, a slot and
an issued generation. Distinct live openings can use the same descriptive
label. The supervisor checks that it owns the current channel before
starting a local operation, guards every owner and task resume, and
refuses a second start on the same channel.

[DeliveryGate](../../../../stdlib/resources/delivery_gate.rs.wvl) decides when the supervisor may call
`complete`. An acknowledgement means cleanup succeeded. A join confirms
the worker has stopped. On failure, an abort, or an unrecognized message,
the worker remains assigned until join. A lost join acknowledgement
requires separate confirmation before completion. Once joined, even
a clean result permits reuse only if the supervisor received its
acknowledgement before join and observed no failure. The host records the
terminal phase before invoking a synchronous observer. If the observer
throws, a finally block retires the slot.

| Phase | Matching acknowledgement | Matching failure | Matching join |
| --- | --- | --- | --- |
| Initial | Confirmed | Uncertain | Retire |
| Confirmed | Confirmed | Uncertain | Reusable |
| Uncertain | Uncertain | Uncertain | Retire |
| Retire or reusable | Unchanged | Unchanged | Unchanged |

The same scalar translator checks [nine obligations](gate.cjs) over the
generated decision functions. They cover the initial codes, phase bounds,
foreign and stale notices, waiting for termination, irreversible uncertainty,
completion eligibility, reuse eligibility, terminal stability and duplicate
delivery. A terminal transition is the only one that emits completion.
Terminal stability therefore extends the one-delivery result over any
subsequent notices for the same worker, assuming the supervisor keeps the
current phase. These bring the solver total to 95, including the 86 pool
obligations. The same gate serves the [Node worker host](../../../../docs/workers.md).

[Host tests](host.mjs) run the compiled gate and pool. They enumerate
all 180 distinct permutations of two acknowledgements, two join notices,
an abort and an error, with an event-loop turn between notices. The
expected outcome depends on the prefix before the first join. Thirty
schedules reuse the slot and 150 retire it. A second worker must keep
its task, a cancelled waiter must never run, and the survivor must get
a grant. Additional traces cover synchronous exceptions, rejected
promises, failed joins, simultaneous work and join failures, competing
starts, delayed notifications from a previous generation, a different
opening with the same label, and reentrant observation. Four policy
mutants must fail both Z3 and execution. Five adapter mutations must
fail targeted runtime checks.

This test uses trusted operation results, channel routing and termination
evidence. It does not establish worker termination, physical cleanup,
supervisor survival or progress without a join. It adds no production
host behavior. The [process tests](../../tasks/README.md) exercise real
worker loss and SQLite separately.

## Negative controls and trust

The script weakens the real stamp comparison in a temporary source file.
It requires a satisfiable stale-receipt violation and replays that witness
on both the original and mutated web modules. Further mutations bypass
task assignment, reuse a request number and omit a retirement increment.
The checker must find a violation for each. Other controls change the
deadline guard, reverse queue order, mutate the original map, admit a
request past capacity or lose the request number on a full refusal.
Two more controls skip a slot and read the wrong stamp key. Nine dispatcher
mutations lose held counts on refusal or shutdown, report the wrong request,
lose an assignment, or misdirect a field read or write. Each must admit a
solver counterexample to the named obligation. Two more controls insert
a discarded second invocation of an owner or task without changing any
result. Both must fail. The same task invocation behind an unreachable
condition must pass. The script also tests rejection of missing preconditions, an unsupported operation and a solver reporting
`unknown`. Timeouts, solver errors and inconsistent premises fail the run.

The trusted parts are Wavelet's web lowering and runtime conventions,
Acorn, this small AST encoding, the stated assumptions and claims, and
Z3. No independent solver certificate is checked. The translator is
specific to the current scalar output, including direct calls, arity,
contract counts and checked integer wrappers. A change in the compiler's
output conventions requires review.
