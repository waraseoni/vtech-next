import { describe, expect, it } from "vitest";
import {
  buildSupplierLedger,
  displayLedgerRows,
  filterLedger,
  ledgerDateKey,
  summariseLedger,
  type SupplierLedgerPaymentInput,
  type SupplierLedgerPoInput,
} from "./supplierLedgerMath";

const po = (overrides: Partial<SupplierLedgerPoInput> = {}): SupplierLedgerPoInput => ({
  id: 1,
  po_code: "PO-1",
  status: "received",
  total_amount: 1000,
  expenses: 0,
  freight_paid_by: "us",
  date_created: "2026-01-01",
  received_date: "2026-01-05",
  items: [],
  ...overrides,
});

const payment = (
  overrides: Partial<SupplierLedgerPaymentInput> = {}
): SupplierLedgerPaymentInput => ({
  id: 1,
  amount: 200,
  payment_mode: "cash",
  payment_date: "2026-01-10",
  ...overrides,
});

describe("ledgerDateKey", () => {
  it("plain date as-is aur timestamp ko IST date me badalta hai", () => {
    expect(ledgerDateKey("2026-01-05")).toBe("2026-01-05");
    expect(ledgerDateKey("2026-01-05T20:00:00.000Z")).toBe("2026-01-06");
    expect(ledgerDateKey(null)).toBe("");
  });
});

describe("buildSupplierLedger", () => {
  it("PO debit, payment credit aur running balance banata hai", () => {
    const entries = buildSupplierLedger({
      purchaseOrders: [po()],
      payments: [payment()],
    });

    expect(entries.map((e) => e.type)).toEqual(["purchase", "payment"]);
    expect(entries[0]).toMatchObject({
      date: "2026-01-05",
      reference: "PO-1",
      debit: 1000,
      impact: 1000,
      balance: 1000,
    });
    expect(entries[1]).toMatchObject({
      type: "payment",
      credit: 200,
      impact: -200,
      balance: 800,
    });
  });

  it("supplier-paid freight debit hai, us-paid freight informational", () => {
    const entries = buildSupplierLedger({
      purchaseOrders: [
        po({ id: 1, po_code: "PO-S", expenses: 150, freight_paid_by: "supplier" }),
        po({ id: 2, po_code: "PO-U", expenses: 75, freight_paid_by: "us" }),
      ],
      payments: [],
    });

    const freight = entries.find((e) => e.poCode === "PO-S" && e.type === "freight");
    const direct = entries.find((e) => e.poCode === "PO-U" && e.type === "direct_freight");

    expect(freight).toMatchObject({ debit: 150, impact: 150, informational: false });
    expect(direct).toMatchObject({ debit: 0, impact: 0, informational: true });
    // Purchases 1000 + 1000 + supplier freight 150 = 2150
    expect(entries[entries.length - 1].balance).toBe(2150);
  });

  it("cancelled PO history me dikhta hai par balance impact 0", () => {
    const entries = buildSupplierLedger({
      purchaseOrders: [
        po({ id: 1, po_code: "PO-X", status: "cancelled", total_amount: 900, expenses: 50 }),
      ],
      payments: [],
    });

    expect(entries[0]).toMatchObject({
      poStatus: "cancelled",
      debit: 0,
      impact: 0,
      informational: true,
    });
    // cancelled freight bhi payable nahi
    const freight = entries.find((e) => e.type === "direct_freight");
    expect(freight).toMatchObject({ debit: 0, impact: 0, informational: true });
  });

  it("ordered PO total_amount ho to dues math jaisa debit hota hai", () => {
    const entries = buildSupplierLedger({
      purchaseOrders: [po({ status: "ordered", total_amount: 500 })],
      payments: [],
    });

    expect(entries[0]).toMatchObject({
      debit: 500,
      impact: 500,
      description: "Purchase order ordered — billed",
    });
  });

  it("bina amount wala ordered PO row dikhta hai par impact 0", () => {
    const entries = buildSupplierLedger({
      purchaseOrders: [po({ status: "ordered", total_amount: 0 })],
      payments: [],
    });

    expect(entries[0]).toMatchObject({
      debit: 0,
      impact: 0,
      description: "Purchase order ordered — no amount yet",
    });
  });

  it("received PO jiska total 0 hai unpriced mark hota hai", () => {
    const entries = buildSupplierLedger({
      purchaseOrders: [po({ total_amount: 0 })],
      payments: [],
    });
    expect(entries[0]).toMatchObject({ unpriced: true, impact: 0 });
  });

  it("items ko received qty (ya ordered qty) se total karta hai", () => {
    const entries = buildSupplierLedger({
      purchaseOrders: [
        po({
          total_amount: 230,
          items: [
            {
              product_id: 1,
              product_name: "Bearing",
              hsn: "8482",
              qty_ordered: 2,
              qty_received: 2,
              unit_cost: 100,
            },
            {
              product_id: 2,
              product_name: "Seal",
              qty_ordered: 3,
              qty_received: 0,
              unit_cost: 10,
            },
          ],
        }),
      ],
      payments: [],
    });
    expect(entries[0].items).toEqual([
      {
        productId: 1,
        name: "Bearing",
        hsn: "8482",
        qtyOrdered: 2,
        qtyReceived: 2,
        unitCost: 100,
        lineTotal: 200,
      },
      {
        productId: 2,
        name: "Seal",
        hsn: null,
        qtyOrdered: 3,
        qtyReceived: 0,
        unitCost: 10,
        lineTotal: 30,
      },
    ]);
  });

  it("missing freight_paid_by purane data jaisa us-paid maana jata hai", () => {
    const entries = buildSupplierLedger({
      purchaseOrders: [po({ expenses: 40, freight_paid_by: undefined })],
      payments: [],
    });
    expect(entries.find((e) => e.type === "direct_freight")).toMatchObject({
      debit: 0,
      informational: true,
    });
  });
});

describe("filterLedger", () => {
  const entries = buildSupplierLedger({
    purchaseOrders: [
      po({ id: 1, po_code: "PO-A", status: "received", total_amount: 1000 }),
      po({
        id: 2,
        po_code: "PO-B",
        status: "received",
        total_amount: 2000,
        expenses: 200,
        freight_paid_by: "supplier",
        items: [
          {
            product_id: 9,
            product_name: "Clutch Plate",
            qty_ordered: 1,
            qty_received: 1,
            unit_cost: 2000,
          },
        ],
      }),
    ],
    payments: [payment({ id: 5, amount: 500, payment_mode: "upi", payment_date: "2026-01-20" })],
  });

  it("date range finter karta hai", () => {
    const out = filterLedger(entries, { from: "2026-01-10", to: "2026-01-31" });
    expect(out.map((e) => e.id)).toEqual(["payment-5"]);
  });

  it("type aur payment mode filter", () => {
    expect(filterLedger(entries, { types: ["freight"] }).map((e) => e.id)).toEqual(["freight-2"]);
    expect(filterLedger(entries, { paymentMode: "upi" }).map((e) => e.id)).toEqual(["payment-5"]);
  });

  it("search product name, PO code aur amount se match karta hai", () => {
    expect(filterLedger(entries, { search: "clutch" }).map((e) => e.id)).toContain("po-2");
    expect(filterLedger(entries, { search: "PO-A" }).map((e) => e.id)).toContain("po-1");
    expect(filterLedger(entries, { minAmount: 1500 }).map((e) => e.id)).toEqual(["po-2"]);
  });

  it("poStatus filter PO aur uske freight rows par lagta hai", () => {
    const out = filterLedger(entries, { poStatus: "received" });
    expect(out.some((e) => e.type === "payment")).toBe(false);
  });
});

describe("summariseLedger", () => {
  const entries = buildSupplierLedger({
    purchaseOrders: [
      po({ id: 1, po_code: "PO-1", total_amount: 1000, received_date: "2026-01-05" }),
      po({
        id: 2,
        po_code: "PO-2",
        total_amount: 2000,
        expenses: 200,
        freight_paid_by: "supplier",
        received_date: "2026-02-05",
      }),
    ],
    payments: [payment({ id: 1, amount: 500, payment_date: "2026-01-20" })],
  });

  it("opening, period totals aur closing balance deta hai", () => {
    const summary = summariseLedger(entries, { from: "2026-02-01", to: "2026-02-28" });
    expect(summary.opening).toBe(500); // PO1 1000 − payment 500
    expect(summary.purchases).toBe(2000);
    expect(summary.freight).toBe(200);
    expect(summary.payments).toBe(0);
    expect(summary.closing).toBe(2700);
  });

  it("poora period bina filter closing = net due", () => {
    const summary = summariseLedger(entries);
    expect(summary.closing).toBe(2700);
    expect(summary.directFreight).toBe(0);
  });

  it("unpriced POs count karta hai", () => {
    const withUnpriced = buildSupplierLedger({
      purchaseOrders: [po({ total_amount: 0 }), po({ id: 2, po_code: "PO-2", total_amount: 0 })],
      payments: [],
    });
    expect(summariseLedger(withUnpriced).unpricedCount).toBe(2);
  });
});

describe("displayLedgerRows", () => {
  it("newest first sort karta hai par balance chronological rehta hai", () => {
    const entries = buildSupplierLedger({
      purchaseOrders: [po({ received_date: "2026-01-05" })],
      payments: [payment({ payment_date: "2026-01-10" })],
    });
    const display = displayLedgerRows(entries);
    expect(display.map((e) => e.type)).toEqual(["payment", "purchase"]);
    expect(display[1].balance).toBe(1000);
    expect(display[0].balance).toBe(800);
  });
});
