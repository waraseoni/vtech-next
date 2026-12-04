/** Pure PO pricing math — no Supabase import, tests ke liye safe. */

export type PoPricingCorrectionLine = {
  itemId: number;
  productId: number;
  qtyReceived: number;
  unitCost: number;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** `total_amount` = Σ received qty × unit cost (expenses alag rehte hain). */
export function computePoTotal(lines: PoPricingCorrectionLine[]): number {
  return round2(
    lines.filter((l) => l.qtyReceived > 0).reduce((sum, l) => sum + l.qtyReceived * l.unitCost, 0)
  );
}
