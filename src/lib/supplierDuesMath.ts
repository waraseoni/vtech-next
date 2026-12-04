/**
 * Supplier dues — single source of truth (client + SSR seed).
 *
 * Rule:
 *   billed      = Σ non-cancelled purchase_orders.total_amount
 *                 + Σ (expenses jab freight_paid_by = 'supplier')
 *   paid        = Σ supplier_payments.amount
 *   outstanding = billed − paid
 *
 * Freight/expenses:
 *   • supplier ne bhada diya → wo humara payable hai, isliye due me add.
 *   • humne direct pay kiya   → supplier due me add nahi (already paid).
 *   Purana data / missing column default 'us' maana jata hai.
 *
 * Cancelled POs kabhi billed nahi hote. Received / partially-received PO
 * jiska total_amount 0 hai use "unpriced" count karte hain — UI ko warn
 * karna chahiye ki due abhi post nahi hua (silently "cleared" na dikhe).
 */

export type SupplierDues = {
  supplierId: number;
  name: string;
  billed: number;
  paid: number;
  outstanding: number;
  /** Received/partial POs with total_amount <= 0 (price missing). */
  unpricedCount: number;
};

export type DuesSupplierInput = { id: number; name: string };
export type DuesPaymentInput = { supplier_id: number | null; amount: number | null };
export type DuesPoInput = {
  supplier_id: number | null;
  total_amount: number | null;
  status?: string | null;
  expenses?: number | null;
  freight_paid_by?: string | null;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

export function computeSupplierDues(input: {
  suppliers: DuesSupplierInput[];
  payments: DuesPaymentInput[];
  pos: DuesPoInput[];
}): SupplierDues[] {
  const paidBySupplier: Record<number, number> = {};
  for (const p of input.payments) {
    if (p.supplier_id == null) continue;
    paidBySupplier[p.supplier_id] = (paidBySupplier[p.supplier_id] || 0) + Number(p.amount || 0);
  }

  const billedBySupplier: Record<number, number> = {};
  const unpricedBySupplier: Record<number, number> = {};
  for (const po of input.pos) {
    if (po.supplier_id == null) continue;
    if (po.status === "cancelled") continue;
    const total = Number(po.total_amount || 0);
    const supplierFreight = po.freight_paid_by === "supplier" ? Number(po.expenses || 0) : 0;
    billedBySupplier[po.supplier_id] =
      (billedBySupplier[po.supplier_id] || 0) + total + supplierFreight;
    const wasReceived = po.status === "received" || po.status === "partially_received";
    if (wasReceived && total <= 0) {
      unpricedBySupplier[po.supplier_id] = (unpricedBySupplier[po.supplier_id] || 0) + 1;
    }
  }

  return input.suppliers.map((s) => {
    const billed = billedBySupplier[s.id] || 0;
    const paid = paidBySupplier[s.id] || 0;
    return {
      supplierId: s.id,
      name: s.name,
      billed,
      paid,
      outstanding: round2(billed - paid),
      unpricedCount: unpricedBySupplier[s.id] || 0,
    };
  });
}
