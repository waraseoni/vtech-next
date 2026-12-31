// ─── Sidebar menu layout preference (classic / grouped) ─────────────────────
// User sidebar ke footer ke toggle se purana (classic) ya naya (grouped)
// menu layout chun sakta hai. Preference sirf is browser/device me rehti hai
// (localStorage), koi DB/API nahi. Default "classic" — purane users ke liye
// kuch nahi badalta.
// Detail: docs/plans/sidebar_menu_ia_plan_2026-12-31.md §4
import { useState, useEffect, useCallback } from "react";

export type SidebarMenuLayout = "classic" | "grouped";

export const SIDEBAR_MENU_KEY = "vtech_sidebar_menu";

function parse(value: string | null): SidebarMenuLayout {
  return value === "grouped" ? "grouped" : "classic";
}

function read(): SidebarMenuLayout {
  try {
    return parse(localStorage.getItem(SIDEBAR_MENU_KEY));
  } catch {
    return "classic";
  }
}

export function useSidebarMenu() {
  // SSR/first paint classic — persisted value mount par apply hota hai.
  const [menuLayout, setMenuLayout] = useState<SidebarMenuLayout>("classic");

  useEffect(() => {
    setMenuLayout(read());
  }, []);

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
      if (e.key === SIDEBAR_MENU_KEY) setMenuLayout(parse(e.newValue));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  return { menuLayout, toggleMenuLayout };
}
