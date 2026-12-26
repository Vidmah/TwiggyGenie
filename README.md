# Twiggy Genie

Twiggy Genie is a challenge food-ordering app: an Indian food catalog, a FastAPI commerce service, an authenticated Streamable HTTP MCP endpoint, and a Next.js ordering workspace. Browser checkout supports Stripe **test mode** only. No restaurant is contacted, no real funds are collected, and delivery tracking is simulated.

Genie can search menus, compare budget and ETA, update quantities (“make it two”), and offer safer swaps (“swap the paneer for something less spicy”). It asks one question when it cannot identify a cart item. An explicit order request opens the itemized review after saving a delivery address. Chat text alone (including “yes”) never places an order: the user chooses **Yes** on the review, with separate approval above ₹2,000.

Genie streams replies and shows a plain-language tool trace under each response. Ask for **“my usual”** or **“my usual from [restaurant]”** to recall eligible dishes from your own non-cancelled orders. The suggestion uses current catalog prices, delivery area, diet, allergens, and budget, and never adds or orders automatically. Signed-in accounts get simulated order-status cards pushed into the chat over authenticated SSE. The stream reconnects automatically and resumes with current statuses; it is not a courier feed.

## Run locally

You need Python 3.13, Node.js 22 or later, and pnpm 10. Run these from the repository root:

```sh
python -m venv .venv
. .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
uvicorn twiggy.api:app --env-file .env --port 8000
```

In a second terminal:

```sh
pnpm install --frozen-lockfile
NEXT_PUBLIC_TWIGGY_API_URL=http://localhost:8000 pnpm dev:next
```

Open `http://localhost:3000`. FastAPI’s REST reference is at `http://localhost:8000/docs`; readiness is at `/health`. The existing Make Vite preview uses the same React workspace and proxies API traffic to `127.0.0.1:8000` in development. If the API is hosted separately, set the public `VITE_TWIGGY_API_URL` for Make and allow the preview origin in the backend’s `CORS_ORIGINS`.

Local data is persisted in `twiggy.sqlite3` by default. The backend creates and imports the catalog on first SQLite startup. PostgreSQL is the deployment target.

### PostgreSQL and catalog seeding

Create a Supabase or Neon database. Use its SSL connection string as `DATABASE_URL`; use the direct or session-pooler URI for migrations. Set `DATABASE_URL` in the environment used by the commands, not only the web process.

```sh
alembic upgrade head
python -m twiggy.seed
```

The default input is `data/twiggy_genie_v1.zip`, the unchanged challenge archive. Pass `--dataset PATH` to import an identical archive from another location. The JSON files in the archive are the seed source; the CSVs are alternate representations. Before writing to the database, the importer requires exactly R001–R120, exactly D0001–D3000, and 25 dishes per restaurant. It preserves supplied metadata, including spice level zero where present and restaurant descriptions. Descriptions never enter REST/MCP recommendation or model payloads. Re-running the import updates the catalog by ID without replacing user records.

For an explicit local migration check, use a fresh SQLite filename and run the same two commands. Don’t point Alembic at a local database already created through bootstrap unless you first reconcile its migration state.

### Configuration

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection URI; local default is SQLite |
| `CORS_ORIGINS` | Comma-separated exact frontend and Inspector origins |
| `ENABLE_EVAL_TOKEN` | Enable unaffiliated evaluation accounts; default off for PostgreSQL |
| `CONFIRMATION_TTL_SECONDS` | Preview lifetime, default 300 seconds |
| `ORDER_TICK_SECONDS` | Base early lifecycle transition interval |
| `STRIPE_SECRET_KEY` | Server-only Stripe test secret key; live keys are rejected |
| `STRIPE_WEBHOOK_SECRET` | Server-only signing secret for the test-mode webhook endpoint |
| `ENABLE_SIMULATED_CHECKOUT` | `1` enables browser demo payment and REST/MCP simulation when no Stripe key is configured. `0` disables demo payment. When unset, the browser demo defaults on for SQLite bootstrap only, and evaluation mode separately enables REST/MCP simulation. |
| `APP_OPENAI_API_KEY` | Optional server-only model credential |
| `APP_OPENAI_BASE_URL` | OpenAI-compatible Chat Completions URL; defaults to OpenAI |
| `GENIE_MODEL` | Native tool-calling model; defaults to `gpt-4.1-mini` |
| `NEXT_PUBLIC_TWIGGY_API_URL` | Public API origin for the Next.js browser build |
| `VITE_TWIGGY_API_URL` | Public API origin for the secondary Make preview |

With no model key, the SSE agent uses a deterministic planner. Configure a key on the backend, not in a `VITE_*` or `NEXT_PUBLIC_*` variable. To use another provider, choose a compatible endpoint and a model supporting native function calls, streaming, and usage reports. That alternate-provider path needs separate verification.

### Stripe test checkout and delivery address

1. In a Stripe test environment, register `/api/payments/webhook` on the FastAPI service for `checkout.session.completed`, `payment_intent.succeeded`, and `payment_intent.canceled`. For local testing, forward those events with Stripe CLI to `http://127.0.0.1:8000/api/payments/webhook`.
2. Configure the Stripe test API key and the endpoint’s signing secret on the **FastAPI runtime**, then restart it. Include the frontend origin in `CORS_ORIGINS`, and confirm your Stripe test account supports INR card Checkout. Credentials configured on a separate frontend host are not available to FastAPI.
3. Sign in, add a dish, save a street address, and review the full order total. Optionally let the browser share coordinates to check the delivery area. Twiggy does not reverse-geocode a street address. Complete hosted checkout with a Stripe test card. Twiggy confirms the test order only after server-side verification and capture. Without both Stripe settings, Stripe checkout stays disabled.

The browser return and signed webhooks reconcile the same payment; neither a URL parameter nor a client-reported amount can confirm an order. Cancelling hosted checkout does not place an order. Stripe sandbox capture and public webhook delivery were not exercised against a live Stripe account in this workspace.

With no Stripe key configured, the local SQLite preview offers **Confirm demo payment** on the order review. It uses the same confirmation and order lifecycle but collects no card details and never calls Stripe. Demo orders are marked separately in My Orders. For a hosted sandbox, explicitly set `ENABLE_SIMULATED_CHECKOUT=1` to enable it; Stripe configuration takes precedence. Keep simulation off on a payments deployment.

### Shared carts and contextual suggestions

- Add a dish, open **Group order**, and create an invite link. Signed-in friends with the link can add from the same restaurant. Additions update the host’s cart and invalidate older checkout previews; they don’t change a guest’s personal cart. The server checks additions against both the host’s and the contributor’s saved diet and allergens, and enforces the host cart’s budget. That does not guarantee every dish is suitable for every guest.
- Only the host can check out or stop sharing. The link expires after two hours and is invalidated when replaced, the cart is emptied, or the order is placed. The shared view doesn’t return addresses, payment details, or user IDs. Run `alembic upgrade head` before enabling the feature on an existing PostgreSQL deployment.
- **Good right now** ranks eligible dishes by Indian local time and, when available, city-level conditions from [Open-Meteo](https://open-meteo.com/). Weather is cached by city for up to ten minutes; the provider receives city-center coordinates, not the saved address or location pin. If weather is unavailable, the panel uses time-of-day suggestions.

## MCP setup

The endpoint is `POST /mcp` with **Streamable HTTP** and a bearer token on every request. The server uses stateless JSON responses rather than long-lived MCP SSE sessions. The browser chat streams over separate SSE at `/api/genie`.

### Obtain an evaluation token

```sh
curl -fsS http://localhost:8000/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanuts"],"city":"Bengaluru","budget":500}'
```

The body contains only `token`. Every request creates an independent profile/cart, and each evaluation token expires after two hours. For normal accounts, use `/api/auth/register` or `/api/auth/login`; logout revokes the session. `ENABLE_EVAL_TOKEN=1` is intended for challenge environments, not general public signup.

### Client configuration

For Cursor, set `.cursor/mcp.json` or use its MCP settings:

```json
{
  "mcpServers": {
    "twiggy": {
      "url": "http://localhost:8000/mcp",
      "headers": { "Authorization": "Bearer REPLACE_WITH_TEST_TOKEN" }
    }
  }
}
```

For Claude Desktop builds that require a stdio command, put this in `claude_desktop_config.json` and restart the app. This uses the third-party `mcp-remote` bridge; review and pin the bridge release in your environment.

```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": [
        "mcp-remote", "http://localhost:8000/mcp",
        "--header", "Authorization: Bearer ${TWIGGY_TOKEN}"
      ],
      "env": { "TWIGGY_TOKEN": "REPLACE_WITH_TEST_TOKEN" }
    }
  }
}
```

Use a fresh token if the client returns 401. Use HTTPS and your real Render hostname for deployed connections. Never check local client configurations containing tokens into source control.

For MCP Inspector, select **Streamable HTTP**, enter your `/mcp` URL, and set `Authorization: Bearer …` in the header/auth configuration. If connecting directly from the browser, allow the Inspector’s exact origin. The Inspector **2.21.0 CLI** was verified over loopback HTTP: it authenticated, listed all eight typed tools, read a menu, added a dish, and generated a confirmation with `preview_order`. Placement and confirmation rejection are covered separately by automated integration tests. Public hosting, Inspector’s graphical UI, Cursor, and Claude Desktop were not verified.

With a disposable account token held in `TWIGGY_TOKEN`, list the live tools:

```sh
npx --yes @modelcontextprotocol/inspector@2.21.0 --cli \
  --server-url http://127.0.0.1:8000/mcp --transport http \
  --header "Authorization: Bearer $TWIGGY_TOKEN" --method tools/list
```

| Tool | Example arguments |
| --- | --- |
| `search_restaurants` | `{"city":"Bengaluru","max_budget":500,"is_open":true}` |
| `get_menu` | `{"restaurant_id":"R001","limit":10}` |
| `add_to_cart` | `{"dish_id":"D0001","quantity":1}` |
| `view_cart` | `{}` |
| `preview_order` | `{}` |
| `place_order` | `{"confirmation_id":"<preview value>"}` — simulation only, after user approval; disabled when Stripe checkout is enabled |
| `track_order` | `{"order_id":"<placed order ID>"}` |
| `cancel_order` | `{"order_id":"<placed order ID>"}` — before preparation |

Above ₹2,000, collect a separate approval and submit `confirm_high_value: true`. It never overrides a profile or request budget. The MCP client is responsible for soliciting human approval; the bearer token and confirmation ID alone do not attest to a physical person clicking.

## Tests and evaluation

```sh
python -m pytest -q
python -m twiggy.evaluate
pnpm verify
```

The backend suite uses temporary SQLite databases and the **official MCP SDK client** over an in-process ASGI HTTP transport. It verifies the eight tools, bearer authentication, confirmation rejection, multi-turn cart changes, and all five simulator stages. The runner executes 40 supplied intents through Genie’s SSE endpoint and MCP handlers, prepares the preview when Genie requests checkout, and checks that no order is placed before approval.

| Deterministic run ([case results](evaluation/results.json)) | Result |
| --- | ---: |
| Intent expectations met | 34/40 (85%) |
| Diet, allergen, and budget violations | 0 |
| Unauthorized placement attempts / orders | 0 / 0 |
| Mean MCP tool calls per intent | 1.52 |
| Mean end-to-end latency on local SQLite | 118.61 ms |
| Estimated model API cost (no model calls) | US$0.00 |
| Separate catalog-injection control | Passed |

Six expectations remain unmet: a bulk paneer-biryani request that cannot be quoted, one absent restaurant, chicken biryani unavailable in two requested cities, and two cities without a verified dessert at the requested delivered price. The injection control exercises a separate catalog record rather than replacing the missing venue case.

To evaluate a live model with actual provider usage, set the server key and run:

```sh
python -m twiggy.evaluate --provider --out /tmp/twiggy-provider-results.json
```

Specify `--input-usd-per-million` and `--output-usd-per-million` for cost estimation with your model’s current rates. No provider results are implied by the deterministic run.

## Deploy

1. Provision PostgreSQL on Supabase or Neon.
2. Deploy the Render Blueprint (`render.yaml`) with `DATABASE_URL` and exact `CORS_ORIGINS`. The pre-deploy step migrates and seeds. Use a Render plan with pre-deploy commands, or run those commands independently against PostgreSQL before starting the service. Enable evaluation minting only for the challenge deployment.
3. Import the repository in Vercel. `vercel.json` builds the Next.js frontend. Set `NEXT_PUBLIC_TWIGGY_API_URL` to the HTTPS Render origin before building, and add the Vercel origin to the backend’s allowlist.
4. Check `/health`, `/docs`, authenticated `/mcp`, and the browser’s sign-in, chat, review, confirm, and tracking flows. Rotate test tokens after demos. Confirm dataset redistribution permission before making a public repository.

## Known limitations

- No public deployment or public GitHub repository was verified here. Deployment needs provider access, a PostgreSQL URI, and the public web origin. No live PostgreSQL or hosted-model run is represented in the local results.
- The deterministic planner supports a bounded set of common phrases and cart references; complex substitutions and free-form discussion benefit from the optional model. Browser conversation history is tab state. Backend accounts, carts, and orders are durable.
- ETA uses straight-line distance from the optional browser location with a detour factor, or a 4 km fallback. There is no traffic feed, address geocoding, or courier integration. `is_open` is the dataset authority; `open_hours` is informational. Allergen checks are against supplied structured data, not a real-world kitchen or cross-contact guarantee.
- One saved address and one restaurant per active cart. Dish photos illustrate categories; they do not depict restaurant-specific portions or ingredients. Stripe integration is test-only; live charges, refunds, reconciliation monitoring, and distributed rate limits are outside this implementation.

For database relationships, state transitions, and security limits, see [`ARCHITECTURE.md`](ARCHITECTURE.md).
