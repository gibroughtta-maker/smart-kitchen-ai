# CLAUDE.md — smart-kitchen-ai

## Standing decisions

- **Navigation (2026-11-26):** mobile bottom bar = **Shop / Prep / Items** only. Every other entry
  (Overview, AI Chef, Store Ops, Upgrade, privacy, logout) is in the sidebar, which on mobile opens
  as a drawer from the header hamburger (`DesktopSidebar` `mobileOpen`/`onCloseMobile`); on desktop
  the sidebar is always visible. `/`, login and unknown routes land on `/shopping-list`. Store join works on any page via `?join=true`
  (`components/JoinStoreFlow.tsx`).
- **All stores shown (2026-11-27, reverses the 2026-11-26 Cloud Cafe-only filter):** every store the
  user owns or has joined is listed. Exactly one store -> auto-selected (`lib/BusinessContext.tsx`);
  more than one -> pick in the store switcher, and Managers also get "Master View" (all locations).
  Pages that need a store show `NoStoreSelected` until one is picked.
- **Done tracking (2026-11-26):** ticking a prep task marks it done (`completed`, `completed_at`,
  `completed_by`) — it is never deleted; only the trash button deletes. Done tasks show in a "Done"
  section for 14 days (`DONE_HISTORY_DAYS`). Shopping "purchased" records `purchased_at` +
  `purchased_by` (DB trigger, migration `016_done_tracking.sql`). Both lists are grouped by local
  day (`utils/dateGroups.ts`): open items by date added, done items by date done; names come from
  the `get_business_member_names` RPC (falls back to "You"/"Staff" if migration 016 isn't applied).
- **Names required (2026-11-26):** sign-up requires a non-blank name (`user_metadata.full_name`,
  trimmed); signed-in users without one get `components/NamePrompt.tsx` until they set it. Shopping
  rows show "Added by" (pending), "✓ name" (purchased), "✕ name" (cancelled).
- **Collapsed history + paging (2026-11-26):** prep "Done" section and shopping Purchased/Cancelled
  day groups start collapsed (tap to open). Shopping list pages at 20 (`ITEMS_PER_PAGE`) with
  Prev/Next; page resets on tab/search change and steps back if the last page empties.
- The Telegram bot (`mcp/kitchen-tools`) is not in use — don't change it for UI work.
- **Telegram hidden (2026-11-27):** no Telegram/"Brain" UI anywhere — Store Ops has no Brain tab,
  Master/Staff dashboards don't render `features/brain` components. The code stays in `features/brain`.
- **AI provider = NVIDIA NIM (2026-11-27):** all AI goes through `api/ai.ts` (OpenAI-compatible
  chat completions at `integrate.api.nvidia.com`), env `NVIDIA_API_KEY` + optional `NVIDIA_MODEL`
  (vision, used only when a request has images) + optional `NVIDIA_TEXT_MODEL` (default
  `DEFAULT_NIM_TEXT_MODEL`, lightning: ~12s vs ~45s for long answers). Client keeps
  Gemini-style payloads (`services/geminiService.ts`); `api/ai.ts` converts them. JSON output is
  requested via the prompt (schema appended) and fences/`<think>` are stripped. Local dev: the
  `local-ai-api` plugin in `vite.config.ts` serves `/api/ai` using `.env.local`.
  Models open to this account's key (checked via `GET /v1/models`, 2026-11-27): default
  `nvidia/nemotron-3.5-super-vl-120b-a12b` works for text + menu photos (~9s); `google/gemma-3-*`
  return 404 and Llama 4 isn't listed — check `/v1/models` before changing `NVIDIA_MODEL`.
- **Auth email:** Supabase requires email confirmation (`mailer_autoconfirm: false`). For real
  staff sign-ups, Supabase needs custom SMTP (Resend), set in the Supabase dashboard, not in code.
- Shopping List still reads `inventory_items` (search, supplier, auto-generate) even though the
  Inventory page is hidden — don't drop that dependency.

## Gotchas

- Deployment: web on Vercel (`smart-kitchen-ai.vercel.app`, under the `sheldon010507` account),
  data on Supabase project `beznauuvisiffmfbwoyw` (same account). Free-tier Supabase auto-pauses
  when idle — if the site can't reach the DB, check the project isn't paused first.
- Not on Railway.
- Known prod DB mismatches (2026-11-26, not fixed): `menu_items.sort_order` does not exist
  (`useDashboardData`/`menuService` read and insert fail → menus empty, menu adds fail). Fix: run
  `ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0;`
- Mobile QA: the Chrome window can't be resized below desktop width here; render the app in a
  390×844 same-origin iframe instead (session is shared).
