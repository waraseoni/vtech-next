# Performance Findings & Free/OSS Suggestions — Page Load & Post-Click Redirects

> Created: 2026-12-06
> Status: **Read-only code audit** (builds on completed Waves 1–3 of `docs/perf_audit_findings_2026-12-01.md` and `docs/plans/perf_improvement_plan_2026-12-01.md`)
> Constraint: **100% free / open-source only** — no paid SaaS, no paid tiers.

---

## 1. Executive Summary

Waves 1–3 (`perf_improvement_plan_2026-12-01.md`) already trimmed Serwist precache (`7.48 MB`), lazy-loaded heavy modals, and converted `loadStaffSeed` routes to `SeedStream`. However, users still experience **intermittent ("kabhi kabhi") slow page loads** and **noticeable lag after button clicks / form saves before redirect completes**.

Code inspection shows five root causes:
1. **No immediate navigation feedback + missing `loading.tsx` on sub-routes** while `NetworkOnly` RSC (`force-dynamic`) waits on a live Vercel + Supabase round trip (which spikes during cold starts or token refresh).
2. **Blocking `await logActivity(...)` and serial inserts before `router.replace(...)`** on several mutation paths (`SaleForm`, `jobs/[id]/edit`, `DirectSalesClient`, inventory modals, mechanics).
3. **Hard full-page reload on mobile bottom tabs** (`MobileBottomTab.tsx` uses `window.location.href` instead of SPA routing).
4. **Blocking server seeds / serial auth gates** still left on `DirectSalesPage` and `ClientViewLayout` (`loadClientSeed`).
5. **Per-navigation `public.profiles` DB query in `requireStaffWithRole()` + uncancelled hover `router.prefetch()` timers** in `RootClient.tsx` competing for serverless concurrency.

---

## 2. Verified Code Findings

| # | Area | File & Exact Spot | What Happens Now | Impact |
| - | ---- | ----------------- | ---------------- | ------ |
| 1 | **Mobile Bottom Tab Hard Reload** | `src/components/ui/MobileBottomTab.tsx` L45 | `window.location.href = tab.href \|\| "/"` on every mobile tab tap | **High** — destroys React state + React Query memory cache, forces `no-store` HTML fetch, re-runs `RootClient` + `"V-TECH Secure Boot"` splash |
| 2 | **Pre-redirect `await logActivity(...)`** | `src/app/direct-sales/components/SaleForm.tsx` L496–513; `src/app/direct-sales/DirectSalesClient.tsx` L244–246; `src/app/inventory/[id]/components/StockModal.tsx` L97–113; `src/app/inventory/components/QuickScanModal.tsx` L206; `src/app/inventory/purchase-orders/page.tsx` L319; `src/app/mechanics/components/MechanicsBody.tsx` L202; `src/app/attendance/components/MonthlyReport.tsx` L931; `src/lib/poPricing.ts` L130 | Awaits `logActivity()` before `router.replace()` / `router.refresh()` / modal close. `writeLogs()` (`src/lib/activity.ts` L72–106) runs 3 serial steps (`getCachedUser → profiles → activity_logs.insert`, up to 5s timeout) | **High** — adds 1–5s delay after Save/Update click before redirect starts |
| 3 | **Serial DB Inserts on Job Edit** | `src/app/jobs/[id]/edit/page.tsx` L898–927 | Runs `transaction_services` insert → `transaction_products` insert → `bumpJobCounter` sequentially (3 serial RTTs), whereas `src/app/jobs/new/page.tsx` L967–1006 runs them via `Promise.all` | **Medium-High** — 2 extra serial RTTs on every job save/edit |
| 4 | **No Global Transition Indicator + Missing `loading.tsx` + `finally { setSaving(false) }`** | Repo-wide grep: 0 `NavigationProgress` / `useTransition` bars; missing `loading.tsx` on `clients/[id]/view`, `clients/[id]/add-payment`, `jobs/[id]/edit`, `direct-sales/[id]/view`, `direct-sales/new`, `products`, `services`, `suppliers/[id]`, `inventory/[id]`; `SaleForm.tsx` L517, `add-payment/page.tsx` L447, `jobs/new/page.tsx` L1037, `jobs/[id]/edit/page.tsx` L948 | `router.replace()` waits on `NetworkOnly` RSC (`src/app/sw.ts` L70–73, `next.config.ts` `staleTimes.dynamic = 0`) before changing UI; meanwhile `finally` re-enables button, making screen look frozen | **High (UX)** — click feels unresponsive during 1–4s RSC spikes |
| 5 | **Top-level Blocking Server Queries (`DirectSalesPage`)** | `src/app/direct-sales/page.tsx` L16–182 | Awaits `direct_sales`, `system_info`, `client_list`, `mechanic_list`, `client_payments`, `client_loans` *outside* `<Suspense>` before returning JSX | **High** — skeleton cannot stream until all DB queries finish |
| 6 | **Serial Auth Before Seed (`ClientViewLayout`)** | `src/app/clients/[id]/view/layout.tsx` L39–43 + `src/lib/server-client-seed.ts` L49–55 | Calls `loadClientSeed()`, which `await`s `requireClientSeedAuth()` (`getClaims` + `profiles`) *before* starting the 8 `fetchClientDetailData` queries | **Medium-High** — adds 1 serial `profiles` RTT before client detail queries begin |
| 7 | **Per-Navigation `profiles` Query in Server Auth** | `src/lib/api-auth.ts` L242–267 (`requireStaffWithReason`) | Every protected RSC route (`DashboardPage`, `JobsPage`, `ClientsPage`, `ProductsLayout`, `JobViewLayout`, etc.) resolves JWT then queries `public.profiles` (`select("role")`) before streaming `<Suspense>` | **Medium-High** — 1 extra Supabase DB RTT on every soft navigation |
| 8 | **Uncancelled Hover Prefetch Timers & Mass Dynamic Prefetch** | `src/app/RootClient.tsx` L1460–1503 | `mouseover` schedules `router.prefetch(href)` after 120ms without cancelling on `mouseout`; `pointerdown` (touch) and `focusin` prefetch immediately (`0ms`). On `force-dynamic` routes, sweeping links can queue concurrent RSC hits on Vercel Hobby | **Medium** — intermittent contention with real clicks/submits |
| 9 | **Intermittent Cold Starts + `getUser()` Fallback** | `vercel.json` L2–13; `src/proxy.ts` L86–99; `src/lib/api-auth.ts` L184–197 | Only 2 daily crons exist (`04:30` & `02:30`); expired/refreshing JWTs fall back to network `supabase.auth.getUser()`; `NEXT_PUBLIC_SSR_SHELL` defaults to `"off"` (`src/lib/ssr-shell.ts` L19) | **Medium-High** — explains occasional 3–6s spikes after idle periods |
| 10 | **Large Root Shell (`RootClient.tsx`)** | `src/app/RootClient.tsx` (2,161 LOC) | Contains sidebar, mobile drawer, command/AI drawer, and boot chrome in one client file | **Medium** — hydration & parse weight on slower mobile CPUs |

---

## 3. Free / Open-Source Optimization Suggestions (₹0)

1. **Global Top Navigation Progress Bar + Redirecting Button State:**
   - Add an MIT-licensed top progress bar (`nextjs-toploader` or a ~40-line zero-dependency Next.js App Router progress bar + `router` click hook) so every click gives <16ms visual feedback.
   - Keep submit buttons in a `"Saving..."` → `"Saved! Opening..."` disabled state across `router.replace()` instead of resetting `setSaving(false)` while RSC navigation is still in flight.
2. **Switch `MobileBottomTab` to SPA Navigation:**
   - Replace `window.location.href` with Next `<Link>` / `router.push()`, keeping React Query cache and app shell alive on mobile tab switches.
3. **Eliminate Post-Submit Blocking Waterfalls:**
   - Convert remaining `await logActivity(...)` calls on UI/redirect paths to `void logActivity(...)` (fire-and-forget).
   - Cache `mechanic_id` per `user.id` in `src/lib/activity.ts` so repeated audit writes skip the `profiles` lookup.
   - Parallelize `jobs/[id]/edit/page.tsx` line-item inserts + counter bump via `Promise.all`.
4. **Complete Streaming & `loading.tsx` Coverage:**
   - Convert `DirectSalesPage` to `requireStaffSeedAuth()` + `SeedStream`.
   - Convert `ClientViewLayout` to parallel `fetchClientSeedData()` + `requireClientSeedAuth()`.
   - Add lightweight `loading.tsx` skeletons for missing hot sub-routes (`jobs/[id]/edit`, `direct-sales/[id]/view`, `suppliers/[id]`, `inventory/[id]`, `clients/[id]/add-payment`).
5. **Zero-DB-RTT Role Verification via Supabase JWT Claims (Free Postgres):**
   - Sync `profiles.role` into `auth.users.raw_app_meta_data` via an idempotent Postgres trigger (applied by owner per migration rules) so `getClaims()` reads `role` locally in ~0ms — falling back to `profiles` only if claim is absent.
6. **Smart Target Prefetching & Clean Hover Prefetch:**
   - Cancel pending `mouseover` timers on `mouseout` in `RootClient.tsx` and skip prefetch on `saveData` / `2g`.
   - Warm the known post-save destination (`router.prefetch(...)`) when a user begins editing a form (`SaleForm`, `add-payment`, `jobs/new`, `jobs/[id]/edit`).
7. **Free Keep-Alive + Gradual `NEXT_PUBLIC_SSR_SHELL` + Postgres Indexes:**
   - Use a free external monitor (UptimeRobot free tier or cron-job.org) to ping `/api/health` every 5 minutes during shop hours (9 AM–9 PM IST) to prevent Vercel `bom1` + Supabase cold starts.
   - Roll out existing `NEXT_PUBLIC_SSR_SHELL` on `/dashboard,/jobs,/clients` (already implemented in `src/lib/ssr-shell.ts`).
   - Add free Postgres composite indexes on hot filter/sort columns (`transaction_list`, `direct_sales`, `direct_sale_items`, `client_payments`).
   - Profile using existing `npm run analyze`, Chrome DevTools Network/Performance, and Supabase `pg_stat_statements`.
