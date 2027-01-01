# Retrying an effect in a separate database

Run from the Wavelet checkout with Node 26 and a rebuilt compiler.

```sh
bash tests/resources/outbox/check.sh "$WVL"
bash tests/resources/restart/proof.sh "$WVL"
```

## Admitting work

The sender starts with two funded accounts and no jobs. The
[admission policy](../../../stdlib/resources/outbox_admission.rs.wvl)
requires a current sender generation, a positive amount covered by the
stream's balance and the next ID after its durable head. The caller
keeps the same stream, ID and amount on retry. Under one SQLite write
lock the sender debits the account, advances its head and appends the
job. An ignored insert rolls back both account changes. A retry of a
live job, even after acknowledgement or exhaustion of funds, reports
`existing` without writing. A different amount or a gap is refused.
Cleanup never decreases the head or restores the balance.

[Admission laws](admission.lawspec) exercise the two policy functions
on JS and in Chrome, including the last representable signed ID.

## Delivering work

The [policy](../../../stdlib/resources/outbox.rs.wvl) assumes an immutable
operation with a positive stream, sequence number and amount. Only that
stream owns the sequence. The receiver looks up the pair of stream and
sequence under its own write lock. A missing record above the cutoff
allows one effect. A repeat returns the committed receipt only when the
amount matches. A sender generation can change without changing the key.

The sender and destination have separate SQLite files and processes.
[DeliverySession](session.rs.wvl) makes the decisions in Wavelet.
The [adapter](store.mjs) exposes fixed statements for the test. A linear
writer in the session must be consumed on every normal exit. Negative
builds try dropping it and using it twice. This is a local discipline.
Trusted host code can bypass the wrapper or manufacture a Boolean.

## Failure tests

The [harness](run.mjs) routes messages, checks both databases independently
and kills only its own children at explicit barriers. No timing guess
chooses whether a transaction committed.

| Interruption | Required observation |
| --- | --- |
| After the debit, before appending the job | Both changes stay invisible |
| After appending, before commit | Restore the balance, head and jobs |
| After admission commit, before a reply | One debit and one retryable job |
| After effect insertion, before the receipt | Roll back the effect |
| After both inserts, before commit | Roll back both rows |
| After remote commit, before a reply | Recover the prior receipt |
| While acknowledging locally | The job stays pending |
| Sender dies after delivery | A replacement retries the same key |
| After local prefix deletion | Resend the durable cutoff |
| During destination cleanup | Roll back the cutoff and deletion |
| After destination cleanup | Older cutoffs and late deliveries are inert |

At both precommit stops a second sender sees no pending job, and exact
and conflicting admissions report a busy writer. After commit the same
conflict is refused. Two senders race to admit the next ID, and two
receivers race to apply it. A stale sender, a reused key with
a changed amount, an unknown stream and mismatched replies are refused.
The effect log deliberately permits duplicates. The test compares every
row with its expected stream, sequence and amount.

## Collecting receipts

First the current sender checks that every job through a proposed cutoff
has an acknowledgement. It atomically stores the new cutoff and deletes
those jobs. A trusted route forwards the sender's committed cutoff for
that stream. The destination verifies that the interval has one receipt
per sequence before advancing its own cutoff and deleting those receipts
together. Rows beyond a gap stay live. A retry after collection is
refused even though the old receipt is gone.

## Restart and independent checks

After collection, the harness closes every worker and both database
connections. A new sender generation reopens the store. It rejects old
requests, changed amounts and late acknowledgements through the cutoff.
An acknowledged job on another stream still reports `existing`. Two new
writers propose different amounts for the same next ID. Either may win.
The harness checks the winner against the stored job, the debit and
the destination effect before collecting the new prefix.

The [negative controls](admission.sh) run against temporary copies.
The laws catch skipped IDs, missing funds checks and ignored cutoffs.
Separate process runs leave the policy intact and break the sender
instead. The test must identify a missing debit, a missing append and
a collected retry falsely reported as live.

## Scope

The delivery proof checks six scalar claims against the generated web functions
and rejects three changed policies. It assumes an exact key lookup,
positive payloads and atomic effect and receipt writes. The original
receipt proof covers the shared prefix check. The proofs do not cover the
new admission policy, SQLite, IPC or process scheduling.

The caller must not issue the same business request under a different
key. This fixture trusts the route to send only committed immutable jobs
and to authenticate receipts and cutoffs. It demonstrates
process crashes on one host. A destination unable to commit a receipt
with its effect needs a different protocol. Permanent failures or a
missing acknowledgement can prevent cleanup indefinitely.
