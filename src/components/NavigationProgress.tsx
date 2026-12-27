"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

const NAV_START_EVENT = "vtech:nav-start";

export function startNavigationProgress() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(NAV_START_EVENT));
  }
}

/**
 * Lightweight zero-dependency top navigation progress bar.
 * Starts immediately on internal <a> click or startNavigationProgress()
 * (e.g. MobileBottomTab router.push) so slow RSC responses never feel frozen,
 * and completes when `pathname` updates (or after a safety timeout).
 */
export default function NavigationProgress() {
  const pathname = usePathname();
  const [active, setActive] = useState(false);
  const [progress, setProgress] = useState(0);
  const timerRef = useRef<number | null>(null);
  const safetyRef = useRef<number | null>(null);
  const prevPathRef = useRef(pathname);

  const clearTimers = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (safetyRef.current !== null) {
      window.clearTimeout(safetyRef.current);
      safetyRef.current = null;
    }
  };

  useEffect(() => {
    if (prevPathRef.current !== pathname) {
      prevPathRef.current = pathname;
      clearTimers();
      setProgress(100);
      const t = window.setTimeout(() => {
        setActive(false);
        setProgress(0);
      }, 180);
      return () => window.clearTimeout(t);
    }
  }, [pathname]);

  useEffect(() => {
    const startProgress = () => {
      clearTimers();
      setActive(true);
      setProgress(22);
      timerRef.current = window.setInterval(() => {
        setProgress((p) => (p < 88 ? p + Math.max(2, (90 - p) * 0.14) : p));
      }, 180);
      safetyRef.current = window.setTimeout(() => {
        clearTimers();
        setActive(false);
        setProgress(0);
      }, 10_000);
    };

    const onClick = (e: MouseEvent) => {
      if (
        e.defaultPrevented ||
        e.button !== 0 ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.altKey
      ) {
        return;
      }
      const anchor = (e.target as HTMLElement | null)?.closest?.(
        "a[href]"
      ) as HTMLAnchorElement | null;
      if (!anchor) return;
      if (anchor.target && anchor.target !== "_self") return;
      const href = anchor.getAttribute("href") || "";
      if (!href.startsWith("/") || href.startsWith("//")) return;
      if (href === window.location.pathname + window.location.search) return;
      startProgress();
    };

    document.addEventListener("click", onClick, true);
    window.addEventListener(NAV_START_EVENT, startProgress);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener(NAV_START_EVENT, startProgress);
      clearTimers();
    };
  }, []);

  if (!active) return null;

  return (
    <div
      aria-hidden="true"
      className="fixed top-0 left-0 right-0 z-[99999] h-[3px] pointer-events-none bg-transparent"
    >
      <div
        className="h-full bg-gradient-to-r from-cyan-400 via-blue-500 to-indigo-500 shadow-[0_0_8px_rgba(59,130,246,0.7)] transition-all duration-150 ease-out"
        style={{ width: `${progress}%` }}
      />
    </div>
  );
}
