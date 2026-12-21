import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getDefaultSiteContent } from "@/lib/public-site-defaults";

const fx = vi.hoisted(() => ({ pathname: "/" }));

vi.mock("next/navigation", () => ({
  usePathname: () => fx.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

vi.mock("@/lib/supabase", () => ({
  getCachedUser: vi.fn(async () => ({ data: { user: null } })),
}));

vi.mock("./location-share", () => ({
  LocationShare: () => null,
}));

import { PublicShell } from "./public-shell";

describe("PublicShell mobile menu", () => {
  afterEach(() => {
    document.body.style.overflow = "";
    const win = window as Window & {
      __VTECH_PUBLIC_SHELL_READY__?: boolean;
      __VTECH_MENU_PENDING__?: boolean;
    };
    delete win.__VTECH_PUBLIC_SHELL_READY__;
    delete win.__VTECH_MENU_PENDING__;
    vi.restoreAllMocks();
  });

  it("opens mobile menu with Login link above bottom bar and toggles closed", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ needsSetup: false, loggedIn: false }), { status: 200 })
    );

    render(
      <PublicShell content={getDefaultSiteContent()}>
        <div>Home content</div>
      </PublicShell>
    );

    const toggle = screen.getByRole("button", { name: "Toggle menu" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(document.getElementById("public-mobile-menu")).toBeNull();

    fireEvent.click(toggle);

    const menu = document.getElementById("public-mobile-menu");
    expect(menu).toBeInTheDocument();
    expect(menu?.className).toContain("z-50");
    expect(toggle).toHaveAttribute("aria-expanded", "true");

    await waitFor(() => {
      const loginLinks = screen.getAllByRole("link", { name: /Login/i });
      expect(loginLinks.some((a) => a.getAttribute("href") === "/login")).toBe(true);
    });

    fireEvent.click(toggle);
    expect(document.getElementById("public-mobile-menu")).toBeNull();
  });

  it("opens mobile menu automatically if user tapped before hydration", () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ needsSetup: false, loggedIn: false }), { status: 200 })
    );
    const win = window as Window & { __VTECH_MENU_PENDING__?: boolean };
    win.__VTECH_MENU_PENDING__ = true;

    render(
      <PublicShell content={getDefaultSiteContent()}>
        <div>Home content</div>
      </PublicShell>
    );

    expect(document.getElementById("public-mobile-menu")).toBeInTheDocument();
    expect(win.__VTECH_MENU_PENDING__).toBe(false);
  });
});
