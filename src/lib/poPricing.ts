"use client";

import { supabase } from "./supabase";
import { logActivity } from "./activity";
import { computePoTotal, type PoPricingCorrectionLine } from "./poPricingMath";
import { updatePoFreightPayer, type FreightPayer } from "./poFreight";

export type { PoPricingCorrectionLine };
export { computePoTotal };

/**
 * Received PO ki purchase price correction.
 *
 * Kyon: receive ke waqt price blank chhodne par PO `total_amount = 0` reh
 * jata hai aur supplier due me kuch post nahi hota. Ye helper received lines
 * ka unit_cost update karke PO total, inventory purchase_cost aur product ka
 * weighted-average cost_price dobara calculate karta hai — bilkul wahi math
 * jo `receive_po_receipt` RPC receive ke waqt karta hai.
 *
 * NOTE: `expenses` (freight) PO par store hota hai par `total_amount` me
 * include nahi hota — existing RPC behaviour ke saath consistent.
 *
 * Flow app-level hai (koi naya RPC/migration nahi): har write absolute value
 * set karta hai, isliye fail hone par same values ke saath retry safe hai.
 * Ek hi PO par multiple receipts different prices se ho to stock rows ko
 * latest corrected price par set kiya jata hai (invoice usually uniform hota hai).
 */

export type PoPricingCorrectionInput = {
  poId: number;
  poCode: string;
  lines: PoPricingCorrectionLine[];
  expenses: number;
  /** Freight kisne pay kiya — supplier ho to khata due me add hoga. */
  freightPaidBy?: FreightPayer;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

export async function correctReceivedPoPricing(
  input: PoPricingCorrectionInput
): Promise<{ freightWarning?: string }> {
  const received = input.lines.filter((l) => l.qtyReceived > 0);
  if (received.length === 0) {
    throw new Error("Is PO par koi received line nahi hai.");
  }
  const invalid = received.filter((l) => !Number.isFinite(l.unitCost) || l.unitCost <= 0);
  if (invalid.length > 0) {
    throw new Error("Har received line ka purchase price > 0 hona chahiye.");
  }

  const expenses = Math.max(0, Number(input.expenses) || 0);
  const totalQty = received.reduce((s, l) => s + l.qtyReceived, 0);
  const expensePerUnit = totalQty > 0 ? expenses / totalQty : 0;
  const total = computePoTotal(received);

  // 1) PO lines ka unit_cost
  for (const line of received) {
    const { error } = await supabase
      .from("purchase_order_items")
      .update({ unit_cost: round2(line.unitCost) })
      .eq("id", line.itemId)
      .eq("purchase_order_id", input.poId);
    if (error) throw new Error(`Line price save fail (item #${line.itemId}): ${error.message}`);
  }

  // 2) PO header total + expenses
  const { error: poErr } = await supabase
    .from("purchase_orders")
    .update({ total_amount: total, expenses: round2(expenses) })
    .eq("id", input.poId);
  if (poErr) throw new Error(`PO total save fail: ${poErr.message}`);

  // 3) Us PO ki stock-in rows ka purchase_cost/courier_charges correct karo
  const byProduct = new Map(received.map((l) => [l.productId, l]));
  const { data: invRows, error: invFetchErr } = await supabase
    .from("inventory_list")
    .select("id, product_id, quantity")
    .eq("purchase_order_id", input.poId);
  if (invFetchErr) throw new Error(`Inventory rows read fail: ${invFetchErr.message}`);

  for (const row of (invRows || []) as {
    id: number;
    product_id: number;
    quantity: number;
  }[]) {
    const line = byProduct.get(row.product_id);
    if (!line) continue;
    const { error } = await supabase
      .from("inventory_list")
      .update({
        purchase_cost: round2(line.unitCost + expensePerUnit),
        courier_charges: round2(expensePerUnit * Number(row.quantity || 0)),
        date_updated: new Date().toISOString(),
      })
      .eq("id", row.id);
    if (error) throw new Error(`Inventory cost update fail (row #${row.id}): ${error.message}`);
  }

  // 4) product_list.cost_price = current inventory ka weighted average
  for (const productId of byProduct.keys()) {
    const { data: rows, error } = await supabase
      .from("inventory_list")
      .select("quantity, purchase_cost")
      .eq("product_id", productId);
    if (error) throw new Error(`Cost average read fail (product #${productId}): ${error.message}`);
    const qty = (rows || []).reduce((s, r) => s + Number(r.quantity || 0), 0);
    if (qty <= 0) continue;
    const value = (rows || []).reduce(
      (s, r) => s + Number(r.quantity || 0) * Number(r.purchase_cost || 0),
      0
    );
    const { error: upErr } = await supabase
      .from("product_list")
      .update({ cost_price: round2(value / qty) })
      .eq("id", productId);
    if (upErr)
      throw new Error(`Product cost update fail (product #${productId}): ${upErr.message}`);
  }

  let freightWarning: string | undefined;
  if (input.freightPaidBy) {
    const freight = await updatePoFreightPayer(input.poId, input.freightPaidBy);
    if (!freight.ok) {
      freightWarning =
        "Freight payer save nahi hua (migration 20261204 apply karo): " + (freight.error || "");
    }
  }

  await logActivity(
    "PO Price Corrected",
    "Inventory",
    input.poId,
    `PO: ${input.poCode} | total ₹${total} | ${received.length} line(s)` +
      (input.freightPaidBy ? ` | freight by ${input.freightPaidBy}` : "")
  );

  return { freightWarning };
}
