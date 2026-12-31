"use client";
// ─── Sidebar nav (shared by desktop + mobile drawer) ─────────────────────────
// Items ek hi list se aate hain (src/config/sidebar-items.ts). Do layout hain:
//   classic — purana menu (aaj jaisa)
//   grouped — naya flow-based menu
// User sidebar footer ke toggle se layout badal sakta hai (useSidebarMenu).
// Detail: docs/plans/sidebar_menu_ia_plan_2026-12-31.md
import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  BookOpen,
  ChevronDown,
  ChevronRight,
  LayoutList,
  ListTree,
  Receipt,
  Wrench,
} from "lucide-react";
import ClearCacheButton from "@/components/ClearCacheButton";
import { useSidebarTooltip } from "@/components/SidebarTooltip";
import { isModuleEnabled } from "@/lib/modules";
import { LITE_MODE } from "@/lib/lite";
import {
  CLASSIC_SIDEBAR_LAYOUT,
  GROUPED_SIDEBAR_LAYOUT,
  SIDEBAR_LEAVES,
  type SidebarBlock,
  type SidebarLayout,
  type SidebarLayoutEntry,
  type SidebarLeaf,
  type SidebarSubmenu,
} from "@/config/sidebar-items";
import type { SidebarMenuLayout } from "@/hooks/useSidebarMenu";

// ─── Shared link style builders ───────────────────────────────────────────────
const navLinkCls = (active: boolean) =>
  `flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-bold transition-all duration-150 ${
    active
      ? "bg-blue-600 text-white shadow-lg shadow-blue-900/40"
      : "text-muted hover:bg-white/[0.04] hover:text-app-2"
  }`;

const subLinkCls = (active: boolean) =>
  `flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-bold transition-all duration-150 ${
    active ? "text-blue-400 bg-blue-500/10" : "text-muted-2 hover:text-app-2 hover:bg-white/[0.04]"
  }`;

const SECTION_CLS =
  "text-[9px] font-black uppercase text-app tracking-widest px-3 pt-5 pb-1.5 select-none";

type NavCtx = {
  pathname: string;
  isAdmin: boolean;
  canSeeInventory: boolean;
  sellerEnabled?: boolean;
  devEnabled?: boolean;
  enabledModules?: string[] | null;
  unreadCount?: number;
  collapsed?: boolean;
  onExpand?: () => void;
  onNavClick?: () => void;
};

function isLeafVisible(leaf: SidebarLeaf, ctx: NavCtx): boolean {
  if (leaf.hideInLite && LITE_MODE) return false;
  if (leaf.adminOnly && !ctx.isAdmin) return false;
  if (leaf.module && !isModuleEnabled(ctx.enabledModules, leaf.module)) return false;
  if (leaf.sellerOnly && !ctx.sellerEnabled) return false;
  if (leaf.devOnly && !ctx.devEnabled) return false;
  return true;
}

type VisibleGroup = { key: string; label?: string; leaves: SidebarLeaf[] };

function submenuGroups(def: SidebarSubmenu, ctx: NavCtx): VisibleGroup[] {
  return def.groups
    .map((g) => ({
      key: g.key,
      label: g.label,
      leaves: g.leafKeys
        .map((leafKey) => SIDEBAR_LEAVES[leafKey])
        .filter((leaf) => isLeafVisible(leaf, ctx)),
    }))
    .filter((g) => g.leaves.length > 0);
}

function isSubmenuAllowed(def: SidebarSubmenu, ctx: NavCtx): boolean {
  if (def.adminOnly && !ctx.isAdmin) return false;
  if (def.module && !isModuleEnabled(ctx.enabledModules, def.module)) return false;
  if (def.requireInventory && !ctx.canSeeInventory) return false;
  return true;
}

/** Current page is submenu ke andar hai? (open state ke liye) */
function pathMatchesSubmenu(def: SidebarSubmenu, pathname: string): boolean {
  if (def.basePath && pathname.startsWith(def.basePath)) return true;
  return (def.matchPaths || []).some((p) => pathname === p || pathname.startsWith(p + "/"));
}

function isLeafActive(leaf: SidebarLeaf, pathname: string): boolean {
  if (leaf.activeCheck) return leaf.activeCheck(pathname);
  if (!leaf.href) return false;
  return leaf.prefix ? pathname.startsWith(leaf.href) : pathname === leaf.href;
}

// ─── Top-level link (navLinkCls) ─────────────────────────────────────────────
function MainLink({ leaf, href, ctx }: { leaf: SidebarLeaf; href: string; ctx: NavCtx }) {
  const Icon = leaf.icon;
  return (
    <li>
      <Link
        href={href}
        className={navLinkCls(isLeafActive(leaf, ctx.pathname))}
        onClick={ctx.onNavClick}
      >
        {Icon && <Icon size={16} />}
        <span>{leaf.label}</span>
        {leaf.badge === "messages" && !!ctx.unreadCount && (
          <span className="ml-auto flex items-center justify-center min-w-[20px] h-[20px] px-1.5 rounded-full bg-red-500 text-white text-[11px] font-black leading-none">
            {ctx.unreadCount > 99 ? "99+" : ctx.unreadCount}
          </span>
        )}
      </Link>
    </li>
  );
}

// ─── Submenu child (subLinkCls) ──────────────────────────────────────────────
function SubLeaf({ leaf, ctx }: { leaf: SidebarLeaf; ctx: NavCtx }) {
  if (leaf.custom === "clearCache") {
    return (
      <li>
        <ClearCacheButton compact onBeforeClear={ctx.onNavClick} />
      </li>
    );
  }
  if (!leaf.href) return null;
  const Icon = leaf.icon;
  return (
    <li>
      <Link
        href={leaf.href}
        className={subLinkCls(isLeafActive(leaf, ctx.pathname))}
        onClick={ctx.onNavClick}
      >
        {Icon && <Icon size={12} className={leaf.iconClass} />}
        {leaf.label}
      </Link>
    </li>
  );
}

// ─── Accordion sub-menu ───────────────────────────────────────────────────────
function SidebarSubMenu({
  def,
  groups,
  ctx,
}: {
  def: SidebarSubmenu;
  groups: VisibleGroup[];
  ctx: NavCtx;
}) {
  const { pathname, collapsed, onExpand } = ctx;
  const [open, setOpen] = useState(() => pathMatchesSubmenu(def, pathname));

  // Deep link / navbar search / back-forward par current page wala submenu
  // khud khul jaye. (User ka manually band kiya hua submenu same route par
  // dobara nahi khulta — effect sirf pathname ya def badalne par chalta hai.)
  useEffect(() => {
    if (pathMatchesSubmenu(def, pathname)) setOpen(true);
  }, [pathname, def]);

  const Icon = def.icon;
  return (
    <li>
      <button
        onClick={() => {
          // Collapsed (icons-only) me click karne par sidebar expand karo —
          // pillay sub-items nahi dikhte, expand karna zyada natural UX hai.
          if (collapsed && onExpand) {
            onExpand();
            return;
          }
          setOpen((p) => !p);
        }}
        className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-bold text-muted hover:bg-white/[0.04] hover:text-app-2 transition-all"
      >
        <div className="flex items-center gap-3">
          <span>
            <Icon size={15} />
          </span>
          {/* Title span hamesha render hota hai; collapsed mode me CSS
              (`> div > span:last-child`) ise hide karta hai taaki icon span
              pehla child rahe aur visible rahe. */}
          <span>{def.title}</span>
        </div>
        {!collapsed &&
          (open ? (
            <ChevronDown size={13} className="text-muted-2" />
          ) : (
            <ChevronRight size={13} className="text-muted-2" />
          ))}
      </button>
      {open && !collapsed && (
        <ul className="pl-3 mt-0.5 space-y-0.5">
          {groups.map((g, gi) => (
            <React.Fragment key={g.key}>
              {g.label && (
                <li
                  className={`text-[8px] font-black uppercase text-muted-2 tracking-widest px-3 ${
                    gi === 0 ? "pt-2" : "pt-3"
                  } pb-0.5 select-none`}
                >
                  {g.label}
                </li>
              )}
              {g.leaves.map((leaf) => (
                <SubLeaf key={leaf.href ?? leaf.label} leaf={leaf} ctx={ctx} />
              ))}
            </React.Fragment>
          ))}
        </ul>
      )}
    </li>
  );
}

function renderEntry(entry: SidebarLayoutEntry, ctx: NavCtx) {
  if (typeof entry === "string") {
    const leaf = SIDEBAR_LEAVES[entry];
    // Hidden leaf par section header na dikhe — isliye yahan hi null return.
    if (!leaf.href || !isLeafVisible(leaf, ctx)) return null;
    return <MainLink key={entry} leaf={leaf} href={leaf.href} ctx={ctx} />;
  }
  const groups = submenuGroups(entry, ctx);
  if (!isSubmenuAllowed(entry, ctx) || groups.length === 0) return null;
  return <SidebarSubMenu key={entry.key} def={entry} groups={groups} ctx={ctx} />;
}

function SidebarLayoutView({ layout, ctx }: { layout: SidebarLayout; ctx: NavCtx }) {
  return (
    <>
      {layout.map((block: SidebarBlock, bi) => {
        if (block.kind === "top") {
          return (
            <React.Fragment key={`top-${bi}`}>
              {block.keys.map((leafKey) => renderEntry(leafKey, ctx))}
            </React.Fragment>
          );
        }
        const nodes = block.entries
          .map((entry) => renderEntry(entry, ctx))
          .filter((node) => node !== null);
        if (nodes.length === 0) return null;
        return (
          <React.Fragment key={`${block.label}-${bi}`}>
            <li className={SECTION_CLS}>{block.label}</li>
            {nodes}
          </React.Fragment>
        );
      })}
    </>
  );
}

// ─── Layout toggle (sidebar footer + mobile drawer footer) ───────────────────
export function SidebarMenuToggle({
  menuLayout,
  onToggle,
  collapsed,
}: {
  menuLayout: SidebarMenuLayout;
  onToggle: () => void;
  /** Icons-only (collapsed sidebar) — sirf icon + tooltip dikhega. */
  collapsed?: boolean;
}) {
  const isGrouped = menuLayout === "grouped";
  const current = isGrouped ? "Grouped menu" : "Classic menu";
  const next = isGrouped ? "Classic menu" : "Grouped menu";
  const Icon = isGrouped ? ListTree : LayoutList;
  return (
    <button
      type="button"
      onClick={onToggle}
      title={`${current} — click to switch to ${next}`}
      aria-label={`Current menu: ${current}. Switch to ${next}`}
      className={
        collapsed
          ? "w-10 h-10 mx-auto flex items-center justify-center rounded-xl text-muted hover:text-app-2 hover:bg-white/[0.04] transition-all"
          : "w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold text-muted hover:text-app-2 hover:bg-white/[0.04] transition-all"
      }
    >
      <Icon size={collapsed ? 16 : 14} />
      {!collapsed && <span>{current}</span>}
    </button>
  );
}

// ─── Sidebar nav (desktop + mobile drawer) ───────────────────────────────────
export default function SidebarNav({
  pathname,
  isAdmin,
  isClient,
  canSeeInventory,
  onNavClick,
  sellerEnabled,
  devEnabled,
  enabledModules,
  unreadCount,
  collapsed,
  onExpand,
  menuLayout = "classic",
}: {
  pathname: string;
  isAdmin: boolean;
  isClient?: boolean;
  canSeeInventory: boolean;
  onNavClick?: () => void;
  sellerEnabled?: boolean;
  devEnabled?: boolean;
  enabledModules?: string[] | null;
  unreadCount?: number;
  collapsed?: boolean;
  onExpand?: () => void;
  menuLayout?: SidebarMenuLayout;
}) {
  // Collapsed (icons-only) mode me hover/focus par label tooltip — nav ke
  // overflow se escape karne ke liye portal + fixed positioning.
  const { navProps, tooltip } = useSidebarTooltip(collapsed);

  if (isClient) {
    return (
      <nav {...navProps} className="flex-1 overflow-y-auto py-3 px-2">
        <ul className="space-y-0.5">
          <li>
            <Link
              href="/my-account"
              className={navLinkCls(pathname === "/my-account")}
              onClick={onNavClick}
            >
              <Wrench size={16} />
              <span>Meri Repairs</span>
            </Link>
          </li>
          <li>
            <Link
              href="/my-account/payments"
              className={navLinkCls(pathname === "/my-account/payments")}
              onClick={onNavClick}
            >
              <Receipt size={16} />
              <span>Meri Payments</span>
            </Link>
          </li>
          <li>
            <Link
              href="/my-account/ledger"
              className={navLinkCls(pathname === "/my-account/ledger")}
              onClick={onNavClick}
            >
              <BookOpen size={16} />
              <span>Meri Ledger</span>
            </Link>
          </li>
        </ul>
        {tooltip}
      </nav>
    );
  }

  const ctx: NavCtx = {
    pathname,
    isAdmin,
    canSeeInventory,
    sellerEnabled,
    devEnabled,
    enabledModules,
    unreadCount,
    collapsed,
    onExpand,
    onNavClick,
  };
  const layout = menuLayout === "grouped" ? GROUPED_SIDEBAR_LAYOUT : CLASSIC_SIDEBAR_LAYOUT;

  return (
    <nav {...navProps} className="flex-1 overflow-y-auto py-3 px-2">
      <ul className="space-y-0.5">
        <SidebarLayoutView layout={layout} ctx={ctx} />
      </ul>
      {tooltip}
    </nav>
  );
}
