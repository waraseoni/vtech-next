import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const state = vi.hoisted(() => ({
  loggedIn: true,
  jobsCreated: [] as Array<Record<string, unknown>>,
  jobsDelivered: [] as Array<Record<string, unknown>>,
}));

const MECHANIC = {
  id: 2,
  firstname: "Hemant",
  middlename: null,
  lastname: "Mehra",
  daily_salary: 500,
};

type Builder = {
  __table: string;
  __filters: Record<string, unknown>;
  select: () => Builder;
  eq: (k: string, v: unknown) => Builder;
  gte: (k: string, v: unknown) => Builder;
  lte: (k: string, v: unknown) => Builder;
  in: () => Builder;
  order: () => Builder;
  single: () => Promise<{ data: unknown; error: null }>;
};

const makeBuilder = (table: string): Builder => {
  const filters: Record<string, unknown> = {};
  const b: Builder = {
    __table: table,
    __filters: filters,
    select: () => b,
    eq: (k, v) => {
      filters[k] = v;
      return b;
    },
    gte: (k, v) => {
      filters[k] = v;
      return b;
    },
    lte: (k, v) => {
      filters[k] = v;
      return b;
    },
    in: () => b,
    order: () => b,
    single: async () => ({ data: table === "mechanic_list" ? MECHANIC : null, error: null }),
  };
  return b;
};

vi.mock("@/lib/admin-supabase", () => ({
  getAdminSupabase: () => ({ from: (table: string) => makeBuilder(table) }),
}));

vi.mock("@/lib/api-auth", () => ({
  requireStaff: vi.fn(async () => (state.loggedIn ? { id: "user-1" } : null)),
}));

vi.mock("@/lib/print-shop", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/print-shop")>();
  return {
    ...actual,
    getPrintShop: vi.fn(async () => ({
      name: "Test Shop",
      tagline: "",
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

vi.mock("@/lib/fetch-all", () => ({
  fetchAll: vi.fn(async () => []),
  pageAll: vi.fn(async (q: Builder) => {
    if (q.__table === "transaction_list") {
      const f = q.__filters;
      if (f.status === 5 && f.date_completed === "2026-11-30 23:59:59") {
        return { data: [] };
      }
      if (typeof f.date_created === "string") {
        return { data: state.jobsCreated };
      }
      if (typeof f.date_completed === "string") {
        return { data: state.jobsDelivered };
      }
    }
    return { data: [] };
  }),
}));

import { GET } from "./route";

const getLedger = (mode: "created" | "completed" = "created") =>
  GET(
    new NextRequest(
      `http://localhost/api/print-mechanic-ledger?id=2&from=2026-12-01&to=2026-12-01&mode=${mode}`
    )
  );

describe("GET /api/print-mechanic-ledger (mode=created)", () => {
  beforeEach(() => {
    state.loggedIn = true;
    // Job A: November me bana, 1 Dec ko deliver hua — cross-period commission.
    // Job B: 1 Dec ko bana aur 1 Dec ko deliver hua.
    // Job C: 1 Dec ko bana, pending — generated me count, payable me nahi.
    state.jobsCreated = [
      {
        id: 2,
        job_id: "B1",
        item: "Sharpy",
        mechanic_commission_amount: "25",
        status: 5,
        date_created: "2026-12-01T09:00:00+00:00",
        date_completed: "2026-12-01T13:00:00+00:00",
      },
      {
        id: 3,
        job_id: "C1",
        item: "Smoke",
        mechanic_commission_amount: "10",
        status: 1,
        date_created: "2026-12-01T10:00:00+00:00",
        date_completed: null,
      },
    ];
    state.jobsDelivered = [
      {
        id: 1,
        job_id: "A1",
        item: "Par light",
        mechanic_commission_amount: "75",
        status: 5,
        date_created: "2026-11-28T10:00:00+00:00",
        date_completed: "2026-12-01T12:00:00+00:00",
      },
      {
        id: 2,
        job_id: "B1",
        item: "Sharpy",
        mechanic_commission_amount: "25",
        status: 5,
        date_created: "2026-12-01T09:00:00+00:00",
        date_completed: "2026-12-01T13:00:00+00:00",
      },
    ];
  });

  it("cross-period delivered job ki commission payable aur balance me count hoti hai", async () => {
    const res = await getLedger();
    expect(res.status).toBe(200);
    const html = await res.text();
    // A(75) + B(25) = 100 payable; C(10) pending sirf generated.
    expect(html.match(/₹100\.00/g)?.length).toBeGreaterThanOrEqual(2);
    expect(html).toContain('>₹35.00</div>\n        <div class="stat-label">Comm Generated');
    expect(html).toContain("#A1");
    expect(html).toContain("#B1");
    expect(html).toContain("#C1");
    // Balance 100 hi hona chahiye, purana galat 25 nahi.
    expect(html).not.toMatch(/₹25\.00<\/div>\s*<div class="stat-label">Advance/);
  });

  it("completed mode me sirf delivered jobs count hote hain", async () => {
    state.jobsDelivered = [
      {
        id: 1,
        job_id: "A1",
        item: "Par light",
        mechanic_commission_amount: "75",
        status: 5,
        date_created: "2026-11-28T10:00:00+00:00",
        date_completed: "2026-12-01T12:00:00+00:00",
      },
    ];
    state.jobsCreated = [];
    const res = await getLedger("completed");
    const html = await res.text();
    expect(html.match(/₹75\.00/g)?.length).toBeGreaterThanOrEqual(2);
    expect(html).toContain("#A1");
  });
});
