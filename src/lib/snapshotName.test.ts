import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchMissingProductNameMap, resolveSnapshotName } from "./snapshotName";

describe("resolveSnapshotName", () => {
  it("prefers snapshot over live master name", () => {
    expect(resolveSnapshotName("Old Capacitor 470uF", "New Capacitor 1000uF")).toBe(
      "Old Capacitor 470uF"
    );
  });

  it("trims snapshot and falls back to live name when snapshot is null/blank", () => {
    expect(resolveSnapshotName(null, "Live Name")).toBe("Live Name");
    expect(resolveSnapshotName("   ", "Live Name")).toBe("Live Name");
    expect(resolveSnapshotName("  Trimmed Snap  ", "Live Name")).toBe("Trimmed Snap");
  });

  it("uses fallback when both snapshot and live name are missing", () => {
    expect(resolveSnapshotName(null, null)).toBe("Unknown");
    expect(resolveSnapshotName("", "  ", "Unknown Product")).toBe("Unknown Product");
  });
});

describe("fetchMissingProductNameMap", () => {
  it("skips product_list query when all items have snapshots", async () => {
    const from = vi.fn();
    const map = await fetchMissingProductNameMap({ from } as unknown as SupabaseClient, [
      { product_id: 1, product_name: "Snap A" },
      { product_id: 2, product_name: "Snap B" },
    ]);
    expect(from).not.toHaveBeenCalled();
    expect(map.size).toBe(0);
  });

  it("queries product_list only for items missing product_name", async () => {
    const inSpy = vi.fn(async () => ({
      data: [{ id: 2, name: "Live B" }],
    }));
    const select = vi.fn(() => ({ in: inSpy }));
    const from = vi.fn(() => ({ select }));

    const map = await fetchMissingProductNameMap({ from } as unknown as SupabaseClient, [
      { product_id: 1, product_name: "Snap A" },
      { product_id: 2, product_name: null },
      { product_id: 3, product_name: "Snap C" },
      { product_id: 2, product_name: "" },
    ]);

    expect(from).toHaveBeenCalledWith("product_list");
    expect(inSpy).toHaveBeenCalledWith("id", [2]);
    expect(map.get(2)).toBe("Live B");
    expect(map.has(1)).toBe(false);
  });
});
