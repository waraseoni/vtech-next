# Performance Improvement Plan — 1 Dec 2026

**Canonical source:** [`docs/perf_audit_findings_2026-12-01.md`](../perf_audit_findings_2026-12-01.md)
**Mode:** Waves 1–3 complete. Owner gates pending: commit/push approval + `perf:check` credentials.
**Commit/push:** Nahi — owner ka naya OK aane tak. Local changes requested hain, publish nahi.

## Environment safety (non-negotiable)

- `.env.local` = **live DB**. Isme koi edit nahi; live DB par koi read/write/migration/restore nahi.
- `.env.local.test` = **test DB**. Runtime measurement ya build ke liye sirf isi ke env vars use karo.
- Env file ko copy/rename/overwrite mat karo. `.env.local.test` se values process env me inject karo (values print mat karo).
- Secrets/kredentials chat, code, test output ya commit me nahi.
- Browser/CDP/perf:check sirf test DB ke saath; Chrome local headless allowed.

---

## Wave 1 — Low risk, high payoff

### 1.1 Serwist precache trim
- [x] `src/app/serwist/[path]/route.ts` me `maximumFileSizeToCacheInBytes: 400KB` + `globIgnores` add kiya.
- [x] Ignore: marketing PNGs (`ev_charger_repair.png`, `komaki_ev_charger_1/2.png`), `public/tools/**`.
- [x] Build log: **234 entries / 10.24MB raw → 252 entries / 7.48MB raw**. Sentry 507KB ab excluded; global CSS 380KB cap ke andar rakha (offline shell safe). Dynamic splits ne entries badhaye, raw bytes 27% kam.
- **Decision:** 7.48MB raw accepted hai (CI budget 8MB). Lazy chunks ko precache se alag filter karna deferred — benefit kam, offline route gap ka risk zyada.
- **Done:** build log me naya total recorded, offline CSS/shell chunks retained, typecheck/lint/build green.

### 1.2 PWA icons fix
- [x] `public/icon-192x192.png` → real 192×192 (18.9KB); `public/icon-512x512.png` → real 512×512 (125.2KB).
- [x] Byte-identical 1024×1024 files replace; ~355KB/install bachat.
- [x] `src/app/sw.ts` aur `src/lib/push-send.ts` ke `/icons/icon-192x192.png` references root `/icon-192x192.png` par fix.
- [x] `public/manifest.json` aur `src/components/PWAHead.tsx` root icon paths consistent.
- **Done:** dono PNG dimensions sahi, koi `/icons/...` 404 reference nahi, typecheck/lint green.

### 1.3 Capacitor boot path se bahar
- [x] `src/lib/nativePrint.ts` se top-level `@capacitor/core`, printer, filesystem, share imports hataye; plugins sirf native par dynamic load.
- [x] Runtime guard `isNativeApp()` (global Capacitor bridge) use kiya.
- [x] `src/app/RootClient.tsx` ka `@capacitor/app` static import hataya; `isNativeApp()` check ke baad effect me dynamic import.
- **Done:** web boot graph se capacitor runtime hata; typecheck/lint/build green.

### 1.4 Heavy modals lazy
- [x] QuickScanModal / ProductFormModal dynamic (`src/app/inventory/InventoryClient.tsx`, `src/app/products/page.tsx`).
- [x] SupplierFormModal dynamic + type-only imports (`src/app/suppliers/SuppliersClient.tsx`, `src/app/suppliers/[id]/page.tsx`).
- [x] ImageCropperModal dynamic (`src/lib/useImageUpload.tsx`; react-image-crop lazy).
- [x] `WaPreviewModalLazy` wrapper banaya; 13 static import sites lazy wrapper par shift.
- **Done:** listed modals conditionally lazy; typecheck/lint/build green.

### Wave 1 gate
- [x] `npm run typecheck`
- [x] `npm run lint`
- [x] focused tests — Wave 1 me behavior tests affected nahi; full suite Wave 2 gate me pass (860/860)
- [x] `npm run build` — **test-env overrides ke saath**, live env nahi
- [x] Build log me precache before/after numbers record
- [x] Is plan file me achievement log update + Wave 2 start

---

## Wave 2 — Navigation / round trips

### 2.1 Blocking seed awaits → SeedStream
- [x] Saare **28** `await loadStaffSeed` call sites convert hue; unused helper bhi remove — ab sirf `fetchStaffSeedData` + `SeedStream` pattern hai. Auth gate `SeedStream` ke bahar.
- [x] Hot routes: `/attendance`, `/messages`, `/profile`, `/activity-logs`, `/reports/*` (ledger, daily-income, delivered, due-reminders, activity, yearly, top-customers, supplier-*, stock-valuation, requirement-list, parts-pending, oversold, monthly-sales, loan, financial-report, custom-service, custom-sales, vyapar-darpan), jobs old/edit, direct-sales new/edit.
- [x] Seed promise pehle start hota hai, `await requireStaffSeedAuth()` uske baad — auth aur seed queries parallel, shell auth ke baad turant stream.
- **Done:** blocking awaits recorded (28 → 0), hot routes converted, typecheck/lint/tests green.

### 2.2 Waterfall parallelization
- [x] `src/app/suppliers/[id]/page.tsx` — suppliers + persons + POs + payments ek wave, phones + PO items dusri wave (pehle 4 serial RTT).
- [x] `src/app/settings/page.tsx` — `system_info`, `/api/ai/providers`, `/api/license/status` requests parallel start; loading sirf system_info par.
- [x] `src/app/api/client/ledger/route.ts` — `client_list` + `system_info` parallel; repairs/sales/loans/payments chaaron queries bhi ek wave.
- **Done:** serial waves 4 → 2 (suppliers), 3 → 1 (settings), 2 + 4 → 1 + 1 (client ledger); behavior/tests unchanged.

### 2.3 Warm-up gate
- [x] `src/lib/chunkWarmup.ts` me `navigator.connection.saveData` aur `effectiveType` `2g/slow-2g` par early return.
- [x] Existing call sites (`ClientsBody`, `JobsBody`) same helper use karte hain — gate automatically apply.
- [x] Expansion: inventory (scan + product form), products (form), suppliers list (form) par idle warm-up.
- **Done:** slow/saveData par zero warm downloads; normal networks par first-click speed intact.

### Wave 2 gate
- [x] `npm run typecheck`
- [x] `npm run lint`
- [x] `npm test` — 85 files / 860 tests passed
- [x] Test-env build — Wave 1 + Wave 2 changes ke saath
- [ ] Test DB par `npm run perf:check` — `PERF_EMAIL`/`PERF_PASSWORD` + Chrome CDP local me nahi; owner se set karwana hai
- [x] Plan update + Wave 3 start

---

## Wave 3 — Regression guardrails

### 3.1 CI nightly/manual perf job
- [x] `.github/workflows/perf.yml`: prod build + `next start` :3939 + Chrome headless CDP :9222 + `npm run perf:check`.
- [x] Manual `workflow_dispatch` default; nightly schedule opt-in (`vars.PERF_NIGHTLY_ENABLED=1`) — accidental live DB hits se bachne ke liye.
- [x] PR CI me block nahi — alag workflow, observation-only.
- [x] Missing secrets par fail-fast (values kabhi print nahi).

### 3.2 Precache budget assert
- [x] `scripts/check-build-budget.mjs` build log se Serwist `precache entries (X KiB)` parse karta hai.
- [x] Threshold **8192 KiB** (Wave 2 actual 7495 KiB + ~9% headroom; 6MiB unrealistic tha kyunki CSS shell 380KB + app chunks).
- [x] `npm run perf:build-budget` clear FAIL/PASS + entries print karta hai.
- [x] CI build job me build ke turant baad step add.

### 3.3 Static chunk budget
- [x] `.next/static/chunks` ka total JS budget: **8.5 MB** (actual 7.28 MB).
- [x] Root boot graph (`build-manifest.json :: rootMainFiles`, RootClient included) budget: **512 KB** (actual 434.6 KB).
- [x] Same script/step se check — koi extra CI minute nahi.

### Wave 3 gate
- [x] Workflow syntax check — `prettier --check .github/workflows/perf.yml` pass (ci.yml pre-existing unformatted)
- [x] Local simulation — `BUILD_LOG=<build log> npm run perf:build-budget` → ALL PASS
- [x] Plan update

---

## Owner-gated (alag approval)

- [ ] **#9 SSR shell Stage 2/3** — `NEXT_PUBLIC_SSR_SHELL` route-by-route rollout. High impact par high risk; owner OK ke bina nahi.

## Deferred backlog

- [ ] **#10 RSC Phase B/C** — 3 reports + 5 low-traffic lists.
- [ ] **#11 Monolith split** — sirf INP budget fail kare to.
- [ ] **#12 P2 batch** — `system_info` single source, report filters React Query, route skeletons.

---

## Achievement log

| Date | Achievement | Evidence / gate | Next |
|---|---|---|---|
| 2026-12-01 | Findings + plan saved; audit read-only; live env untouched | `docs/perf_audit_findings_2026-12-01.md`, this file | Wave 1 start |
| 2026-12-03 | 1.1 Serwist precache trim | 10.24MB → 7.48MB raw; Sentry 507KB excluded; CSS retained; test-env build green | 1.2 |
| 2026-12-03 | 1.2 PWA icons + 404 refs | 192=18.9KB, 512=125.2KB; `/icons/...` refs fixed; typecheck/lint green | 1.3 |
| 2026-12-03 | 1.3 Capacitor out of boot path | nativePrint plugins dynamic; `@capacitor/app` lazy in RootClient; typecheck/lint/build green | 1.4 |
| 2026-12-03 | 1.4 Heavy modals lazy | Inventory/products/suppliers/image-crop + 13 WaPreview sites lazy; typecheck/lint/build green | Wave 2 |
| 2026-12-03 | 2.1 SeedStream rollout | 28/28 `loadStaffSeed` call sites streamed; auth + seed parallel; typecheck/lint/860 tests green | 2.2 |
| 2026-12-03 | 2.2 Waterfalls parallel | Supplier detail 4→2 waves, settings 3→1, client ledger 2+4→1+1; 860 tests green | 2.3 |
| 2026-12-03 | 2.3 Warm-up gate + expansion | saveData/2g early return; inventory/products/suppliers idle warm; gates green | Wave 3 |
| 2026-12-03 | 3.1 Perf workflow (manual/opt-in nightly) | `.github/workflows/perf.yml` build + CDP + `perf:check`; fail-fast secrets | 3.2 |
| 2026-12-03 | 3.2 + 3.3 Build budgets in CI | `perf:build-budget` — precache 7495/8192 KiB, chunks 7.28/8.5 MB, boot 434.6/512 KB; all PASS | Owner review |
