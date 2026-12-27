"use client";

import { usePathname, useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { startNavigationProgress } from "@/components/NavigationProgress";
// Sprint 4 #16: tab items central nav.config se
import { MOBILE_TABS } from "@/config/nav.config";

export function MobileBottomTab({ onMore, onBack }: { onMore?: () => void; onBack?: () => void }) {
  const pathname = usePathname();
  const router = useRouter();

  // AI full-screen surface: composer screen ke bottom par hota hai, tab bar
  // uske upar aa kar send button / FAQ chips ko daba deta tha. Isliye /ai par
  // bar nahi (page ke header me back + drawer me X available hai).
  if (pathname === "/ai") return null;

  return (
    // data-mobile-tabbar: /messages jaise full-height layouts isko measure kar
    // ke apni height adjust karte hain (composer bottom bar ke peeche na chhupe).
    <nav className="fixed bottom-0 left-0 right-0 z-50 md:hidden" data-mobile-tabbar>
      <div className="flex items-center justify-around bg-panel border-t border-app backdrop-blur-xl px-2 py-1.5 pb-safe">
        {/* Back — floating FAB ki jagah (overlap fix): Dashboard se pehle */}
        <button
          key="back"
          onClick={() => onBack?.()}
          aria-label="Back"
          className="flex flex-col items-center gap-0.5 px-3 py-1.5 rounded-xl transition-all min-w-[52px] text-muted hover:text-app-2 hover:bg-white/[0.04] active:scale-95"
        >
          <ArrowLeft size={20} />
          <span className="text-[9px] font-bold">Back</span>
        </button>
        {MOBILE_TABS.map((tab) => {
          const isActive =
            tab.key === "dashboard"
              ? pathname === "/dashboard"
              : tab.href
                ? pathname.startsWith(tab.href)
                : false;
          return (
            <button
              key={tab.key}
              onClick={() => {
                if (tab.key === "more") {
                  onMore?.();
                } else {
                  const target = tab.href || "/";
                  if (pathname !== target) startNavigationProgress();
                  router.push(target);
                }
              }}
              className={`flex flex-col items-center gap-0.5 px-2 py-1.5 rounded-xl transition-all min-w-[52px] ${
                isActive
                  ? "bg-blue-600/10 text-blue-400"
                  : "text-muted hover:text-app-2 hover:bg-white/[0.04]"
              }`}
            >
              <tab.icon size={20} />
              <span className="text-[9px] font-bold">{tab.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
