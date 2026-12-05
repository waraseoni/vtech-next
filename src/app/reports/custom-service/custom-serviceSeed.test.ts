import { describe, it, expect, vi } from "vitest";
import { fetchCustomServiceSeed } from "./custom-serviceSeed";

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
  } as unknown as Parameters<typeof fetchCustomServiceSeed>[0];
}

describe("fetchCustomServiceSeed", () => {
  it("uses snapshot service_name when master service is renamed", async () => {
    const supabase = makeMockSupabase({
      transaction_list: [
        { id: 1, code: "J-1", client_name: null, date_updated: "2026-01-10T10:00:00Z" },
      ],
      transaction_services: [
        { transaction_id: 1, service_id: 10, service_name: "Old Service Name", price: 500 },
      ],
      client_list: [],
      service_list: [{ id: 10, name: "New Service Name", description: "Desc" }],
    });

    const result = await fetchCustomServiceSeed(supabase, "2026-01-01", "2026-01-31");
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].service_name).toBe("Old Service Name");
    expect(result.rows[0].price).toBe(500);
  });

  it("uses snapshot service_name when master service is soft-deleted", async () => {
    const supabase = makeMockSupabase({
      transaction_list: [
        { id: 2, code: "J-2", client_name: null, date_updated: "2026-01-11T10:00:00Z" },
      ],
      transaction_services: [
        { transaction_id: 2, service_id: 11, service_name: "Deleted Service", price: 300 },
      ],
      client_list: [],
      service_list: [],
    });

    const result = await fetchCustomServiceSeed(supabase, "2026-01-01", "2026-01-31");
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].service_name).toBe("Deleted Service");
    expect(result.rows[0].price).toBe(300);
  });
});
