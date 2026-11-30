import { z } from "zod";
import { PAYMENT_MODES, PAYMENT_TYPES } from "@/lib/payment-enums";

/**
 * Step C payment payloads.
 *
 * Ek hi schema client form + server API ke liye. `net_amount` payload me
 * kabhi nahi aata (DB generated column), aur loan reference Phase 1 me
 * allocation ke saath allow nahi hota.
 */
export const paymentAllocationSchema = z.object({
  sourceType: z.enum(["job", "sale"]),
  sourceId: z.coerce.number().int().positive("Valid source chahiye"),
  amount: z.coerce.number().positive("Allocation amount positive hona chahiye"),
  sourceCode: z.string().trim().max(80).optional().nullable(),
  /** UI label sirf — DB me store nahi hota. */
  label: z.string().trim().max(160).optional().nullable(),
});
export type PaymentAllocationPayload = z.infer<typeof paymentAllocationSchema>;

export const paymentCreateSchema = z.object({
  clientId: z.coerce.number().int().positive("Client chahiye"),
  amount: z.coerce.number().positive("Payment amount positive hona chahiye"),
  discount: z.coerce.number().min(0, "Discount negative nahi ho sakta").default(0),
  paymentDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Payment date YYYY-MM-DD format me honi chahiye"),
  paymentMode: z.enum(PAYMENT_MODES),
  paymentType: z.enum(PAYMENT_TYPES).default("Full"),
  remarks: z.string().trim().max(500).optional().nullable(),
  allocations: z.array(paymentAllocationSchema).max(100).default([]),
});
export type PaymentCreatePayload = z.infer<typeof paymentCreateSchema>;

export const paymentAllocationReconcileSchema = z.object({
  reason: z.string().trim().min(3, "Reconcile reason chahiye").max(500),
  allocations: z.array(paymentAllocationSchema).max(100),
});
export type PaymentAllocationReconcilePayload = z.infer<typeof paymentAllocationReconcileSchema>;
