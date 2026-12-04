/**
 * Supplier ledger (khata) — pure math, no Supabase import.
 *
 * Ek supplier ke saare transactions ek chronological statement me:
 *   • Purchase Order  → goods ka debit (non-cancelled PO total_amount)
 *   • Freight         → supplier ne pay kiya ho to debit
 *   • Direct freight  → humne pay kiya ho to sirf info (balance impact 0)
 *   • Payment         → credit (supplier_payments.amount)
 *
 * Cancelled PO history me dikhta hai par balance impact 0 hota hai.
 * Freight ownership `purchase_orders.freight_paid_by` se aata hai; purane
 * data me missing ho to 'us' (direct paid) maana jata hai.
 */

export type LedgerFreightPayer = "us" | "supplier";

export type SupplierLedgerItemInput = {
  id?: number;
  product_id: number;
  product_name?: string | null;
  /** GST statement ke liye product HSN code (optional). */
  hsn?: string | null;
  qty_ordered: number;
  qty_received: number;
  unit_cost: number;
};

export type SupplierLedgerPoInput = {
  id: number;
  po_code: string;
  status: string | null;
  total_amount: number | null;
  expenses?: number | null;
  freight_paid_by?: string | null;
  date_created: string | null;
  received_date?: string | null;
  notes?: string | null;
  items?: SupplierLedgerItemInput[];
};

export type SupplierLedgerPaymentInput = {
  id: number;
  amount: number | null;
  payment_mode: string | null;
  payment_date: string | null;
  reference?: string | null;
  notes?: string | null;
  date_created?: string | null;
};

export type SupplierLedgerEntryType = "purchase" | "freight" | "direct_freight" | "payment";

export type SupplierLedgerItem = {
  productId: number;
  name: string;
  hsn?: string | null;
  qtyOrdered: number;
  qtyReceived: number;
  unitCost: number;
  lineTotal: number;
};

export type SupplierLedgerEntry = {
  id: string;
  type: SupplierLedgerEntryType;
  /** YYYY-MM-DD (IST business date). */
  date: string;
  reference: string;
  description: string;
  /** Display amount (cancelled PO / info rows ke liye bhi actual value). */
  amount: number;
  /** Khata due increase (goods / supplier-paid freight). */
  debit: number;
  /** Khata due decrease (payment). */
  credit: number;
  /** debit − credit. Info rows me 0. */
  impact: number;
  /** Chronological running balance (all entries, not filtered). */
  balance: number;
  informational: boolean;
  poId?: number;
  poCode?: string;
  poStatus?: string;
  /** PO place hone ki date (YYYY-MM-DD). */
  poDate?: string;
  /** Goods receive hone ki date (YYYY-MM-DD), agar received ho. */
  receivedDate?: string;
  paymentId?: number;
  paymentMode?: string;
  freightPaidBy?: LedgerFreightPayer;
  unpriced?: boolean;
  notes?: string | null;
  items?: SupplierLedgerItem[];
};

export type SupplierLedgerFilters = {
  from?: string;
  to?: string;
  types?: SupplierLedgerEntryType[];
  poStatus?: string;
  paymentMode?: string;
  search?: string;
  minAmount?: number | null;
  maxAmount?: number | null;
  onlyUnpriced?: boolean;
};

export type SupplierLedgerSummary = {
  opening: number;
  purchases: number;
  freight: number;
  directFreight: number;
  payments: number;
  closing: number;
  unpricedCount: number;
  entryCount: number;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

const TYPE_ORDER: Record<SupplierLedgerEntryType, number> = {
  purchase: 0,
  freight: 1,
  direct_freight: 2,
  payment: 3,
};

/** Timestamp ya date string → IST business date (YYYY-MM-DD). */
export function ledgerDateKey(value: string | null | undefined): string {
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function normaliseItems(items: SupplierLedgerItemInput[] | undefined): SupplierLedgerItem[] {
  return (items || []).map((i) => {
    const qtyOrdered = Number(i.qty_ordered) || 0;
    const qtyReceived = Number(i.qty_received) || 0;
    const unitCost = Number(i.unit_cost) || 0;
    const billedQty = qtyReceived > 0 ? qtyReceived : qtyOrdered;
    return {
      productId: i.product_id,
      name: i.product_name || `Product #${i.product_id}`,
      hsn: i.hsn || null,
      qtyOrdered,
      qtyReceived,
      unitCost,
      lineTotal: round2(billedQty * unitCost),
    };
  });
}

/**
 * Raw transactions → chronological ledger with running balance.
 * Entries ascending order me return hote hain (purana pehle).
 */
export function buildSupplierLedger(input: {
  purchaseOrders: SupplierLedgerPoInput[];
  payments: SupplierLedgerPaymentInput[];
}): SupplierLedgerEntry[] {
  const rows: Omit<SupplierLedgerEntry, "balance">[] = [];

  for (const po of input.purchaseOrders) {
    const status = (po.status || "pending").toLowerCase();
    const cancelled = status === "cancelled";
    const received = status === "received" || status === "partially_received";
    const goods = round2(Number(po.total_amount) || 0);
    const expenses = round2(Number(po.expenses) || 0);
    const freightPaidBy: LedgerFreightPayer = po.freight_paid_by === "supplier" ? "supplier" : "us";
    const date = ledgerDateKey(po.received_date || po.date_created);
    const poDate = ledgerDateKey(po.date_created);
    const receivedDate = po.received_date ? ledgerDateKey(po.received_date) : undefined;
    const items = normaliseItems(po.items);
    const unpriced = received && goods <= 0;

    rows.push({
      id: `po-${po.id}`,
      type: "purchase",
      date,
      reference: po.po_code,
      description: cancelled
        ? "Purchase order cancelled — not payable"
        : received
          ? `Purchase received${unpriced ? " (unpriced)" : ""}`
          : `Purchase order ${status}${goods > 0 ? " — billed" : " — no amount yet"}`,
      amount: goods,
      // supplierDuesMath ke saath consistent: har non-cancelled PO total debit.
      debit: cancelled ? 0 : goods,
      credit: 0,
      impact: cancelled ? 0 : goods,
      informational: cancelled,
      poId: po.id,
      poCode: po.po_code,
      poStatus: status,
      poDate,
      receivedDate,
      unpriced,
      notes: po.notes ?? null,
      items,
    });

    if (expenses > 0) {
      const supplierPaid = freightPaidBy === "supplier" && !cancelled;
      rows.push({
        id: `freight-${po.id}`,
        type: supplierPaid ? "freight" : "direct_freight",
        date,
        reference: po.po_code,
        description: cancelled
          ? "Freight — PO cancelled, not payable"
          : supplierPaid
            ? "Freight paid by supplier — added to payable"
            : "Freight paid by us directly — not in supplier due",
        amount: expenses,
        debit: supplierPaid ? expenses : 0,
        credit: 0,
        impact: supplierPaid ? expenses : 0,
        informational: !supplierPaid,
        poId: po.id,
        poCode: po.po_code,
        poStatus: status,
        freightPaidBy,
        notes: po.notes ?? null,
      });
    }
  }

  for (const p of input.payments) {
    const amount = round2(Number(p.amount) || 0);
    rows.push({
      id: `payment-${p.id}`,
      type: "payment",
      date: ledgerDateKey(p.payment_date || p.date_created),
      reference: p.reference?.trim() || `Payment #${p.id}`,
      description: `Payment${p.payment_mode ? ` · ${p.payment_mode}` : ""}`,
      amount,
      debit: 0,
      credit: amount,
      impact: -amount,
      informational: false,
      paymentId: p.id,
      paymentMode: p.payment_mode || undefined,
      notes: p.notes ?? null,
    });
  }

  rows.sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    const typeDiff = TYPE_ORDER[a.type] - TYPE_ORDER[b.type];
    if (typeDiff !== 0) return typeDiff;
    return a.id.localeCompare(b.id, "en", { numeric: true });
  });

  let balance = 0;
  return rows.map((row) => {
    balance = round2(balance + row.impact);
    return { ...row, balance };
  });
}

function entryHaystack(entry: SupplierLedgerEntry): string {
  return [
    entry.reference,
    entry.description,
    entry.notes || "",
    entry.poCode || "",
    entry.poStatus || "",
    entry.paymentMode || "",
    entry.type,
    ...(entry.items || []).map((i) => i.name),
  ]
    .join(" ")
    .toLowerCase();
}

export function filterLedger(
  entries: SupplierLedgerEntry[],
  filters: SupplierLedgerFilters
): SupplierLedgerEntry[] {
  const types = filters.types && filters.types.length > 0 ? new Set(filters.types) : null;
  const q = filters.search?.trim().toLowerCase() || "";
  const min = filters.minAmount != null && filters.minAmount > 0 ? filters.minAmount : null;
  const max = filters.maxAmount != null && filters.maxAmount > 0 ? filters.maxAmount : null;

  return entries.filter((entry) => {
    if (filters.from && entry.date < filters.from) return false;
    if (filters.to && entry.date > filters.to) return false;
    if (types && !types.has(entry.type)) return false;
    if (filters.poStatus && filters.poStatus !== "all" && entry.poStatus !== filters.poStatus)
      return false;
    if (
      filters.paymentMode &&
      filters.paymentMode !== "all" &&
      entry.paymentMode !== filters.paymentMode
    )
      return false;
    if (filters.onlyUnpriced && !entry.unpriced) return false;
    if (q && !entryHaystack(entry).includes(q)) return false;
    if (min != null && entry.amount < min) return false;
    if (max != null && entry.amount > max) return false;
    return true;
  });
}

/**
 * Period summary — sirf date range lagta hai (type/search filters nahi),
 * taaki "closing due" hamesha actual khata balance rahe.
 */
export function summariseLedger(
  entries: SupplierLedgerEntry[],
  range: { from?: string; to?: string } = {}
): SupplierLedgerSummary {
  const from = range.from || "";
  const to = range.to || "";
  const inPeriod = (e: SupplierLedgerEntry) => (!from || e.date >= from) && (!to || e.date <= to);

  let opening = 0;
  let purchases = 0;
  let freight = 0;
  let directFreight = 0;
  let payments = 0;
  let closing = 0;
  const unpricedPoIds = new Set<number>();

  for (const entry of entries) {
    if (from && entry.date < from) {
      opening = round2(opening + entry.impact);
      continue;
    }
    if (!inPeriod(entry)) continue;
    closing = round2(closing + entry.impact);
    if (entry.type === "purchase" && !entry.informational)
      purchases = round2(purchases + entry.debit);
    if (entry.type === "freight") freight = round2(freight + entry.debit);
    if (entry.type === "direct_freight") directFreight = round2(directFreight + entry.amount);
    if (entry.type === "payment") payments = round2(payments + entry.credit);
    if (entry.unpriced && entry.poId != null) unpricedPoIds.add(entry.poId);
  }

  return {
    opening,
    purchases,
    freight,
    directFreight,
    payments,
    closing: round2(opening + closing),
    unpricedCount: unpricedPoIds.size,
    entryCount: entries.filter(inPeriod).length,
  };
}

/** Date range ke bahar wale entries ignore karke display rows (newest first). */
export function displayLedgerRows(entries: SupplierLedgerEntry[]): SupplierLedgerEntry[] {
  return [...entries].sort((a, b) => {
    if (a.date !== b.date) return a.date > b.date ? -1 : 1;
    return TYPE_ORDER[b.type] - TYPE_ORDER[a.type];
  });
}
