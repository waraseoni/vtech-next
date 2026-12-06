import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

vi.mock("@/lib/api-auth", () => ({
  getServerUser: vi.fn(async () => ({ id: "u-1" })),
}));

import { fetchSaleFormSeed } from "./server-direct-sale";

function makeMockSupabase(tables: Record<string, unknown[]>) {
  return {
    from: vi.fn((table: string) => {
      const rows = tables[table] || [];
      const chain: Record<string, unknown> = {};
      chain.select = vi.fn(() => chain);
      chain.eq = vi.fn(() => chain);
      chain.in = vi.fn(() => chain);
      chain.order = vi.fn(() => chain);
      chain.single = vi.fn(async () => ({ data: rows[0] ?? null, error: null }));
      chain.maybeSingle = vi.fn(async () => ({ data: rows[0] ?? null, error: null }));
      chain.then = (resolve: (val: { data: unknown[]; error: null }) => unknown) =>
        Promise.resolve({ data: rows, error: null }).then(resolve);
      return chain;
    }),
    rpc: vi.fn(async () => ({ data: [{ product_id: 20, available: 5 }], error: null })),
  } as unknown as SupabaseClient;
}

describe("fetchSaleFormSeed", () => {
  it("preserves stored direct_sale_items.product_name snapshot in edit seed", async () => {
    const sb = makeMockSupabase({
      profiles: [{ role: "admin", mechanic_id: null }],
      client_list: [],
      mechanic_list: [],
      product_list: [{ id: 20, name: "Renamed Live Product", price: 250 }],
      direct_sales: [
        {
          id: 5,
          sale_code: "DS-5",
          client_id: null,
          mechanic_id: null,
          payment_mode: "Cash",
          remarks: null,
        },
      ],
      direct_sale_items: [
        { product_id: 20, product_name: "Original Snapshot Product", qty: 2, price: 200 },
      ],
    });

    const seed = await fetchSaleFormSeed(sb, 5);
    expect(seed.sale?.items).toHaveLength(1);
    expect(seed.sale?.items[0].product_name).toBe("Original Snapshot Product");
  });
});
