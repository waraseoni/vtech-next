"use client";
import PWAHead from "../components/PWAHead";
import LiveClock from "../components/LiveClock";
import React, { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import Image from "next/image";
import { supabase } from "@/lib/supabase";
import { APP_VERSION_LABEL, APP_COMMIT } from "@/lib/app-version";
import { isSsrShellRoute, type SsrShellAuth } from "@/lib/ssr-shell";
import {
  Package,
  Settings,
  User,
  LogOut,
  Sparkles,
  Loader2,
  Clock,
  X,
  Menu,
  RefreshCw,
  PanelLeftClose,
  PanelLeftOpen,
} from "lucide-react";
import { isRouteDisabled } from "@/lib/modules";
import { LITE_MODE, LITE_MODULES, isLiteRouteAllowed } from "@/lib/lite";
import { Toaster } from "sonner";
import { useAppBoot } from "./useAppBoot";
import { hardReload } from "@/lib/hardRefresh";
import { isNativeApp } from "@/lib/nativeApp";
import PullToRefresh from "@/components/PullToRefresh";
import ClearCacheButton from "@/components/ClearCacheButton";
import { ThemeToggle } from "@/app/components/ui/ThemeToggle";
import { DensityToggle } from "@/app/components/ui/DensityToggle";
import ServiceCenterModeBadge from "@/components/ServiceCenterModeBadge";
import { useDensity } from "@/hooks/useDensity";
import SidebarNav, { SidebarMenuToggle } from "@/components/SidebarNav";
import { useSidebarMenu } from "@/hooks/useSidebarMenu";
import dynamic from "next/dynamic";

// NativePrintPreview sirf native print preview routes par dikhta hai (opens
// null). Dynamic chunk: capgo printer + nativePrint bridge shell ke critical
// JS me nahi khinchte — first paint + parse kam hota hai.
const NativePrintPreview = dynamic(() => import("@/components/NativePrintPreview"), { ssr: false });

// Drawer-only / rare-state UI: ye normal boot par render hi nahi hota, isliye
// inka JS main shell chunk me rakhna waste hai. Dynamic chunk tab download
// hota hai jab pehli baar actually render ho.
const TeamOnline = dynamic(
  () => import("@/app/components/ui/TeamOnline").then((m) => m.TeamOnline),
  { ssr: false }
);
const ShortcutHelpOverlay = dynamic(
  () => import("@/app/components/ui/ShortcutHelpOverlay").then((m) => m.ShortcutHelpOverlay),
  { ssr: false }
);
const LicenseGate = dynamic(() => import("@/components/LicenseGate"), { ssr: false });

import SwipeNavigation from "@/components/SwipeNavigation";
import { useKeyboardShortcuts } from "@/hooks/useKeyboardShortcuts";
// Sprint 4 #16: shortcut routes central nav.config se
import { SHORTCUT_ROUTES } from "@/config/nav.config";
import { fetchUnreadCount, getMyId } from "@/lib/messaging";
import { MobileBottomTab } from "@/components/ui/MobileBottomTab";
import { ViewOnlyProvider } from "@/lib/viewOnly";
import { ViewOnlyBanner } from "@/app/components/ViewOnlyBanner";

// (Universal search — components/NavbarSearch + hooks/useNavbarSearch me.
// Sprint 4 #16 split.)
import { NavbarSearch } from "@/components/NavbarSearch";

// (NavbarSearch body components/NavbarSearch.tsx me — Sprint 4 #16.)

// ════════════════════════════════════════════════════════════════════════════
// ROOT LAYOUT
// ════════════════════════════════════════════════════════════════════════════
export default function RootClient({
  children,
  ssrShellAuth = null,
}: {
  children: React.ReactNode;
  /** WS-4: server-resolved auth — sirf flag + route allowlist match par use. */
  ssrShellAuth?: SsrShellAuth | null;
}) {
  const pathname = usePathname();
  const router = useRouter();
  // AI drawer: iframe har app page par mount rehta tha → har load par poora /ai
  // route (≈540KB JS + dobara auth boot) load hota tha. Ab iframe ka src sirf
  // first open par set hota hai — pehle load par koi /ai fetch nahi hota.
  const [aiOpenedOnce, setAiOpenedOnce] = useState(false);
  /** Drawer header ka refresh — iframe ke andar chat reset karne ke liye. */
  const aiFrameRef = useRef<HTMLIFrameElement>(null);
  const [aiFrameKey, setAiFrameKey] = useState(0);
  /** /ai page ne `vtech:ai-ready` bheja? Tab hi postMessage reset kaam karega. */
  const aiFrameReadyRef = useRef(false);
  const [aiResetting, setAiResetting] = useState(false);

  // Mobile drawer ka heavy nav bhi sirf pehli open ke baad mount karo (perf):
  // har mobile page load par ~90 nav elements DOM me bina zaroorat pade the.
  // Container (aside) mounted rehta hai taaki slide animation intact rahe —
  // same pattern as aiOpenedOnce.
  const [drawerOpenedOnce, setDrawerOpenedOnce] = useState(false);

  // G1 gate-split: saara auth/boot state + effects ab useAppBoot() hook me hai.
  // Ye component sirf shell render karta hai — behavior bilkul unchanged.
  // WS-4: flag + route allowlist match par server auth first paint me use hota
  // hai (splash skip); warna purana client-gated boot.
  const {
    isMobile,
    authReady,
    profile,
    userEmail,
    dropdownOpen,
    setDropdownOpen,
    drawerOpen,
    setDrawerOpen,
    sidebarCollapsed,
    setSidebarCollapsed,
    toggleSidebarCollapse,
    aiDrawerOpen,
    setAiDrawerOpen,
    theme,
    themePref,
    setThemePref,
    license,
    brandLogo,
    showIdleWarning,
    setShowIdleWarning,
    lastActiveRef,
    showIdleWarningRef,
    idleLogoutMin,
    idleWarnMin,
    refreshLicense,
    handleLogout,
  } = useAppBoot({ ssrAuth: isSsrShellRoute(pathname) ? ssrShellAuth : null });

  // Mobile drawer heavy nav lazy mount trigger
  useEffect(() => {
    if (drawerOpen) setDrawerOpenedOnce(true);
  }, [drawerOpen]);

  // AI drawer: Escape se band + background scroll lock (mobile par peeche ka
  // page scroll ho jata tha jab drawer khula ho). Cleanup par purani value wapas.
  useEffect(() => {
    if (!aiDrawerOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAiDrawerOpen(false);
    };
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [aiDrawerOpen, setAiDrawerOpen]);

  /**
   * Drawer header ka refresh — andar ka `/ai` page apna conversation reset
   * karta hai (same-origin postMessage). Page ne ready signal nahi diya to
   * iframe reload (hard refresh).
   */
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type === "vtech:ai-ready") aiFrameReadyRef.current = true;
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);
  const resetAiDrawerChat = useCallback(() => {
    setAiResetting(true);
    window.setTimeout(() => setAiResetting(false), 800);
    if (aiFrameReadyRef.current) {
      aiFrameRef.current?.contentWindow?.postMessage(
        { type: "vtech:ai-reset" },
        window.location.origin
      );
      return;
    }
    // Page ne ready signal nahi diya (abhi load ho raha / error) → hard reload
    aiFrameReadyRef.current = false;
    setAiFrameKey((k) => k + 1);
  }, []);

  // Keyboard shortcuts (g-prefix + ? help + Escape)
  const { helpOpen, setHelpOpen } = useKeyboardShortcuts(SHORTCUT_ROUTES);

  // Sprint 4 #19: density (compact/comfortable, persisted)
  const { density, setDensity } = useDensity();

  // Sidebar default layout: admin/developer → grouped (naya), staff/customer →
  // classic. User ka toggle choice (localStorage) hamesha default ko overrule
  // karta hai.
  const defaultMenuLayout =
    profile?.role === "admin" || profile?.role === "developer" ? "grouped" : "classic";
  const { menuLayout, toggleMenuLayout } = useSidebarMenu(defaultMenuLayout);

  // ── Unread messages badge (sidebar Messages icon) ─────────────────────────
  const [unreadCount, setUnreadCount] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let sub: ReturnType<typeof supabase.channel> | null = null;
    let me: string | null = null;

    const refresh = () => {
      fetchUnreadCount(me).then((n) => {
        if (!cancelled) setUnreadCount(n);
      });
    };

    // /messages par jaate hi read ho jaata hai — wapas aane par dobara count.
    // NOTE: unread count hamesha current user (me) ke recipient_id se filter hota
    // hai — isliye pehla refresh bhi me set hone ke BAAD hi hota hai (wana global
    // count dikh jaata tha: doosre users ke unread bhi badge me aa jaate the).

    // Chat me message padhne par (markRead ke baad) dispatch hota hai —
    // realtime UPDATE delivery flaky hone par bhi badge turant clear ho jaye.
    const onMessagesRead = () => {
      if (me) refresh();
    };
    window.addEventListener("vtech:messages-read", onMessagesRead as EventListener);

    (async () => {
      me = await getMyId();
      if (cancelled) return;
      // /messages par jaate hi read ho jaata hai — wapas aane par dobara count.
      if (!pathname.startsWith("/messages")) refresh();
      if (!me) return;
      sub = supabase
        .channel("vtech-unread-badge")
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "messages", filter: `recipient_id=eq.${me}` },
          refresh
        )
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "messages", filter: `recipient_id=eq.${me}` },
          refresh
        )
        .on(
          "postgres_changes",
          { event: "DELETE", schema: "public", table: "messages", filter: `recipient_id=eq.${me}` },
          refresh
        )
        .subscribe();
    })();

    return () => {
      cancelled = true;
      window.removeEventListener("vtech:messages-read", onMessagesRead as EventListener);
      sub?.unsubscribe();
    };
  }, [pathname, profile]);

  // Public pages — no sidebar, no dashboard chrome.
  const PUBLIC_PAGES = [
    "/login",
    "/setup",
    "/about",
    "/contact",
    "/policies",
    "/job-status",
    "/stage-lighting",
    "/industrial",
    "/power-supply",
  ];
  const isPublicPage = PUBLIC_PAGES.includes(pathname) || pathname === "/";

  // Logged-in user /login aur /setup par nahi reh sakta (already authenticated).
  const isAuthPage = pathname === "/login" || pathname === "/setup";
  useEffect(() => {
    if (profile && isAuthPage) router.replace("/dashboard");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile, pathname]);

  // In-app back: track visited paths so the mobile back button stays inside
  // the app instead of falling back to browser history (which can exit the site).
  const appHistoryRef = useRef<string[]>([]);
  useEffect(() => {
    const h = appHistoryRef.current;
    if (h[h.length - 1] !== pathname) {
      h.push(pathname);
      if (h.length > 20) h.shift();
    }
  }, [pathname]);

  const goInAppBack = useCallback(() => {
    const h = appHistoryRef.current;
    h.pop(); // drop current page, land on the previous distinct one
    const prev = h[h.length - 1];
    if (prev && prev !== pathname) {
      router.push(prev);
    } else {
      router.push("/dashboard");
    }
  }, [pathname, router]);

  // ── Android hardware back-button override ────────────────────────────────
  // Default me Capacitor WebView me phone ki back button app se bahar nikal
  // deti (ya ek khali black screen chhod deti) — jab app login/loader par hang
  // hua ho to user ke paas bahar jaane ke alawa koi rasta nahi hota. Isse
  // intercept karte hain:
  //   • Login / public pages par → login par hi rehkar hard refresh (agla load
  //     fresh mile). Back se app EXIT nahi hoti.
  //   • Baaki pages par → in-app back history (web UI ke back button jaisa).
  //   • History khatam → `/dashboard` par, app exit nahi.
  // NOTE: @capacitor/app ka `App.addListener("backButton")` register karne se
  // native side par `hasListeners` true ho jata hai, jisse default app-exit
  // (goBack/exit) USE nahi hota — event humare JS handler ko milta hai.
  //
  // IMPORTANT: listener SIRF EK BAAR (mount par) register hota hai. Pehle isse
  // `[pathname, goInAppBack]` par re-register karte the, par `addListener` ek
  // Promise return karta hai aur cleanup async `then` se pehle chal jata tha —
  // isliye purane listeners remove nahi hote the aur accumulate ho jaate the.
  // Phir EK back press par MULTIPLE handlers fire karte the → app multiple
  // screens (yahi to bahar) jump karti thi. Ab pathname/goInAppBack ko refs se
  // track karte hain taaki listener dobara add kiye bina hamesha latest mile.
  const pathnameRef = useRef(pathname);
  const goInAppBackRef = useRef(goInAppBack);
  useEffect(() => {
    pathnameRef.current = pathname;
    goInAppBackRef.current = goInAppBack;
  }, [pathname, goInAppBack]);

  useEffect(() => {
    // PERF (audit 1 Dec 2026): @capacitor/app sirf native WebView me chahiye.
    // Static import web boot chunk me ~27KB capacitor runtime daal raha tha.
    if (!isNativeApp()) return;
    let resolvedHandler: { remove: () => void } | null = null;
    let disposed = false;

    import("@capacitor/app")
      .then(({ App }) => {
        if (disposed) return;
        return App.addListener("backButton", () => {
          if (disposed) return;
          const p = pathnameRef.current;
          const isPublicPath =
            p === "/login" ||
            p === "/setup" ||
            p === "/" ||
            [
              "/about",
              "/contact",
              "/policies",
              "/job-status",
              "/stage-lighting",
              "/industrial",
              "/power-supply",
            ].some((pp) => p === pp || p.startsWith(pp + "/"));
          if (isPublicPath) {
            // Login/hang state → cache-clear hard refresh (app exit nahi).
            hardReload();
          } else {
            goInAppBackRef.current();
          }
        }).then((h) => {
          if (disposed) {
            // Mount ke baad hi cleanup hua (rare) — listener ko turant hata do.
            try {
              h.remove();
            } catch {
              /* ignore */
            }
          } else {
            resolvedHandler = h;
          }
        });
      })
      .catch(() => {
        /* plugin unavailable (web) → ignore */
      });

    return () => {
      disposed = true;
      try {
        resolvedHandler?.remove();
      } catch {
        /* ignore */
      }
    };
  }, []);

  // ── Sprint 4 #20: bfcache restore ─────────────────────────────────────────
  // Back/forward se page bfcache se zinda wapas aaye (event.persisted) to
  // server data revalidate karo. Client form state same rehta hai (RSC refresh
  // client state nahi mitata) — sirf taza server data aata hai. unload
  // listeners kahin nahi hain isliye bfcache block nahi hota.
  useEffect(() => {
    const h = (e: PageTransitionEvent) => {
      if (e.persisted) router.refresh();
    };
    window.addEventListener("pageshow", h);
    return () => window.removeEventListener("pageshow", h);
  }, [router]);

  // ── PERF (lightning A3): hover/touch par FULL route prefetch ───────────────
  // Next <Link> ka default prefetch sirf loading-boundary tak hota hai (dynamic
  // server routes par data payload NAHI) — hover par router.prefetch(href)
  // poora RSC payload la deta hai, click = instant. Per-href Set dedupe taaki
  // mouse sweep par baar-bar na chale. Sirf internal paths (href "/").
  //
  // Touch devices par `mouseover` nahi hota — isliye `pointerdown` (tap) par bhi
  // prefetch shuru karte hain. Click pointerup ke baad aata hai, to network ko
  // ~50-100ms ka head start mil jata hai (mobile me sabse zyada farak).
  useEffect(() => {
    const done = new Set<string>();
    const timers = new Map<string, number>();

    const prefetch = (href: string, delayMs: number) => {
      if (!href.startsWith("/") || href.startsWith("//") || done.has(href)) return;
      // Skip prefetch on data-saver / 2G connections to avoid saturating bandwidth.
      const conn = (
        navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }
      ).connection;
      if (conn?.saveData || conn?.effectiveType === "2g" || conn?.effectiveType === "slow-2g")
        return;

      if (delayMs <= 0) {
        done.add(href);
        router.prefetch(href);
        return;
      }
      if (timers.has(href)) return;
      // 120ms delay: accidental sweep (sidebar ke 20 links par mouse le jaana)
      // par mass-fetch na ho — ruk kar hover hi prefetch kare.
      const t = window.setTimeout(() => {
        timers.delete(href);
        done.add(href);
        router.prefetch(href);
      }, delayMs);
      timers.set(href, t);
    };

    const hrefOf = (target: EventTarget | null) => {
      const el = (target as HTMLElement | null)?.closest?.("a[href]");
      return el?.getAttribute("href") || "";
    };

    const onHover = (e: MouseEvent) => prefetch(hrefOf(e.target), 120);
    const onMouseOut = (e: MouseEvent) => {
      const href = hrefOf(e.target);
      const t = href ? timers.get(href) : undefined;
      if (t !== undefined) {
        window.clearTimeout(t);
        timers.delete(href);
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      // Mouse ka hover path pehle hi cover karta hai; sirf touch/pen.
      if (e.pointerType === "mouse") return;
      prefetch(hrefOf(e.target), 0);
    };
    // Keyboard navigation (Tab → Enter) — focus par warm karo.
    const onFocusIn = (e: FocusEvent) => prefetch(hrefOf(e.target), 0);

    document.addEventListener("mouseover", onHover);
    document.addEventListener("mouseout", onMouseOut);
    document.addEventListener("pointerdown", onPointerDown, { passive: true });
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("mouseover", onHover);
      document.removeEventListener("mouseout", onMouseOut);
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("focusin", onFocusIn);
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, [router]);

  if (isPublicPage) {
    // Auth pages par logged-in user ko flash na dikhe — blank while redirect.
    if (profile && isAuthPage) return <div className="min-h-screen bg-app" />;
    return <>{children}</>;
  }

  if (!authReady) {
    return (
      <PullToRefresh className="h-screen flex items-center justify-center bg-app">
        <div className="flex flex-col items-center gap-4">
          <div className="relative">
            <div className="w-14 h-14 bg-gradient-to-br from-blue-500 to-blue-700 rounded-2xl flex items-center justify-center shadow-2xl shadow-blue-900/60">
              <Sparkles size={26} className="text-white" />
            </div>
            <span className="absolute -top-1 -right-1 w-4 h-4 bg-emerald-400 rounded-full border-2 border-app animate-ping" />
          </div>
          <p className="text-[10px] font-black uppercase tracking-[0.35em] text-muted-2">
            V-TECH Secure Boot
          </p>
        </div>
      </PullToRefresh>
    );
  }

  const isAdmin = profile?.role === "admin" || profile?.role === "developer";
  const isClient = profile?.role === "client";
  const isStaff = profile?.role === "staff";
  const canSeeInventory = isAdmin || isStaff;

  // LITE MODE: sidebar me sirf allowed modules dikhao (license ki jagah).
  // Full mode me license?.enabledModules hi chalta hai (jaise pehle).
  const navEnabledModules = LITE_MODE ? LITE_MODULES : (license?.enabledModules ?? null);

  // ── LICENSE GATE ──
  if (license && !license.valid) {
    return (
      <LicenseGate
        status={license}
        isAdmin={isAdmin}
        onActivated={() => refreshLicense(true)}
        onLogout={handleLogout}
      />
    );
  }

  // ── LITE MODE ROUTE GUARD ──
  // (Middleware server par bhi block karta hai; ye client-side backup hai —
  // client-side navigation middleware se kabhi nahi guzarti.)
  if (LITE_MODE && !isLiteRouteAllowed(pathname)) {
    return (
      <div className="h-screen flex items-center justify-center bg-app">
        <div className="text-center max-w-sm mx-auto px-6">
          <div className="w-16 h-16 mx-auto bg-muted/15 text-muted rounded-2xl flex items-center justify-center mb-5">
            <Package size={28} />
          </div>
          <h1 className="text-lg font-black text-white mb-2">Feature Not Available</h1>
          <p className="text-sm text-muted mb-6">
            Is lite version me sirf Dashboard, Attendance aur Staff modules hain.
          </p>
          <button
            onClick={() => router.push("/dashboard")}
            className="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-sm font-black transition-all"
          >
            Dashboard par jao
          </button>
        </div>
      </div>
    );
  }

  // ── MODULE ROUTE GUARD ──
  if (isAdmin && license?.enabledModules && isRouteDisabled(pathname, license.enabledModules)) {
    return (
      <div className="h-screen flex items-center justify-center bg-app">
        <div className="text-center max-w-sm mx-auto px-6">
          <div className="w-16 h-16 mx-auto bg-amber-500/15 text-amber-400 rounded-2xl flex items-center justify-center mb-5">
            <Package size={28} />
          </div>
          <h1 className="text-lg font-black text-white mb-2">Module Not Available</h1>
          <p className="text-sm text-muted mb-6">
            Ye module aapke plan mein included nahi hai. Seller se contact karein ya{" "}
            <span className="font-bold text-app-2">Settings &rarr; License</span> mein plan upgrade
            karein.
          </p>
          <button
            onClick={() => router.push("/dashboard")}
            className="px-5 py-2.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-sm font-black transition-all"
          >
            Dashboard par jao
          </button>
        </div>
      </div>
    );
  }

  const isAiPage = pathname === "/ai";
  // /messages (+ sub-routes) — AI FAB aur bottom-bar spacer dono yahan
  // handle hote hain, isliye ek hi source of truth rakhte hain.
  const isMessagesPage = pathname === "/messages" || pathname.startsWith("/messages/");
  const displayName = profile?.full_name ?? "User";
  const initials = displayName.slice(0, 2).toUpperCase();

  return (
    <>
      <PWAHead />
      <a href="#main-content" className="skip-to-content">
        Skip to content
      </a>
      <Toaster theme="dark" position="top-right" richColors closeButton />
      <NativePrintPreview />
      <SwipeNavigation
        onBack={goInAppBack}
        onForward={() => {
          router.forward();
        }}
      />

      {/* ══════════════════════ DESKTOP SIDEBAR ══════════════════════ */}
      {isMobile === false && !isAiPage && (
        <aside
          className={`fixed top-0 left-0 h-full ${
            sidebarCollapsed ? "w-16" : "w-[260px]"
          } glass border-r flex flex-col z-50 transition-[width] duration-200 ease-out ${
            sidebarCollapsed ? "sidebar-collapsed" : ""
          }`}
        >
          {/* Brand — click karo → public website (logged-in user bhi) */}
          <div
            className={`relative overflow-hidden ${
              sidebarCollapsed ? "px-1" : "px-5"
            } py-4 border-b border-app-2`}
          >
            <div className="absolute inset-0 bg-gradient-to-br from-blue-700/15 to-transparent pointer-events-none" />
            <Link
              href="/"
              title="Public Website"
              className={`relative flex items-center ${sidebarCollapsed ? "justify-center" : "gap-3"} group`}
            >
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 shadow-lg shadow-blue-900/50 transition-all group-hover:scale-105 ${brandLogo ? "bg-white" : "bg-gradient-to-br from-blue-500 to-blue-700 group-hover:from-blue-500 group-hover:to-cyan-600"}`}
              >
                {brandLogo ? (
                  <Image
                    src={brandLogo}
                    alt="Logo"
                    width={40}
                    height={40}
                    className="w-full h-full object-contain rounded-xl"
                  />
                ) : (
                  <Sparkles size={20} className="text-white" />
                )}
              </div>
              {!sidebarCollapsed && (
                <div>
                  <div className="text-lg font-black tracking-tight leading-none">
                    <span className="vtech-brand">V-TECH</span>{" "}
                    <span className="vtech-pro font-light">PRO</span>
                  </div>
                  <div className="text-[8px] text-muted dark:text-app-2 font-black uppercase tracking-widest mt-0.5">
                    Management System · Click → Website
                  </div>
                </div>
              )}
            </Link>
          </div>

          <SidebarNav
            pathname={pathname}
            isAdmin={isAdmin}
            isClient={isClient}
            canSeeInventory={canSeeInventory}
            sellerEnabled={license?.sellerEnabled}
            devEnabled={license?.devEnabled}
            enabledModules={navEnabledModules}
            unreadCount={unreadCount}
            collapsed={sidebarCollapsed}
            onExpand={() => setSidebarCollapsed(false)}
            menuLayout={menuLayout}
          />

          {!isClient && (
            <div
              className={`${sidebarCollapsed ? "px-1 py-2" : "px-3 py-2"} border-t border-app-2`}
            >
              <SidebarMenuToggle
                menuLayout={menuLayout}
                onToggle={toggleMenuLayout}
                collapsed={sidebarCollapsed}
              />
            </div>
          )}

          <div
            className={`${
              sidebarCollapsed ? "px-0 justify-center" : "px-4 justify-between"
            } py-3 border-t border-app-2 flex items-center`}
          >
            {!sidebarCollapsed && (
              <span
                className="text-[9px] text-muted dark:text-app-2 font-black tracking-widest uppercase"
                title={APP_COMMIT ? `Build ${APP_COMMIT.slice(0, 7)}` : undefined}
              >
                V-TECH PRO {APP_VERSION_LABEL}
              </span>
            )}
            <span className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-pulse" />
          </div>
        </aside>
      )}

      {/* ══════════════════════ MOBILE DRAWER ══════════════════════ */}
      {isMobile === true && !isAiPage && (
        <>
          {/* Backdrop */}
          <div
            className={`fixed inset-0 bg-black/75 backdrop-blur-sm z-50 transition-opacity duration-300 ${
              drawerOpen ? "opacity-100" : "opacity-0 pointer-events-none"
            }`}
            onClick={() => setDrawerOpen(false)}
          />
          {/* Full sidebar drawer — same content as desktop */}
          <aside
            className={`fixed top-0 left-0 h-[calc(100dvh-56px)] w-[280px] glass border-r flex flex-col z-50 transition-transform duration-300 ease-out ${
              drawerOpen ? "translate-x-0" : "-translate-x-full"
            }`}
          >
            {/* Drawer header — brand click → public website */}
            <div className="relative overflow-hidden px-4 py-4 border-b border-app-2 flex items-center justify-between">
              <div className="absolute inset-0 bg-gradient-to-br from-blue-700/15 to-transparent pointer-events-none" />
              <Link
                href="/"
                onClick={() => setDrawerOpen(false)}
                className="relative flex items-center gap-3 group"
              >
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shadow-lg shadow-blue-900/50 transition-all group-hover:scale-105 ${brandLogo ? "bg-white" : "bg-gradient-to-br from-blue-500 to-blue-700 group-hover:from-blue-500 group-hover:to-cyan-600"}`}
                >
                  {brandLogo ? (
                    <Image
                      src={brandLogo}
                      alt="Logo"
                      width={36}
                      height={36}
                      className="w-full h-full object-contain rounded-xl"
                    />
                  ) : (
                    <Sparkles size={18} className="text-white" />
                  )}
                </div>
                <div>
                  <div className="text-base font-black tracking-tight text-white leading-none">
                    V-TECH <span className="text-blue-400 font-light">PRO</span>
                  </div>
                  <div className="text-[8px] text-muted-2 font-black uppercase tracking-widest mt-0.5">
                    Management System · Website
                  </div>
                </div>
              </Link>
              <button
                onClick={() => setDrawerOpen(false)}
                className="relative w-8 h-8 flex items-center justify-center glass border rounded-lg text-muted hover:text-white transition-all"
              >
                <X size={15} />
              </button>
            </div>

            {/* Same full nav as desktop — heavy (~90 elements); sirf drawer
                pehli baar khulne par mount ho (perf: har mobile page load par
                DOM me padne se bachne ke liye). */}
            {drawerOpenedOnce && (
              <>
                <SidebarNav
                  pathname={pathname}
                  isAdmin={isAdmin}
                  isClient={isClient}
                  canSeeInventory={canSeeInventory}
                  onNavClick={() => setDrawerOpen(false)}
                  sellerEnabled={license?.sellerEnabled}
                  devEnabled={license?.devEnabled}
                  enabledModules={navEnabledModules}
                  unreadCount={unreadCount}
                  menuLayout={menuLayout}
                />

                {!isClient && <TeamOnline />}
              </>
            )}

            {!isClient && (
              <div className="px-3 py-2 border-t border-app-2">
                <SidebarMenuToggle menuLayout={menuLayout} onToggle={toggleMenuLayout} />
              </div>
            )}

            {/* Version footer + Service Center mode (mobile drawer) */}
            <div className="flex items-center justify-between gap-2 px-3 py-2 border-t border-app-2">
              <span
                className="text-[9px] text-muted font-black tracking-widest uppercase"
                title={APP_COMMIT ? `Build ${APP_COMMIT.slice(0, 7)}` : undefined}
              >
                V-TECH PRO {APP_VERSION_LABEL}
              </span>
              <div className="flex items-center gap-2">
                <ServiceCenterModeBadge />
                <span className="w-1.5 h-1.5 bg-emerald-400 rounded-full animate-pulse" />
              </div>
            </div>

            {/* User info at drawer bottom */}
            <div className="px-3 py-3 border-t border-app-2">
              <div className="flex items-center gap-3 px-3 py-2.5 glass rounded-xl">
                {profile?.avatar_url ? (
                  <Image
                    src={profile.avatar_url}
                    alt={displayName}
                    width={32}
                    height={32}
                    className="w-8 h-8 rounded-lg object-cover flex-shrink-0 border border-white/10"
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                    }}
                    onError={(e) => {
                      (e.currentTarget as HTMLImageElement).style.display = "none";
                    }}
                  />
                ) : (
                  <div className="w-8 h-8 bg-gradient-to-br from-blue-500 to-blue-700 rounded-lg flex items-center justify-center text-white font-black text-xs flex-shrink-0">
                    {initials}
                  </div>
                )}
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-black text-white truncate">{displayName}</p>
                  <p className="text-[9px] text-blue-400 font-bold uppercase tracking-wider">
                    {profile?.role}
                  </p>
                </div>
                {/* Theme selector — System / Dark / Light (screen-aware dropdown) */}
                <ThemeToggle themePref={themePref} theme={theme} onSelect={setThemePref} />
                <button
                  onClick={handleLogout}
                  className="p-1.5 text-muted-2 hover:text-red-400 transition-colors"
                  title="Logout"
                >
                  <LogOut size={14} />
                </button>
              </div>
            </div>
          </aside>
        </>
      )}

      {/* ══════════════════════ MAIN CONTENT ══════════════════════ */}
      <div
        className={`${
          isMobile === false && !isAiPage
            ? sidebarCollapsed
              ? "lg:ml-16"
              : "lg:ml-[260px]"
            : "ml-0"
        } flex-1 min-h-screen flex flex-col`}
      >
        {/* ── TOPBAR ── */}
        {!isAiPage && (
          <header className="sticky top-0 z-40 h-14 glass border-b flex items-center justify-between px-2.5 sm:px-4 gap-2 sm:gap-3">
            <div className="flex items-center gap-2 flex-1 min-w-0">
              {/* Mobile: hamburger menu */}
              {isMobile === true && (
                <button
                  onClick={() => setDrawerOpen(true)}
                  className="w-9 h-9 flex-shrink-0 flex items-center justify-center glass border hover:border-blue-500/40 rounded-xl text-muted hover:text-white transition-all"
                >
                  <Menu size={16} />
                </button>
              )}
              {/* Desktop: sidebar collapse/expand toggle */}
              {isMobile === false && (
                <button
                  onClick={toggleSidebarCollapse}
                  title={sidebarCollapsed ? "Sidebar kholo" : "Sidebar collapse karo"}
                  className="w-9 h-9 flex-shrink-0 flex items-center justify-center glass border hover:border-blue-500/40 rounded-xl text-muted hover:text-white transition-all hidden lg:flex"
                >
                  {sidebarCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
                </button>
              )}
              <div className="flex-1 min-w-0">{!isClient && <NavbarSearch />}</div>
            </div>

            {/* Live IST clock — desktop/tablet (mobile shows it in a strip below) */}
            <LiveClock className="hidden md:flex" />

            {/* Refresh button — desktop */}
            {isMobile === false && (
              <button
                onClick={() => router.refresh()}
                className="w-9 h-9 flex-shrink-0 flex items-center justify-center glass border hover:border-emerald-500/40 rounded-xl text-muted hover:text-emerald-400 transition-all"
                title="Refresh page"
              >
                <RefreshCw size={15} />
              </button>
            )}

            {/* AI Assistant - Desktop */}
            {isMobile === false && !isClient && !LITE_MODE && (
              <Link
                href="/ai"
                className="w-9 h-9 flex-shrink-0 flex items-center justify-center bg-gradient-to-r from-purple-500/20 to-blue-500/20 border border-purple-500/30 hover:border-purple-500/50 rounded-xl text-purple-400 hover:text-purple-300 transition-all"
                title="AI Assistant"
              >
                <Sparkles size={15} />
              </Link>
            )}

            {/* Theme - desktop topbar (screen-aware dropdown) */}
            {isMobile === false && (
              <ThemeToggle
                themePref={themePref}
                theme={theme}
                onSelect={setThemePref}
                size={16}
                buttonClassName="w-9 h-9 flex-shrink-0 flex items-center justify-center glass border hover:border-blue-500/40 rounded-xl text-muted hover:text-white transition-all"
              />
            )}

            {/* Density - desktop topbar (Sprint 4 #19) */}
            {isMobile === false && <DensityToggle density={density} onSelect={setDensity} />}

            {/* Service Center mode — desktop topbar (mobile me sidebar drawer footer me dikhta hai) */}
            {isMobile === false && <ServiceCenterModeBadge />}

            {/* User dropdown */}
            <div className="relative flex-shrink-0">
              <button
                onClick={() => setDropdownOpen((p) => !p)}
                className="flex items-center gap-2.5 hover:bg-white/[0.04] px-2 py-1.5 rounded-xl transition-all"
              >
                <div className="hidden sm:block text-right leading-none">
                  <p className="text-[11px] font-black uppercase text-app-2">{displayName}</p>
                  <p className="text-[9px] font-bold text-blue-400 uppercase mt-0.5">
                    {profile?.role}
                  </p>
                </div>
                {profile?.avatar_url ? (
                  <Image
                    src={profile.avatar_url}
                    alt={displayName}
                    width={36}
                    height={36}
                    loading="eager"
                    className="w-9 h-9 rounded-xl object-cover shadow-md flex-shrink-0 border border-white/10"
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                    }}
                    onError={(e) => {
                      (e.currentTarget as HTMLImageElement).style.display = "none";
                    }}
                  />
                ) : (
                  <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-500 to-blue-700 text-white flex items-center justify-center font-black shadow-md text-xs">
                    {initials}
                  </div>
                )}
              </button>

              {dropdownOpen && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setDropdownOpen(false)} />
                  <div className="absolute right-0 mt-2 w-52 bg-white dark:bg-panel border border-app-2 dark:border-app rounded-2xl shadow-2xl shadow-black/60 p-1.5 z-50">
                    <div className="px-3 py-2.5 border-b border-app-2 dark:border-app-2 mb-1">
                      <p className="text-[9px] font-black text-app dark:text-muted uppercase tracking-wider">
                        Logged in as
                      </p>
                      <p className="text-xs font-bold text-muted-2 dark:text-muted truncate mt-0.5">
                        {userEmail}
                      </p>
                    </div>
                    <Link
                      href="/profile"
                      onClick={() => setDropdownOpen(false)}
                      className="flex items-center gap-3 px-3 py-2.5 text-xs font-bold text-app dark:text-app-2 hover:bg-panel-2 dark:hover:bg-white/[0.05] hover:text-app dark:hover:text-white rounded-xl transition-all"
                    >
                      <User size={13} /> My Profile
                    </Link>
                    {isAdmin && (
                      <Link
                        href="/settings"
                        onClick={() => setDropdownOpen(false)}
                        className="flex items-center gap-3 px-3 py-2.5 text-xs font-bold text-app dark:text-app-2 hover:bg-panel-2 dark:hover:bg-white/[0.05] hover:text-app dark:hover:text-white rounded-xl transition-all"
                      >
                        <Settings size={13} /> Settings
                      </Link>
                    )}
                    <div className="border-t border-app-2 dark:border-app-2 mt-1 pt-1">
                      <div className="px-1 pb-1">
                        <ClearCacheButton onBeforeClear={() => setDropdownOpen(false)} />
                      </div>
                      <button
                        onClick={handleLogout}
                        className="w-full flex items-center gap-3 px-3 py-2.5 text-xs font-bold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 rounded-xl transition-all"
                      >
                        <LogOut size={13} /> Logout
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </header>
        )}

        {/* ── Live IST clock — floating pill (mobile only, fixed top-right) ──
            FIX (Android Chrome flicker): ye pill fixed hai aur content ke upar
            baithta hai. Pehle har second seconds text + `animate-pulse` repaint
            karte the → compositor layer content ke upar stale paint kar deta
            tha (check-in button gayab lagta tha, tap par wapas aata tha).
            Ab minute precision + koi animation nahi + pointer-events-none
            (taaki neeche ke buttons ke taps ye pill na khaye). */}
        {!isAiPage && (
          <div className="pointer-events-none fixed top-16 right-3 z-30 md:hidden">
            <div className="shadow-lg shadow-black/40">
              <LiveClock showSeconds={false} pulse={false} />
            </div>
          </div>
        )}

        {/* ── STAFF GEOFENCE VIEW-ONLY (Tier A soft, fail-closed) ──
            Banner har protected page par (<main> ke upar); provider children
            ko viewOnly context deta hai (CanWrite wraps ke liye). Sirf staff
            par verify chalta hai — admin/dev/client bypass. */}
        <ViewOnlyProvider role={profile?.role}>
          <ViewOnlyBanner isAdmin={isAdmin} />
          {/* ── PAGE CONTENT ── */}
          <main
            id="main-content"
            className={`flex-1 ${isAiPage ? "p-0" : "p-3 sm:p-5 theme-body"}`}
          >
            {isAiPage || isMessagesPage ? (
              isClient && !pathname.startsWith("/my-account") ? (
                <div className="h-[60vh] flex flex-col items-center justify-center gap-3 text-muted-2">
                  <Loader2 size={22} className="animate-spin" />
                  <p className="text-xs font-bold uppercase tracking-widest">Redirecting...</p>
                </div>
              ) : (
                children
              )
            ) : (
              <PullToRefresh>
                {isClient && !pathname.startsWith("/my-account") ? (
                  <div className="h-[60vh] flex flex-col items-center justify-center gap-3 text-muted-2">
                    <Loader2 size={22} className="animate-spin" />
                    <p className="text-xs font-bold uppercase tracking-widest">Redirecting...</p>
                  </div>
                ) : (
                  children
                )}
              </PullToRefresh>
            )}
          </main>
        </ViewOnlyProvider>

        {/* ── Bottom-bar spacer (mobile) ──
            Tab bar fixed hai — bina spacer ke har page ka bottom uske peeche
            dabta tha. AI (/ai) aur /messages ke fitted layouts alag handle
            hote hain (neeche), isliye yahan exclude. */}
        {!isAiPage && !isMessagesPage && (
          <div aria-hidden className="h-[72px] pb-safe md:hidden shrink-0" />
        )}
      </div>

      {/* Floating back FAB hata diya — bottom bar me Back tab hai (overlap fix) */}

      {/* ── AI ASSISTANT RIGHT DRAWER ── */}
      {!isClient && !LITE_MODE && (
        <>
          {/* Floating Button Group - Bottom Right (hidden while AI window is open)
              /messages par bhi hidden: ye `fixed bottom-20 right-4` baithe rehta
              hai aur chat ka SEND BUTTON uske neeche dab jata tha (z-60). */}
          {!aiDrawerOpen && !isAiPage && !isMessagesPage && (
            <div className="fixed bottom-20 right-4 z-60 flex flex-col gap-3">
              {/* AI Assistant Button - positioned above Jobs FAB */}
              <button
                onClick={() => {
                  setAiOpenedOnce(true);
                  setAiDrawerOpen(true);
                }}
                className="w-12 h-12 bg-gradient-to-r from-purple-600 to-blue-600 rounded-full shadow-lg shadow-purple-500/30 flex items-center justify-center text-white hover:scale-110 transition-transform"
                title="AI Assistant"
              >
                <Sparkles size={20} />
              </button>
            </div>
          )}

          {/* Right Drawer
              Mobile: 92% width — 8% strip se bahar tap karke band hota hai
              (pehle w-full tha, isliye "bahar click" ka koi area hi nahi tha). */}
          <div
            role="dialog"
            aria-modal="true"
            aria-label="AI Assistant"
            className={`fixed top-0 right-0 h-full w-[92%] max-w-[420px] sm:w-[420px] glass border-l border-app z-[100] transition-transform duration-300 ease-out ${aiDrawerOpen ? "translate-x-0" : "translate-x-full"}`}
          >
            <div className="flex flex-col h-full">
              {/* Drawer Header */}
              <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-app glass">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 shrink-0 bg-gradient-to-r from-purple-500 to-blue-500 rounded-lg flex items-center justify-center">
                    <Sparkles size={16} className="text-white" />
                  </div>
                  {/* text-white light theme me glass par invisible tha */}
                  <span className="text-sm font-bold text-app-2 truncate">AI Assistant</span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={resetAiDrawerChat}
                    className="w-8 h-8 flex items-center justify-center glass border border-app rounded-lg text-muted hover:text-purple-500 dark:hover:text-purple-400 hover:border-purple-500/40 transition-all"
                    title="Nayi chat (conversation reset)"
                    aria-label="Reset AI conversation"
                  >
                    <RefreshCw size={16} className={aiResetting ? "animate-spin" : ""} />
                  </button>
                  <button
                    onClick={() => setAiDrawerOpen(false)}
                    className="w-8 h-8 flex items-center justify-center glass border border-app rounded-lg text-muted hover:text-red-500 hover:border-red-500/40 transition-all"
                    title="Band karein (Esc)"
                    aria-label="Close AI Assistant"
                  >
                    <X size={16} />
                  </button>
                </div>
              </div>

              {/* Iframe for AI Page */}
              <div className="flex-1 min-h-0">
                {aiOpenedOnce && (
                  <iframe
                    key={aiFrameKey}
                    ref={aiFrameRef}
                    src="/ai"
                    className="w-full h-full border-0"
                    title="AI Assistant"
                  />
                )}
              </div>
            </div>
          </div>

          {/* Backdrop */}
          {aiDrawerOpen && (
            <div
              className="fixed inset-0 bg-black/50 z-[90]"
              onClick={() => setAiDrawerOpen(false)}
            />
          )}
        </>
      )}

      {/* ── Idle timeout warning (staff/admin/developer) ─────────────── */}
      {showIdleWarning && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/60 backdrop-blur-sm">
          <div className="glass-lg border rounded-2xl p-6 max-w-sm mx-4 shadow-2xl text-center">
            <div className="w-12 h-12 bg-amber-500/10 rounded-xl flex items-center justify-center mx-auto mb-4">
              <Clock size={24} className="text-amber-400" />
            </div>
            <h3 className="text-white font-bold text-base mb-2">Session expiring soon</h3>
            <p className="text-muted text-sm mb-1">
              Aap {idleLogoutMin} minute se kuch nahi kar rahe.
            </p>
            <p className="text-muted text-xs mb-5">
              Agar {idleWarnMin} minute mein kuch nahi kiya to aap automatically logout ho jayenge.
            </p>
            <button
              onClick={() => {
                lastActiveRef.current = Date.now();
                showIdleWarningRef.current = false;
                setShowIdleWarning(false);
              }}
              className="w-full bg-blue-600 hover:bg-blue-500 text-white py-3 rounded-xl font-bold text-sm transition-all active:scale-95 shadow-lg shadow-blue-900/30"
            >
              Main hoon — Continue karo
            </button>
          </div>
        </div>
      )}
      {helpOpen && <ShortcutHelpOverlay open={helpOpen} onClose={() => setHelpOpen(false)} />}
      <MobileBottomTab onMore={() => setDrawerOpen(true)} onBack={goInAppBack} />
    </>
  );
}
