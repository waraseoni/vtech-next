// ─── Sidebar item list (single source of truth) ─────────────────────────────
// Har clickable menu item ek baar yahan define hota hai (label, href, icon,
// active rule, role/module gate). Do layout (classic + grouped) isi list ko
// alag order/group me render karte hain — items/gates duplicate nahi hote.
// Detail: docs/plans/sidebar_menu_ia_plan_2026-12-31.md
import {
  Activity,
  AlertTriangle,
  BarChart2,
  Boxes,
  CalendarCheck,
  CalendarClock,
  ClipboardList,
  Clock,
  Code2,
  Coins,
  CreditCard,
  Database,
  DollarSign,
  FileText,
  FolderOpen,
  Globe,
  HandCoins,
  HelpCircle,
  History,
  Images,
  KeyRound,
  Landmark,
  Layers,
  LayoutDashboard,
  ListChecks,
  MapPin,
  MessageSquare,
  Package,
  PackageX,
  PieChart,
  Receipt,
  RefreshCw,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  Terminal,
  Toolbox,
  TrendingUp,
  Truck,
  Users,
  UsersRound,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import type { ModuleKey } from "@/lib/modules";

export type SidebarLeaf = {
  label: string;
  /** Custom button (ClearCacheButton) ke liye href nahi hota. */
  href?: string;
  icon?: LucideIcon;
  /** Sub-link icon ka colored class (jaise "text-amber-400"). */
  iconClass?: string;
  /** Active highlight: exact (default) ya path ke aage wale pages par bhi. */
  prefix?: boolean;
  adminOnly?: boolean;
  module?: ModuleKey;
  hideInLite?: boolean;
  /** Top link par unread messages badge. */
  badge?: "messages";
  sellerOnly?: boolean;
  devOnly?: boolean;
  custom?: "clearCache";
  activeCheck?: (pathname: string) => boolean;
};

const SIDEBAR_LEAF_DEFS = {
  // ── Top / flat links ───────────────────────────────────────────────────────
  dashboard: { label: "Dashboard", href: "/dashboard", icon: LayoutDashboard },
  attendance: { label: "Attendance", href: "/attendance", icon: CalendarCheck },
  messages: {
    label: "Messages",
    href: "/messages",
    icon: MessageSquare,
    hideInLite: true,
    badge: "messages",
  },
  jobs: { label: "Jobs", href: "/jobs", icon: ClipboardList, prefix: true, module: "jobs" },
  sales: {
    label: "Sales",
    href: "/direct-sales",
    icon: ShoppingCart,
    prefix: true,
    module: "sales",
  },
  clients: { label: "Clients", href: "/clients", icon: Users, prefix: true, module: "clients" },
  enquiries: { label: "Enquiries", href: "/inquiries", icon: HelpCircle },
  estimates: {
    label: "Estimate",
    href: "/estimates",
    icon: FileText,
    prefix: true,
    adminOnly: true,
    module: "sales",
  },

  // ── Jobs / job status reports ──────────────────────────────────────────────
  allJobs: { label: "All Jobs", href: "/jobs", icon: ClipboardList, prefix: true },
  jobsInShop: {
    label: "Jobs in Shop",
    href: "/reports/pending-jobs",
    icon: Clock,
    iconClass: "text-amber-400",
  },
  partsPending: {
    label: "Waiting for Parts",
    href: "/reports/parts-pending",
    icon: Boxes,
    iconClass: "text-amber-400",
  },
  dailyDone: { label: "Daily Done Report", href: "/reports/daily-done", icon: ClipboardList },
  delivered: { label: "Delivered Report", href: "/reports/delivered", icon: Truck },

  // ── Customer reports / client money ────────────────────────────────────────
  topCustomers: { label: "Top Customers", href: "/reports/top-customers", icon: Users },
  dueReminders: {
    label: "Due Reminders",
    href: "/reports/due-reminders",
    icon: CalendarClock,
    iconClass: "text-red-400",
  },
  clientLedger: {
    label: "Client Ledger",
    href: "/clients-admin",
    icon: FolderOpen,
    adminOnly: true,
    module: "clients",
  },
  clientLoans: {
    label: "Client Loans",
    href: "/client-loans",
    icon: CreditCard,
    adminOnly: true,
    module: "clients",
  },

  // ── Inventory ──────────────────────────────────────────────────────────────
  stockOverview: {
    label: "Stock Overview",
    href: "/inventory",
    icon: Package,
    iconClass: "text-emerald-400",
    adminOnly: true,
    activeCheck: (p) =>
      p === "/inventory" ||
      (p.startsWith("/inventory/") &&
        !p.startsWith("/inventory/purchase-orders") &&
        !p.startsWith("/inventory/locate") &&
        !p.startsWith("/inventory/stocktake") &&
        !p.startsWith("/inventory/bom-check")),
  },
  products: {
    label: "Products",
    href: "/products",
    icon: Layers,
    iconClass: "text-orange-400",
  },
  suppliers: {
    label: "Suppliers",
    href: "/suppliers",
    icon: Truck,
    iconClass: "text-sky-400",
    adminOnly: true,
  },
  purchaseOrders: {
    label: "Purchase Orders",
    href: "/inventory/purchase-orders",
    icon: FileText,
    iconClass: "text-teal-400",
    adminOnly: true,
  },
  supplierDues: {
    label: "Supplier Dues",
    href: "/reports/supplier-dues",
    icon: Landmark,
    iconClass: "text-emerald-400",
    adminOnly: true,
  },
  stocktake: {
    label: "Stocktake",
    href: "/inventory/stocktake",
    icon: ClipboardList,
    iconClass: "text-cyan-400",
    adminOnly: true,
  },
  bomCheck: {
    label: "BOM Check",
    href: "/inventory/bom-check",
    icon: ListChecks,
    iconClass: "text-violet-400",
  },
  locations: {
    label: "Locations",
    href: "/inventory/locations",
    icon: MapPin,
    iconClass: "text-rose-400",
  },
  locationHierarchy: {
    label: "Location Hierarchy",
    href: "/inventory/locations/manage",
    icon: Settings2,
    iconClass: "text-muted",
    adminOnly: true,
  },
  spareFinder: {
    label: "Spare Finder",
    href: "/inventory/locate",
    icon: MapPin,
    iconClass: "text-amber-400",
  },
  requirementList: {
    label: "Requirement List",
    href: "/reports/requirement-list",
    icon: PackageX,
    iconClass: "text-amber-400",
    adminOnly: true,
  },
  oversold: {
    label: "Oversold Stock",
    href: "/reports/oversold",
    icon: AlertTriangle,
    iconClass: "text-red-400",
    adminOnly: true,
  },

  // ── Finance ────────────────────────────────────────────────────────────────
  financeOverview: {
    label: "Overview",
    href: "/back-office",
    icon: Sparkles,
    iconClass: "text-purple-400",
  },
  payments: { label: "Payments", href: "/payments", icon: Receipt },
  expenses: { label: "Expenses", href: "/expenses", icon: DollarSign },
  salary: { label: "Salary", href: "/mechanics/salary", icon: Coins, adminOnly: true },
  advance: { label: "Advance", href: "/advance", icon: DollarSign },
  myAdvance: { label: "My Advance", href: "/my-advance", icon: HandCoins },
  lenders: { label: "Lenders", href: "/lenders", icon: History },

  // ── People ─────────────────────────────────────────────────────────────────
  staff: {
    label: "Staff",
    href: "/mechanics",
    icon: UsersRound,
    activeCheck: (p) =>
      p.startsWith("/mechanics") && p !== "/mechanics/salary" && p !== "/mechanics/commission",
  },
  commission: { label: "Commission", href: "/mechanics/commission", icon: BarChart2 },
  serviceCatalog: { label: "Service Catalog", href: "/services", icon: Toolbox },
  outsideWork: {
    label: "Bahar Se Hua Kaam",
    href: "/reports/outside-work",
    icon: MapPin,
    iconClass: "text-sky-400",
    adminOnly: true,
  },

  // ── Reports ────────────────────────────────────────────────────────────────
  allReports: {
    label: "All Reports",
    href: "/reports",
    icon: Sparkles,
    iconClass: "text-blue-400",
  },
  vyaparDarpan: {
    label: "Vyapar Darpan",
    href: "/reports/vyapar-darpan",
    icon: PieChart,
    iconClass: "text-amber-400",
  },
  accountingDashboard: {
    label: "Accounting Dashboard",
    href: "/reports/accounting-dashboard",
    icon: Landmark,
    iconClass: "text-cyan-400",
  },
  balanceSheet: { label: "Balance Sheet", href: "/reports/balancesheet", icon: BarChart2 },
  cashFlow: { label: "Cash Flow", href: "/reports/cash-flow", icon: TrendingUp },
  businessLedger: { label: "Business Ledger", href: "/reports/ledger", icon: DollarSign },
  monthlyProfit: {
    label: "Monthly Profit",
    href: "/reports/monthly-profit",
    icon: BarChart2,
    iconClass: "text-emerald-400",
  },
  yearlyReport: { label: "Yearly Report", href: "/reports/yearly", icon: Clock },
  loanReport: { label: "Loan Report", href: "/reports/loan", icon: CreditCard },
  dailySales: { label: "Daily Sales", href: "/reports/daily-sales", icon: ShoppingCart },
  dailyService: { label: "Daily Service", href: "/reports/daily-service", icon: Wrench },
  monthlySales: { label: "Monthly Sales", href: "/reports/monthly-sales", icon: ShoppingCart },
  customSales: { label: "Custom Sales", href: "/reports/custom-sales", icon: ShoppingCart },
  customService: { label: "Custom Service", href: "/reports/custom-service", icon: Wrench },
  partsVsService: {
    label: "Parts vs Service",
    href: "/reports/client-parts-service",
    icon: Wrench,
    iconClass: "text-violet-400",
  },
  activityLog: { label: "Activity Log", href: "/activity-logs", icon: Activity },

  // ── System / Developer ─────────────────────────────────────────────────────
  settings: { label: "Settings", href: "/settings", icon: Settings2 },
  serviceCenter: {
    label: "Service Center",
    href: "/settings/service-center",
    icon: Wrench,
    iconClass: "text-violet-400",
    adminOnly: true,
  },
  websiteContent: {
    label: "Website Content",
    href: "/settings/website",
    icon: Globe,
    iconClass: "text-cyan-400",
  },
  loginThrottle: {
    label: "Login Throttle",
    href: "/settings/throttle",
    icon: ShieldAlert,
    iconClass: "text-red-400",
  },
  waTemplates: {
    label: "WA Templates",
    href: "/settings/whatsapp-templates",
    icon: MessageSquare,
    iconClass: "text-green-400",
  },
  backup: { label: "Backup", href: "/backup", icon: Database },
  images: { label: "Images", href: "/images", icon: Images, iconClass: "text-amber-400" },
  users: { label: "Users", href: "/users", icon: ShieldCheck },
  clearCache: { label: "Clear Cache", custom: "clearCache" },
  sellerPortal: {
    label: "Seller Portal",
    href: "/seller",
    icon: KeyRound,
    iconClass: "text-amber-400",
    sellerOnly: true,
  },
  developer: {
    label: "Developer",
    href: "/developer",
    icon: Code2,
    iconClass: "text-indigo-400",
    devOnly: true,
  },
  mariadbSync: {
    label: "MariaDB Sync",
    href: "/sync",
    icon: RefreshCw,
    iconClass: "text-emerald-400",
    devOnly: true,
  },
  dbTools: {
    label: "DB Tools",
    href: "/back-office/db-tools",
    icon: Terminal,
    iconClass: "text-orange-400",
    devOnly: true,
  },
} satisfies Record<string, SidebarLeaf>;

export type SidebarLeafKey = keyof typeof SIDEBAR_LEAF_DEFS;

/** Item list — lookup hamesha SidebarLeaf type deta hai (union nahi). */
export const SIDEBAR_LEAVES: Record<SidebarLeafKey, SidebarLeaf> = SIDEBAR_LEAF_DEFS;

export type SidebarSubmenuGroup = {
  key: string;
  /** Optional chhota heading (jaise Reports ke "Financial", "Audit"). */
  label?: string;
  leafKeys: SidebarLeafKey[];
};

export type SidebarSubmenu = {
  kind: "submenu";
  key: string;
  title: string;
  icon: LucideIcon;
  adminOnly?: boolean;
  module?: ModuleKey;
  /** Staff inventory bhi dekh sakta hai (aaj ka rule). */
  requireInventory?: boolean;
  basePath?: string;
  matchPaths?: string[];
  groups: SidebarSubmenuGroup[];
};

export type SidebarLayoutEntry = SidebarLeafKey | SidebarSubmenu;

export type SidebarBlock =
  | { kind: "top"; keys: SidebarLeafKey[] }
  | { kind: "section"; label: string; entries: SidebarLayoutEntry[] };

export type SidebarLayout = SidebarBlock[];

const flatGroup = (...leafKeys: SidebarLeafKey[]): SidebarSubmenuGroup[] => [
  { key: "default", leafKeys },
];

const group = (key: string, label: string, leafKeys: SidebarLeafKey[]): SidebarSubmenuGroup => ({
  key,
  label,
  leafKeys,
});

// Shared submenus (dono layouts me same)
const INVENTORY_SUBMENU: SidebarSubmenu = {
  kind: "submenu",
  key: "inventory",
  title: "Inventory",
  icon: Package,
  module: "inventory",
  requireInventory: true,
  basePath: "/inventory",
  matchPaths: [
    "/products",
    "/suppliers",
    "/reports/supplier-dues",
    "/reports/requirement-list",
    "/reports/oversold",
  ],
  groups: flatGroup(
    "stockOverview",
    "products",
    "suppliers",
    "purchaseOrders",
    "supplierDues",
    "stocktake",
    "bomCheck",
    "locations",
    "locationHierarchy",
    "spareFinder",
    "requirementList",
    "oversold"
  ),
};

const SYSTEM_SUBMENU: SidebarSubmenu = {
  kind: "submenu",
  key: "system",
  title: "System",
  icon: Settings2,
  adminOnly: true,
  matchPaths: ["/users", "/settings", "/settings/service-center", "/backup", "/images"],
  groups: flatGroup(
    "users",
    "settings",
    "serviceCenter",
    "websiteContent",
    "loginThrottle",
    "waTemplates",
    "backup",
    "images",
    "clearCache"
  ),
};

const DEVELOPER_SUBMENU: SidebarSubmenu = {
  kind: "submenu",
  key: "developer",
  title: "Developer",
  icon: Code2,
  adminOnly: true,
  matchPaths: ["/developer", "/sync", "/seller", "/back-office/db-tools"],
  groups: flatGroup("sellerPortal", "developer", "mariadbSync", "dbTools"),
};

// Reports ke andar ke chhote groups (dono layouts me same, order alag)
const REPORT_GROUPS = {
  overview: group("overview", "Overview", ["allReports", "vyaparDarpan"]),
  financial: group("financial", "Financial", [
    "accountingDashboard",
    "balanceSheet",
    "cashFlow",
    "businessLedger",
    "monthlyProfit",
    "yearlyReport",
    "loanReport",
  ]),
  sales: group("sales", "Sales & Service", [
    "dailySales",
    "dailyService",
    "monthlySales",
    "customSales",
    "customService",
    "partsVsService",
  ]),
  audit: group("audit", "Audit", ["activityLog"]),
} satisfies Record<string, SidebarSubmenuGroup>;

const REPORTS_BASE: Omit<SidebarSubmenu, "groups"> = {
  kind: "submenu",
  key: "reports",
  title: "Reports",
  icon: PieChart,
  adminOnly: true,
  module: "reports",
  basePath: "/reports",
  matchPaths: ["/activity-logs"],
};

const reportsSubmenu = (...order: (keyof typeof REPORT_GROUPS)[]): SidebarSubmenu => ({
  ...REPORTS_BASE,
  groups: order.map((k) => REPORT_GROUPS[k]),
});

// ─── Classic layout — aaj ka menu, jaisa hai waisa ─────────────────────────
export const CLASSIC_SIDEBAR_LAYOUT: SidebarLayout = [
  {
    kind: "top",
    keys: [
      "dashboard",
      "attendance",
      "messages",
      "jobs",
      "sales",
      "clients",
      "enquiries",
      "myAdvance",
    ],
  },
  {
    kind: "section",
    label: "Operations",
    entries: [
      {
        kind: "submenu",
        key: "jobsInShop",
        title: "Jobs in Shop",
        icon: Wrench,
        matchPaths: ["/reports/pending-jobs", "/reports/daily-done", "/reports/parts-pending"],
        groups: flatGroup("jobsInShop", "partsPending", "dailyDone"),
      },
    ],
  },
  {
    kind: "section",
    label: "Customer",
    entries: [
      {
        kind: "submenu",
        key: "customerReport",
        title: "Customer Report",
        icon: Users,
        matchPaths: ["/reports/top-customers", "/reports/delivered", "/reports/due-reminders"],
        groups: flatGroup("topCustomers", "delivered", "dueReminders"),
      },
      "estimates",
    ],
  },
  { kind: "section", label: "Inventory", entries: [INVENTORY_SUBMENU] },
  {
    kind: "section",
    label: "Finance",
    entries: [
      {
        kind: "submenu",
        key: "finance",
        title: "Finance",
        icon: DollarSign,
        adminOnly: true,
        module: "finance",
        matchPaths: [
          "/back-office",
          "/payments",
          "/expenses",
          "/advance",
          "/clients-admin",
          "/client-loans",
          "/lenders",
          "/mechanics/salary",
        ],
        groups: flatGroup(
          "financeOverview",
          "payments",
          "expenses",
          "salary",
          "advance",
          "clientLedger",
          "clientLoans",
          "lenders"
        ),
      },
    ],
  },
  {
    kind: "section",
    label: "People",
    entries: [
      {
        kind: "submenu",
        key: "people",
        title: "People",
        icon: UsersRound,
        adminOnly: true,
        module: "people",
        matchPaths: ["/services", "/reports/outside-work"],
        groups: flatGroup("staff", "commission", "serviceCatalog", "outsideWork"),
      },
    ],
  },
  {
    kind: "section",
    label: "Reports",
    entries: [reportsSubmenu("overview", "financial", "sales", "audit")],
  },
  {
    kind: "section",
    label: "System",
    entries: ["serviceCenter", SYSTEM_SUBMENU, DEVELOPER_SUBMENU],
  },
];

// ─── Grouped layout — naya flow-based menu ─────────────────────────────────
export const GROUPED_SIDEBAR_LAYOUT: SidebarLayout = [
  { kind: "top", keys: ["dashboard", "messages", "attendance", "myAdvance"] },
  {
    kind: "section",
    label: "Operations",
    entries: [
      "enquiries",
      "estimates",
      "sales",
      {
        kind: "submenu",
        key: "jobs",
        title: "Jobs",
        icon: ClipboardList,
        matchPaths: [
          "/jobs",
          "/reports/pending-jobs",
          "/reports/parts-pending",
          "/reports/daily-done",
          "/reports/delivered",
        ],
        groups: flatGroup("allJobs", "jobsInShop", "partsPending", "dailyDone", "delivered"),
      },
    ],
  },
  {
    kind: "section",
    label: "Customers",
    entries: [
      "clients",
      "clientLedger",
      "clientLoans",
      {
        kind: "submenu",
        key: "customerReport",
        title: "Customer Report",
        icon: Users,
        matchPaths: ["/reports/top-customers", "/reports/due-reminders"],
        groups: flatGroup("topCustomers", "dueReminders"),
      },
    ],
  },
  {
    kind: "section",
    label: "Inventory",
    entries: [
      {
        ...INVENTORY_SUBMENU,
        groups: flatGroup(
          "stockOverview",
          "products",
          "spareFinder",
          "locations",
          "locationHierarchy",
          "bomCheck",
          "stocktake",
          "purchaseOrders",
          "suppliers",
          "supplierDues",
          "requirementList",
          "oversold"
        ),
      },
    ],
  },
  {
    kind: "section",
    label: "Finance",
    entries: [
      {
        kind: "submenu",
        key: "finance",
        title: "Finance",
        icon: DollarSign,
        adminOnly: true,
        module: "finance",
        matchPaths: ["/back-office", "/payments", "/expenses", "/advance", "/lenders"],
        groups: flatGroup("financeOverview", "payments", "expenses", "advance", "lenders"),
      },
    ],
  },
  {
    kind: "section",
    label: "People",
    entries: [
      {
        kind: "submenu",
        key: "people",
        title: "People",
        icon: UsersRound,
        adminOnly: true,
        module: "people",
        matchPaths: ["/services", "/reports/outside-work"],
        groups: flatGroup("staff", "salary", "commission", "outsideWork", "serviceCatalog"),
      },
    ],
  },
  {
    kind: "section",
    label: "Reports",
    entries: [reportsSubmenu("overview", "sales", "financial", "audit")],
  },
  {
    kind: "section",
    label: "System",
    entries: [
      {
        ...SYSTEM_SUBMENU,
        groups: flatGroup(
          "settings",
          "serviceCenter",
          "websiteContent",
          "waTemplates",
          "users",
          "loginThrottle",
          "backup",
          "images",
          "clearCache"
        ),
      },
      DEVELOPER_SUBMENU,
    ],
  },
];
