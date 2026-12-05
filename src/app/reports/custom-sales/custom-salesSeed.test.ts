import { describe, it, expect, vi } from "vitest";
import { fetchCustomSalesSeed } from "./custom-salesSeed";

function makeMockSupabase(tables: Record<string, unknown[]>) {
  return {
    from: vi.fn((table: string) => {
      const rows = tables[table] || [];
      const chain: Record<string, unknown> = {};
      chain.select = vi.fn(() => chain);
      chain.gte = vi.fn(() => chain);
      chain.lte = vi.fn(() => chain);
      chain.in = vi.fn(() => chain);
      chain.eq = vi.fn(() => chain);
      chain.then = (resolve: (val: { data: unknown[] }) => void) =>
        Promise.resolve({ data: rows }).then(resolve);
      return chain;
    }),
  } as unknown as Parameters<typeof fetchCustomSalesSeed>[0];
}

describe("fetchCustomSalesSeed", () => {
  it("uses snapshot product_name when master product is renamed or deleted", async () => {
    const supabase = makeMockSupabase({
      transaction_list: [
        { id: 1, code: "J-1", client_name: null, date_updated: "2026-01-10T10:00:00Z" },
      ],
      transaction_products: [
        { transaction_id: 1, product_id: 20, product_name: "Snapshot Product", price: 150, qty: 3 },
      ],
      client_list: [],
      product_list: [{ id: 20, name: "New Product" }],
    });

    const result = await fetchCustomSalesSeed(supabase, "2026-01-01", "2026-01-31");
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].product_name).toBe("Snapshot Product");
    expect(result.rows[0].total).toBe(450);
  });
});
