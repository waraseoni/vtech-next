import { describe, expect, it } from "vitest";
import { computeSupplierDues } from "./supplierDuesMath";

describe("computeSupplierDues", () => {
  it("due = non-cancelled PO totals − payments", () => {
    const rows = computeSupplierDues({
      suppliers: [
        { id: 1, name: "Alpha" },
        { id: 2, name: "Beta" },
      ],
      payments: [{ supplier_id: 1, amount: 400 }],
      pos: [
        { supplier_id: 1, total_amount: 1000, status: "received" },
        { supplier_id: 1, total_amount: 250.5, status: "partially_received" },
        { supplier_id: 2, total_amount: 300, status: "ordered" },
      ],
    });
    expect(rows).toEqual([
      {
        supplierId: 1,
        name: "Alpha",
        billed: 1250.5,
        paid: 400,
        outstanding: 850.5,
        unpricedCount: 0,
      },
      {
        supplierId: 2,
        name: "Beta",
        billed: 300,
        paid: 0,
        outstanding: 300,
        unpricedCount: 0,
      },
    ]);
  });

  it("cancelled PO billed me count nahi hota", () => {
    const [row] = computeSupplierDues({
      suppliers: [{ id: 1, name: "Alpha" }],
      payments: [],
      pos: [
        { supplier_id: 1, total_amount: 900, status: "received" },
        { supplier_id: 1, total_amount: 5000, status: "cancelled" },
      ],
    });
    expect(row.billed).toBe(900);
    expect(row.outstanding).toBe(900);
  });

  it("received PO with 0 total ko unpriced count karta hai", () => {
    const [row] = computeSupplierDues({
      suppliers: [{ id: 1, name: "Alpha" }],
      payments: [],
      pos: [
        { supplier_id: 1, total_amount: 0, status: "received" },
        { supplier_id: 1, total_amount: 0, status: "partially_received" },
        { supplier_id: 1, total_amount: 0, status: "ordered" },
      ],
    });
    expect(row.unpricedCount).toBe(2);
    expect(row.outstanding).toBe(0);
  });

  it("advance payment negative outstanding deta hai", () => {
    const [row] = computeSupplierDues({
      suppliers: [{ id: 1, name: "Alpha" }],
      payments: [{ supplier_id: 1, amount: 750 }],
      pos: [{ supplier_id: 1, total_amount: 500, status: "received" }],
    });
    expect(row.outstanding).toBe(-250);
  });

  it("supplier-paid freight due me add hota hai, direct freight nahi", () => {
    const [row] = computeSupplierDues({
      suppliers: [{ id: 1, name: "Alpha" }],
      payments: [],
      pos: [
        {
          supplier_id: 1,
          total_amount: 1000,
          expenses: 150,
          freight_paid_by: "supplier",
          status: "received",
        },
        {
          supplier_id: 1,
          total_amount: 500,
          expenses: 75,
          freight_paid_by: "us",
          status: "received",
        },
      ],
    });
    expect(row.billed).toBe(1650);
    expect(row.outstanding).toBe(1650);
  });

  it("cancelled PO ka supplier-paid freight bhi due me nahi aata", () => {
    const [row] = computeSupplierDues({
      suppliers: [{ id: 1, name: "Alpha" }],
      payments: [],
      pos: [
        {
          supplier_id: 1,
          total_amount: 0,
          expenses: 400,
          freight_paid_by: "supplier",
          status: "cancelled",
        },
      ],
    });
    expect(row.billed).toBe(0);
    expect(row.outstanding).toBe(0);
  });

  it("missing freight_paid_by purane data jaisa 'us' maana jata hai", () => {
    const [row] = computeSupplierDues({
      suppliers: [{ id: 1, name: "Alpha" }],
      payments: [],
      pos: [{ supplier_id: 1, total_amount: 100, expenses: 50, status: "received" }],
    });
    expect(row.billed).toBe(100);
  });

  it("null supplier / amount rows safe hain", () => {
    const [row] = computeSupplierDues({
      suppliers: [{ id: 1, name: "Alpha" }],
      payments: [
        { supplier_id: null, amount: 100 },
        { supplier_id: 1, amount: null },
      ],
      pos: [{ supplier_id: null, total_amount: 999, status: "received" }],
    });
    expect(row).toEqual({
      supplierId: 1,
      name: "Alpha",
      billed: 0,
      paid: 0,
      outstanding: 0,
      unpricedCount: 0,
    });
  });
});
