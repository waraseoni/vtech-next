import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({
  push: vi.fn(),
  prefetch: vi.fn(),
  results: [
    {
      id: 1,
      title: "Job #101 — Laptop",
      subtitle: "No power",
      tag: "Pending",
      tagColor: "bg-muted/20 text-muted",
      href: "/jobs/101/view",
      icon: "job" as const,
    },
    {
      id: 2,
      title: "Ramesh Kumar",
      subtitle: "9876543210",
      tag: "Client",
      tagColor: "bg-blue-500/20 text-blue-400",
      href: "/clients/2/view",
      icon: "client" as const,
    },
  ],
  open: true,
  setOpen: vi.fn(),
  handleSelect: vi.fn(),
}));

vi.mock("@/hooks/useNavbarSearch", async () => {
  const React = await import("react");
  return {
    useNavbarSearch: () => {
      const wrapRef = React.useRef<HTMLDivElement>(null);
      return {
        query: "lap",
        results: fx.results,
        loading: false,
        open: fx.open,
        setOpen: fx.setOpen,
        wrapRef,
        handleChange: vi.fn(),
        handleSelect: (href: string) => {
          if (document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
          }
          fx.handleSelect(href);
          fx.push(href);
        },
        clearSearch: vi.fn(),
        prefetch: fx.prefetch,
      };
    },
  };
});

import { NavbarSearch } from "./NavbarSearch";

function mockVisualViewport(initial: {
  width: number;
  height: number;
  offsetTop?: number;
  offsetLeft?: number;
}) {
  const listeners: Record<string, Set<() => void>> = {
    resize: new Set(),
    scroll: new Set(),
  };
  const vv = {
    width: initial.width,
    height: initial.height,
    offsetTop: initial.offsetTop ?? 0,
    offsetLeft: initial.offsetLeft ?? 0,
    addEventListener: (ev: string, fn: () => void) => listeners[ev]?.add(fn),
    removeEventListener: (ev: string, fn: () => void) => listeners[ev]?.delete(fn),
  };
  Object.defineProperty(window, "visualViewport", {
    configurable: true,
    value: vv,
  });
  return {
    setSize(next: { width?: number; height?: number; offsetTop?: number; offsetLeft?: number }) {
      if (next.width !== undefined) vv.width = next.width;
      if (next.height !== undefined) vv.height = next.height;
      if (next.offsetTop !== undefined) vv.offsetTop = next.offsetTop;
      if (next.offsetLeft !== undefined) vv.offsetLeft = next.offsetLeft;
      listeners.resize.forEach((fn) => fn());
    },
  };
}

describe("NavbarSearch mobile keypad viewport", () => {
  beforeEach(() => {
    fx.open = true;
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("caps dropdown height above mobile keypad and expands across mobile width", async () => {
    const vvCtrl = mockVisualViewport({ width: 375, height: 320, offsetTop: 0, offsetLeft: 0 });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      top: 8,
      bottom: 48,
      left: 56,
      right: 256,
      width: 200,
      height: 40,
      x: 56,
      y: 8,
      toJSON: () => ({}),
    });

    const { container } = render(<NavbarSearch />);
    const dropdown = container.querySelector("[data-navbar-search-dropdown]") as HTMLElement;
    const list = container.querySelector("ul") as HTMLElement;

    // dropdownTop = 48 + 6 = 54, visibleBottom = 320 -> available = 320 - 54 - 8 = 258
    await waitFor(() => {
      expect(dropdown.style.maxHeight).toBe("258px");
      expect(list.style.maxHeight).toBe("228px");
      expect(dropdown.style.width).toBe("359px");
      expect(dropdown.style.left).toBe("-48px");
    });

    // Keypad dismissed -> visualViewport expands back to 780px
    act(() => {
      vvCtrl.setSize({ height: 780 });
    });

    await waitFor(() => {
      expect(dropdown.style.maxHeight).toBe("460px");
      expect(list.style.maxHeight).toBe("430px");
    });
  });

  it("blurs focused search input when selecting a result", () => {
    mockVisualViewport({ width: 375, height: 320 });
    render(<NavbarSearch />);

    const input = screen.getByPlaceholderText(/Item · Brand · Model · S\/N/i) as HTMLInputElement;
    input.focus();
    expect(document.activeElement).toBe(input);

    fireEvent.click(screen.getByText("Job #101 — Laptop"));
    expect(fx.handleSelect).toHaveBeenCalledWith("/jobs/101/view");
    expect(document.activeElement).not.toBe(input);
  });
});
