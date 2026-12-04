// ─── Sprint 4 #17 (SSR pilot): suppliers list server-rendered ───────────────
// Pehla data server se aata hai (cookies session + RLS), interactivity
// SuppliersClient me. Dues math shared `supplierDuesMath` se aata hai (ek hi rule).
import { getServerSupabase } from "@/lib/api-auth";
import { computeSupplierDues } from "@/lib/supplierDuesMath";
import { SuppliersClient, type RawPersonRow, type RawPhoneRow } from "./SuppliersClient";
import type { SupplierRow } from "@/components/SupplierFormModal";

export default async function SuppliersPage() {
  const supabase = await getServerSupabase();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  let role = "staff";
  if (user) {
    const { data: profile } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .maybeSingle();
    role = profile?.role ?? "staff";
  }

  const [
    { data: suppliers, error },
    { data: personRows },
    { data: phoneRows },
    { data: payments },
    { data: pos },
  ] = await Promise.all([
    supabase.from("suppliers").select("*").eq("delete_flag", 0).order("name"),
    supabase.from("supplier_contact_persons").select("id, supplier_id, name, role, is_primary"),
    supabase.from("supplier_contact_phones").select("id, person_id, label, phone, is_primary"),
    supabase.from("supplier_payments").select("supplier_id, amount"),
    // `*` intentional: freight_paid_by missing column par bhi query safe rahe.
    supabase.from("purchase_orders").select("*"),
  ]);

  // Dues: billed (non-cancelled PO) − paid, per supplier (shared lib)
  const dues = computeSupplierDues({
    suppliers: (suppliers || []) as { id: number; name: string }[],
    payments: (payments || []) as { supplier_id: number | null; amount: number | null }[],
    pos: (pos || []) as {
      supplier_id: number | null;
      total_amount: number | null;
      status: string | null;
      expenses?: number | null;
      freight_paid_by?: string | null;
    }[],
  });
  const initialDues: Record<number, number> = {};
  const initialUnpricedCounts: Record<number, number> = {};
  for (const row of dues) {
    initialDues[row.supplierId] = row.outstanding;
    initialUnpricedCounts[row.supplierId] = row.unpricedCount;
  }

  return (
    <SuppliersClient
      initialRows={(suppliers || []) as SupplierRow[]}
      initialPersons={(personRows || []) as RawPersonRow[]}
      initialPhones={(phoneRows || []) as RawPhoneRow[]}
      initialDues={initialDues}
      initialUnpricedCounts={initialUnpricedCounts}
      initialRole={role}
      initialError={error?.message ?? null}
    />
  );
}
