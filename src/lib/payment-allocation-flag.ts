/**
 * Step C UI rollout kill-switch.
 *
 * Default ON (feature poori tarah implemented hai). Production par rollout
 * rokne ke liye build/env me `NEXT_PUBLIC_PAYMENT_ALLOCATIONS_UI=0` set karo —
 * allocation picker/chips hidden ho jayenge, par backed APIs/DB unchanged
 * rahenge. Write enforcement server/RLS me hai, UI sirf supplementary hai.
 */
export function isPaymentAllocationUiEnabled(): boolean {
  return process.env.NEXT_PUBLIC_PAYMENT_ALLOCATIONS_UI !== "0";
}
