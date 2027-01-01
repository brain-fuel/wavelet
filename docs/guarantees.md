# What a valid Wavelet program guarantees

Every I/O operation needs a declared source of authority. Every contended
resource also needs a protocol describing its valid states and which holder
can change each state. These are language goals. The table distinguishes the
parts currently enforced from the remaining work.

## Evidence in this tree

| Area | Passing checks | Remaining boundary |
| --- | --- | --- |
| Linear use | The checker rejects duplicate use, abandonment, inconsistent branches and short-circuit consumption. A one-use function can carry private state. | An explicit linear wrapper around an ordinary value alone cannot prevent copying that value before wrapping or after extraction. |
| Affine use | Direct aliases of mutable handles and grants are rejected. Binding a returned handle retires possible source names through calls and conditional results. Read-only borrows can be copied. | No general zero-or-one-use type. The JavaScript file guard checks physical contention within one invocation. Arbitrary host aliases remain open. There is no general proof of exclusivity across tasks. |
| Authority | Effects are declared on functions. Grant checks cover named reads, exclusive creation, conflicting arguments, revocation and branch lifetimes. The [inventory](resources.md) tracks host operations. | Effects such as State identify a class of operations. They do not identify the particular resource instance. Raw host imports remain a trust boundary. |
| Flow | The internal checker validates stack indices, equal branch exits, exclusive arena loans, matching owners and release. | The installed structured runner does not elaborate arbitrary source-level flow declarations. General lenses over paths, joins, suspension and cancellation are open. |
| Refinements | The [finite checker](finite-proofs.md) proves bounded scalar postconditions at compile time. Contracts still check preconditions and postconditions at runtime. Structured LawSpec checks narrowing at declared integer boundaries. | General predicate types, subtyping by implication and static discharge of arbitrary caller obligations are open. |
| Dependent types | The [kernel test](../tests/resources/kernel.rs.wvl) accepts a length-zero vector, rejects the same constructor at length one, and checks Boolean equality by dependent elimination. | A [source elaborator](finite-proofs.md) also replays one- and two-input Boolean declarations. General elaboration of value-indexed application types in the seven source views remains open. |
| Proofs | The kernel checks terms and rejects tampered replay metadata, false terms and exhausted fuel. Z3 discharges the volume model and identifies inconsistent or unsafe obligations in unary tests. | Structured LawSpec solver proofs, interactive proof authoring and end-to-end verification of emitted code are open. See [the trust inventory](../compiler/verify/replay.rs.wvl). |
| SQL | [SqlRows](../stdlib/node/rows.rs.wvl) keeps a linear owner and lends an opaque result to a callback. Tests reject returning, storing and capturing the borrow. Eighty successive queries exceed the host's limit of 64 simultaneously live results and still pass, including nested reads. | This is a scoped API for the synchronous SQLite host. Raw SqlHost calls can bypass it. Aborting the whole request relies on the host's cleanup. |
| Transactions | [ScopedTransaction](../stdlib/resources/transaction.rs.wvl) lends a view and consumes the owner at completion. Two SQLite connections exercise rollback, contention, retirement and reuse through a live lease. | The driver is trusted. This synchronous test adapter samples cancellation and relies on host cleanup after a trap. It supplies no distributed commit guarantee. |
| Pools | The [pool laws](../tests/resources/pool/pool.lawspec) exercise capacity, generations, double return, wrong-pool return and draining. Each live opening has a fresh identity. The owner is single-use. A runtime precondition prevents finishing a live pool while occupied. | All nine scalar targets allocate fresh identities and run the same slot decisions. The full linear pool runs on structured JavaScript and web. Production connectors and general task cancellation remain open. |
| Queued checkout | [Queue laws](../tests/resources/queue/queue.lawspec) exercise FIFO admission, bounded waiting, cancellation and shutdown. Two SQLite workers check stale receipts, uncertain commits and continued use of a healthy connection. | One serialized owner orders transitions. The test host coordinates workers. Progress still depends on workers finishing and the supervisor processing events. |
| Task completion | A [claimed task](../tests/resources/tasks/README.md) takes completion authority away from a copied receipt. Tests cover worker death with an open transaction, denied rollback and duplicate failure notifications. | The host stores task associations and delivers failures. The checker does not supervise processes or ensure cleanup when the supervisor itself stops. |

Run the following in the checkout with the rebuilt compiler. These commands
disable the reference fallback. The solver tests require Z3. The resource
inventory also checks the compiler's embedded ABI.

```sh
export WVL="$work/wvl"
bash tests/resources/check.sh "$WVL"
bash tests/resources/aliases/check.sh
bash tests/resources/inventory/check.sh "$WVL"
bash tests/resources/identity/check.sh "$WVL"
bash tests/resources/callees/check.sh "$WVL"
bash tests/resources/callbacks/check.sh "$WVL"
bash tests/resources/returns/check.sh "$WVL"
bash tests/resources/contention/check.sh "$WVL"
bash tests/resources/exits/check.sh "$WVL"
bash tests/resources/transactions/check.sh "$WVL"
bash tests/resources/pool/check.sh "$WVL"
bash tests/resources/queue/check.sh "$WVL"
bash tests/resources/race/check.sh "$WVL"
bash tests/resources/tasks/check.sh "$WVL"
bash tests/resources/failure/check.sh "$WVL"
bash tests/resources/deadlines/check.sh "$WVL"
bash tests/resources/restart/check.sh "$WVL"
bash tests/resources/outbox/check.sh "$WVL"
bash tests/resources/restart/proof.sh "$WVL"
bash tests/resources/portable/check.sh "$WVL"
bash tests/property/check.sh "$WVL"
```

An optional [pool proof](../tests/resources/pool/proof/README.md) checks
44 scalar and dispatcher claims, 13 collection obligations and 29
dispatcher state and report obligations over the generated web code
with Z3. It compares all fields and counts reached owner and task
invocations on both success and refusal paths. This assumes the search
and filter summaries, correct key equality and a serialized owner. It uses
npm to install Acorn in a temporary directory and replays a solver witness
against a weakened guard. Its premises include valid capacity counts.
Sixty additional execution tests observe a nested Wavelet caller's owners,
tasks, listener calls and worker calls in the web backend. Nine more Z3
checks cover a test supervisor's notification policy, bringing the solver
total to 95. The host tests exercise 180 notification orders and assume
reliable evidence that workers stopped. These checks do not establish
reachability, fairness or backend equivalence.

```sh
bash tests/resources/pool/proof/check.sh "$WVL"
```

A passing Hegel run is sampled evidence. A proof requires a specific
proposition, its assumptions, a checker or trusted solver and a successful
check. A proof of a model must also be connected to the implementation.
[Kernel replay](../compiler/kernel/replay.rs.wvl) has two paths.
`replayExact` takes an in-memory receipt and independently supplied
declaration name, proof and claim. It requires a nonempty name, a
kernel-checked trust label and structural equality of both term trees.
It checks the proof again with the remaining budget. A different valid
inhabitant of the same type is rejected. This compares syntax before
conversion. It does not authenticate the source of the receipt.

The [Boolean source pass](finite-proofs.md) constructs and checks a fresh
claim and proof for a restricted declaration. It uses the same exact
replay path against the supplied receipt.

The identifier-based `replay` rejects empty identifiers and relies on the
host to recompute them independently. Its examples use fixed test values.
Neither path establishes total correctness of arbitrary programs.

## Transferring a handle

A binding such as `let next = forward(reader)` retires `reader` when the
result may carry that handle. A conditional that can return either of two
handles retires both names. The new name may be passed on. A scalar read,
such as popping a number from a different stack to push it here, leaves
the other stack usable. The [positive example](../tests/resources/aliases/transfer.rs.wvl)
and [reader rejection](../tests/resources/aliases/from-reader.rs.wvl) exercise
these rules.

For grants, the checker follows which argument a helper returns. Acquiring
a new cursor can leave all arguments usable. For other mutable values it
can still treat same-type arguments as possible sources. The same analysis rejects [two arguments](../tests/resources/aliases/arguments.rs.wvl)
that may refer to one mutable handle, even when a helper or a conditional
selects the handle. Candidates within a single argument can overlap. Two
distinct handles and a scalar read from either are [allowed](../tests/resources/aliases/distinct.rs.wvl).
This rule can reject correlated branches that never overlap at runtime.
The [grant checker](resources.md#grant-identity-and-lifetime) also tracks
literal authority names and dynamically compares the grants passed to one
JavaScript function. Summaries carry close and revoke effects through
helpers, imports, recursion and known function values, including returned
operations with several known scalar captures. An opaque callback
can conservatively invalidate its grant arguments. In a JavaScript grant
application, a nested function closes streams it opened unless it returns
one successfully. Descriptor tests check cancellation, timeout, explicit
close and revocation. A file writer excludes other open access to the same
device and inode inside that invocation. Ownership across independent
processes, arbitrary foreign calls and asynchronous tasks remains open.

## Required resource semantics

A capability answers who can act on which resource. A usage rule answers
whether it may be shared, dropped or must be returned. Flow records the
state before and after an operation. Refinements express the constraints on
values and identities. Treat these dimensions independently.

* Permit shared immutable observations when the provider can honor them.
  Permit discarding a handle only when doing so needs no cleanup. Require a
  linear obligation for a checked-out connection, active transaction, lock,
  open cursor, pending write or task that must be joined or cancelled.
* Bind results to the granting authority, resource identity, scope and
  incarnation. Forbid forging, widening and using revoked authority. A stale
  lease must stay invalid after a slot is reused. Dynamic revocation, quotas
  and external failures still need runtime checks.
* Model each success, denial, failure, timeout and cancellation edge. A failed
  acquisition must preserve the prior owner. A failed commit must distinguish
  a known rollback from an unknown outcome. Never silently return a possibly
  poisoned connection to the idle set.
* Reject conflicting access to overlapping paths. Allow disjoint updates.
  Every reachable branch must account for the same obligations or return an
  explicit state sum. Require an explicit transfer across an async boundary.
  Check acquisition order and resource budgets separately from single use.
* Apply the same rules to the standard library, foreign functions and user
  adapters. An unrestricted FFI escape must remain visible in the trust report.
  Require a positive test, a failing witness and a cleaned-up failure path per
  operation and target. Deny a target that cannot enforce the required contract.

The basis for the state transitions is Wilshaw and Hutton's
[Flow Typing](https://zeramorphic.uk/research/2026-flow-typing.pdf).
The [SQLite check](../tests/resources/transactions/README.md) exercises
a single live slot against a competing database connection. The
[worker test](../tests/resources/queue/README.md) also checks cancellation
on either side of handoff, loss of a commit acknowledgement and shutdown.
The [recovery test](../tests/resources/failure/run.mjs) retires an uncertain
slot after an unexpected worker exit. The [deadline test](../tests/resources/deadlines/run.mjs)
stops and joins a stalled child before settling its task. The supervisor
checks time again on completion so a delayed timer cannot authorize reuse.
The [restart test](../tests/resources/restart/README.md) races two
replacement supervisors. The first winner dies before committing. On a
second race one supervisor commits and the loser must abandon its stale
authorization. A later generation fences both a live supervisor and old
workers. The [receipt window](../stdlib/resources/receipts.rs.wvl) admits
only the next bounded range of IDs. Recovery checks current receipts and
rejects expired IDs even after pruning. Ten further Z3 checks cover
the emitted receipt policy and the binary search for the last complete
prefix, given exact counts under a consistent snapshot. The test assumes strictly positive
integer IDs, trusted participants and one SQLite database. It does not
establish distributed election or safe replay of external effects.

The separate [outbox tests](../tests/resources/outbox/README.md) interrupt
a sender and a destination with independent SQLite files at eight
boundaries. They require immutable jobs, an authenticated route, durable
per-stream cutoffs and an atomic effect and receipt at the destination.
Six solver checks cover the generated scalar delivery policy. They do
not establish correctness for arbitrary external services.

## Dependency order for the remaining work

1. Classify every primitive, host grant, FFI import and library constructor.
   Record sharing, ownership, revocation, failure modes and release obligations.
2. Give resource types opaque constructors, generative identities and explicit
   affine or linear parameters. Track moves through calls, closures and nested
   values. Add negative tests for forged identities and aliases through helpers.
3. Elaborate flow into those same obligations in every source view. Cover
   indexing, branches, loops, recursion, effects, exceptions, tasks and channels.
   Add scoped cleanup and cancellation-safe structured concurrency.
4. Connect refinements, dependent families, totality and erasure to public
   declarations. Verify preconditions, frame conditions, data dependencies and
   failure paths. Make proof terms and solver receipts replayable independently.
5. Apply those checks to actual adapters and concurrent systems, then compare
   generated programs on every backend. Include host denial and failure tests,
   contention, cancellation, deadlines and bounded resource exhaustion.
6. Keep the [release graph](roadmap/README.md) open for the other goals.
   These include content-addressed identity and semantic equivalence, editable
   views, holes and interactive proofs, history and exchange, reproducible
   builds, audited bootstrap, native distribution, library portability and
   complete applications. Historical records require fresh executable evidence.

This list reconciles the available design examples and roadmap with the current
checkout. Historical proposals for a larger language, old backend counts and
proof receipts from earlier compilers are separate from these results.
