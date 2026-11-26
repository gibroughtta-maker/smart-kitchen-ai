# CLAUDE.md — smart-kitchen-ai

## Standing decisions

- **Navigation (2026-11-26):** mobile bottom bar = **Shop / Prep / Items** only. Every other entry
  (Overview, AI Chef, Store Ops, Upgrade, privacy, logout) is in the sidebar, which on mobile opens
  as a drawer from the header hamburger (`DesktopSidebar` `mobileOpen`/`onCloseMobile`); on desktop
  the sidebar is always visible. `/`, login and unknown routes land on `/shopping-list`. Store join works on any page via `?join=true`
  (`components/JoinStoreFlow.tsx`).
- **Single store (2026-11-26):** only the **Cloud Cafe** store is shown. `isFocusStore()` in
  `lib/BusinessContext.tsx` filters by normalized name (contains `cloudcafe`); when exactly one store
  remains it is auto-selected and Master View is removed from the store switcher.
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
- Shopping List still reads `inventory_items` (search, supplier, auto-generate) even though the
  Inventory page is hidden — don't drop that dependency.

## Gotchas

- Deployment: web on Vercel (`smart-kitchen-ai.vercel.app`, under the `sheldon010507` account),
  data on Supabase project `beznauuvisiffmfbwoyw` (same account). Free-tier Supabase auto-pauses
  when idle — if the site can't reach the DB, check the project isn't paused first.
- Not on Railway.
- Known prod DB mismatches (2026-11-26, not fixed): `menu_items.sort_order` does not exist
  (`useDashboardData` menu load fails → Overview/Ops menu empty); `useManagerBusinessAutoRecovery`
  uses `.maybeSingle()` on owner memberships and errors for users owning 2+ stores.
- Mobile QA: the Chrome window can't be resized below desktop width here; render the app in a
  390×844 same-origin iframe instead (session is shared).
