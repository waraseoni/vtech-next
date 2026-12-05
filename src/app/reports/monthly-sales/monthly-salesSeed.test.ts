import { describe, it, expect, vi } from "vitest";
import { fetchMonthlySalesSeed } from "./monthly-salesSeed";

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
      chain.neq = vi.fn(() => chain);
      chain.range = vi.fn(() => chain);
      chain.then = (resolve: (val: { data: unknown[] }) => void) =>
        Promise.resolve({ data: rows }).then(resolve);
      return chain;
    }),
  } as unknown as Parameters<typeof fetchMonthlySalesSeed>[0];
}

describe("fetchMonthlySalesSeed", () => {
  it("uses snapshot product_name when master product is renamed", async () => {
    const supabase = makeMockSupabase({
      transaction_list: [
        { id: 1, code: "J-1", client_name: null, date_updated: "2026-01-10T10:00:00Z" },
      ],
      transaction_products: [
        { transaction_id: 1, product_id: 20, product_name: "Old Product", price: 100, qty: 2 },
      ],
      client_list: [],
      product_list: [{ id: 20, name: "Renamed Product" }],
    });

    const result = await fetchMonthlySalesSeed(supabase, "2026-01");
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].product_name).toBe("Old Product");
    expect(result.rows[0].total).toBe(200);
  });
});
