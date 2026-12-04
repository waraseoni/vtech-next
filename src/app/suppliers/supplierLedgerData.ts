import type { SupabaseClient } from "@supabase/supabase-js";
import { buildSupplierLedger, type SupplierLedgerEntry } from "@/lib/supplierLedgerMath";

export type SupplierLedgerSupplier = {
  id: number;
  name: string;
  contact: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  gstin: string | null;
  bank_name: string | null;
  bank_account: string | null;
  bank_ifsc: string | null;
  credit_limit: number | null;
  payment_terms: string | null;
};

export type SupplierLedgerFirm = {
  name: string;
  address: string;
  contact: string;
  email: string;
  gstin: string;
  logo: string;
};

export type SupplierLedgerData = {
  supplier: SupplierLedgerSupplier | null;
  entries: SupplierLedgerEntry[];
  firm: SupplierLedgerFirm;
};

type PoRow = {
  id: number;
  po_code: string;
  status: string;
  total_amount: number | null;
  expenses?: number | null;
  freight_paid_by?: string | null;
  date_created: string;
  received_date: string | null;
  notes: string | null;
};

type PoItemRow = {
  id: number;
  purchase_order_id: number;
  product_id: number;
  qty_ordered: number;
  qty_received: number;
  unit_cost: number;
  delete_flag?: number;
  product_list?: { id: number; name: string; hsn?: string | null } | null;
};

type PaymentRow = {
  id: number;
  amount: number;
  payment_mode: string;
  payment_date: string;
  reference: string | null;
  notes: string | null;
  date_created: string;
};

/**
 * Ek supplier ke ledger ke liye saara data ek jagah.
 * Ledger page + print page dono yahi helper use karte hain taaki numbers
 * bilkul same rahein (due formula / freight / cancelled PO rules ek hi jagah).
 */
export async function fetchSupplierLedgerData(
  supabase: SupabaseClient,
  supplierId: number
): Promise<SupplierLedgerData> {
  const [{ data: sup }, { data: poRows }, { data: sys }] = await Promise.all([
    // `*` intentional: naye columns (gstin/bank etc.) purane DB par missing
    // ho to bhi ledger break na ho.
    supabase.from("suppliers").select("*").eq("id", supplierId).maybeSingle(),
    // `*` intentional: freight_paid_by purane DB par missing ho to safe.
    supabase
      .from("purchase_orders")
      .select("*")
      .eq("supplier_id", supplierId)
      .order("date_created", { ascending: true }),
    supabase.from("system_info").select("meta_field, meta_value"),
  ]);

  const pos = (poRows || []) as PoRow[];
  const poIds = pos.map((p) => p.id);

  const [{ data: itemRows }, { data: payRows }] = await Promise.all([
    poIds.length > 0
      ? supabase
          .from("purchase_order_items")
          .select("*, product_list(id, name, hsn)")
          .in("purchase_order_id", poIds)
      : Promise.resolve({ data: [] as PoItemRow[] }),
    supabase
      .from("supplier_payments")
      .select("*")
      .eq("supplier_id", supplierId)
      .order("payment_date", { ascending: true })
      .order("id", { ascending: true }),
  ]);

  const itemsByPo: Record<number, PoItemRow[]> = {};
  for (const item of (itemRows || []) as PoItemRow[]) {
    if (item.delete_flag && item.delete_flag !== 0) continue;
    if (!itemsByPo[item.purchase_order_id]) itemsByPo[item.purchase_order_id] = [];
    itemsByPo[item.purchase_order_id].push(item);
  }

  const entries = buildSupplierLedger({
    purchaseOrders: pos.map((po) => ({
      id: po.id,
      po_code: po.po_code,
      status: po.status,
      total_amount: po.total_amount,
      expenses: po.expenses,
      freight_paid_by: po.freight_paid_by,
      date_created: po.date_created,
      received_date: po.received_date,
      notes: po.notes,
      items: (itemsByPo[po.id] || []).map((it) => ({
        id: it.id,
        product_id: it.product_id,
        product_name: it.product_list?.name ?? null,
        hsn: it.product_list?.hsn ?? null,
        qty_ordered: it.qty_ordered,
        qty_received: it.qty_received,
        unit_cost: it.unit_cost,
      })),
    })),
    payments: ((payRows || []) as PaymentRow[]).map((p) => ({
      id: p.id,
      amount: p.amount,
      payment_mode: p.payment_mode,
      payment_date: p.payment_date,
      reference: p.reference,
      notes: p.notes,
      date_created: p.date_created,
    })),
  });

  const info: Record<string, string> = {};
  (sys || []).forEach((r: { meta_field: string; meta_value: string }) => {
    info[r.meta_field] = r.meta_value;
  });

  return {
    supplier: (sup || null) as SupplierLedgerSupplier | null,
    entries,
    firm: {
      name: info.name || "V-Technologies",
      address: info.address || "",
      contact: info.contact || "",
      email: info.email || "",
      gstin: info.gst_no || info.gstin || "",
      logo: info.logo || "",
    },
  };
}
