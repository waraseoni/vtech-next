"use client";

import { useEffect, useState } from "react";

export type VisualViewportRect = {
  width: number;
  height: number;
  offsetTop: number;
  offsetLeft: number;
};

export type AnchoredMenuPos = {
  top: number;
  left: number;
  width: number;
  maxListH: number;
};

export function readVisualViewport(): VisualViewportRect | null {
  if (typeof window === "undefined") return null;
  const vv = window.visualViewport;
  return {
    width: Math.round(vv?.width ?? window.innerWidth),
    height: Math.round(vv?.height ?? window.innerHeight),
    offsetTop: Math.round(vv?.offsetTop ?? 0),
    offsetLeft: Math.round(vv?.offsetLeft ?? 0),
  };
}

/**
 * Tracks `window.visualViewport` while `enabled` is true.
 * On mobile browsers, opening the virtual keypad shrinks `visualViewport.height`
 * (and may shift `offsetTop` on iOS) without resizing `100vh` or `fixed inset-0`.
 */
export function useVisualViewport(enabled: boolean): VisualViewportRect | null {
  const [rect, setRect] = useState<VisualViewportRect | null>(null);

  useEffect(() => {
    if (!enabled) {
      setRect(null);
      return;
    }

    const update = () => {
      const next = readVisualViewport();
      if (!next) return;
      setRect((prev) =>
        prev &&
        prev.width === next.width &&
        prev.height === next.height &&
        prev.offsetTop === next.offsetTop &&
        prev.offsetLeft === next.offsetLeft
          ? prev
          : next
      );
    };

    update();
    window.addEventListener("resize", update);
    window.visualViewport?.addEventListener("resize", update);
    window.visualViewport?.addEventListener("scroll", update);
    return () => {
      window.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("scroll", update);
    };
  }, [enabled]);

  return rect;
}

/**
 * Computes mobile modal sheet max-height inside the visible area above any keypad.
 */
export function getMobileSheetMaxHeight(vv: VisualViewportRect | null): number | undefined {
  if (!vv) return undefined;
  // Keypad open hone par visualViewport chhota hota hai — jitni jagah bache uska
  // lagbhag poora hissa use karo, warna normal 82% sheet cap rakho.
  if (vv.height < 520) {
    return Math.max(160, vv.height - 16);
  }
  return Math.min(Math.round(vv.height * 0.82), vv.height - 24);
}

/**
 * Computes anchored dropdown coordinates clamped within the active visual viewport.
 */
export function computeAnchoredMenuPos(
  triggerEl: HTMLElement | null,
  opts?: {
    menuChrome?: number;
    viewportMargin?: number;
    minListH?: number;
    maxListH?: number;
  }
): AnchoredMenuPos | null {
  const r = triggerEl?.getBoundingClientRect();
  if (!r || typeof window === "undefined") return null;

  const menuChrome = opts?.menuChrome ?? 78;
  const margin = opts?.viewportMargin ?? 8;
  const minListH = opts?.minListH ?? 88;
  const maxAllowedListH = opts?.maxListH ?? 208;

  const vv = readVisualViewport();
  const vw = vv?.width ?? window.innerWidth;
  const vh = vv?.height ?? window.innerHeight;
  const vvTop = vv?.offsetTop ?? 0;
  const vvLeft = vv?.offsetLeft ?? 0;

  const width = Math.min(r.width, vw - margin * 2);
  const left = Math.max(vvLeft + margin, Math.min(r.left, vvLeft + vw - margin - width));

  const spaceBelow = vvTop + vh - margin - r.bottom;
  const spaceAbove = r.top - (vvTop + margin);

  let top: number;
  let maxListH: number;
  if (spaceBelow >= spaceAbove) {
    maxListH = Math.max(minListH, Math.min(maxAllowedListH, spaceBelow - menuChrome));
    top = r.bottom + margin;
  } else {
    maxListH = Math.max(minListH, Math.min(maxAllowedListH, spaceAbove - menuChrome));
    top = r.top - margin - menuChrome - maxListH;
  }

  top = Math.max(vvTop + margin, Math.min(top, vvTop + vh - margin - menuChrome - maxListH));

  return { top, left, width, maxListH };
}
