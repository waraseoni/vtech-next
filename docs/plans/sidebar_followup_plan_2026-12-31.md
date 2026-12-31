# Sidebar Follow-up — Implementation Plan (2026-12-31)

**Status:** Implemented (2026-12-31) — P1, P2, P3 done.
Findings: `docs/SIDEBAR_FOLLOWUP_FINDINGS_2026-12-31.md`.
Base change: `30f1cc57` (classic/grouped menu + footer toggle).
Rules: koi DB/table/column change nahi, koi route/URL change nahi, koi module
key change nahi. Naya searchable field ya naya route nahi, isliye AI prompt
(`gemini-tools.ts`) change nahi hota.

---

## Scope (value order me pehle 3)

1. **P1 — Submenu route change par auto-open** (F1)
2. **P2 — Role-based default layout** (F2)
3. **P3 — Orphan report pages ko `/reports` hub me link** (F3)

F4 (quick search, tests, hint, etc.) is plan me nahi.

---

## P1 — Submenu route change par auto-open

**File:** `src/components/SidebarNav.tsx`

- Ek chhota helper `pathMatchesSubmenu(def, pathname)` banao:
  - `def.basePath` ho to `pathname.startsWith(def.basePath)` (ya `pathname === def.basePath`).
  - `def.matchPaths` me `pathname === p || pathname.startsWith(p + "/")`.
  - Yahi logic abhi `useState` initializer me hai; helper me nikaal kar dono
    jagah use karo (duplicate nahi).
- `SidebarSubMenu` me `useEffect(() => { if (pathMatchesSubmenu(def, pathname)) setOpen(true); }, [pathname, def])`.
- Behaviour:
  - Route is submenu ke andar aaya → khul jaye.
  - User ne khud band kiya aur route wahi hai → dobara nahi khulega (effect
    sirf `pathname` / `def` change par chalta hai).
  - User ne khola hua submenu aur doosre route par gaye → band nahi karenge
    (state waisi hi rahegi).
  - Layout switch (`classic` ↔ `grouped`) par `def` object badalta hai →
    effect chalega aur current route wala submenu khul jayega. Ye theek hai.

**QA:** Navbar search ya URL se `/reports/cash-flow` kholo → Reports khula ho
aur "Cash Flow" active dikhe. Dono layouts me. `/jobs` par classic me Jobs in
Shop band rahe (uska match nahi), grouped me Jobs khula ho.

---

## P2 — Role-based default layout

**Files:** `src/hooks/useSidebarMenu.ts`, `src/app/RootClient.tsx`

- `useSidebarMenu(defaultLayout: SidebarMenuLayout = "classic")`:
  - `read()` do tarah ka result de: stored value (`"classic"` / `"grouped"`) ya
    `null` (kuch save nahi).
  - `menuLayout = stored ?? defaultLayout`.
  - `defaultLayout` badle (profile load hone par) aur kuch stored na ho → naya
    default lagao.
  - Multi-tab sync me `e.newValue` null ho → `defaultLayout` par wapas.
  - Toggle hamesha explicit value save kare (stored choice default ko overrule
    kare).
- `RootClient.tsx`:
  - `const defaultMenuLayout: SidebarMenuLayout = isAdmin ? "grouped" : "classic";`
    (isAdmin me admin + developer dono aate hain). Profile load hone se pehle
    `isAdmin` false hai, isliye hook ko `defaultLayout` pass karo aur hook
    effect me profile aane par update karega.
  - Client role ka menu fixed hai; toggle nahi dikhta.
- localStorage key wahi: `vtech_sidebar_menu`. Value wahi: `"classic"` /
  `"grouped"`. Koi migration nahi.

**QA:**

- Fresh browser (localStorage empty), admin login → grouped menu.
- Fresh browser, staff login → classic menu.
- Admin toggle karke classic kare → reload ke baad classic rahe (stored choice).
- Staff toggle karke grouped kare → reload ke baad grouped rahe.

---

## P3 — Orphan report pages ko `/reports` hub me link

**File:** `src/app/reports/page.tsx` (sirf `REPORTS` list)

- Finance & Accounts category me 2 naye cards:
  1. **Daily Payments** → `/reports/daily-payments` — "Din ka payment collection — mode-wise, date change ke saath."
  2. **Client Payment Report** → `/reports/client-payment` — "Client-wise payments, date range aur client search ke saath."
- Icons: `Receipt` aur `Wallet` (lucide-react se import).
- `/reports/activity` ko link nahi karna (duplicate candidate — owner decision).
- `/settings/geofence-permits` Settings page se already linked hai — kuch nahi.

**QA:** Sidebar → Reports → All Reports → dono cards dikhein aur sahi page
khulein.

---

## Checks

- `npx prettier --check` changed files
- `npx eslint` changed files
- `npx tsc --noEmit`
- `npm run build`
- Browser: P1, P2, P3 ke QA steps

## Status / QA result (2026-12-31)

- P1: `pathMatchesSubmenu` helper + `useEffect` on `pathname`/`def` in `SidebarSubMenu`. Browser: `/reports` par Reports band karke hub card se `/reports/cash-flow` khula → Reports khud khula, Cash Flow active.
- P2: `useSidebarMenu(defaultLayout)` — stored choice > role default. Browser: admin fresh browser → grouped (localStorage khali); admin ne classic toggle kiya → reload par classic raha; staff fresh → classic.
- P3: `/reports` hub me Daily Payments aur Client Payment Report cards. Browser: dono cards hub par dikhe.
- Checks: prettier, eslint, `tsc --noEmit`, `npm run build` pass.
- Skipped: `/reports/activity` link nahi kiya (duplicate candidate); hub ka duplicate Business Summary/Vyapar Darpan card nahi chheda.

## Not touched

Routes, DB, module keys, role rules, AI prompt, client menu, mobile bottom
tabs, `nav.config.ts`.
