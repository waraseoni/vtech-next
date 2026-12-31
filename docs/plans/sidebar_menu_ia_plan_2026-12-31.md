# Sidebar Menu — Group aur Kram ka Plan (2026-12-31)

**Status:** Implemented (2026-12-31) — classic/grouped menu + footer toggle live hain. Neeche ke future items pending hain.
**Scope:** `SidebarNav` in `src/app/RootClient.tsx` ka menu structure (items, groups, order, labels) + Classic/New menu toggle ka design (§4).
**Out of scope:** routes, URL, DB, module keys (`src/lib/modules.ts`), role rules, mobile bottom tabs (`src/config/nav.config.ts`). In sab me koi badlav nahi.

---

## 1. Abhi ka menu (admin view, top se bottom)

| #   | Kya dikhta hai          | Type    | Route / children                                                                                                                                                                                                                                                                                 |
| --- | ----------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Dashboard               | link    | `/dashboard`                                                                                                                                                                                                                                                                                     |
| 2   | Attendance              | link    | `/attendance`                                                                                                                                                                                                                                                                                    |
| 3   | Messages (unread badge) | link    | `/messages`                                                                                                                                                                                                                                                                                      |
| 4   | Jobs                    | link    | `/jobs`                                                                                                                                                                                                                                                                                          |
| 5   | Sales                   | link    | `/direct-sales`                                                                                                                                                                                                                                                                                  |
| 6   | Clients                 | link    | `/clients`                                                                                                                                                                                                                                                                                       |
| 7   | Enquiries               | link    | `/inquiries`                                                                                                                                                                                                                                                                                     |
| —   | **Operations**          | section |                                                                                                                                                                                                                                                                                                  |
| 8   | Jobs in Shop            | submenu | Jobs in Shop `/reports/pending-jobs`, Waiting for Parts `/reports/parts-pending`, Daily Done Report `/reports/daily-done`                                                                                                                                                                        |
| —   | **Customer**            | section |                                                                                                                                                                                                                                                                                                  |
| 9   | Customer Report         | submenu | Top Customers `/reports/top-customers`, Delivered Report `/reports/delivered`, Due Reminders `/reports/due-reminders`                                                                                                                                                                            |
| 10  | Estimate                | link    | `/estimates`                                                                                                                                                                                                                                                                                     |
| —   | **Inventory**           | section |                                                                                                                                                                                                                                                                                                  |
| 11  | Inventory               | submenu | Stock Overview, Products, Suppliers, Purchase Orders, Supplier Dues, Stocktake, BOM Check, Locations, Location Hierarchy, Spare Finder, Requirement List, Oversold Stock                                                                                                                         |
| —   | **Finance**             | section |                                                                                                                                                                                                                                                                                                  |
| 12  | Finance                 | submenu | Overview, Payments, Expenses, Salary, Advance, Client Ledger, Client Loans, Lenders                                                                                                                                                                                                              |
| —   | **People**              | section |                                                                                                                                                                                                                                                                                                  |
| 13  | People                  | submenu | Staff, Commission, Service Catalog, Bahar Se Hua Kaam                                                                                                                                                                                                                                            |
| —   | **Reports**             | section |                                                                                                                                                                                                                                                                                                  |
| 14  | Reports                 | submenu | Overview: All Reports, Vyapar Darpan · Financial: Accounting Dashboard, Balance Sheet, Cash Flow, Business Ledger, Monthly Profit, Yearly Report, Loan Report · Sales & Service: Daily Sales, Daily Service, Monthly Sales, Custom Sales, Custom Service, Parts vs Service · Audit: Activity Log |
| —   | **System**              | section |                                                                                                                                                                                                                                                                                                  |
| 15  | Service Center          | link    | `/settings/service-center`                                                                                                                                                                                                                                                                       |
| 16  | System                  | submenu | Users, Settings, Service Center, Website Content, Login Throttle, WA Templates, Backup, Images, Clear Cache                                                                                                                                                                                      |
| 17  | Developer               | submenu | Seller Portal, Developer, MariaDB Sync, DB Tools                                                                                                                                                                                                                                                 |

Staff (non-admin) ko sirf items 1–7 dikhte hain. Client ko alag 3-item menu (`Meri Repairs`, `Meri Payments`, `Meri Ledger`) — wo theek hai, is plan me nahi chheda.

---

## 2. Abhi ki dikkatein (karan ke saath)

1. **Jobs do jagah bat gaya hai.** Top par `Jobs` link hai, aur alag `Operations` section me `Jobs in Shop` submenu (jisme Daily Done Report bhi hai). User ko samajh nahi aata kaunsa "Jobs" kahan le jaata hai. Jobs list aur uske status views (pending, parts-pending, daily done) ek hi jagah hone chahiye.
2. **Estimate galat group me hai.** Estimate Sales module ka hissa hai (`MODULE_TO_ROUTE.sales` me `/estimates` hai), par menu me Customer ke neeche hai. Customer group me hone se lagta hai ye customer master hai.
3. **Single-item sections.** Operations aur Customer section me sirf ek-ek submenu hai. Do header lines sirf jagah le rahe hain.
4. **Service Center duplicate hai.** System section me direct link hai aur System submenu ke andar bhi. Ek hi page ke do entry points confuse karte hain.
5. **Finance ka order random hai.** Overview, Payments, Expenses, Salary, Advance, Client Ledger, Client Loans, Lenders — na paisa aane ka kram, na jaane ka, na credit ka. Salary/Advance staff payroll hain, Lenders/Client Loans credit hain, ye mix ho gaye hain.
6. **Module gating aur group match nahi karte.**
   - `Client Ledger` (`/clients-admin`) aur `Client Loans` (`/client-loans`) menu me Finance ke neeche hain, par route guard me ye `clients` module ke hain. Agar `finance` on ho aur `clients` off, to menu link dikhega par page block hoga.
   - `Salary` (`/mechanics/salary`) menu me Finance ke neeche hai, par route guard me `people` module ke under aata hai.
   - `Advance` (`/advance`) staff ka advance hai (mechanic_id parade hai), par route guard me `finance` module ke under hai — isliye menu me Finance hi rehne do jab tak module map na badle.
     In mismatch ki wajah se menu group aur license modules ulte pad jaate hain.
7. **People ka order ulta hai.** Staff, Commission (report), Service Catalog (master data), phir Bahar Se Hua Kaam (report). Master data (Service Catalog) sabse last me hona chahiye, aur reports staff ke saath.
8. **Reports submenu lamba hai (~18 items).** Andar ke chhote headings (Overview / Financial / Sales & Service / Audit) achha pattern hai, par order daily-use se nahi, financial pehle hai.
9. **Menu me nahi hain par pages maujood hain (decision chahiye):**
   - Reports: `/reports/daily-payments`, `/reports/daily-income`, `/reports/client-payment`, `/reports/financial-report`, `/reports/stock-valuation`, `/reports/supplier-purchases`, `/reports/technician-performance`, `/reports/activity`
   - Settings: `/settings/geofence-permits`
   - In sab ke liye pehle check karo ki `/reports` hub page se reachable hain ya nahi. Reachable hain to sidebar me add karne ki zaroorat nahi. Nahi hain to Reports/System submenu me ek line add karo (ya `/reports` hub me card add karo).
10. **Spelling:** label `Enquiries`, route `/inquiries`. Chhota hai, par ek hi spelling (`Enquiries`) UI me har jagah rakho.

---

## 3. Sujhavit menu (admin view, top se bottom)

Har group = ek module key (`src/lib/modules.ts`), taaki license toggle aur menu ek saath chalein.

### Top block (koi header nahi) — sabhi logged-in users, daily use

1. **Dashboard** — `/dashboard`
2. **Messages** (unread badge) — `/messages` (LITE me hidden, jaisa abhi)
3. **Attendance** — `/attendance`

Karan: staff ke paas sirf yahi top block hai. Isliye ye items staff ke liye top par hi rehte hain, admin ke liye bhi.

### Operations (modules: `jobs`, `sales`) — kaam ka flow

Order: lead → quote → sale → job → job status.

4. **Enquiries** — `/inquiries` (lead entry sabse pehle)
5. **Estimates** — `/estimates` (admin + `sales`; quote sale se pehle)
6. **Sales** — `/direct-sales` (`sales`)
7. **Jobs** — submenu (`jobs`):
   1. All Jobs — `/jobs`
   2. Jobs in Shop — `/reports/pending-jobs`
   3. Waiting for Parts — `/reports/parts-pending`
   4. Daily Done Report — `/reports/daily-done`
   5. Delivered Report — `/reports/delivered` (move from Customer Report: ye jobs ke delivery ka report hai)

Karan: Jobs list aur uske teeno status views ek hi submenu me. "Jobs" aur "Jobs in Shop" ke do entry points khatam. Staff ke liye Jobs ka seedha link `/jobs` bana rehta hai (staff ko submenu ka mandatory nahi — role ke hisaab se direct link ya submenu, implementation me tay karo).

### Customers (module: `clients`)

8. **Clients** — `/clients`
9. **Client Ledger** — `/clients-admin` (Finance se move — route guard bhi `clients` module par hai)
10. **Client Loans** — `/client-loans` (Finance se move — route guard bhi `clients` module par hai)
11. **Customer Report** — submenu:
    1. Top Customers — `/reports/top-customers`
    2. Due Reminders — `/reports/due-reminders`

Karan: customer master, uska ledger/loan, phir customer reports — ek hi jagah. Finance se ledger/loans hatne se module mismatch bhi fix hota hai.

### Inventory (module: `inventory`) — stock → dhoondho → arrange → audit → kharido → exception

12. **Inventory** — submenu:
    1. Stock Overview — `/inventory` (admin)
    2. Products — `/products`
    3. Spare Finder — `/inventory/locate` (roz ka kaam, isliye upar)
    4. Locations — `/inventory/locations`
    5. Location Hierarchy — `/inventory/locations/manage` (admin)
    6. BOM Check — `/inventory/bom-check`
    7. Stocktake — `/inventory/stocktake` (admin)
    8. Purchase Orders — `/inventory/purchase-orders` (admin)
    9. Suppliers — `/suppliers` (admin)
    10. Supplier Dues — `/reports/supplier-dues` (admin)
    11. Requirement List — `/reports/requirement-list` (admin)
    12. Oversold Stock — `/reports/oversold` (admin)

Karan: pehle stock dikhna, phir part dhoondhna, location, checking, phir purchasing, phir pending/exception lists. Abhi BOM Check, Locations, Spare Finder beech me bikhre hain.

### Finance (module: `finance`) — paisa aana → paisa jaana → credit

13. **Finance** — submenu:
    1. Overview — `/back-office`
    2. Payments — `/payments`
    3. Expenses — `/expenses`
    4. Advance — `/advance` (staff advance hai, par route `finance` module par gated hai — isliye yahan rakho)
    5. Lenders — `/lenders`

Karan: payments (andar), expenses/advance (bahar), lenders (credit). Client Ledger/Loans Customers me chale gaye. Salary People me chala gaya (route bhi `people` module par hai).

### People (module: `people`) — staff → payout → outside work → catalog

14. **People** — submenu:
    1. Staff — `/mechanics`
    2. Salary — `/mechanics/salary` (Finance se move)
    3. Commission — `/mechanics/commission`
    4. Bahar Se Hua Kaam — `/reports/outside-work`
    5. Service Catalog — `/services` (master data, sabse last)

Karan: staff list, uske paise (salary, commission), bahar ka kaam, aur master data last me. Salary route `people` module par gated hai, isliye yahan.

### Reports (module: `reports`) — overview → sales/service → financial → audit

15. **Reports** — submenu (order badla, items wahi):
    - Overview: All Reports, Vyapar Darpan
    - Sales & Service: Daily Sales, Daily Service, Monthly Sales, Custom Sales, Custom Service, Parts vs Service
    - Financial: Accounting Dashboard, Balance Sheet, Cash Flow, Business Ledger, Monthly Profit, Yearly Report, Loan Report
    - Audit: Activity Log

Karan: daily reports (sales/service) upar, mahine/audit ke reports neeche. Missing report pages (§2.9) ka faisla isi group me hoga.

### System (admin) — config → access → data

16. **System** — submenu:
    1. Settings — `/settings`
    2. Service Center — `/settings/service-center` (top ka duplicate direct link hatao)
    3. Website Content — `/settings/website`
    4. WA Templates — `/settings/whatsapp-templates`
    5. Geofence Permits — `/settings/geofence-permits` (naya — §2.9 check ke baad)
    6. Users — `/users`
    7. Login Throttle — `/settings/throttle`
    8. Backup — `/backup`
    9. Images — `/images`
    10. Clear Cache (button)

Karan: pehle roz ki settings, phir access control, phir data tools.

### Developer (bottom)

17. **Developer** — submenu (jaisa abhi): Seller Portal, Developer, MariaDB Sync, DB Tools.

---

## 4. Classic / New Menu Toggle — design

Goal: purana menu (`classic`) aur naya grouped menu (`grouped`) dono available rahein. User ek toggle se switch kar sake. Abhi koi code change nahi.

### 4.1 Ek hi item list, do layout

- **Ek data source:** naya file `src/config/sidebar-items.ts` (ya `RootClient.tsx` ke andar const, move ke waqt alag file). Har item me: `key`, `label`, `href`, `icon`, `type` (`link` | `submenu`), `children`, `adminOnly`, `module`, `liteHidden`, `badge`.
- **Gate ek hi jagah:** `isItemVisible(item, ctx)` — role (admin/staff/client), module (`isModuleEnabled`), LITE. Dono layouts isi se filtered list banate hain. Kisi item ka gate do jagah nahi likha jayega.
- **Do renderer:**
  - `ClassicSidebar` — aaj ka waisa hi output (top links + Operations/Customer/Inventory/Finance/People/Reports/System sections), item list se render.
  - `GroupedSidebar` — §3 wala naya grouped layout, usi item list se.
- Classic renderer ka output abhi ke JSX jaisa hi rahe (same order, same labels, same icons, same gates), taaki switch karne par purane users ko kuch ajeeb na lage.

### 4.2 Toggle ki jagah

- Desktop sidebar footer: version line ke paas ek chhota button (collapse control ke paas). Collapsed (icons-only) mode me sirf icon + tooltip.
- Mobile drawer footer: wahi toggle, version line ke paas.
- Label clear: current style ke hisaab se button par `Classic menu` ya `Grouped menu` (tooltip: `Switch to ...`).
- Client role ko toggle nahi dikhega (client ka 3-item menu fixed hai).

### 4.3 Preference storage

- `localStorage` key: `vtech_sidebar_menu`, values `"classic"` | `"grouped"` (existing `vtech_sidebar_collapsed` ke saath consistent).
- Naya hook `src/hooks/useSidebarMenu.ts` (pattern: `src/hooks/useDensity.ts`): default `"classic"`, setter state + `localStorage` dono update kare.
- Key missing ya value galat ho to default `"classic"`.
- Default `"classic"` rakhne se purane users ke liye kuch nahi badalta; naya style opt-in hai.
- No DB column, no API, no migration, no backup contract change. Preference per browser/device hai, user account ke saath sync nahi hoti.
- `ClearCacheButton` / hard reload se ye preference reset na ho.

### 4.4 Mobile drawer

- Desktop aur mobile drawer dono ek hi `SidebarNav` (renderer) use karte hain. Toggle state `RootClient` me ho, isliye dono ek saath update honge.
- Mobile drawer footer me toggle click karne par drawer band na ho; layout turant badle.
- Drawer band ho tab bhi preference bani rahe. `drawerOpenedOnce` lazy mount jaisa hi rahe.

### 4.5 Dono layouts me kya same rahega

- Routes, icons, role gates, module gates, LITE rules, unread badge, active highlight, collapsed tooltip, Clear Cache button, Developer section.
- Sirf item ka group/order/label badalta hai (jaisa §3 me hai).
- Client sidebar, mobile bottom tabs, `nav.config.ts` shortcuts, AI prompt — koi change nahi.

### 4.6 Switch behaviour

- Pehli baar: `classic`.
- Toggle: instant, no reload, no server call.
- Dono layouts me har page reachable ho.
- Aage jab team ready ho, default `"grouped"` karna hook me one-line change hoga — wo alag decision hai.

### 4.7 Tradeoffs aur risks

- Do renderer maintain karni padengi. Isliye items ek data file me, gates ek function me, renderer me sirf layout/wrapping.
- Support sawal aa sakte hain ("mere menu me ye page nahi tha"). Toggle label clear rakho aur dono layouts me sab links do.
- Testing dono layouts × roles × module off × collapsed × mobile.

### 4.8 Andaza (approve hone par)

- Item list + visibility function + `useSidebarMenu` hook + toggle UI: ~0.5 din.
- Classic renderer item list se + current output se match: ~0.5 din.
- Grouped renderer: ~0.5–1 din.
- QA (dono layouts, admin/staff, mobile): ~0.5 din.

---

## 5. Purana → naya mapping

| Purana                                                         | Naya                                      |
| -------------------------------------------------------------- | ----------------------------------------- |
| Top: Dashboard, Attendance, Messages                           | Top block (same order)                    |
| Top: Jobs                                                      | Operations → Jobs submenu                 |
| Top: Sales                                                     | Operations (item 6)                       |
| Top: Enquiries                                                 | Operations (item 4)                       |
| Top: Clients                                                   | Customers (item 8)                        |
| Operations → Jobs in Shop submenu                              | Operations → Jobs submenu ke andar        |
| Operations → Waiting for Parts, Daily Done                     | Operations → Jobs submenu ke andar        |
| Customer → Customer Report → Delivered Report                  | Operations → Jobs submenu ke andar        |
| Customer → Customer Report → Top Customers, Due Reminders      | Customers → Customer Report               |
| Estimate                                                       | Operations (item 5)                       |
| Inventory section + Inventory submenu                          | Inventory (order badla)                   |
| Finance → Overview, Payments, Expenses, Advance                | Finance (same)                            |
| Finance → Lenders                                              | Finance (item 5)                          |
| Finance → Client Ledger, Client Loans                          | Customers (item 9, 10)                    |
| Finance → Salary                                               | People (item 2)                           |
| People → Staff, Commission, Bahar Se Hua Kaam, Service Catalog | People (order badla)                      |
| Reports (items wahi)                                           | Reports (sub-groups ka order badla)       |
| Service Center (direct link)                                   | System submenu ke andar (duplicate hatao) |
| System (items wahi + naya Geofence Permits check)              | System (order badla)                      |
| Developer                                                      | Developer (same, sabse neeche)            |

---

## 6. Implementation plan (jab approve ho)

**Phase 0 — Faisle (code se pehle)**

- [x] Confirm karo: Delivered Report Jobs ke andar jaye ya Customer Report me rahe (plan me Jobs rakha hai).
- [x] Confirm karo: Client Ledger/Loans Customers me shift ho (plan haan).
- [x] Check karo: §2.9 ke missing pages `/reports` hub se reachable hain ya nahi. Fayda: abhi skip — sidebar me naye report links add nahi kiye.
- [x] Geofence Permits sidebar me chahiye ya sirf Settings page se link kaafi hai. Faisla: abhi skip — sidebar me add nahi kiya.
- [x] Confirm karo: default layout `classic` rahe (plan haan).

**Phase 1 — Item list + classic renderer** (ho gaya)

- [x] Item list: `src/config/sidebar-items.ts` (leaves + gate flags + dono layouts).
- [x] `isLeafVisible` / `isSubmenuVisible` ek hi jagah (`src/components/SidebarNav.tsx`).
- [x] `SidebarNav` renderer item list se aaj ka exact classic menu banata hai.
- [x] Client menu alag hi rehta hai (fixed 3 items, toggle nahi).

**Phase 2 — Grouped renderer** (ho gaya)

- [x] `GROUPED_SIDEBAR_LAYOUT` §3 ke hisaab se: groups, order, submenus (items list hi use karte hain).
- [x] Har group ka gate waisa hi hai jo route/module ka pehle tha.
- [x] Operations me `Jobs` submenu; Customer Report se Delivered Report nikaal kar Jobs me; Finance se Client Ledger/Loans/Salary nikaal kar Customers/People me; Service Center ka duplicate link hata diya.

**Phase 3 — Toggle + storage** (ho gaya)

- [x] `src/hooks/useSidebarMenu.ts` (localStorage key `vtech_sidebar_menu`, default `classic`, multi-tab sync bhi).
- [x] State `RootClient` me; desktop sidebar footer aur mobile drawer footer me `SidebarMenuToggle`.
- [x] Collapsed mode me icon + tooltip; mobile drawer me click par drawer band nahi hota.
- [x] Client role ko toggle nahi dikhta.
- [x] `ClearCacheButton` / hard reload preference ko reset nahi karte (hardRefresh `vtech_*` settings preserve karta hai).
- [x] Note: `SidebarNav` pehle hi `src/components/SidebarNav.tsx` me nikal diya (Phase 5 ka pehla item).

**Phase 4 — Labels (optional, alag commit)**

- [x] `Jobs in Shop` submenu title classic me wahi; grouped me parent "Jobs" hai aur andar ka item "Jobs in Shop" hi.
- [x] `Enquiries` spelling consistent hai.
- [ ] `Reports` ke andar ke chhote headings ka font 8px se 9px — skip (visual unchanged).

**Phase 5 — Future (abhi nahi)**

- [x] `SidebarNav` ko `src/components/SidebarNav.tsx` me move karo — ho gaya.
- [ ] Module map mismatch: `/advance` ko `people` me shift karna hai ya nahi — alag plan/decision. Abhi Finance me hi rahega.
- [ ] Missing report pages ko sidebar me add karna hai ya `/reports` hub me card — abhi skip.
- [ ] Default `"classic"` se `"grouped"` karna hai ya nahi — baad ka decision.

**Rules**

- Koi route, URL, DB table/column, RPC, module key, role rule nahi badlega.
- Client sidebar aur mobile bottom tabs nahi badlenge.
- `nav.config.ts` (shortcuts + mobile tabs) me koi change nahi.

---

## 7. QA checklist (dono layouts)

- [x] Admin login, `classic`: menu aaj jaisa hi (order, labels, icons, active highlight, sab links khulte hain). — Browser me structure match hua.
- [x] Admin login, `grouped`: har group §3 ke order me, har link khulta hai, active highlight sahi. — Browser me poora expanded structure match hua; ek link (`Clients`) click karke active highlight check hua.
- [x] Staff login (Preeti), dono layouts: sirf Dashboard, Messages, Attendance, Jobs, Sales, Clients, Enquiries dikhein; Jobs `/jobs` par jaye. — Browser me grouped/classic dono check hue; grouped me Clients `/clients` par gaya.
- [x] Developer role: Developer submenu items waise hi (dono layouts). — Admin grouped/classic me Developer items check hue.
- [ ] License modules: `finance` off + `clients` on → Client Ledger/Loans dikhein aur khulein; `finance` on + `clients` off → wo hide hon. — Code-level gate check; module-off browser test nahi hua.
- [ ] `people` off → Salary/Staff/Commission hide; `people` on → Salary dikhe aur khule. — Module-off browser test nahi hua.
- [ ] Collapsed (icons-only) mode me tooltip labels sahi (dono layouts). — Browser test nahi hua.
- [x] Toggle click: layout turant badle, reload na ho; page refresh ke baad bhi wahi layout rahe. — Admin aur staff dono par check hua.
- [x] Mobile drawer: same layout jo desktop par chuna hai; drawer footer ka toggle kaam kare aur drawer khula rahe. — Admin mobile view me check hua.
- [ ] Client login: koi toggle na dikhe; menu 3 items waisa hi. — Client login available nahi; code guard (`!isClient`) check hua.
- [ ] Clear cache / hard reload ke baad layout preference bani rahe. — Code check: hardRefresh sirf `vtech_brand_logo*` hatata hai; browser click test nahi hua.
- [x] `npm run typecheck`, focused lint, `npm run build`.
- [x] Browser me admin + staff dono ka sidebar, dono layouts me dekha.

## 8. Risk aur rollback

- Risk kam hai: change item list + layout wrappers hai, koi route/DB/logic change nahi.
- Rollback: `RootClient.tsx` + naye `sidebar-items.ts` / `useSidebarMenu.ts` revert; ya `grouped` renderer hata kar sirf classic chhodo.

---

Prepared: 2026-12-31. Koi code file change nahi ki gayi.
