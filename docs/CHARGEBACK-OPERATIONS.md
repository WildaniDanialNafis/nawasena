# Chargeback operational runbook

Status: Prepared from public Midtrans documentation. Confirm the actual case deadline and required channel in the merchant dashboard/support communication; do not assume the general guidance is the case-specific deadline.

## Scope

Midtrans documents chargeback as a cardholder dispute on card transactions. It is not a merchant-initiated refund. A transaction may move from `settlement` to `partial_chargeback`, then to `chargeback`. The status reference says chargeback is applicable to card payments.

Sources:
- https://docs.midtrans.com/docs/what-is-chargeback
- https://docs.midtrans.com/reference/transaction-status
- https://docs.midtrans.com/reference/get-transaction-status

## When a chargeback is reported

1. Verify the transaction in the Midtrans Merchant Administration Portal (MAP) using the exact Order ID / Transaction ID. Do not trust an email or customer-supplied screenshot as the sole source.
2. Record the case reference, current provider status, transaction amount/currency, notification history, date received, response deadline, and the channel through which evidence must be submitted. Keep this case record in the approved operational system; do not paste credentials or full card data into Nawasena logs.
3. Treat the reservation/payment as financially disputed and escalate to the authorized finance/merchant operator. Do not label it as refunded, do not issue an automatic refund, and do not cancel the booking or release room inventory automatically.
4. Open the transaction's chargeback/dispute details in MAP and follow the case-specific instructions. Ask Midtrans support for written confirmation if the amount, case identifier, deadline, evidence channel, or current state is unclear.
5. Preserve relevant records without alteration: booking confirmation, invoice, booking dates/room details, customer identity/contact details available to the merchant, customer correspondence, proof that the service was delivered or made available, and relevant cancellation/house rules accepted by the customer.
6. Submit only evidence relevant to the dispute reason, through the channel specified by Midtrans/acquiring bank, before the case-specific deadline. Midtrans general guidance says evidence is usually requested within 7 calendar days; the actual case deadline takes precedence.
7. Record submission timestamp, submitted document names/hashes, operator, and acknowledgement/reference. Keep sensitive documents in the approved restricted-access system, not source control or public logs.
8. Monitor the provider dashboard and notifications for authoritative outcome. Do not infer a win/loss/reversal from elapsed time or an unverified notification.
9. Reconcile Nawasena only after a documented provider contract and business policy define how the outcome maps to booking/payment state. Until then, keep automated reconciliation fail-closed and handle the case manually.

## Evidence preparation checklist

- [ ] Midtrans case/dispute reference and exact response deadline confirmed.
- [ ] Order ID and Midtrans Transaction ID cross-checked.
- [ ] Original invoice / payment proof.
- [ ] Booking confirmation and service details.
- [ ] Proof of service delivery or availability, where applicable.
- [ ] Customer details relevant to the transaction.
- [ ] Relevant customer communications.
- [ ] Accepted cancellation/refund terms, if relevant.
- [ ] Evidence files reviewed for unnecessary personal/payment data.
- [ ] Submission channel and receipt/acknowledgement recorded.
- [ ] Final provider outcome recorded from an authoritative source.

## Nawasena safety rules

- Do not reuse `payment_refund_events` for chargebacks.
- Do not infer a chargeback event ID from `refund_chargeback_id` or `refund_chargeback_uuid` appearing in a refund object. Midtrans documents those fields in the refund details context; they are not evidence of a chargeback event contract.
- Do not derive chargeback amount from gross amount or from a status string.
- Do not mark a chargeback as paid, refunded, partially refunded, won, lost, or reversed without provider-authoritative semantics and an approved business rule.
- Do not automatically cancel reservations or release booking claims.
- Keep `chargeback` and `partial_chargeback` rejected by automated payment reconciliation until a separate chargeback event/status contract is confirmed.
- Any future database ledger must be separate, idempotent, gross-capped, atomic, and covered by ephemeral-D1 integration tests of production reconciliation code.

## Notification delivery note

Midtrans documents notification retries by response code; 2xx is treated as successful receipt, 500 is retried once, and 503 is retried four times in the HTTP notification guide. The general retry schedule is documented separately and may be updated by Midtrans. Do not return 2xx for a chargeback notification unless the system has durably recorded/handled the event or explicitly routed it to a durable manual-review queue. Do not intentionally use status codes as a substitute for case management.

Source: https://docs.midtrans.com/docs/https-notification-webhooks

## Unresolved items

- Merchant-account-specific chargeback case fields and event identifiers.
- How and where this merchant receives chargeback case documents and deadlines.
- Authoritative partial/full/reversal/win/loss data contract.
- Approved Nawasena booking and accounting treatment for each final outcome.
- Durable operational case-management destination and retention/access policy.
