import type { SupabaseClient } from "@supabase/supabase-js";
import { toISTDatePart } from "@/lib/dateUtils";

export type DailyPaymentSourceKind = "job" | "sale" | "loan" | "on_account" | "mixed";
export type DailyPaymentSettlement = "full" | "partial" | "overpaid" | "on_account";

export type DailyPaymentAllocationItem = {
  sourceType: "job" | "sale";
  sourceId: number;
  sourceCode: string | null;
  amount: number;
  billed: number;
  totalReceived: number;
  state: "full" | "partial" | "overpaid";
};

export type DailyPaymentRow = {
  id: number;
  code: string;
  clientId: number;
  clientName: string;
  paymentDate: string;
  amount: number;
  discount: number;
  net: number;
  paymentMode: string;
  paymentType: string;
  remarks: string;
  sourceKind: DailyPaymentSourceKind;
  settlement: DailyPaymentSettlement;
  allocations: DailyPaymentAllocationItem[];
  legacyJobId: string | null;
  legacyBillNo: string | null;
  loanId: number | null;
  unallocated: number;
};

export type DailyPaymentsSummary = {
  count: number;
  totalReceived: number;
  totalDiscount: number;
  cashTotal: number;
  upiTotal: number;
  bankTotal: number;
  otherModeTotal: number;
  jobTotal: number;
  saleTotal: number;
  loanTotal: number;
  onAccountTotal: number;
  fullCount: number;
  partialCount: number;
  onAccountCount: number;
};

export type DailyPaymentsResult = {
  date: string;
  rows: DailyPaymentRow[];
  summary: DailyPaymentsSummary;
};

const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

function formatClientName(
  c?: {
    firstname?: string | null;
    middlename?: string | null;
    lastname?: string | null;
  } | null
): string {
  if (!c) return "-";
  const name = [c.firstname, c.middlename, c.lastname].filter(Boolean).join(" ").trim();
  return name || "-";
}

function classifyMode(mode: string): "cash" | "upi" | "bank" | "other" {
  const m = (mode || "").toLowerCase();
  if (m.includes("cash")) return "cash";
  if (m.includes("upi") || m.includes("gpay") || m.includes("phonepe") || m.includes("paytm")) {
    return "upi";
  }
  if (
    m.includes("bank") ||
    m.includes("neft") ||
    m.includes("rtgs") ||
    m.includes("imps") ||
    m.includes("cheque") ||
    m.includes("card")
  ) {
    return "bank";
  }
  return "other";
}

export async function fetchDailyPayments(
  supabase: SupabaseClient,
  date: string
): Promise<DailyPaymentsResult> {
  const targetDate = toISTDatePart(date) || date.slice(0, 10);

  const { data: rawPayments, error } = await supabase
    .from("client_payments")
    .select(
      "id, client_id, payment_date, amount, discount, payment_mode, payment_type, remarks, job_id, bill_no, loan_id, payment_allocations(source_type, source_id, source_code, amount)"
    )
    .gte("payment_date", `${targetDate}T00:00:00`)
    .lte("payment_date", `${targetDate}T23:59:59`)
    .order("id", { ascending: false });

  if (error) throw error;

  const payments = (rawPayments ?? []) as Array<{
    id: number;
    client_id: number;
    payment_date: string;
    amount: number | string | null;
    discount: number | string | null;
    payment_mode: string | null;
    payment_type: string | null;
    remarks: string | null;
    job_id: string | null;
    bill_no: string | null;
    loan_id: number | null;
    payment_allocations?: Array<{
      source_type: string;
      source_id: number;
      source_code: string | null;
      amount: number | string | null;
    }>;
  }>;

  if (payments.length === 0) {
    return {
      date: targetDate,
      rows: [],
      summary: {
        count: 0,
        totalReceived: 0,
        totalDiscount: 0,
        cashTotal: 0,
        upiTotal: 0,
        bankTotal: 0,
        otherModeTotal: 0,
        jobTotal: 0,
        saleTotal: 0,
        loanTotal: 0,
        onAccountTotal: 0,
        fullCount: 0,
        partialCount: 0,
        onAccountCount: 0,
      },
    };
  }

  const clientIds = Array.from(new Set(payments.map((p) => Number(p.client_id)).filter(Boolean)));
  const jobIds = Array.from(
    new Set(
      payments.flatMap((p) =>
        (p.payment_allocations ?? [])
          .filter((a) => a.source_type === "job" && Number(a.source_id) > 0)
          .map((a) => Number(a.source_id))
      )
    )
  );
  const saleIds = Array.from(
    new Set(
      payments.flatMap((p) =>
        (p.payment_allocations ?? [])
          .filter((a) => a.source_type === "sale" && Number(a.source_id) > 0)
          .map((a) => Number(a.source_id))
      )
    )
  );

  const [clientsRes, jobsRes, salesRes, allJobAllocsRes, allSaleAllocsRes] = await Promise.all([
    clientIds.length > 0
      ? supabase
          .from("client_list")
          .select("id, firstname, middlename, lastname")
          .in("id", clientIds)
      : Promise.resolve({ data: [] }),
    jobIds.length > 0
      ? supabase.from("transaction_list").select("id, job_id, amount").in("id", jobIds)
      : Promise.resolve({ data: [] }),
    saleIds.length > 0
      ? supabase.from("direct_sales").select("id, sale_code, total_amount").in("id", saleIds)
      : Promise.resolve({ data: [] }),
    jobIds.length > 0
      ? supabase
          .from("payment_allocations")
          .select("source_id, amount")
          .eq("source_type", "job")
          .in("source_id", jobIds)
      : Promise.resolve({ data: [] }),
    saleIds.length > 0
      ? supabase
          .from("payment_allocations")
          .select("source_id, amount")
          .eq("source_type", "sale")
          .in("source_id", saleIds)
      : Promise.resolve({ data: [] }),
  ]);

  const clientMap = new Map<number, string>();
  for (const c of (clientsRes.data ?? []) as Array<{
    id: number;
    firstname?: string | null;
    middlename?: string | null;
    lastname?: string | null;
  }>) {
    clientMap.set(Number(c.id), formatClientName(c));
  }

  const jobBillMap = new Map<number, { code: string; billed: number }>();
  for (const j of (jobsRes.data ?? []) as Array<{
    id: number;
    job_id: string | null;
    amount: number | null;
  }>) {
    jobBillMap.set(Number(j.id), { code: String(j.job_id ?? j.id), billed: Number(j.amount ?? 0) });
  }

  const saleBillMap = new Map<number, { code: string; billed: number }>();
  for (const s of (salesRes.data ?? []) as Array<{
    id: number;
    sale_code: string | null;
    total_amount: number | null;
  }>) {
    saleBillMap.set(Number(s.id), {
      code: String(s.sale_code ?? s.id),
      billed: Number(s.total_amount ?? 0),
    });
  }

  const jobTotalReceived = new Map<number, number>();
  for (const a of (allJobAllocsRes.data ?? []) as Array<{
    source_id: number;
    amount: number | string | null;
  }>) {
    const id = Number(a.source_id);
    jobTotalReceived.set(id, round2((jobTotalReceived.get(id) ?? 0) + Number(a.amount ?? 0)));
  }

  const saleTotalReceived = new Map<number, number>();
  for (const a of (allSaleAllocsRes.data ?? []) as Array<{
    source_id: number;
    amount: number | string | null;
  }>) {
    const id = Number(a.source_id);
    saleTotalReceived.set(id, round2((saleTotalReceived.get(id) ?? 0) + Number(a.amount ?? 0)));
  }

  const summary: DailyPaymentsSummary = {
    count: 0,
    totalReceived: 0,
    totalDiscount: 0,
    cashTotal: 0,
    upiTotal: 0,
    bankTotal: 0,
    otherModeTotal: 0,
    jobTotal: 0,
    saleTotal: 0,
    loanTotal: 0,
    onAccountTotal: 0,
    fullCount: 0,
    partialCount: 0,
    onAccountCount: 0,
  };

  const rows: DailyPaymentRow[] = payments.map((p) => {
    const amount = round2(Number(p.amount ?? 0));
    const discount = round2(Number(p.discount ?? 0));
    const net = round2(amount + discount);

    const allocs: DailyPaymentAllocationItem[] = (p.payment_allocations ?? [])
      .filter(
        (a) =>
          (a.source_type === "job" || a.source_type === "sale") &&
          Number(a.source_id) > 0 &&
          Number(a.amount) > 0
      )
      .map((a) => {
        const sourceType = a.source_type as "job" | "sale";
        const sourceId = Number(a.source_id);
        const allocAmt = round2(Number(a.amount ?? 0));
        const info = sourceType === "job" ? jobBillMap.get(sourceId) : saleBillMap.get(sourceId);
        const billed = round2(info?.billed ?? 0);
        const totalRec = round2(
          sourceType === "job"
            ? (jobTotalReceived.get(sourceId) ?? allocAmt)
            : (saleTotalReceived.get(sourceId) ?? allocAmt)
        );
        const state: "full" | "partial" | "overpaid" =
          billed <= 0
            ? "full"
            : totalRec > billed + 0.009
              ? "overpaid"
              : totalRec + 0.009 >= billed
                ? "full"
                : "partial";
        return {
          sourceType,
          sourceId,
          sourceCode: a.source_code ?? info?.code ?? null,
          amount: allocAmt,
          billed,
          totalReceived: totalRec,
          state,
        };
      });

    const allocatedSum = round2(allocs.reduce((s, a) => s + a.amount, 0));
    const hasLegacy = !!p.job_id || !!p.bill_no;
    const unallocated =
      p.loan_id != null
        ? 0
        : allocs.length > 0
          ? Math.max(0, round2(net - allocatedSum))
          : hasLegacy
            ? 0
            : net;

    let sourceKind: DailyPaymentSourceKind = "on_account";
    if (p.loan_id != null) {
      sourceKind = "loan";
    } else if (allocs.length > 0) {
      const types = new Set(allocs.map((a) => a.sourceType));
      if (types.size > 1) sourceKind = "mixed";
      else if (types.has("job")) sourceKind = "job";
      else sourceKind = "sale";
    } else if (p.job_id) {
      sourceKind = "job";
    } else if (p.bill_no) {
      sourceKind = "sale";
    }

    let settlement: DailyPaymentSettlement = "on_account";
    if (p.loan_id != null) {
      settlement = "full";
    } else if (allocs.length > 0) {
      if (allocs.some((a) => a.state === "partial") || unallocated > 0.009) {
        settlement = "partial";
      } else if (allocs.some((a) => a.state === "overpaid")) {
        settlement = "overpaid";
      } else {
        settlement = "full";
      }
    } else if (hasLegacy) {
      settlement = "full";
    } else {
      settlement = "on_account";
    }

    summary.count += 1;
    summary.totalReceived = round2(summary.totalReceived + amount);
    summary.totalDiscount = round2(summary.totalDiscount + discount);

    const modeBucket = classifyMode(p.payment_mode ?? "");
    if (modeBucket === "cash") summary.cashTotal = round2(summary.cashTotal + amount);
    else if (modeBucket === "upi") summary.upiTotal = round2(summary.upiTotal + amount);
    else if (modeBucket === "bank") summary.bankTotal = round2(summary.bankTotal + amount);
    else summary.otherModeTotal = round2(summary.otherModeTotal + amount);

    if (p.loan_id != null) {
      summary.loanTotal = round2(summary.loanTotal + net);
    } else if (allocs.length > 0) {
      for (const a of allocs) {
        if (a.sourceType === "job") summary.jobTotal = round2(summary.jobTotal + a.amount);
        else summary.saleTotal = round2(summary.saleTotal + a.amount);
      }
      if (unallocated > 0) summary.onAccountTotal = round2(summary.onAccountTotal + unallocated);
    } else if (p.job_id) {
      summary.jobTotal = round2(summary.jobTotal + net);
    } else if (p.bill_no) {
      summary.saleTotal = round2(summary.saleTotal + net);
    } else {
      summary.onAccountTotal = round2(summary.onAccountTotal + net);
    }

    if (settlement === "full" || settlement === "overpaid") summary.fullCount += 1;
    else if (settlement === "partial") summary.partialCount += 1;
    else summary.onAccountCount += 1;

    return {
      id: Number(p.id),
      code: `PY-${String(p.id).padStart(4, "0")}`,
      clientId: Number(p.client_id),
      clientName: clientMap.get(Number(p.client_id)) ?? "-",
      paymentDate: p.payment_date ?? targetDate,
      amount,
      discount,
      net,
      paymentMode: p.payment_mode ?? "-",
      paymentType: p.payment_type ?? "-",
      remarks: p.remarks ?? "",
      sourceKind,
      settlement,
      allocations: allocs,
      legacyJobId: p.job_id ?? null,
      legacyBillNo: p.bill_no ?? null,
      loanId: p.loan_id ?? null,
      unallocated,
    };
  });

  return { date: targetDate, rows, summary };
}
