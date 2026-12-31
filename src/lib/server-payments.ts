import { getServerSupabase } from "@/lib/api-auth";

/**
 * Server-data layer for the Payments page (G3 migration).
 *
 * G3 gate rule: service-role NEVER for page reads. Ye sab queries cookie+RLS
 * server client (`getServerSupabase`) se hoti hain — bilkul wahi behaviour jo
 * pehle browser client (`@/lib/supabase`) page ke `useEffect` me karta tha,
 * par ab server par render-time par. Kabhi isse `getAdminSupabase()` na use
 * karein — RLS bypass = banned.
 */

export type Client = {
  id: number;
  firstname: string;
  middlename: string | null;
  lastname: string;
  contact: string | null;
};

/** Step C: `payment_allocations` relation — camelCase for the picker/chips UI. */
export type PaymentAllocationView = {
  sourceType: "job" | "sale";
  sourceId: number;
  amount: number;
  sourceCode?: string | null;
  label?: string | null;
};

export type PaymentRow = {
  id: number;
  client_id: number;
  payment_date: string;
  amount: number;
  discount: number | null;
  payment_mode: string;
  payment_type?: string | null;
  loan_id?: number | null;
  remarks: string | null;
  /** Optional: purane payments me allocation rows nahi hote. */
  allocations?: PaymentAllocationView[];
  unallocated?: number;
  /** Legacy references — allocation-na-wale purane payments ke liye. */
  legacyJobId?: string | null;
  legacyBillNo?: string | null;
};

type DbRow = { [key: string]: unknown };

export type PaymentsPageData = {
  clients: Client[];
  payments: PaymentRow[];
};

export async function fetchPaymentsPageData(): Promise<PaymentsPageData> {
  const supabase = await getServerSupabase();

  const [{ data: cData }, { data: pData }] = await Promise.all([
    supabase
      .from("client_list")
      .select("id, firstname, middlename, lastname, contact")
      .eq("delete_flag", 0)
      .order("firstname"),
    supabase
      .from("client_payments")
      .select("*, payment_allocations(source_type, source_id, source_code, amount)")
      .order("payment_date", { ascending: false })
      .order("id", { ascending: false })
      .limit(1000),
  ]);

  const clients = ((cData as DbRow[] | null) || []).map((r) => ({
    id: r.id as number,
    firstname: (r.firstname as string) ?? "",
    middlename: (r.middlename as string | null) ?? null,
    lastname: (r.lastname as string) ?? "",
    contact: (r.contact as string | null) ?? null,
  })) as Client[];

  const payments = ((pData as DbRow[] | null) || []).map((r) => {
    const rows = Array.isArray(r.payment_allocations) ? (r.payment_allocations as DbRow[]) : [];
    const allocations = rows
      .filter(
        (a) =>
          (a.source_type === "job" || a.source_type === "sale") &&
          Number(a.source_id) > 0 &&
          Number(a.amount) > 0
      )
      .map<PaymentAllocationView>((a) => ({
        sourceType: a.source_type as "job" | "sale",
        sourceId: Number(a.source_id),
        amount: Number(a.amount) || 0,
        sourceCode: a.source_code == null ? null : String(a.source_code),
      }));
    const net = (Number(r.amount) || 0) + (r.discount == null ? 0 : Number(r.discount));
    const allocated = allocations.reduce((sum, a) => sum + a.amount, 0);
    const legacyJobId = r.job_id == null ? null : String(r.job_id);
    const legacyBillNo = r.bill_no == null ? null : String(r.bill_no);
    // Allocation wale payments ka net bacha hua hissa — baaki sab legacy reference
    // ya pure on-account. (Loan rows yahan nahi aate.)
    const unallocated =
      allocations.length > 0
        ? Math.max(0, Math.round((net - allocated) * 100) / 100)
        : legacyJobId || legacyBillNo
          ? 0
          : Math.round(net * 100) / 100;

    return {
      id: r.id as number,
      client_id: r.client_id as number,
      payment_date: (r.payment_date as string) ?? "",
      amount: Number(r.amount) || 0,
      discount: r.discount == null ? null : Number(r.discount),
      payment_mode: (r.payment_mode as string) ?? "",
      payment_type: r.payment_type == null ? null : String(r.payment_type),
      loan_id: r.loan_id == null ? null : Number(r.loan_id),
      remarks: (r.remarks as string | null) ?? null,
      allocations,
      unallocated,
      legacyJobId,
      legacyBillNo,
    } as PaymentRow;
  });

  return { clients, payments };
}
