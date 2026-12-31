import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  role: null as string | null,
  rpc: vi.fn(),
  deleteEq: vi.fn(),
  from: vi.fn(),
  maybeSingle: vi.fn(),
  bills: [] as Array<Record<string, unknown>>,
  billsFail: false,
}));

vi.mock("@/lib/api-auth", () => ({
  requireStaffWriter: vi.fn(async () =>
    state.role ? { user: { id: "user-1" }, role: state.role } : null
  ),
  getServerSupabase: vi.fn(async () => ({ rpc: state.rpc, from: state.from })),
}));

vi.mock("@/lib/server-payment-allocations", () => ({
  fetchClientAllocationData: vi.fn(async () => {
    if (state.billsFail) throw new Error("db down");
    return { bills: state.bills };
  }),
}));

import { DELETE, POST } from "./route";

const postJson = (body: unknown) =>
  POST(
    new NextRequest("http://localhost/api/payments", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  );

const validBody = {
  clientId: 12,
  amount: 6000,
  discount: 0,
  paymentDate: "2026-11-30",
  paymentMode: "UPI",
  paymentType: "Partial",
  remarks: "Partial settlement",
  allocations: [
    { sourceType: "job", sourceId: 101, amount: 3000 },
    { sourceType: "sale", sourceId: 77, amount: 1500 },
  ],
};

describe("POST /api/payments", () => {
  beforeEach(() => {
    state.role = "staff";
    state.rpc.mockReset();
    state.rpc.mockResolvedValue({ data: 42, error: null });
    state.billsFail = false;
    state.bills = [
      {
        sourceType: "job",
        sourceId: 101,
        sourceCode: "K101",
        label: "Job #K101",
        billed: 5000,
        received: 0,
        remaining: 5000,
        state: "unpaid",
      },
      {
        sourceType: "sale",
        sourceId: 77,
        sourceCode: "S77",
        label: "Sale S77",
        billed: 2000,
        received: 500,
        remaining: 1500,
        state: "partial",
      },
    ];
    state.maybeSingle.mockReset();
    state.maybeSingle.mockResolvedValue({ data: { id: 7 }, error: null });
    state.deleteEq.mockReset();
    state.deleteEq.mockReturnValue({
      select: () => ({ maybeSingle: state.maybeSingle }),
    });
    state.from.mockReset();
    state.from.mockReturnValue({ delete: () => ({ eq: state.deleteEq }) });
  });

  it("401 jab login nahi hai", async () => {
    state.role = null;
    const res = await postJson(validBody);
    expect(res.status).toBe(401);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it("safe payload ko camel→snake RPC args me bhejta hai", async () => {
    const res = await postJson(validBody);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ paymentId: 42, netAmount: 6000, unallocated: 1500 });
    expect(state.rpc).toHaveBeenCalledWith(
      "record_payment_with_allocations",
      expect.objectContaining({
        p_client_id: 12,
        p_amount: 6000,
        p_discount: 0,
        p_payment_date: "2026-11-30",
        p_payment_mode: "UPI",
        p_payment_type: "Partial",
        p_allocations: [
          { sourceType: "job", sourceId: 101, amount: 3000 },
          { sourceType: "sale", sourceId: 77, amount: 1500 },
        ],
      })
    );
  });

  it("invalid enum aur over-allocation block", async () => {
    const badMode = await postJson({ ...validBody, paymentMode: "Credit Card" });
    expect(badMode.status).toBe(400);

    const over = await postJson({
      ...validBody,
      allocations: [{ sourceType: "job", sourceId: 101, amount: 6001 }],
    });
    expect(over.status).toBe(400);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it("RPC permission denial 403, unexpected error 500", async () => {
    state.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "permission denied: staff access required" },
    });
    const denied = await postJson(validBody);
    expect(denied.status).toBe(403);

    state.rpc.mockResolvedValueOnce({ data: null, error: { message: "db down" } });
    const failed = await postJson(validBody);
    expect(failed.status).toBe(500);
  });

  it("bill remaining se zyada allocation API par 400 se block hoti hai", async () => {
    state.bills[0].remaining = 1000;
    const res = await postJson({
      ...validBody,
      allocations: [{ sourceType: "job", sourceId: 101, amount: 3000 }],
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: expect.stringContaining("remaining") });
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it("settled bill par API allocation 400 se block hoti hai", async () => {
    state.bills[0].remaining = 0;
    const res = await postJson({
      ...validBody,
      allocations: [{ sourceType: "job", sourceId: 101, amount: 500 }],
    });
    expect(res.status).toBe(400);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it("bill list na mile (unknown bill) par allocation 400", async () => {
    state.bills = [];
    const res = await postJson({
      ...validBody,
      allocations: [{ sourceType: "job", sourceId: 101, amount: 500 }],
    });
    expect(res.status).toBe(400);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it("bills load fail par 500 aur RPC call nahi hota", async () => {
    state.billsFail = true;
    const res = await postJson({
      ...validBody,
      allocations: [{ sourceType: "job", sourceId: 101, amount: 500 }],
    });
    expect(res.status).toBe(500);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it("zero allocations par bill fetch nahi hota (on-account payment)", async () => {
    const res = await postJson({ ...validBody, allocations: [] });
    expect(res.status).toBe(201);
    expect(state.rpc).toHaveBeenCalledTimes(1);
  });
});

const del = (id?: string) =>
  DELETE(
    new NextRequest(`http://localhost/api/payments${id === undefined ? "" : `?id=${id}`}`, {
      method: "DELETE",
    })
  );

describe("DELETE /api/payments", () => {
  beforeEach(() => {
    state.role = "admin";
    state.maybeSingle.mockReset();
    state.maybeSingle.mockResolvedValue({ data: { id: 7 }, error: null });
    state.deleteEq.mockReset();
    state.deleteEq.mockReturnValue({
      select: () => ({ maybeSingle: state.maybeSingle }),
    });
    state.from.mockReset();
    state.from.mockReturnValue({ delete: () => ({ eq: state.deleteEq }) });
  });

  it("401 jab login nahi hai", async () => {
    state.role = null;
    const res = await del("7");
    expect(res.status).toBe(401);
    expect(state.from).not.toHaveBeenCalled();
  });

  it("staff ko 403 milta hai aur delete nahi hota", async () => {
    state.role = "staff";
    const res = await del("7");
    expect(res.status).toBe(403);
    expect(state.from).not.toHaveBeenCalled();
  });

  it("admin payment delete kar sakta hai", async () => {
    const res = await del("7");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, id: 7 });
    expect(state.deleteEq).toHaveBeenCalledWith("id", 7);
  });

  it("developer bhi delete kar sakta hai", async () => {
    state.role = "developer";
    const res = await del("7");
    expect(res.status).toBe(200);
  });

  it("invalid id par 400", async () => {
    expect((await del()).status).toBe(400);
    expect((await del("abc")).status).toBe(400);
    expect((await del("0")).status).toBe(400);
    expect(state.from).not.toHaveBeenCalled();
  });

  it("payment na mile to 404", async () => {
    state.maybeSingle.mockResolvedValue({ data: null, error: null });
    const res = await del("999");
    expect(res.status).toBe(404);
  });
});
