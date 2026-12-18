# CLAUDE.md — smart-kitchen-ai

## Standing decisions

- **Navigation (2026-11-26):** mobile bottom bar = **Shop / Prep / Items** only. Every other entry
  (Overview, AI Chef, Store Ops, Upgrade, privacy, logout) is in the sidebar, which on mobile opens
  as a drawer from the header hamburger (`DesktopSidebar` `mobileOpen`/`onCloseMobile`); on desktop
  the sidebar is always visible. Sidebar module order (2026-11-29): Shopping List, Prep List,
  Inventory (same order as the bottom bar), then Overview, AI Chef, Store Ops; the current page is a
  dark filled row (`aria-current="page"`), hover is light grey. `/`, login and unknown routes land on `/shopping-list`. Store join works on any page via `?join=true`
  (`components/JoinStoreFlow.tsx`).
- **All stores shown (2026-11-27, reverses the 2026-11-26 Cloud Cafe-only filter):** every store the
  user owns or has joined is listed. Exactly one store -> auto-selected (`lib/BusinessContext.tsx`);
  more than one -> pick in the store switcher, and Managers also get "Master View" (all locations).
  Pages that need a store show `NoStoreSelected` until one is picked.
- **Done tracking (2026-11-26):** ticking a prep task marks it done (`completed`, `completed_at`,
  `completed_by`) — ticking never deletes; only the trash button deletes. Done tasks show in a "Done"
  section for 7 days (`DONE_HISTORY_DAYS`). Retention (2026-12-16): pg_cron job
  `purge-old-prep-tasks` (03:00 UTC daily, migration 020, applied to prod) deletes done tasks whose
  `completed_at` is older than 7 days; open tasks are never auto-deleted. Shopping "purchased" records `purchased_at` +
  `purchased_by` (DB trigger, migration `016_done_tracking.sql`). Both lists are grouped by local
  day (`utils/dateGroups.ts`): open items by date added, done items by date done; names come from
  the `get_business_member_names` RPC (falls back to "You"/"Staff" if migration 016 isn't applied).
- **Names required (2026-11-26):** sign-up requires a non-blank name (`user_metadata.full_name`,
  trimmed); signed-in users without one get `components/NamePrompt.tsx` until they set it. Shopping
  rows show "Added by" (pending), "✓ name" (purchased), "✕ name" (cancelled).
- **Collapsed history + paging (2026-11-26):** prep "Done" section and shopping Purchased/Cancelled
  day groups start collapsed (tap to open). Shopping list pages at 20 (`ITEMS_PER_PAGE`) with
  Prev/Next; page resets on tab/search change and steps back if the last page empties.
- **Permissions (2026-11-27):** "Manager" = store owner or active `business_members.role='owner'`
  (`is_business_manager()` in DB, `accessRole==='Manager'` in UI). Staff: shopping, prep, add stock,
  change quantities. Manager-only: delete inventory, change prices (DB silently keeps `unit_cost` for
  staff), edit menu, shifts/wages, Store Ops. Members are only added via `/api/join-store` (service
  role) or by a manager; join-store never rewrites an existing membership. AI (`/api/ai`) requires
  owning or being an active member of a store. The login screen's Manager/Staff choice does NOT
  grant permissions. DB side: migration 017 (applied to prod 2026-11-28) + 018 (run it if `menu_items_insert` still exists).
  Routine lists (2026-11-28): all members view/apply/create/edit; deleting a list is manager-only
  (migration 019, applied to prod 2026-11-28; UI hides the delete button for staff).
- **Shopping <-> inventory (2026-11-27):** marking a linked shopping item purchased adds
  `quantity_needed` to the inventory item's `quantity_value` (DB trigger, same unit only); un-marking
  subtracts it. Auto-generate low-stock threshold = item's `min_stock_level`, else Kitchen Wiki
  `par_level` when units match. Items picked from inventory search are linked (`inventory_item_id`);
  duplicates are skipped by id and by name. Inventory page reloads on open.
- **Voice stock update (2026-12-17):** Inventory page mic button -> `VoiceStockPanel`. Staff speak
  **English** (en-GB). Browser Web Speech does live dictation (`hooks/useDictation.ts`: auto-restart,
  screen wake lock; Android = one phrase per session). **The store's phones are Chrome on iPhone and
  Firefox on Android, which have no Web Speech**, so when it is missing or errors the hook records
  instead (`services/speechRecorder.ts`: noise-relative phrase cutting -> 16 kHz WAV -> `/api/ai`
  `audioBase64`, no live words). **Transcription = Whisper large v3 on NVIDIA Riva (2026-12-18, user's
  choice)**: hosted NVIDIA speech models are gRPC-only (`grpc.nvcf.nvidia.com:443`, `function-id`
  header, same `NVIDIA_API_KEY`; no HTTP/realtime endpoint, `/v1/audio/transcriptions` 404s), called
  from `api/ai.ts` with `@grpc/grpc-js` + an embedded slice of riva_asr.proto. ~0.2s/sentence. Falls
  back to nemotron-3-nano-omni if it fails; the response's `engine` says which answered. Test
  (13 sentences x clean/fan noise, synthetic voice): Whisper 2.6% word errors, parakeet-ctc-1.1b 7.1%
  (3.4% with product-name boosting), nemotron-asr-streaming 8.5%, omni 10.8% (20% in loud noise).
  Whisper turns noise/silence into "Okay." -> `cleanTranscript` drops it. Live words on these phones
  would need a browser-direct service with short-lived tokens (e.g. Deepgram); NVIDIA keys must never
  reach the browser. Newest NVIDIA ASR, Nemotron 3.5 Transcribe (2026-10), is not hosted for this key.
  Never tell users to switch browser. `/api/ai` only extracts updates, and
  `utils/voiceStock.ts` does matching, unit conversion and arithmetic. Nothing is written until
  "Apply" (`services/stockChanges.ts`, quantity + unit only; never deletes or changes prices). Unknown
  items are added as New. **Units are not locked to the stocked one (user request, 2026-12-17):** a
  count keeps the spoken unit and Apply switches the item to it (minimum converted, or cleared if it
  can't be; a priced item converts back to its own unit when possible, as the price is per unit).
  Only "two MORE boxes" of something in g leaves the total blank to type. Panel is full-screen on
  phones: newest card on top, big +/- and unit picker, mic + Apply at the bottom.
- **Inventory header (2026-12-17):** only Voice + Add. Setup wizard and Manage (categories/locations)
  buttons were removed at the user's request (code stays in `components/setup`, `MetaManagerModal`).
  `businesses` has NO `custom_categories`/`custom_locations` columns, so places and categories are
  the distinct values in use on the store's items (`inUse` in `pages/InventoryPage.tsx`), with
  defaults (Fridge/Freezer/Pantry, Produce/Dairy/Meat/Pantry) for an empty store.
- **Voice corrections (2026-12-18, user wants GPT-like cards that follow what is said):** each sentence is
  sent with the cards on screen (`describeChange`), so "no, not one box, two", "put it in fridge 2",
  "not bacon, ham" and "forget the lemons" change or remove a card (`fix` / `cancel` in `mergeUpdates`;
  "it"/"unknown" mean the newest card; a fix keeps the card's add/count and anything not re-said).
  Correction words (`mentionsChange`) are sent even without a number while there are cards. Parsing
  uses `smart: true` -> `NIM_SMART_MODEL` = `nvidia/nemotron-3.5-super-vl-120b-a12b` with thinking off
  (switched from minimax at the user's request for speed), 5s cap, then bolt-e4b answers. Benchmark
  (18 spoken conversations x2, script was in scratch `modelbench`): super-vl 34/36 median 0.9s max 3.3s;
  minimax-m3.1-flash 36/36 median 3.4s max 24s; ultra-550b 32/36; bolt-e4b 29/36; lightning-30b 23/36;
  glm-5.3-flash times out; gemma-3-12b 404. After adding unit-words-as-newest-card ("2 boxes" said on its
  own creates no "box" item) and two prompt examples: super-vl 38/40 incl. split sentences, median 1.0s. Whisper writes "fridge two" as "fridge too":
  `placeKey` reads too/to/for/one/won as numbers.
- **Voice understands places (2026-12-17):** "six lemons in the freezer" -> AI returns the place words
  as spoken (+ a category for new items); `knownName` in `utils/voiceStock.ts` maps them to the
  store's spelling. Never let the AI pick the store's place: it turned an unknown "freezer" into
  "Fridge". A spoken place moves an existing item; nothing said leaves it where it is.
- **Shopping units follow inventory (2026-12-17, migration 021, applied to prod):** when an item's unit
  changes, its pending linked shopping items switch unit (converted when possible, else 1 + "Was
  500 g" in notes) via trigger `trg_inventory_unit_to_shopping`.
- **+/- on inventory cards (2026-12-17):** `QuantityStepper` + `hooks/useQuantityEdit.ts`; taps show at
  once and are saved together 0.7s after the last one, as a difference on the latest stock; a typed
  number is saved when the field is left. Steps: g/ml 100, kg/L/lb 0.5, others 1
  (`utils/stockUnits.ts`, also the shared unit list). Edit/delete icons are always visible on phones.
- **Voice notes:**
  Why not others: NIM's only audio model on our key (nemotron-3-nano-omni) is fine in English
  (~2s) but unusable in Chinese; OpenRouter `fish-audio/transcribe-2-pro:free` is not streaming and
  needs a key. Prompt gotchas (4B model): quote `heard` words first, ask for unit "none" not ""
  (empty values get dropped -> broken JSON).
  QA: Chrome's recogniser ignores fake-microphone flags; pass a track to `recognition.start(track)`.
- **Store code visible (2026-12-10):** the join code (`businesses.join_code`, DB default) shows on
  Master View cards (`LocationCard`) AND in the single-store Overview/Store Ops header
  (`OperationsLayout`, store name + code chip). `StoreDashboard` is unused — don't fix things there.
- **Overview has no prep list (2026-11-29):** prep tasks live only on the Prep page — neither the
  manager Operations Overview nor the staff Overview renders `PrepList`.
- **Routine lists link to inventory (2026-11-29):** applying a routine list links each item to the
  store's inventory item with the same name (trimmed, case-insensitive; a name shared by several
  inventory items stays unlinked), so purchases restock inventory like other linked items. Skips
  items already pending by name or linked id, and repeats in the list (`utils/routineApply.ts`).
  Routine lists are reusable shopping batches.
- The Telegram bot (`mcp/kitchen-tools`) is not in use — don't change it for UI work.
- **Telegram hidden (2026-11-27):** no Telegram/"Brain" UI anywhere — Store Ops has no Brain tab,
  Master/Staff dashboards don't render `features/brain` components. The code stays in `features/brain`.
- **AI provider = NVIDIA NIM (2026-11-27):** all AI goes through `api/ai.ts` (OpenAI-compatible
  chat completions at `integrate.api.nvidia.com`), env `NVIDIA_API_KEY` (set in Vercel Production).
  Default model `nvidia/nemotron-3.5-bolt-e4b` for text AND images (benchmarked: recipes ~4s, menu
  photo ~2s, 5/5 valid JSON; super-vl-120b ~45s, lightning-30b ~12s and text-only). Optional
  overrides: `NVIDIA_MODEL` (all requests), `NVIDIA_TEXT_MODEL` (text-only). Models open to this key:
  check `GET /v1/models` first (gemma-3 404s, Llama 4 not listed). Client keeps Gemini-style
  payloads (`services/geminiService.ts`); `api/ai.ts` converts them. JSON is requested via the prompt
  (schema appended); fences/`<think>` are stripped. Local dev: `local-ai-api` plugin in
  `vite.config.ts` serves `/api/ai` from `.env.local`. Vercel has Fluid Compute (300s max duration).
  Server-side limits (verified live 2026-11-29): auth + active store membership, 40 req/min per user (raised from 20 on 2026-12-17: recorded speech uses 2 per sentence)
  (in-memory, per instance), prompt <= 50,000 chars, <= 4 images (jpeg/png/webp/gif, 5MB), WAV <= 2M base64 chars, output
  <= 8192 tokens. UI AI features: AI Chef recipes, menu photo scan, Insights; none takes free text,
  so the client-side topic filter in `askOperationsAdvisor` is currently unused.
- **Auth email (2026-11-28):** "Confirm email" is OFF in Supabase (Auth > Sign In / Providers), so
  sign-up returns a session immediately and no email is sent; `SupabaseLogin.tsx` already handles
  the session path (Manager store created on the spot). Reason: SMTP never worked — the old Brevo
  key (`smtp-relay.brevo.com:587`, sender `no-reply@guka.co.uk`) failed with `535 Authentication
  failed`, which made every `/signup` return 500; Gmail SMTP was half-set (host/user
  `smtp.gmail.com:465`, Gmail sender) but the app password was never created, so the stored SMTP
  password is still the stale Brevo one. Resend needs a verified domain we own (`*.vercel.app` can't
  be). To re-enable confirmation: fix SMTP first (new Brevo SMTP key or a Gmail app password), then
  turn "Confirm email" back on. The Supabase MCP can read auth logs but can't change auth/SMTP
  settings — use the dashboard (Chrome) for that.
- Shopping List still reads `inventory_items` (search, supplier, auto-generate) even though the
  Inventory page is hidden — don't drop that dependency.

## Gotchas

- Deployment: web on Vercel (`smart-kitchen-ai.vercel.app`, under the `sheldon010507` account),
  data on Supabase project `beznauuvisiffmfbwoyw` (same account). Free-tier Supabase auto-pauses
  when idle — if the site can't reach the DB, check the project isn't paused first.
  White screen after login with the login page fine = Supabase unreachable (the app retries the
  token refresh and renders nothing). Check edge logs (`query_logs`, source `edge_logs`) for 5xx.
  2026-12-10: after a platform-side restart (~09:50 UTC) every keyed request got 526 for ~2 min
  while the project still said `ACTIVE_HEALTHY` and the status page was green; it recovered on its
  own — wait a few minutes before restarting the project.
- Not on Railway.
- Vercel bot challenge is on: `curl` to the site gets 403 (`X-Vercel-Mitigated: challenge`); check
  the live site in Chrome instead. The Vercel MCP here is a different account (can't see the project).
- Pushing: the stored git credential for `Sheldon010507` prompts, and the `origin` URL embeds that
  username so the gh helper won't answer for it. Push to the plain URL (no username; repo now lives at
  `gibroughtta-maker/smart-kitchen-ai`, the old `sheldon010507-collab` URL redirects):
  `git -c credential.helper= -c "credential.helper=!gh auth git-credential" push https://github.com/gibroughtta-maker/smart-kitchen-ai.git main`.
- Known prod DB mismatches (2026-11-26; fixed by migration 017 once it is run): `menu_items.sort_order` does not exist
  (`useDashboardData`/`menuService` read and insert fail → menus empty, menu adds fail). Fix: run
  `ALTER TABLE menu_items ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0;`
- Mobile QA: the Chrome window can't be resized below desktop width here; render the app in a
  390×844 same-origin iframe instead (session is shared).
