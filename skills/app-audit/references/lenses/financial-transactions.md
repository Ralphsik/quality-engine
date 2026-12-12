# Lens: Financial Integrity, Payments & Transactions

- **Server-Side Authority**: Verify prices, taxes, discounts, promo codes, shipping fees, and totals are recomputed server-side inside atomic transactions (`runTransaction` / DB transactions) — never trusted from client payloads.
- **Idempotency & Webhooks**: Check payment gateways (live vs sandbox keys, webhook signature/HMAC, idempotency keys, double-credit/double-decrement protection).
- **Currency & Rounding**: Verify dynamic exchange-rate resolution (no hardcoded rates), consistent rounding parity between client/POS/server, and explicit handling when rates are unavailable.
- **Stock & Offline Queue**: Check inventory decrement atomicity, out-of-stock guards, refund/cancellation rollbacks, and offline POS queue replay safety.
