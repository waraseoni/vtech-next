import type { SupabaseClient } from "@supabase/supabase-js";
import { computeSupplierDues, type SupplierDues } from "@/lib/supplierDuesMath";

/**
 * `/reports/supplier-dues` ka neutral server seed — client ke load()
 * (system_info + fetchSupplierDues) ka read-only mirror.
 * Dues math ab shared `supplierDuesMath` se aata hai (cancel/unpriced same).
 */

export type SupplierDuesRow = SupplierDues;

export type SupplierDuesSeed = {
  firmName: string;
  rows: SupplierDuesRow[];
};

export async function fetchSupplierDuesSeed(supabase: SupabaseClient): Promise<SupplierDuesSeed> {
  const [sysRes, suppliersRes, paymentsRes, posRes] = await Promise.all([
    supabase.from("system_info").select("meta_field, meta_value"),
    supabase.from("suppliers").select("id, name").eq("delete_flag", 0).order("name"),
    supabase.from("supplier_payments").select("supplier_id, amount"),
    // `*` intentional: freight_paid_by missing column par bhi query safe rahe.
    supabase.from("purchase_orders").select("*"),
  ]);

  if (suppliersRes.error) throw suppliersRes.error;
  if (paymentsRes.error) throw paymentsRes.error;
  if (posRes.error) throw posRes.error;

  const info: Record<string, string> = {};
  (sysRes.data || []).forEach((r) => {
    info[r.meta_field] = r.meta_value;
  });

  const rows = computeSupplierDues({
    suppliers: (suppliersRes.data || []) as { id: number; name: string }[],
    payments: (paymentsRes.data || []) as { supplier_id: number | null; amount: number | null }[],
    pos: (posRes.data || []) as {
      supplier_id: number | null;
      total_amount: number | null;
      status: string | null;
      expenses?: number | null;
      freight_paid_by?: string | null;
    }[],
  });

  return { firmName: info.name || "V-Technologies", rows };
}
