import { getAdminSupabase } from "@/lib/admin-supabase";
import { NextRequest, NextResponse } from "next/server";

import { requireStaff, requireClient } from "@/lib/api-auth";
import { escHtml, getPrintShop } from "@/lib/print-shop";
import { printHtmlResponse } from "@/lib/print-html";
import { numberToWords } from "@/lib/numberToWords";
import { waLink } from "@/lib/whatsapp";

// Client payment की रसीद (receipt) — print-* route pattern par.
// Auth dual-mode hai:
//   staff  → kisi bhi payment ki receipt
//   client → SIRF apni payment (explicit ownership check — admin client
//            RLS bypass karta hai, isliye route me manual match zaroori)

const supabase = getAdminSupabase();

const inr = (n: number | null | undefined) =>
  "₹" + (Number(n) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 });

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  return Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(iso));
}

type PaymentRow = {
  id: number;
  client_id: number;
  amount: number | null;
  discount: number | null;
  payment_date: string | null;
  payment_mode: string | null;
  payment_type: string | null;
  remarks: string | null;
  job_id: string | null;
  loan_id: number | null;
  bill_no: string | null;
  created_at: string | null;
};

type AllocationRow = {
  source_type: string;
  source_id: number;
  source_code: string | null;
  amount: number | null;
};

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const paymentId = parseInt(searchParams.get("paymentId") || "");
  if (!Number.isInteger(paymentId) || paymentId <= 0) {
    return NextResponse.json({ error: "paymentId param zaroori hai" }, { status: 400 });
  }

  // ── Auth: staff first, warna client-portal session ──
  const staff = await requireStaff();
  let clientProfile: { client_id: number } | null = null;
  if (!staff) {
    const client = await requireClient();
    if (!client) {
      return NextResponse.json({ error: "Unauthorized — pehle login karein" }, { status: 401 });
    }
    clientProfile = { client_id: client.profile.client_id };
  }

  // ── Payment + client fetch ──
  const { data: payment, error: payErr } = await supabase
    .from("client_payments")
    .select(
      "id, client_id, amount, discount, payment_date, payment_mode, payment_type, remarks, job_id, loan_id, bill_no, created_at"
    )
    .eq("id", paymentId)
    .maybeSingle();
  if (payErr || !payment) {
    return NextResponse.json({ error: "Payment nahi mili" }, { status: 404 });
  }
  const pay = payment as PaymentRow;

  // Ownership check — client sirf apni payment ka receipt nikaal sake.
  if (!staff && clientProfile && pay.client_id !== clientProfile.client_id) {
    return NextResponse.json({ error: "Forbidden — ye payment aapki nahi hai" }, { status: 403 });
  }

  const clientId = pay.client_id;

  const [{ data: clientRow }, { data: allocRows }, { data: loanRow }] = await Promise.all([
    supabase
      .from("client_list")
      .select("firstname, middlename, lastname, contact, opening_balance")
      .eq("id", clientId)
      .maybeSingle(),
    supabase
      .from("payment_allocations")
      .select("source_type, source_id, source_code, amount")
      .eq("payment_id", paymentId),
    pay.loan_id
      ? supabase
          .from("client_loans")
          .select("id, principal_amount, emi_amount")
          .eq("id", pay.loan_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const clientName =
    (clientRow &&
      [clientRow.firstname, clientRow.middlename, clientRow.lastname]
        .filter(Boolean)
        .join(" ")
        .trim()) ||
    `Client #${clientId}`;
  const contact = (clientRow?.contact as string | null) || "";
  const openingBalance = Number(clientRow?.opening_balance ?? 0);

  // ── Allocations: job rows ke liye item names (transaction_list) ──
  const allocations = ((allocRows ?? []) as AllocationRow[]).filter(
    (a) => (a.source_type === "job" || a.source_type === "sale") && Number(a.amount) > 0
  );
  const jobIds = allocations
    .filter((a) => a.source_type === "job")
    .map((a) => Number(a.source_id))
    .filter((n) => Number.isInteger(n) && n > 0);
  const { data: jobRows } = jobIds.length
    ? await supabase.from("transaction_list").select("id, item").in("id", jobIds)
    : { data: null as { id: number; item: string | null }[] | null };
  const jobItemMap = new Map<number, string>(
    (jobRows ?? []).map((j) => [j.id, (j.item || "").trim()])
  );

  // ── Remaining due (view-page formula: service balance, loans alag) ──
  // opening_balance + delivered(status=5) jobs + direct sales − saare non-loan payments
  const [txnRes, salesRes, paysRes] = await Promise.all([
    supabase
      .from("transaction_list")
      .select("amount")
      .eq("client_name", String(clientId))
      .eq("status", 5),
    supabase.from("direct_sales").select("total_amount").eq("client_id", clientId),
    supabase
      .from("client_payments")
      .select("amount, discount, loan_id")
      .eq("client_id", clientId)
      .is("loan_id", null),
  ]);
  const repairBilled = ((txnRes.data ?? []) as { amount: number | null }[]).reduce(
    (s, j) => s + (Number(j.amount) || 0),
    0
  );
  const directBilled = ((salesRes.data ?? []) as { total_amount: number | null }[]).reduce(
    (s, d) => s + (Number(d.total_amount) || 0),
    0
  );
  const totalPaid = (
    (paysRes.data ?? []) as { amount: number | null; discount: number | null }[]
  ).reduce((s, p) => s + (Number(p.amount) || 0) + (Number(p.discount) || 0), 0);
  const remainingDue = openingBalance + repairBilled + directBilled - totalPaid;

  // ── Reference label (legacy links) ──
  const netAmount = (Number(pay.amount) || 0) + (Number(pay.discount) || 0);
  let referenceLabel = "";
  if (pay.loan_id) {
    const loan = loanRow as { id: number; principal_amount: number | null } | null;
    referenceLabel = `Loan EMI — LN-${String(pay.loan_id).padStart(5, "0")}${
      loan ? ` (principal ${inr(loan.principal_amount)})` : ""
    }`;
  } else if (pay.job_id) {
    referenceLabel = `Job #${pay.job_id}`;
  } else if (pay.bill_no) {
    referenceLabel = `Sale ${pay.bill_no}`;
  }

  // ── Allocations table rows (legacy fallback: job_id/bill_no) ──
  const allocRowsHtml: string[] = [];
  if (allocations.length) {
    for (const a of allocations) {
      const label =
        a.source_type === "job"
          ? `#${a.source_code || a.source_id}${jobItemMap.get(Number(a.source_id)) ? ` — ${escHtml(jobItemMap.get(Number(a.source_id))!)}` : ""}`
          : `Sale ${a.source_code || a.source_id}`;
      allocRowsHtml.push(`<tr><td>${label}</td><td class="num">${inr(Number(a.amount))}</td></tr>`);
    }
  } else if (referenceLabel) {
    allocRowsHtml.push(
      `<tr><td>${escHtml(referenceLabel)}</td><td class="num">${inr(netAmount)}</td></tr>`
    );
  }
  const allocatedSum = allocations.reduce((s, a) => s + (Number(a.amount) || 0), 0);
  const unallocated = Math.max(0, netAmount - allocatedSum);
  if (allocations.length && unallocated > 0) {
    allocRowsHtml.push(
      `<tr><td class="muted">On account (unallocated)</td><td class="num">${inr(unallocated)}</td></tr>`
    );
  }

  const SHOP = await getPrintShop();
  const printedOn = fmtDate(new Date().toISOString());
  const discountVal = Number(pay.discount) || 0;

  const waLines = [
    `🧾 *प्राप्ति रसीद / Payment Receipt*`,
    `*${SHOP.name}*`,
    ``,
    `नमस्ते *${clientName}* जी! 🙏`,
    `आपका पेमेंट प्राप्त हो गया है। विवरण:`,
    ``,
    `• *Receipt No.:* PAY-${pay.id}`,
    `• *Date:* ${fmtDate(pay.payment_date)}`,
    `• *Amount Paid:* ${inr(pay.amount)}`,
    ...(Number(pay.discount) > 0
      ? [`• *Discount:* ${inr(pay.discount)}`, `• *Total Settled:* ${inr(netAmount)}`]
      : []),
    `• *Payment Mode:* ${pay.payment_mode || "—"}`,
    ...(referenceLabel ? [`• *Reference:* ${referenceLabel}`] : []),
    ...(pay.remarks ? [`• *Remarks:* ${pay.remarks}`] : []),
    remainingDue > 0
      ? `• *Service/Parts Due (loans excluded):* ${inr(remainingDue)}`
      : `• *Account Status:* Service/Parts Settled (No Due) ✅`,
    ``,
    `धन्यवाद! किसी भी सहायता के लिए संपर्क करें।`,
    `— ${SHOP.name}`,
  ];
  const waHref = waLink(contact, waLines.join("\n"));

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Payment Receipt - PAY-${pay.id}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: 'Segoe UI', system-ui, sans-serif; background: white; color: #1a1a2e; padding: 32px; max-width: 720px; margin: 0 auto; }
    .header { text-align: center; margin-bottom: 22px; border-bottom: 2px solid #1a1a2e; padding-bottom: 14px; }
    .shop-name { font-size: 26px; font-weight: 900; color: #1a1a2e; }
    .shop-address { font-size: 12px; color: #666; margin-top: 4px; }
    .shop-contact { font-size: 12px; color: #666; }
    .title { text-align: center; font-size: 18px; font-weight: 800; letter-spacing: 2px; margin: 18px 0 4px; text-transform: uppercase; }
    .title-hi { text-align: center; font-size: 12px; color: #666; margin-bottom: 16px; }
    .meta { display: flex; justify-content: space-between; font-size: 13px; font-weight: 700; margin-bottom: 16px; }
    .party { border: 1px solid #ddd; border-radius: 8px; padding: 12px 14px; margin-bottom: 16px; font-size: 13px; background: #f8f9fa; }
    .party .name { font-size: 15px; font-weight: 800; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; margin-bottom: 16px; }
    th { background: #f1f3f5; padding: 8px 10px; text-align: left; font-size: 11px; text-transform: uppercase; color: #555; border-bottom: 2px solid #ddd; }
    td { padding: 8px 10px; border-bottom: 1px solid #eee; }
    td.num { text-align: right; font-weight: 700; }
    .total-row td { border-top: 2px solid #1a1a2e; background: #f8f9fa; font-weight: 800; font-size: 14px; }
    .words { font-size: 11px; color: #555; font-style: italic; margin: -8px 0 16px; }
    .due { display: flex; justify-content: space-between; border: 1px solid #ddd; border-left: 4px solid ${remainingDue > 0 ? "#dc2626" : "#059669"}; border-radius: 6px; padding: 10px 14px; font-size: 13px; margin-bottom: 16px; background: #fafafa; }
    .due .val { font-weight: 800; color: ${remainingDue > 0 ? "#dc2626" : "#059669"}; }
    .remarks { font-size: 12px; color: #555; margin-bottom: 16px; }
    .sign-row { display: flex; justify-content: space-between; align-items: flex-end; margin-top: 40px; }
    .sign-box { text-align: center; }
    .sign-line { border-top: 1px solid #1a1a2e; width: 200px; margin-top: 42px; padding-top: 4px; font-size: 11px; color: #555; }
    .footer { text-align: center; font-size: 10px; color: #999; margin-top: 26px; border-top: 1px solid #eee; padding-top: 10px; }
    .thanks { text-align: center; font-size: 13px; font-weight: 700; margin: 14px 0 6px; letter-spacing: 1px; }
    .btn-group { position: fixed; bottom: 20px; right: 20px; display: flex; gap: 10px; }
    button { padding: 10px 20px; border: none; border-radius: 6px; font-weight: 600; cursor: pointer; }
    .btn-print { background: #1a1a2e; color: white; }
    .btn-close { background: #e5e7eb; color: #374151; }
    .btn-wa { background: #25d366; color: white; }
    @media print { body { padding: 16px; } .btn-group { display: none; } }
  </style>
</head>
<body>
  <div class="header">
    <div class="shop-name">${escHtml(SHOP.name)}</div>
    <div class="shop-address">${escHtml(SHOP.address)}</div>
    <div class="shop-contact">Mobile: ${escHtml(SHOP.mobile)}${SHOP.gstin ? ` · GSTIN: ${escHtml(SHOP.gstin)}` : ""}</div>
  </div>

  <div class="title">Payment Receipt</div>
  <div class="title-hi">प्राप्ति रसीद</div>

  <div class="meta">
    <span>Receipt No.: <b>PAY-${pay.id}</b></span>
    <span>Date: <b>${fmtDate(pay.payment_date)}</b></span>
    <span>Type: <b>${escHtml(pay.payment_type || "Full")}</b></span>
  </div>

  <div class="party">
    <span class="name">Received from: ${escHtml(clientName)}</span>
    ${contact ? `<div style="margin-top:3px;color:#666">Contact: ${escHtml(contact)}</div>` : ""}
  </div>

  <table>
    <tr><td>Amount Received</td><td class="num">${inr(pay.amount)}</td></tr>
    ${discountVal > 0 ? `<tr><td>Discount</td><td class="num">${inr(discountVal)}</td></tr>` : ""}
    <tr class="total-row"><td>Net Amount (Amount + Discount)</td><td class="num">${inr(netAmount)}</td></tr>
  </table>
  <div class="words">${escHtml(numberToWords(netAmount))}</div>

  <table>
    <tr><td>Payment Mode</td><td class="num">${escHtml(pay.payment_mode || "—")}</td></tr>
    ${referenceLabel ? `<tr><td>Reference</td><td class="num">${escHtml(referenceLabel)}</td></tr>` : ""}
  </table>

  <table>
    <thead>
      <tr><th>Adjusted Against Bills</th><th style="text-align:right">Amount</th></tr>
    </thead>
    <tbody>
      ${allocRowsHtml.length ? allocRowsHtml.join("") : `<tr><td class="muted">On account — koi bill link nahi</td><td class="num">${inr(netAmount)}</td></tr>`}
    </tbody>
  </table>

  <div class="due">
    <span>Service/Parts Due (loans excluded):</span>
    <span class="val">${inr(remainingDue)}</span>
  </div>

  ${pay.remarks ? `<div class="remarks">Remarks: ${escHtml(pay.remarks)}</div>` : ""}

  <div class="sign-row">
    <div class="sign-box">
      <div class="sign-line">Client Signature</div>
    </div>
    <div class="sign-box">
      <div class="sign-line">For ${escHtml(SHOP.name)}<br/>Authorised Signatory</div>
    </div>
  </div>

  <div class="thanks">— Received with thanks —</div>
  <div class="footer">
    Computer generated receipt · Printed on ${printedOn} · Receipt No. PAY-${pay.id}
  </div>

  <div class="btn-group">
    <button class="btn-close" onclick="window.close()">Close</button>
    <button class="btn-wa" data-action="shareWA">WhatsApp</button>
    <button class="btn-print" onclick="window.print()">Print (Ctrl+P)</button>
  </div>
  <script>
    document.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key === "p") { e.preventDefault(); window.print(); } });
    window.shareWA = function () {
      window.open(${JSON.stringify(waHref)}, "_blank", "noopener");
    };
  </script>
</body>
</html>`;

  return printHtmlResponse(html);
}
