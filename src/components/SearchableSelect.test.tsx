import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import SearchableSelect from "./SearchableSelect";

function mockMobileMatchMedia() {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query === "(pointer: fine)" ? false : false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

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
    setSize(next: { width?: number; height?: number; offsetTop?: number }) {
      if (next.width !== undefined) vv.width = next.width;
      if (next.height !== undefined) vv.height = next.height;
      if (next.offsetTop !== undefined) vv.offsetTop = next.offsetTop;
      listeners.resize.forEach((fn) => fn());
    },
  };
}

describe("SearchableSelect mobile keypad viewport", () => {
  afterEach(() => {
    document.body.style.overflow = "";
    vi.restoreAllMocks();
  });

  it("aligns mobile sheet inside visualViewport above keypad and allows filtering + selection", async () => {
    mockMobileMatchMedia();
    const vvCtrl = mockVisualViewport({ width: 375, height: 760, offsetTop: 0, offsetLeft: 0 });
    const onSelect = vi.fn();

    render(
      <SearchableSelect
        value={null}
        options={[
          { id: 1, label: "Amit Sharma", sub: "9811111111" },
          { id: 2, label: "Vikram Patel", sub: "9822222222" },
          { id: 3, label: "Suresh Verma", sub: "9833333333" },
        ]}
        onSelect={onSelect}
        placeholder="Search client..."
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Search client/i }));

    const wrapper = document.querySelector("[data-mobile-select-viewport]") as HTMLElement;
    expect(wrapper).toBeTruthy();
    expect(wrapper.style.height).toBe("760px");

    // Simulate mobile keypad opening + iOS visualViewport pan offset
    act(() => {
      vvCtrl.setSize({ height: 300, offsetTop: 20 });
    });

    await waitFor(() => {
      expect(wrapper.style.top).toBe("20px");
      expect(wrapper.style.height).toBe("300px");
      const sheet = wrapper.firstElementChild as HTMLElement;
      expect(sheet.style.maxHeight).toBe("284px");
    });

    // Search and select an option while keypad is open
    const searchInput = screen.getByPlaceholderText("Search karo…");
    fireEvent.change(searchInput, { target: { value: "Vikram" } });

    expect(screen.queryByText("Amit Sharma")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Vikram Patel"));

    expect(onSelect).toHaveBeenCalledWith("2");
  });
});
