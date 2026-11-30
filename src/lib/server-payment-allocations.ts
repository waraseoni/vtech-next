import { getServerSupabase } from "@/lib/api-auth";
import {
  buildClientAllocationData,
  type AllocationJobSource,
  type AllocationPaymentSource,
  type AllocationSaleSource,
  type ClientAllocationData,
} from "@/lib/payment-allocation-read";

type DbRow = Record<string, unknown>;

/**
 * Cookie+RLS server read for allocation-backed bill state.
 * Service-role yahan kabhi nahi — portal/staff dono ko RLS hi decide karegi.
 */
export async function fetchClientAllocationData(clientId: number): Promise<ClientAllocationData> {
  const supabase = await getServerSupabase();
  const [{ data: jobs }, { data: sales }, { data: payments }] = await Promise.all([
    supabase
      .from("transaction_list")
      .select("id, job_id, code, item, amount, status")
      .eq("client_name", String(clientId)),
    supabase.from("direct_sales").select("id, sale_code, total_amount").eq("client_id", clientId),
    supabase
      .from("client_payments")
      .select(
        "id, amount, discount, job_id, bill_no, loan_id, payment_allocations(source_type, source_id, source_code, amount)"
      )
      .eq("client_id", clientId)
      .order("payment_date", { ascending: false })
      .limit(1000),
  ]);

  return buildClientAllocationData(
    (jobs ?? []) as DbRow[] as unknown as AllocationJobSource[],
    (sales ?? []) as DbRow[] as unknown as AllocationSaleSource[],
    (payments ?? []) as DbRow[] as unknown as AllocationPaymentSource[]
  );
}
