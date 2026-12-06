import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  tables: {} as Record<string, unknown[]>,
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (table: string) => {
      const rows = db.tables[table] || [];
      const chain: Record<string, unknown> = {};
      chain.select = vi.fn(() => chain);
      chain.eq = vi.fn(() => chain);
      chain.in = vi.fn(() => chain);
      chain.single = vi.fn(async () => ({ data: rows[0] ?? null, error: null }));
      chain.then = (resolve: (val: { data: unknown[]; error: null }) => unknown) =>
        Promise.resolve({ data: rows, error: null }).then(resolve);
      return chain;
    },
  },
}));

import { fetchDirectSale } from "./direct-sale";

describe("fetchDirectSale", () => {
  beforeEach(() => {
    db.tables = {
      direct_sales: [
        {
          id: 10,
          sale_code: "DS-10",
          client_id: null,
          mechanic_id: 0,
          total_amount: 500,
          payment_mode: "Cash",
          remarks: null,
          date_created: "2026-12-01T10:00:00Z",
          last_edited_by: null,
          last_edited_date: null,
        },
      ],
      direct_sale_items: [
        { id: 1, product_id: 20, product_name: "Original Sold Part", qty: 1, price: 300 },
        { id: 2, product_id: 21, product_name: null, qty: 1, price: 200 },
      ],
      product_list: [
        { id: 20, name: "Renamed Master Part" },
        { id: 21, name: "Live Fallback Part" },
      ],
    };
  });

  it("prefers stored product_name snapshot and falls back to live master when null", async () => {
    const sale = await fetchDirectSale(10);
    expect(sale.items).toHaveLength(2);
    expect(sale.items[0].product_name).toBe("Original Sold Part");
    expect(sale.items[1].product_name).toBe("Live Fallback Part");
  });
});
