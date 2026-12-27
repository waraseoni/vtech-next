# Performance Improvement Plan — Page Load & Post-Click Redirects (Free / OSS Only)

> Created: 2026-12-06
> Updated: 2026-12-28
> Status: **In Progress (Core Client/Nav Fixes Implemented 2026-12-28)**
> Companion findings: [`docs/PERF_REDIRECT_AND_LOAD_FINDINGS_2026-12-06.md`](../PERF_REDIRECT_AND_LOAD_FINDINGS_2026-12-06.md)
> Prior completed waves: [`docs/plans/perf_improvement_plan_2026-12-01.md`](./perf_improvement_plan_2026-12-01.md) (Waves 1–3 complete)
> Budget constraint: **₹0 — free & open-source tools/code only.**

---

## Non-Negotiable Safety & Architecture Rules

1. **Financial freshness preserved:** Keep `experimental.staleTimes.dynamic = 0` in `next.config.ts` and `NetworkOnly` for `RSC: 1` in `src/app/sw.ts` — balances/due/payment views must never serve stale cached RSC payloads.
2. **Environment safety:** `.env.local` is live DB (never edit or hit during perf tests). Use `.env.local.test` for local runtime benchmarks and `npm run perf:check`.
3. **DB / Schema rule (`AGENTS.md`):** Any SQL/index/trigger change (Phase C2 / D2) must be mirrored in `supabase/migrations/20260913000000_final_full_schema_idempotent.sql`, documented in `docs/backup_restore_contract.md` if columns change, pass `npm run verify:data`, and be applied to live DB **by the owner only**.
4. **AI context rule (`AGENTS.md`):** Update `src/lib/gemini-tools.ts` + `src/lib/gemini-tools.test.ts` if any route/filter/field behavior changes.

---

## Phase A — Instant UX Feedback & Zero-Reload Mobile Tabs (Highest ROI, Zero Risk)

### A1. Replace `window.location.href` in `MobileBottomTab`
- **File:** `src/components/ui/MobileBottomTab.tsx` (L45)
- **Change:** Use Next.js `<Link href={tab.href || "/"} prefetch={false}>` or `router.push(...)` instead of `window.location.href`.
- **Expected impact:** Mobile tab switch stops triggering full browser reload + `"V-TECH Secure Boot"` splash; React Query cache stays warm.

### A2. Global Top Navigation Progress Bar (Free/OSS)
- **Files:** `src/components/NavigationProgress.tsx` (new, zero-dep CSS/React or `nextjs-toploader`), mounted in `src/app/RootClient.tsx`.
- **Behavior:** Starts a slim top progress bar immediately on internal `<a>` click or custom `navigateWithProgress()` helper, completes on `usePathname()` / `useSearchParams()` change (with safety auto-clear timeout).
- **Expected impact:** Eliminates the "nothing happened after click" freeze feeling during 1–4s serverless/DB RTTs.

### A3. Post-Save Button Redirect State
- **Files:** `src/app/direct-sales/components/SaleForm.tsx`, `src/app/clients/[id]/add-payment/page.tsx`, `src/app/jobs/new/page.tsx`, `src/app/jobs/[id]/edit/page.tsx`, `src/app/clients/new/page.tsx`
- **Change:** Track `redirecting` state after mutation succeeds so the submit button stays disabled with `"Opening..."` until unmount instead of flickering back to enabled in `finally`.

---

## Phase B — Eliminate Post-Click Blocking Waterfalls (Pure Code)

### B1. Make Remaining UI-Blocking `logActivity()` Calls Fire-and-Forget
- **Files:**
  - `src/app/direct-sales/components/SaleForm.tsx` (L496, L503)
  - `src/app/direct-sales/DirectSalesClient.tsx` (L244)
  - `src/app/inventory/[id]/components/StockModal.tsx` (L97, L113)
  - `src/app/inventory/components/QuickScanModal.tsx` (L206)
  - `src/app/inventory/purchase-orders/page.tsx` (L319, L382, L405, L1042, L1087)
  - `src/app/inventory/purchase-orders/[id]/page.tsx` (L275, L291, L336)
  - `src/app/mechanics/components/MechanicsBody.tsx` (L202, L317, L335, L368, L382)
  - `src/app/mechanics/salary/components/SalaryPageInner.tsx` (L388, L422)
  - `src/app/attendance/components/MonthlyReport.tsx` (L931)
- **Change:** Replace blocking `await logActivity(...)` before navigation/modal-close/refresh with `void logActivity(...)` (matching `jobs/new` & `add-payment`, keeping `logActivity`'s built-in 5s timeout).

### B2. Cache `mechanic_id` Inside `src/lib/activity.ts`
- **File:** `src/lib/activity.ts` (L78–88)
- **Change:** Cache `{ userId, numericUserId, expiresAt }` in memory (e.g. 5 min TTL, cleared on auth change) so repeated `writeLogs` calls skip the extra `public.profiles` query.

### B3. Parallelize `jobs/[id]/edit/page.tsx` Save Path
- **File:** `src/app/jobs/[id]/edit/page.tsx` (L898–927)
- **Change:** Run `transaction_services` insert, `transaction_products` insert, and `bumpJobCounter` concurrently in `Promise.all` (mirroring `src/app/jobs/new/page.tsx` L967–1006).

---

## Phase C — Streaming, Missing `loading.tsx`, & Auth/Prefetch Tuning

### C1. Stream `DirectSalesPage` & Parallelize `ClientViewLayout`
- **Files:**
  - `src/app/direct-sales/page.tsx`: move DB queries behind `requireStaffSeedAuth()` + `SeedStream` (or dedicated `directSalesSeed.ts`) so the page shell/skeleton flushes immediately.
  - `src/app/clients/[id]/view/layout.tsx` + `src/lib/server-client-seed.ts`: start `fetchClientSeedData(...)` before `await requireClientSeedAuth()` and stream with `SeedStream`, removing the serial `profiles` wait before the 8 client queries.
- **Skeletons (`loading.tsx`):** Add lightweight `PageLoader` `loading.tsx` files for hot routes currently missing them:
  - `src/app/direct-sales/[id]/view/loading.tsx`
  - `src/app/direct-sales/new/loading.tsx`
  - `src/app/jobs/[id]/edit/loading.tsx`
  - `src/app/clients/[id]/add-payment/loading.tsx`
  - `src/app/suppliers/[id]/loading.tsx`
  - `src/app/inventory/[id]/loading.tsx`

### C2. Clean Up Hover Prefetch & Add Form-Target Warm-up
- **File:** `src/app/RootClient.tsx` (L1460–1503)
- **Changes:**
  - Cancel pending `setTimeout` on `mouseout` so fast cursor sweeps across sidebar links never fire mass `force-dynamic` prefetches.
  - Skip `router.prefetch` when `navigator.connection?.saveData` is true or `effectiveType` is `2g`/`slow-2g`.
  - Keep `Set` cap or cooldown so stale entries don't accumulate indefinitely.
- **Form target warm-up:** Call `router.prefetch(targetViewUrl)` once when the user interacts with `SaleForm`, `add-payment`, `jobs/new`, or `jobs/[id]/edit`, so the target route chunk + RSC is already warming before Save is clicked.

### C3. Eliminate Per-Navigation `profiles` DB Query in `requireStaffWithReason` (DB Trigger — Owner Applied)
- **Migration + `src/lib/api-auth.ts`:**
  - Sync `public.profiles.role` into `auth.users.raw_app_meta_data->>'vtech_role'` via an idempotent trigger on `public.profiles` (`INSERT`/`UPDATE`/`DELETE`).
  - In `resolveServerUser` / `requireStaffWithReason` (`src/lib/api-auth.ts` L242–267), if `getClaims()` already contains a valid `app_metadata.vtech_role`, return immediately (~0ms, 0 DB RTT); otherwise fall back to querying `public.profiles` (fail-closed behavior preserved).

---

## Phase D — Free Cold-Start Mitigation, Bundle Split & DB Indexes

### D1. Free Keep-Alive Monitor & Gradual `NEXT_PUBLIC_SSR_SHELL`
- **Keep-alive (₹0):** Configure UptimeRobot (free tier) or cron-job.org to `GET /api/health` every 5 minutes during shop hours (`09:00–21:00 IST`) so Vercel `bom1` functions and Supabase pool stay warm without hitting paid cron limits.
- **SSR Shell rollout (owner toggle):** Enable `NEXT_PUBLIC_SSR_SHELL=/dashboard,/jobs,/clients` in Vercel env (`src/lib/ssr-shell.ts`) to remove `"V-TECH Secure Boot"` client splash on hard reloads for top routes; monitor `/api/vitals` before expanding to `all`.

### D2. Composite Postgres Indexes (Free SQL Migration — Owner Applied)
- Audit query plans via Supabase Dashboard → **Query Performance (`pg_stat_statements`)** and add `CREATE INDEX CONCURRENTLY IF NOT EXISTS` (or idempotent `CREATE INDEX IF NOT EXISTS`) for hot predicates/sorts:
  - `transaction_list (status, date_updated DESC)`
  - `transaction_list (client_name, status)`
  - `direct_sales (date_created DESC)`
  - `direct_sale_items (sale_id)`
  - `client_payments (client_id, payment_date DESC)`
  - `activity_logs (date_created DESC)`

### D3. Split `RootClient.tsx` (2,161 LOC)
- Extract sidebar, mobile drawer, and notification/AI overlays into lazy-loaded chunks (`next/dynamic` `{ ssr: false }`) so root boot JS shrinks below the current `434.6 KB` baseline (`scripts/check-build-budget.mjs`).

---

## Verification & Rollout Gates (Per Phase)

1. `npm run typecheck`
2. `npm run lint` + `npx prettier --check --end-of-line auto` on touched files
3. `npm test` (unit/integration tests, including new tests for `activity.ts` cache, `MobileBottomTab` SPA navigation, and `api-auth` app_metadata claim fast-path)
4. `npm run verify:data` (mandatory for Phase C3 / D2 schema work)
5. Test-env `npm run build` + `npm run perf:build-budget` (ensure precache `<= 8192 KiB`, chunks `<= 8.5 MB`, root boot `<= 512 KB`)
6. `npm run perf:check` against `.env.local.test` (and `npm run analyze` to verify chunk reductions)

---

## Implemented Updates (2026-12-28)

1. **Hover Prefetch Timer Cleanup (`src/app/RootClient.tsx`):**
   - Added `mouseout` listener to cancel pending `120ms` `router.prefetch()` timers so fast cursor sweeps over `/jobs` or `/clients` links no longer flood Vercel Hobby concurrency.
   - Moved `done.add(href)` inside the fired callback/immediate path and skipped prefetch on `saveData` / `2g` / `slow-2g` connections.
2. **Global Top Navigation Progress Bar (`src/components/NavigationProgress.tsx`, `src/app/Providers.tsx`):**
   - Added a zero-dependency top progress bar that starts immediately on internal `<a>` clicks and completes on `usePathname()` change (with 10s safety timeout).
3. **SPA Mobile Bottom Tabs (`src/components/ui/MobileBottomTab.tsx`):**
   - Replaced `window.location.href` with `useRouter().push(...)` so mobile tab switches preserve React Query cache and app shell without full-page reloads.
4. **Parallel Auth + Streaming Seed on Client View (`src/app/clients/[id]/view/layout.tsx`):**
   - Replaced blocking `loadClientSeed()` with `Promise.all([params, requireClientSeedAuth()])` + `fetchClientSeedData()`, allowing the `Suspense` skeleton (`clients/[id]/loading.tsx`) to stream immediately.
   - *(Note: `src/app/jobs/[id]/loading.tsx` and `src/app/clients/[id]/loading.tsx` already cover `/jobs/[id]/view` and `/clients/[id]/view`.)*
5. **Remaining Owner/Later Items:**
   - Syncing `profiles.role` into Supabase JWT `app_metadata` claims (requires Postgres migration/trigger applied by owner).
   - Free external `/api/health` keep-alive ping (e.g., UptimeRobot / cron-job.org every 5 min during shop hours) to prevent `bom1` + Supabase cold starts.
   - Converting remaining `await logActivity(...)` calls on mutation/redirect paths to `void logActivity(...)` and parallelizing `jobs/[id]/edit` inserts.
