import { NextResponse } from "next/server";
import type { AllocationValidation } from "@/lib/payment-allocation";

/** Validation errors ko field-wise JSON response me badalta hai. */
export function allocationValidationResponse(
  result: Extract<AllocationValidation, { ok: false }>
): NextResponse {
  return NextResponse.json(
    { error: result.errors.join(" "), issues: { allocations: result.errors } },
    { status: 400 }
  );
}

type RpcErrorLike = { message?: string; code?: string } | null | undefined;

/**
 * PostgREST/RPC errors ko client-friendly status me map karta hai.
 * SQL validation (amount, ownership, duplicate, over-allocation) → 400.
 * RLS/role denial → 403. Baaki unexpected errors → 500.
 */
export function rpcErrorResponse(error: RpcErrorLike, context: string): NextResponse {
  const message = error?.message ?? "Unknown error";
  const lower = message.toLowerCase();
  const status = lower.includes("permission denied")
    ? 403
    : lower.includes("invalid") ||
        lower.includes("must") ||
        lower.includes("exceeds") ||
        lower.includes("does not belong") ||
        lower.includes("duplicate") ||
        lower.includes("not found") ||
        lower.includes("required") ||
        lower.includes("cannot")
      ? 400
      : 500;
  return NextResponse.json({ error: `${context}: ${message}` }, { status });
}
