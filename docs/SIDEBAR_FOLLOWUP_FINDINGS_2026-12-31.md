# Sidebar Follow-up — Findings (2026-12-31)

Sidebar classic/grouped toggle change (`30f1cc57`) ke baad ke follow-up
findings. Implementation plan: `docs/plans/sidebar_followup_plan_2026-12-31.md`.

**Status (2026-12-31):** F1, F2 aur F3 (daily-payments + client-payment cards)
implement ho gaye. F3 ka `/reports/activity` item owner decision ke liye khula
hai; hub ka duplicate card nahi chheda.

---

## F1. Submenu route change par khud nahi khulta (medium-high value, low effort)

**Kahan:** `src/components/SidebarNav.tsx` → `SidebarSubMenu`.

**Kya hota hai:** Submenu ka `open` state sirf pehli baar (`useState` initializer)
pathname se tay hota hai. Uske baad route badalne par state wahi rehti hai.

**Asar:**

- Navbar search (Ctrl+K) se `/reports/cash-flow` jaane par Reports accordion
  band rehta hai. Active link dikhta hi nahi.
- Browser back/forward, bookmark ya URL seedha kholne par bhi wahi.
- Ye purane menu me bhi tha, par naye grouped menu me submenus zyada hain
  (Jobs, Reports, Inventory, System), isliye zyada dikhega.

**Kya chahiye:** `pathname` badalne par agar current route is submenu ke
`basePath` ya `matchPaths` me aata hai to submenu khul jaye. User ne khud
band kiya ho aur route wahi ho to zabardasti kholna nahi chahiye.

---

## F2. Default layout sabke liye classic hai (high value, low effort)

**Kahan:** `src/hooks/useSidebarMenu.ts`, `src/app/RootClient.tsx`.

**Kya hota hai:** Pehli baar aane wale sabhi users (admin bhi) ko classic menu
dikhta hai. Naya grouped menu sirf toggle dhoondhne par milta hai.

**Asar:** Naye grouped menu ka fayda (Jobs/Jobs in Shop ek jagah, Customers me
Client Ledger/Loans, Reports ka naya order) admin ko bina toggle kiye nahi
milta. Staff ke paas items kam hain (7 links + 2 submenu), unhe grouped se
zyada farak nahi padta.

**Kya chahiye:** Default role ke hisaab se:

- Admin / developer → `grouped`
- Staff (aur baaki) → `classic`

User ne ek baar toggle kiya to wahi choice (localStorage) hamesha default ko
overrule kare.

---

## F3. Menu/hub se reach na hone wale pages (medium-high value, low-medium effort)

Sidebar me nahi hain aur `/reports` hub (`src/app/reports/page.tsx`) se bhi
link nahi hain aise pages:

| Page                         | Kahan se reachable hai abhi         | Faisla                                                                                                                                                             |
| ---------------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/reports/daily-payments`    | Sirf `/payments` page ke ek link se | `/reports` hub me card add karo                                                                                                                                    |
| `/reports/client-payment`    | Kahin se nahi (orphan)              | `/reports` hub me card add karo                                                                                                                                    |
| `/reports/activity`          | Kahin se nahi (orphan)              | Abhi link na karo — `/activity-logs` (sidebar Activity Log) jaisa hi purpose; double page hai. Owner decision: delete/redirect karna hai ya alag report rakhni hai |
| `/settings/geofence-permits` | Settings page se link hai           | Kuch nahi chahiye                                                                                                                                                  |

Hub se pehle se reachable (koi action nahi): `/reports/supplier-purchases`,
`/reports/stock-valuation`, `/reports/daily-income`, `/reports/financial-report`,
`/reports/technician-performance`.

**Chhota extra observation:** `/reports` hub me "Business Summary" aur "Vyapar
Darpan" do cards ek hi href (`/reports/vyapar-darpan`) par jaate hain. Is plan
me nahi chheda; alag chhota cleanup ho sakta hai.

---

## F4. Aage ke liye (is plan me nahi)

Sidebar me quick search/filter, gate/layout parity unit tests, naye menu ka
first-time hint, mobile shortcuts alignment, pinned/recent items,
cross-device preference (DB change chahiye). Detail: pichhli conversation ka
ranking.
