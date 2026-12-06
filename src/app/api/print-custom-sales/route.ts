import { getAdminSupabase } from "@/lib/admin-supabase";
import { NextRequest, NextResponse } from "next/server";

import { requireStaff } from "@/lib/api-auth";
import { escHtml, getPrintShop } from "@/lib/print-shop";
import { fetchAll } from "@/lib/fetch-all";
import { printHtmlResponse } from "@/lib/print-html";
import { resolveSnapshotName } from "@/lib/snapshotName";

const supabase = getAdminSupabase();

const inr = (n: number) => "₹" + (n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 });

function formatDate(iso: string) {
  return Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(iso));
}

export async function GET(request: NextRequest) {
  const user = await requireStaff();
  if (!user)
    return NextResponse.json({ error: "Unauthorized \u2014 pehle login karein" }, { status: 401 });
  const { searchParams } = new URL(request.url);
  const from = searchParams.get("from") || "";
  const to = searchParams.get("to") || "";

  const fromTs = `${from}T00:00:00+05:30`;
  const toTs = `${to}T23:59:59+05:30`;

  const txns = await fetchAll(
    supabase
      .from("transaction_list")
      .select("id, code, client_name, status, date_updated")
      .gte("date_updated", fromTs)
      .lte("date_updated", toTs)
      .in("status", [1, 2, 3, 5])
  );

  const txnIds = [...new Set(txns?.map((t: { id: number }) => t.id) || [])];
  const tpData = [] as {
    transaction_id: number;
    product_id: number;
    product_name?: string | null;
    price: number;
    qty: number;
  }[];
  for (let i = 0; i < txnIds.length; i += 500) {
    tpData.push(
      ...(await fetchAll(
        supabase
          .from("transaction_products")
          .select("transaction_id, product_id, product_name, price, qty")
          .in("transaction_id", txnIds.slice(i, i + 500))
      ))
    );
  }

  const clients = await fetchAll(
    supabase.from("client_list").select("id, firstname, middlename, lastname").eq("delete_flag", 0)
  );
  const products = await fetchAll(
    supabase.from("product_list").select("id, name").eq("delete_flag", 0)
  );

  const saleRows: {
    date_updated: string;
    code: string | null;
    client_name: string;
    product_name: string;
    price: number;
    qty: number;
    total: number;
  }[] = [];

  for (const tp of tpData || []) {
    const txn = (txns || []).find((t: { id: number }) => t.id === tp.transaction_id);
    if (!txn) continue;
    const client = (clients || []).find((c: { id: number }) => c.id === txn.client_name);
    const product = (products || []).find((p: { id: number }) => p.id === tp.product_id);
    saleRows.push({
      date_updated: txn.date_updated,
      code: txn.code,
      client_name: client
        ? [client.firstname, client.middlename, client.lastname].filter(Boolean).join(" ")
        : "Walk-in",
      product_name: resolveSnapshotName(tp.product_name, product?.name),
      price: tp.price || 0,
      qty: tp.qty || 1,
      total: (tp.price || 0) * (tp.qty || 1),
    });
  }

  saleRows.sort((a, b) => new Date(a.date_updated).getTime() - new Date(b.date_updated).getTime());

  const total = saleRows.reduce((s, r) => s + r.total, 0);

  const SHOP = await getPrintShop();

  const html = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>Custom Sales Report</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: 'Segoe UI', system-ui, sans-serif; background: white; color: #1a1a2e; padding: 40px; }
    .header { text-align: center; margin-bottom: 30px; border-bottom: 2px solid #1a1a2e; padding-bottom: 20px; }
    .shop-name { font-size: 28px; font-weight: 900; color: #1a1a2e; }
    .shop-address { font-size: 12px; color: #666; margin-top: 4px; }
    .shop-contact { font-size: 12px; color: #666; }
    h1 { font-size: 20px; font-weight: 700; margin-top: 20px; }
    .subtitle { font-size: 14px; color: #666; margin-top: 4px; }
    table { width: 100%; border-collapse: collapse; margin-top: 20px; font-size: 12px; }
    th { background: #f8f9fa; padding: 12px 8px; text-align: left; font-weight: 700; font-size: 11px; text-transform: uppercase; color: #666; border-bottom: 2px solid #ddd; }
    td { padding: 10px 8px; border-bottom: 1px solid #eee; }
    tfoot td { border-top: 2px solid #ddd; background: #f8f9fa; font-weight: 700; }
    .total-row td { font-size: 14px; }
    .btn-group { position: fixed; bottom: 20px; right: 20px; display: flex; gap: 10px; }
    button { padding: 10px 20px; border: none; border-radius: 6px; font-weight: 600; cursor: pointer; }
    .btn-print { background: #1a1a2e; color: white; }
    .btn-close { background: #e5e7eb; color: #374151; }
    @media print { body { padding: 20px; } .btn-group { display: none; } }
  </style>
</head>
<body>
  <div class="header">
    <div class="shop-name">${escHtml(SHOP.name)}</div>
    <div class="shop-address">${escHtml(SHOP.address)}</div>
    <div class="shop-contact">Mobile: ${escHtml(SHOP.mobile)}</div>
    <h1>Custom Sales Report</h1>
    <div class="subtitle">${formatDate(from + "T00:00:00+05:30")} — ${formatDate(to + "T23:59:59+05:30")} | Date: ${formatDate(new Date().toISOString())}</div>
  </div>

  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>Date</th>
        <th>Code</th>
        <th>Client</th>
        <th>Product</th>
        <th style="text-align:right">Price</th>
        <th style="text-align:right">Qty</th>
        <th style="text-align:right">Total</th>
      </tr>
    </thead>
    <tbody>
      ${saleRows
        .map(
          (r, i) => `
      <tr>
        <td style="text-align:center">${i + 1}</td>
        <td>${formatDate(r.date_updated)}</td>
        <td>${r.code || "—"}</td>
        <td>${r.client_name}</td>
        <td>${r.product_name}</td>
        <td style="text-align:right">${inr(r.price)}</td>
        <td style="text-align:right">${r.qty}</td>
        <td style="text-align:right;color:#059669">${inr(r.total)}</td>
      </tr>`
        )
        .join("")}
    </tbody>
    <tfoot>
      <tr class="total-row">
        <td colspan="7" style="text-align:right">Total:</td>
        <td style="text-align:right;color:#059669">${inr(total)}</td>
      </tr>
    </tfoot>
  </table>

  <div class="btn-group">
    <button class="btn-close" onclick="window.close()">Close</button>
    <button class="btn-print" onclick="window.print()">Print (Ctrl+P)</button>
  </div>
  <script>
    document.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key === "p") { e.preventDefault(); window.print(); } });
  </script>
</body>
</html>`;

  return printHtmlResponse(html);
}
