import { describe, expect, it } from "vitest";
import {
  buildBillAllocationOptions,
  deriveBillPaymentState,
  derivePaymentAllocationState,
  isSettledBill,
  normalizeMoney,
  sumAllocations,
  validatePaymentAllocations,
} from "./payment-allocation";

describe("deriveBillPaymentState", () => {
  it("paise-safe states: unpaid / partial / paid / advance", () => {
    expect(deriveBillPaymentState(5000, 0)).toBe("unpaid");
    expect(deriveBillPaymentState(5000, 2000)).toBe("partial");
    expect(deriveBillPaymentState(5000, 4999)).toBe("partial");
    expect(deriveBillPaymentState(5000, 5000)).toBe("paid");
    expect(deriveBillPaymentState(5000, 5000.01)).toBe("paid"); // 1 paisa tolerance
    expect(deriveBillPaymentState(5000, 5000.02)).toBe("advance");
    expect(deriveBillPaymentState(5000, 6000)).toBe("advance");
  });

  it("legacy status 3 se state derive nahi hoti — helper sirf amounts dekhta hai", () => {
    expect(deriveBillPaymentState(5000, 0)).toBe("unpaid");
  });
});

describe("derivePaymentAllocationState", () => {
  it("empty = on account, partial, fully", () => {
    expect(derivePaymentAllocationState(6000, [])).toBe("on_account");
    expect(derivePaymentAllocationState(6000, [{ amount: 1500 }])).toBe("partially_allocated");
    expect(derivePaymentAllocationState(6000, [{ amount: 6000 }])).toBe("fully_allocated");
  });
});

describe("isSettledBill", () => {
  it("remaining <= 0.009 settled hai (paise tolerance)", () => {
    expect(isSettledBill({ remaining: 0 })).toBe(true);
    expect(isSettledBill({ remaining: 0.009 })).toBe(true);
    expect(isSettledBill({ remaining: -50 })).toBe(true);
    expect(isSettledBill({ remaining: 0.01 })).toBe(false);
    expect(isSettledBill({ remaining: 500 })).toBe(false);
  });
});

describe("buildBillAllocationOptions", () => {
  it("bill received/remaining/state ko allocation se derive karta hai", () => {
    const options = buildBillAllocationOptions(
      [
        {
          sourceType: "job",
          sourceId: 101,
          sourceCode: "28201",
          label: "Job #28201",
          billed: 5000,
        },
        {
          sourceType: "sale",
          sourceId: 77,
          sourceCode: "S-104",
          label: "Sale S-104",
          billed: 1500,
        },
      ],
      [{ sourceType: "job", sourceId: 101, amount: 2000 }]
    );

    expect(options[0]).toMatchObject({ received: 2000, remaining: 3000, state: "partial" });
    expect(options[1]).toMatchObject({ received: 0, remaining: 1500, state: "unpaid" });
  });
});

describe("validatePaymentAllocations", () => {
  it("no allocation = on account, poora amount unallocated", () => {
    const result = validatePaymentAllocations([], 6000);
    expect(result).toEqual({
      ok: true,
      allocations: [],
      allocated: 0,
      unallocated: 6000,
      state: "on_account",
    });
  });

  it("multiple job/sale rows allow hoti hain aur under-allocation on account rehta hai", () => {
    const result = validatePaymentAllocations(
      [
        { sourceType: "job", sourceId: 101, amount: 3000, sourceCode: "28201" },
        { sourceType: "job", sourceId: 105, amount: 1500, sourceCode: "28205" },
        { sourceType: "sale", sourceId: 77, amount: 1500, sourceCode: "S-104" },
      ],
      6000
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.allocations).toHaveLength(3);
    expect(result.allocated).toBe(6000);
    expect(result.unallocated).toBe(0);
    expect(result.state).toBe("fully_allocated");

    const under = validatePaymentAllocations(
      [{ sourceType: "job", sourceId: 101, amount: 3000 }],
      6000
    );
    expect(under.ok).toBe(true);
    if (!under.ok) return;
    expect(under.unallocated).toBe(3000);
    expect(under.state).toBe("partially_allocated");
  });

  it("duplicate same source merge hota hai (DB unique ke saath safe)", () => {
    const result = validatePaymentAllocations(
      [
        { sourceType: "job", sourceId: 101, amount: 2000 },
        { sourceType: "job", sourceId: 101, amount: 1000 },
      ],
      3000
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.allocations).toEqual([
      { sourceType: "job", sourceId: 101, amount: 3000, sourceCode: null, label: null },
    ]);
  });

  it("bill remaining se zyada allocation block hoti hai (bills diye jayein to)", () => {
    const bills = [
      {
        sourceType: "job" as const,
        sourceId: 101,
        sourceCode: "28201",
        label: "Job #28201",
        billed: 5000,
        received: 4000,
        remaining: 1000,
        state: "partial" as const,
      },
    ];
    const ok = validatePaymentAllocations(
      [{ sourceType: "job", sourceId: 101, amount: 1000 }],
      2000,
      bills
    );
    expect(ok.ok).toBe(true);

    const over = validatePaymentAllocations(
      [{ sourceType: "job", sourceId: 101, amount: 1000.01 }],
      2000,
      bills
    );
    expect(over.ok).toBe(false);
    if (over.ok) return;
    expect(over.errors.join(" ")).toContain("remaining");

    const missing = validatePaymentAllocations(
      [{ sourceType: "job", sourceId: 999, amount: 100 }],
      2000,
      bills
    );
    expect(missing).toMatchObject({ ok: false });
  });

  it("over-allocation block hoti hai", () => {
    const result = validatePaymentAllocations(
      [{ sourceType: "job", sourceId: 101, amount: 6000.01 }],
      6000
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors.join(" ")).toContain("zyada");
  });

  it("invalid source / amount / payload reject", () => {
    expect(
      validatePaymentAllocations([{ sourceType: "loan", sourceId: 1, amount: 100 }], 1000)
    ).toMatchObject({ ok: false });
    expect(
      validatePaymentAllocations([{ sourceType: "job", sourceId: 0, amount: 100 }], 1000)
    ).toMatchObject({ ok: false });
    expect(
      validatePaymentAllocations([{ sourceType: "sale", sourceId: 1, amount: -100 }], 1000)
    ).toMatchObject({ ok: false });
    expect(validatePaymentAllocations("oops", 1000)).toMatchObject({ ok: false });
    expect(validatePaymentAllocations([], 0)).toMatchObject({ ok: false });
  });

  it("money 2 decimal par normalize hoti hai", () => {
    expect(normalizeMoney(1.005)).toBe(1);
    expect(sumAllocations([{ amount: 0.1 }, { amount: 0.2 }])).toBe(0.3);
  });
});
