# Build status

## Implemented and verified locally

- Unchanged six-file challenge archive retained. Read all 40 intents and seeded 120 restaurants and 3,000 dishes with original IDs. Verified Alembic migration and importer against a fresh SQLite database.
- FastAPI and official MCP SDK endpoint, eight typed tools, bearer-token issuance with the exact evaluation contract, account/profile management, owner-scoped commerce, calculated ETA, and order simulation.
- Atomic checkout and replay/expiry protection; live cart; deterministic SSE planner and configurable native tool-calling model adapter. Next.js production shell, shared Vite Make preview, and Render/Vercel configuration.
- 25 passing Pytest cases, including full checkout via the MCP SDK and two concurrent placement attempts. TypeScript and both frontend builds passed. Browser preview rendered the hero and prompt interactions, opened the sign-in dialog, and showed no horizontal overflow in the mobile-width check.
- All 40 intents executed. 34 met their checks; six are recorded in `evaluation/results.json`. No observed diet, allergen, budget, or unauthorized placement violations. The separate injection control passed. No provider cost was incurred.

## Not verified / external dependencies

- Hosted PostgreSQL, native tool calls against a live provider, deployed Render/Vercel endpoints, and interactive Claude Desktop, Cursor, and MCP Inspector connections.
- Public repository creation and permission to publicly redistribute the challenge archive.

## Next action

Set a Supabase or Neon `DATABASE_URL`, run `alembic upgrade head && python -m twiggy.seed`, then deploy the Render service and point the Vercel build at its HTTPS origin. Connect Inspector using a freshly minted evaluation token and complete a real browser checkout against that backend. Configure a server-only model key and run `python -m twiggy.evaluate --provider` separately.
