"use client";

import { supabase } from "./supabase";

/**
 * PO-level freight ownership.
 *
 * `purchase_orders.expenses` ab bhi freight/handling amount store karta hai.
 * `freight_paid_by` batata hai ki wo amount kisne pay kiya:
 *   • "us"       → humne direct pay kiya, supplier due me add nahi.
 *   • "supplier" → supplier ne pay kiya, supplier khata due me add.
 *
 * Ye helper best-effort hai: agar naya column abhi migrate nahi hua to
 * receive/correction ka main kaam fail nahi hota — caller warning dikha sakta
 * hai. Migration: `20261204_purchase_order_freight_payer.sql`.
 */
export type FreightPayer = "us" | "supplier";

export async function updatePoFreightPayer(
  poId: number,
  payer: FreightPayer
): Promise<{ ok: boolean; error?: string }> {
  try {
    const { error } = await supabase
      .from("purchase_orders")
      .update({ freight_paid_by: payer })
      .eq("id", poId);
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
