# Chargeback lifecycle decision (NB-GO-035)

Date: 2027-01-01
Status: Design decision — financial ledger implementation blocked pending provider event contract.

## Context

Nawasena currently models payment states as pending, paid, cancelled, expired, failed, refunded, and partially_refunded. Migration 0005 records refund totals and idempotent refund events. Midtrans separately documents transaction states `partial_chargeback` and `chargeback`, with partial chargeback able to progress to chargeback.

The current reconciliation mapper deliberately rejects unsupported states before any D1 writes. This fail-closed boundary must remain in place.

## Provider evidence and limitation

The official Midtrans Transaction Status Cycle documents the two chargeback statuses and their lifecycle. The official Get Status response reference documents refund-specific details (`refund_amount` and a `refunds[]` array with one object per refund attempt). The reviewed documentation does not specify a corresponding chargeback amount, stable chargeback event identifier, chargeback event-history array, reversal semantics, or a complete chargeback payload contract.

References:
- https://docs.midtrans.com/docs/transaction-status-cycle
- https://docs.midtrans.com/docs/get-status-api-requests
- https://docs.midtrans.com/docs/https-notification-webhooks

## Decision

1. Do not map `partial_chargeback` or `chargeback` to `refunded`, `partially_refunded`, `paid`, or a generic pending state.
2. Do not insert chargeback values into `payment_refund_events`; refund and chargeback are distinct financial events.
3. Do not invent chargeback amounts or idempotency keys from order ID, transaction ID, timestamps, or a hash of an entire mutable provider response. Those would not establish provider event identity.
4. Continue rejecting chargeback statuses before the payment/refund D1 batch. Preserve existing payment, booking, refund amount, and refund timestamps.
5. Keep booking cancellation blocked while paid/partially-refunded funds remain unresolved. Chargeback handling must not silently release inventory or imply that funds were refunded.
6. Treat the current result as a reconciliation exception requiring manual provider-dashboard review; do not acknowledge it as successfully reconciled.
7. Do not add a chargeback ledger table until Midtrans supplies a documented or account-confirmed contract for stable event identity, amount/currency, event ordering, partial-to-full progression, reversals/disputes, and authoritative retrieval.

## Required contract before ledger implementation

Obtain an official Midtrans specification or written account-specific confirmation covering:
- Stable unique identifier for each chargeback event.
- Chargeback amount and currency, including partial chargeback amounts.
- Whether Get Status returns cumulative chargeback totals and/or event history.
- How a partial chargeback transitions to full chargeback and whether multiple partial events are possible.
- Reversal, representment, win/loss, and reinstatement semantics and their authoritative statuses.
- Notification retry and authoritative lookup behavior for each lifecycle transition.

## Future implementation acceptance criteria

- A separate `payment_chargeback_events` ledger; never reuse the refund ledger.
- Unique provider event identity scoped to payment.
- Integer minor-unit amount validation and cumulative gross-amount caps.
- Atomic event insertion and payment/booking projection, with duplicate and out-of-order delivery tests.
- Explicit states for open, partial, full, reversed/won/lost only as supported by the confirmed provider contract.
- Booking and admin reporting semantics tested against ephemeral D1.
- Production reconciliation must use the same functions exercised by integration tests.
- Exact-SHA GitHub Actions must pass; no live payment/refund/chargeback action or production D1 in validation.

## Safety boundary

No migration, runtime behavior change, production D1 access, live Midtrans request, Wrangler preview/deployment, release, PR, merge, or main-branch change is part of this design decision.
