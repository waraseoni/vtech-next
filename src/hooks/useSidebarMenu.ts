// ─── Sidebar menu layout preference (classic / grouped) ─────────────────────
// User sidebar ke footer ke toggle se purana (classic) ya naya (grouped)
// menu layout chun sakta hai. Preference sirf is browser/device me rehti hai
// (localStorage), koi DB/API nahi.
//
// Default role ke hisaab se aata hai (admin/developer → grouped, baaki →
// classic). User ne ek baar toggle kiya to wahi stored choice hamesha default
// ko overrule karti hai.
// Detail: docs/plans/sidebar_followup_plan_2026-12-31.md (P2)
import { useState, useEffect, useCallback } from "react";

export type SidebarMenuLayout = "classic" | "grouped";

export const SIDEBAR_MENU_KEY = "vtech_sidebar_menu";

/** Stored explicit choice, ya null agar user ne kabhi toggle nahi kiya. */
function parse(value: string | null): SidebarMenuLayout | null {
  return value === "classic" || value === "grouped" ? value : null;
}

function readStored(): SidebarMenuLayout | null {
  try {
    return parse(localStorage.getItem(SIDEBAR_MENU_KEY));
  } catch {
    return null;
  }
}

export function useSidebarMenu(defaultLayout: SidebarMenuLayout = "classic") {
  const [menuLayout, setMenuLayout] = useState<SidebarMenuLayout>(defaultLayout);

  // Mount par + default badalne par (profile load hote hi role pata chalta
  // hai): stored choice jeetegi, warna role-based default.
  useEffect(() => {
    setMenuLayout(readStored() ?? defaultLayout);
  }, [defaultLayout]);

  const toggleMenuLayout = useCallback(() => {
    const next: SidebarMenuLayout = menuLayout === "grouped" ? "classic" : "grouped";
    setMenuLayout(next);
    try {
      localStorage.setItem(SIDEBAR_MENU_KEY, next);
    } catch {
      /* ignore */
    }
  }, [menuLayout]);

  // Multi-tab sync — doosre tab me layout badle to yahan bhi apply
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === SIDEBAR_MENU_KEY) setMenuLayout(parse(e.newValue) ?? defaultLayout);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [defaultLayout]);

  return { menuLayout, toggleMenuLayout };
}
