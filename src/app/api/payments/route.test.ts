import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  role: null as string | null,
  rpc: vi.fn(),
}));

vi.mock("@/lib/api-auth", () => ({
  requireStaffWriter: vi.fn(async () =>
    state.role ? { user: { id: "user-1" }, role: state.role } : null
  ),
  getServerSupabase: vi.fn(async () => ({ rpc: state.rpc })),
}));

import { POST } from "./route";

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
});
