# Performance Audit Findings — 1 Dec 2026

**Status:** READ-ONLY AUDIT. Code/env/DB me koi change nahi kiya. `git status --short` clean tha.
**Env rule:** `.env.local` ab **live DB** se connected hai — usme koi edit nahi, live DB par koi read/write/migration/restore nahi. Jo local prod server audit ke liye chalaya gaya tha usse band kar diya. Aage se runtime measurement sirf `.env.local.test` (test DB) ke saath.
**Sources:** docs baseline/guard review + static code audit + bundle/SW/cache audit + ek short local runtime sample.

---

## 1. Executive summary

App ki perf architecture khud me solid hai: RSC seeds, `SeedStream`, React Query, lazy charts, hover prefetch aur server-first reports pehle hi ship ho chuke hain. Purane docs me kuch items stale hain (React Query “missing” galat hai, W3c/W7 done, SidebarNav dropped).

Sabse zyada ROI in 4 jagah hai:

1. **SW precache bada ho gaya** — ~10.24 MB raw / ~4.86 MB wire, 234 entries; lazy Sentry/QR/charts + marketing PNGs bhi har install/update par download hote hain.
2. **Boot-gate splash default on hai** — `/jobs` par TTFB 45ms par FCP ~7.3s; `NEXT_PUBLIC_SSR_SHELL=off` aur `RootClient` `authReady` tak “V-TECH Secure Boot” dikhata hai.
3. **28 pages me seed `await` block kar raha hai** — `SeedStream` pattern already 26 jagah use ho raha hai, bas adoption baaki hai.
4. **CI me koi perf gate nahi** — `perf:check` sirf local hai, Chrome CDP + staff creds maangta hai; bundle/precache budget bhi nahi.

---

## 2. Local runtime sample (directional, single run)

> Ye sample us local server se liya gaya tha jo us waqt `.env.local` read karta tha; server ab band hai. `/api/vitals` sirf console/Sentry telemetry bhejta hai, DB write nahi (`src/app/api/vitals/route.ts:88-95`). Ye Lighthouse run nahi hai — sirf attached Chrome se directional reading hai.

| Route | TTFB | FCP | LCP | Reading |
|---|---:|---:|---:|---|
| `/dashboard` | 34ms | 112ms | 1.15s | ✅ healthy |
| `/jobs` | 45ms | 7.33s | 7.33s | ❌ TTFB fast, paint late → boot-gate/route chunk |
| `/clients` | 62ms | 3.14s | 12.54s | ❌ splash + hydration artifact ho sakta hai; test env par re-measure |
| `/clients/1/view` | 822ms | — | — | ⚠️ needs-improvement; ~24 resources / 391KB transfer |

`perf:check` local me chal gaya lekin teeno prerequisites ke karan ruka: pehle app reachable nahi tha, phir Chrome debug port 9222 nahi tha, aakhir me `PERF_EMAIL` / `PERF_PASSWORD` unset the. Credentials yahan print nahi kiye gaye.

---

## 3. Prioritized findings

| # | Finding | Evidence | Impact | Effort / Risk | Call |
|---|---|---|---|---|---|
| 1 | **Serwist precache trim**: lazy Sentry (~495KB), QR (~361KB), recharts (~328KB) aur 3 marketing PNGs (~2.28MB) har deploy par precache hote hain. Default `maximumFileSizeToCacheInBytes` 2MB hai. | `src/app/serwist/[path]/route.ts:6-13`; `.next/server/app/serwist/sw.js.body` = 234 entries / 10.24MB raw / ~4.86MB wire; glob source `@serwist/turbopack/src/lib/utils.ts:12-15` | **High** — ~4.86MB wire per deploy | S / Low | **Quick win #1** |
| 2 | **PWA icons galat**: 192 aur 512 dono 1024×1024, byte-identical ~249.5KB each; `/icons/icon-192x192.png` reference 404. | `public/icon-192x192.png`, `public/icon-512x512.png`, `public/manifest.json:11-26`, `src/app/sw.ts:229`, `src/lib/push-send.ts:123` | **Med-High** — ~450-480KB + broken icon | S / Low | **Quick win #2** |
| 3 | **Capacitor boot path me** — web users bhi ~27.6KB raw / 10.3KB gz + parse pay karte hain. | `src/app/RootClient.tsx:72,100`; `src/components/SwipeNavigation.tsx:3`; `src/lib/nativePrint.ts:18-21`; chunk `0c4mvjm1m6ska.js` | **Med** | S / Low | **Quick win #3** |
| 4 | **Heavy modals statically imported**: QuickScan, ProductForm, SupplierForm, ImageCropper, WaPreviewModal (kuch jagah). | `src/app/inventory/InventoryClient.tsx:41-42`; `src/app/products/page.tsx:25`; `src/app/suppliers/SuppliersClient.tsx:14`; `src/app/suppliers/[id]/page.tsx:11`; `src/lib/useImageUpload.tsx:2`; lazy reference `src/app/jobs/JobsBody.tsx:88` | **Med** — route JS/TTI | S / Low | **Quick win #4** |
| 5 | **28 pages me blocking `await loadStaffSeed`** — headers/page shell DB resolve ke baad flush hote hain. | `src/lib/server-seed.ts:42-60`; `src/components/SeedStream.tsx:6-19`; examples `src/app/reports/ledger/page.tsx:32-40`, `src/app/attendance/page.tsx:15`, `src/app/messages/page.tsx:17`, `src/app/reports/daily-income/page.tsx:22-24` | **High nav gain** | M / Low | **Quick win #5** — existing pattern copy karo (`src/app/jobs/new/layout.tsx:19-35`) |
| 6 | **Waterfalls**: suppliers detail 5 serial RTT; settings 4 serial waves; `/api/client/ledger` me 2 serial reads pehle, phir `Promise.all`. | `src/app/suppliers/[id]/page.tsx:203,222,266,277,290`; `src/app/settings/page.tsx:150,156,214,237`; `src/app/api/client/ledger/route.ts:36-46` | **Med** | S / Low | **Quick win #6** |
| 7 | **Chunk warm-up bandwidth**: idle par recharts + modals download; dobara reverse gap bhi hai — sirf 2 call sites. | `src/lib/chunkWarmup.ts:15-53`; `src/app/clients/components/ClientsBody.tsx:133-142`; `src/app/jobs/JobsBody.tsx:430-438` | **Med** | S / Low | **Gate first** (`saveData`/`2g` par skip), phir selective expand |
| 8 | **CI me perf regression gate nahi**: `perf:check`, bundle budget, precache budget — koi nahi. | `.github/workflows/ci.yml:26-56`; `scripts/perf-budget.mjs:8-16`; `package.json:21` | **Med (prevention)** | S-M / Low | **Nightly/manual se shuru karo**, PR-block nahi |
| 9 | **SSR shell boot-gate** high-impact par high-risk. | `src/lib/ssr-shell.ts:19`; `src/app/RootClient.tsx:1504-1519`; runtime `/jobs` TTFB 45ms / FCP 7.3s | **High perceived speed** | M-L / **High** | **Owner-gated, alag rollout** |
| 10 | **RSC gap**: 35 client pages bina segment layout seed; Phase B 3 reports + Phase C 5 lists backlog me hain. | `src/app/settings/page.tsx`, `src/app/users/page.tsx`, `src/app/services/page.tsx`, `src/app/reports/daily-*/page.tsx` etc. | **Med** | M-L / Low | **Deferred** — hot subset pehle |
| 11 | **Monolith views**: `clients/[id]/view` 3354L/33 state, `JobsBody` 3224L, `reports/ledger/client` 1882L. React Compiler mitigate karta hai. | `src/app/clients/[id]/view/page.tsx:274`; `src/app/jobs/JobsBody.tsx:3205`; `src/app/reports/ledger/client.tsx:329` | **Low-Med** | L / Med | **Deferred** — INP fail kare to split |
| 12 | `system_info` boot par multiple reads; report filters React Query bypass; `loading.tsx` coverage thin. | `src/app/useAppBoot.ts:98-142`; `src/lib/queries/system-info.ts:12-26`; `src/app/reports/ledger/client.tsx:360-377` | **Low-Med** | M / Low-Med | **P2 batch** |

---

## 4. Mat karo / pehle se deliberate hai

- `staleTimes.dynamic=30s` mat lagao — money app me purana balance 30s tak dikh sakta hai (`next.config.ts:57-63`).
- `optimizePackageImports` mat add karo — lucide/date-fns/recharts Next 16 me default optimized hain.
- Cookie-auth pages par RSC edge caching/revalidate mat karo.
- `/jobs` ke liye “page+enrich single RPC” pehle try ho kar **revert** ho chuka hai (179→377ms).
- `/clients` par server-side pagination / payload trim bhi reject ho chuka hai.
- SidebarNav extraction **dropped** hai (desktop nav flash, ROI nahi); dobara propose mat karo.
- React Query “missing” wala purana doc galat hai — `package.json:50` me already hai.
- SSR content ko splash ke peeche chhupana, Radix shell split, `/_next/static` par SWR — sab reject ho chuke hain.

---

## 5. Suggested sequence

1. **Wave 1 (low risk, high payoff):** #1 precache trim + #2 icons + #3 Capacitor + #4 modal lazy.
2. **Wave 2 (navigation):** #5 SeedStream conversion + #6 waterfall parallelize + #7 warm-up gate.
3. **Wave 3 (guardrails):** #8 CI gates — pehle nightly/manual, thresholds stable hone par PR gate.
4. **Alag approval chahiye:** #9 SSR shell Stage 2/3.
5. **Backlog me rakh do:** #10 RSC Phase B/C, #11 monolith split, #12 P2 batch.

Gate har wave ke baad: `npm run typecheck`, `npm run lint`, focused tests, `npm run build` (test-env ke saath), aur test DB par `npm run perf:check` (Chrome CDP + staff creds local env se; credentials print/commit nahi). Schema change nahi hai, isliye `npm run verify:data` required nahi — par build env live DB ko na chhue, isliye build sirf test-env overrides ke saath chalana hai.
