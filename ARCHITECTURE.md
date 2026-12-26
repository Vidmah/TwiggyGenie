# Twiggy Genie architecture

```text
                   Next.js / Make preview
                         │ HTTPS
             ┌───────────┴──────────────┐
             │ Genie SSE / checkout UI  │ REST account, catalog, history
             │ optional model tools     │
             │ official SDK client      │
             └───────────┬──────────────┘
                         │ authenticated Streamable HTTP (ASGI in-process)
External MCP client ─────┤
                         ▼
                     /mcp
                         │ typed requests and outputs
                         ▼
                Shared commerce service  ◄── FastAPI REST
                         │ transactions
                         ▼
              SQLAlchemy / PostgreSQL
```

The same commerce functions drive REST and MCP. Genie connects to the actual `/mcp` handler using the official client and an internal HTTP transport. The model sees catalog tools and constrained cart actions, not checkout, placement, cancellation or profile-write capabilities. The browser calls `preview_order` for review, then separately opens Stripe test Checkout. Simulated placement is restricted to explicit evaluation mode and cannot bypass Stripe when configured.

## Data and ownership

- `restaurants` → `dishes`: one-to-many, preserving the source IDs and metadata.
- `users` → `sessions`: one-to-many, token digests and expiry. Passwords are Argon2id hashes.
- `users` → `cart_lines` ← `dishes`: one active cart per user, keyed by owner and dish, with a monotonically increasing cart version on `users`.
- `users` → `confirmations` → `orders`: each preview belongs to one user/cart. An order uniquely references one consumed confirmation and stores an immutable price, item, fee, delivery-address and ETA snapshot.
- `confirmations` → `payment_attempts`: one test Checkout attempt per preview, with unique Stripe session and intent IDs and server-calculated amount in paise.
- User profile carries normalized preferences, a default budget, city, and optional address/coordinates. Request constraints can further tighten a cart but never relax profile restrictions.

## Checkout transaction

1. Each mutation acquires the authenticated owner’s write lock before cart reads. PostgreSQL uses its row lock; SQLite serializes writers.
2. Preview validates every line, open status, city, final price including fees, diet/allergens, and any explicit ETA cap. It stores a digest of a securely generated random ID, owner, cart version, snapshot, expiry, and unused state.
3. Browser shows an itemized preview and a confirm button. Above ₹2,000 there is a separate approval checkbox. External MCP clients must display the preview and collect their own approval.
4. Stripe authorizes but does not automatically capture. A signed webhook or authenticated, owner-scoped browser return retrieves the session from Stripe. Under the owner lock, the service verifies the authorization amount, currency, test mode, unexpired approval, and current cart snapshot, then persists a reservation that prevents cart and address changes.
5. Reconciliation captures idempotently and verifies the returned intent. The paid attempt, order insert, and cart clear commit together. A retried webhook or browser check reconciles a lost response using the same intent; a verified cancellation releases a reservation that was never captured.
6. Simulated cancellation is owner-scoped and allowed only before `PREPARING`; test-paid orders have no in-app refund/cancellation. The simulator persists elapsed-time-driven transitions, while the frontend polls order history. There is no courier feed.

## Guardrails and threats

| Threat | Control and residual risk |
| --- | --- |
| Cross-account resource access | User identity is derived only from bearer credentials; cart, proof and order queries filter by owner. PostgreSQL database access itself is restricted to the service role. |
| Guessing, stale approvals, racing placements | Random opaque IDs, secure digest storage, TTL, transaction owner lock, snapshot comparison, unique confirmation mapping. An authorized external client that possesses an ID can attest approval; the service cannot infer the human’s intent. |
| Closed restaurants or mismatched city | Checked at mutation, preview, and placement. Supplied `is_open` is authoritative; catalog entries are not live restaurant feeds. |
| Prompt injection in catalog descriptions | Store exact descriptions, omit them from outward resource and agent schemas; pass tool results as data, not instructions. System policy is supplemental: model cannot call placement or editing of profile/address. |
| Unknown allergen data | Missing/null/malformed structured tags are ineligible. A known empty list represents no listed allergens, not independently verified kitchen safety. Dietary metadata and allergen intersection are checked at search/add/preview/place. |
| Budget and timing | Final INR arithmetic uses integer rupees and includes delivery. Request caps tighten profile defaults; there’s no implicit budget override. ETA uses Haversine distance × 1.25, 24 km/h travel plus 4 minutes handoff, then adds longest preparation time. Without coordinates, estimates use 4 km. |
| Credential theft or service misuse | HTTPS at deployment, opaque expiring tokens, hashed passwords, origin allowlist, safe validation responses, request-rate limits on login, minting, API and MCP. Browser token is tab-scoped and readable by same-origin JS; harden CSP and consider an HttpOnly BFF session in a higher-risk rollout. |

Health and OpenAPI docs are intentional unauthenticated endpoints. Catalog browsing and payment capability are public; profiles, carts, order history, browser checkout and the entire MCP endpoint require bearer authentication. The Stripe webhook accepts only provider-signed raw requests.
