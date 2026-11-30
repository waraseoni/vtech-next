import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  isAdmin: false,
  payment: null as Record<string, unknown> | null,
  rpc: vi.fn(),
}));

vi.mock("@/lib/api-auth", () => ({
  requireAdmin: vi.fn(async () =>
    state.isAdmin ? { user: { id: "admin-1" }, profile: { role: "admin" } } : null
  ),
  getServerSupabase: vi.fn(async () => ({
    rpc: state.rpc,
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: vi.fn(async () => ({ data: state.payment, error: null })),
        })),
      })),
    })),
  })),
}));

import { PATCH } from "./route";

const patchJson = (id: string, body: unknown) =>
  PATCH(
    new NextRequest(`http://localhost/api/admin/payments/${id}/allocations`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) }
  );

const validBody = {
  reason: "Wrong job linked at entry",
  allocations: [
    { sourceType: "job", sourceId: 101, amount: 2500 },
    { sourceType: "sale", sourceId: 77, amount: 3500 },
  ],
};

describe("PATCH /api/admin/payments/[id]/allocations", () => {
  beforeEach(() => {
    state.isAdmin = true;
    state.payment = { amount: 6000, discount: 0, loan_id: null };
    state.rpc.mockReset();
    state.rpc.mockResolvedValue({ data: null, error: null });
  });

  it("staff/non-admin ko 403", async () => {
    state.isAdmin = false;
    const res = await patchJson("12", validBody);
    expect(res.status).toBe(403);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it("admin reconcile RPC ko reason ke saath call karta hai", async () => {
    const res = await patchJson("12", validBody);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ paymentId: 12, netAmount: 6000, unallocated: 0 });
    expect(state.rpc).toHaveBeenCalledWith(
      "update_payment_allocations",
      expect.objectContaining({
        p_payment_id: 12,
        p_reason: validBody.reason,
        p_allocations: validBody.allocations,
      })
    );
  });

  it("EMI payment par allocation block", async () => {
    state.payment = { amount: 6000, discount: 0, loan_id: 9 };
    const res = await patchJson("12", validBody);
    expect(res.status).toBe(400);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it("over-allocation aur missing reason block", async () => {
    const over = await patchJson("12", {
      ...validBody,
      allocations: [{ sourceType: "job", sourceId: 101, amount: 6001 }],
    });
    expect(over.status).toBe(400);

    const noReason = await patchJson("12", { ...validBody, reason: "" });
    expect(noReason.status).toBe(400);
    expect(state.rpc).not.toHaveBeenCalled();
  });

  it("RPC denial 403 me map hota hai", async () => {
    state.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "permission denied: admin or developer required" },
    });
    const res = await patchJson("12", validBody);
    expect(res.status).toBe(403);
  });
});
