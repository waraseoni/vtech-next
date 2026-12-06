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
    qrDataUrl: vi.fn(async () => ""),
  };
});

vi.mock("@/lib/admin-supabase", () => ({
  getAdminSupabase: () => ({
    from: (table: string) => {
      const rows = db.tables[table] || [];
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.in = () => chain;
      chain.single = async () => ({ data: rows[0] ?? null, error: null });
      chain.then = (resolve: (val: { data: unknown[]; error: null }) => unknown) =>
        Promise.resolve({ data: rows, error: null }).then(resolve);
      return chain;
    },
  }),
}));

import { GET } from "./route";

describe("GET /api/print-direct-sale-invoice", () => {
  beforeEach(() => {
    db.tables = {
      direct_sales: [
        {
          id: 9,
          sale_code: "DS-9",
          client_id: null,
          created_by: null,
          total_amount: 400,
          payment_mode: "Cash",
          remarks: null,
          date_created: "2026-12-01T10:00:00Z",
        },
      ],
      direct_sale_items: [
        { product_id: 1, product_name: "Snapshot Part X", qty: 1, price: 250 },
        { product_id: 2, product_name: null, qty: 1, price: 150 },
      ],
      product_list: [
        { id: 1, name: "Renamed Part X", hsn: "8504" },
        { id: 2, name: "Fallback Live Part Y", hsn: "8541" },
      ],
    };
  });

  it("renders snapshot product_name and falls back to live name when null", async () => {
    const res = await GET(new NextRequest("http://localhost/api/print-direct-sale-invoice?id=9"));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Snapshot Part X");
    expect(html).not.toContain("Renamed Part X");
    expect(html).toContain("Fallback Live Part Y");
  });
});
