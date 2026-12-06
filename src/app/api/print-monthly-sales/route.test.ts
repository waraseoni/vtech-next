import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const db = vi.hoisted(() => ({
  tables: {} as Record<string, unknown[]>,
}));

vi.mock("@/lib/api-auth", () => ({
  requireStaff: vi.fn(async () => ({ id: "u-1" })),
}));

vi.mock("@/lib/print-shop", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/print-shop")>();
  return {
    ...actual,
    getPrintShop: vi.fn(async () => ({
      name: "Test Shop",
      tagline: "Repairs",
      address: "Jabalpur",
      mobile: "9876543210",
      email: "",
      gstin: "",
      upiId: "",
      signature: "",
      logo: "",
    })),
  };
});

vi.mock("@/lib/admin-supabase", () => ({
  getAdminSupabase: () => ({
    from: (table: string) => {
      const rows = db.tables[table] || [];
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.gte = () => chain;
      chain.lte = () => chain;
      chain.in = () => chain;
      chain.eq = () => chain;
      chain.neq = () => chain;
      chain.range = () => chain;
      chain.then = (resolve: (val: { data: unknown[]; error: null }) => unknown) =>
        Promise.resolve({ data: rows, error: null }).then(resolve);
      return chain;
    },
  }),
}));

import { GET } from "./route";

describe("GET /api/print-monthly-sales", () => {
  beforeEach(() => {
    db.tables = {
      transaction_list: [
        { id: 1, code: "J-1", client_name: null, status: 5, date_updated: "2026-12-01T10:00:00Z" },
      ],
      transaction_products: [
        { transaction_id: 1, product_id: 20, product_name: "Snapshot Relay", price: 150, qty: 2 },
      ],
      client_list: [],
      product_list: [{ id: 20, name: "Renamed Live Relay" }],
    };
  });

  it("prints snapshot product_name when master product is renamed", async () => {
    const res = await GET(
      new NextRequest("http://localhost/api/print-monthly-sales?month=2026-12")
    );
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Snapshot Relay");
    expect(html).not.toContain("Renamed Live Relay");
  });
});
