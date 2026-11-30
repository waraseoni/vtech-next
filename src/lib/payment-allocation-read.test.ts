import { describe, expect, it } from "vitest";
import { buildClientAllocationData } from "./payment-allocation-read";

describe("buildClientAllocationData", () => {
  const jobs = [{ id: 101, job_id: "28201", item: "AC repair", amount: 5000, status: 5 }];
  const sales = [{ id: 77, sale_code: "S-104", total_amount: 1500 }];

  it("dedicated allocation se bill received/remaining nikalta hai", () => {
    const data = buildClientAllocationData(jobs, sales, [
      {
        id: 1,
        amount: 6000,
        discount: 0,
        loan_id: null,
        allocations: [
          { source_type: "job", source_id: 101, source_code: "28201", amount: 3000 },
          { source_type: "sale", source_id: 77, source_code: "S-104", amount: 1500 },
        ],
      },
    ]);

    expect(data.bills.find((b) => b.sourceId === 101)).toMatchObject({
      received: 3000,
      remaining: 2000,
      state: "partial",
      legacy: false,
    });
    expect(data.bills.find((b) => b.sourceId === 77)).toMatchObject({
      received: 1500,
      remaining: 0,
      state: "paid",
      legacy: false,
    });
    expect(data.payments[1]).toMatchObject({ unallocated: 1500 });
  });

  it("legacy job_id se multiple payments sum hote hain; loan exclude", () => {
    const data = buildClientAllocationData(jobs, sales, [
      { id: 1, amount: 1000, discount: 0, job_id: "28201", loan_id: null },
      { id: 2, amount: 500, discount: 100, job_id: "28201", loan_id: null },
      { id: 3, amount: 9000, discount: 0, job_id: "28201", loan_id: 4 },
    ]);

    expect(data.bills[0]).toMatchObject({
      received: 1600,
      remaining: 3400,
      state: "partial",
      legacy: true,
    });
    expect(data.payments[1].legacy.jobId).toBe("28201");
  });

  it("allocation na hone par payment on_account credit dikhata hai", () => {
    const data = buildClientAllocationData(
      [],
      [],
      [{ id: 9, amount: 750, discount: 50, loan_id: null }]
    );
    expect(data.payments[9].unallocated).toBe(800);
    expect(data.payments[9].allocations).toEqual([]);
  });
});
