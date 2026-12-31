import { z } from "zod";

const dateRe = /^\d{4}-\d{2}-\d{2}$/;
const monthRe = /^\d{4}-\d{2}$/;

/** Staff apni advance demand submit kare (reason lazmi). */
export const staffAdvanceRequestCreateSchema = z.object({
  amount: z.coerce.number().positive("Amount 0 se zyada hona chahiye").max(10000000),
  reason: z.string().trim().min(3, "Reason likhna zaroori hai").max(500),
  needed_date: z.string().regex(dateRe, "Date YYYY-MM-DD format me ho").nullable().optional(),
});
export type StaffAdvanceRequestCreate = z.infer<typeof staffAdvanceRequestCreateSchema>;

/** Admin decision: approve (payment + optional loan plan) ya reject. */
export const advanceRequestDecisionSchema = z
  .object({
    action: z.enum(["approve", "reject"]),
    payment_date: z.string().regex(dateRe, "Date YYYY-MM-DD format me ho").optional(),
    review_note: z.string().trim().max(300).nullable().optional(),
    create_loan: z.boolean().optional(),
    loan_months: z.coerce.number().int().min(1).max(36).optional(),
    loan_emi: z.coerce.number().positive().max(10000000).optional(),
    loan_start_month: z.string().regex(monthRe, "Month YYYY-MM format me ho").optional(),
  })
  .refine((v) => v.action !== "reject" || !!(v.review_note && v.review_note.trim()), {
    message: "Reject karne ke liye note likhna zaroori hai",
    path: ["review_note"],
  });
export type AdvanceRequestDecision = z.infer<typeof advanceRequestDecisionSchema>;

/** Admin kisi staff ke outstanding advance ko loan/EMI plan me badle. */
export const staffLoanCreateSchema = z.object({
  mechanic_id: z.coerce.number().int().positive("Staff select karo"),
  principal_amount: z.coerce.number().positive("Principal 0 se zyada ho").max(10000000),
  emi_amount: z.coerce.number().positive("EMI 0 se zyada ho").max(10000000),
  start_month: z.string().regex(monthRe, "Month YYYY-MM format me ho"),
  note: z.string().trim().max(300).nullable().optional(),
});
export type StaffLoanCreate = z.infer<typeof staffLoanCreateSchema>;

/** Loan par action: EMI record/edit/delete, loan edit, reopen ya close. */
export const staffLoanActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("record_emi"),
    month: z.string().regex(monthRe, "Month YYYY-MM format me ho"),
    amount: z.coerce.number().positive("Amount 0 se zyada ho").max(10000000).optional(),
    method: z.enum(["salary", "cash"]).default("salary"),
    note: z.string().trim().max(300).nullable().optional(),
  }),
  z.object({
    action: z.literal("update"),
    principal_amount: z.coerce
      .number()
      .positive("Principal 0 se zyada ho")
      .max(10000000)
      .optional(),
    emi_amount: z.coerce.number().positive("EMI 0 se zyada ho").max(10000000).optional(),
    start_month: z.string().regex(monthRe, "Month YYYY-MM format me ho").optional(),
    note: z.string().trim().max(300).nullable().optional(),
  }),
  z.object({ action: z.literal("reopen") }),
  z.object({
    action: z.literal("prepay"),
    amount: z.coerce.number().positive("Amount 0 se zyada ho").max(10000000),
    method: z.enum(["cash", "salary"]).default("cash"),
    mode: z.enum(["reduce_tenure", "reduce_emi"]).default("reduce_tenure"),
    month: z.string().regex(monthRe, "Month YYYY-MM format me ho").optional(),
    note: z.string().trim().max(300).nullable().optional(),
  }),
  z.object({
    action: z.literal("edit_emi"),
    payment_id: z.coerce.number().int().positive("Payment ID galat hai"),
    month: z.string().regex(monthRe, "Month YYYY-MM format me ho").optional(),
    amount: z.coerce.number().positive("Amount 0 se zyada ho").max(10000000).optional(),
    method: z.enum(["salary", "cash"]).optional(),
    note: z.string().trim().max(300).nullable().optional(),
  }),
  z.object({
    action: z.literal("delete_emi"),
    payment_id: z.coerce.number().int().positive("Payment ID galat hai"),
  }),
  z.object({ action: z.literal("close") }),
]);
export type StaffLoanAction = z.infer<typeof staffLoanActionSchema>;

/** Admin monthly salary payout — payout entry + EMI record ek hi request me. */
export const staffMonthlyPayoutSchema = z.object({
  mechanic_id: z.coerce.number().int().positive("Staff select karo"),
  month: z.string().regex(monthRe, "Month YYYY-MM format me ho"),
  amount: z.coerce.number().min(0, "Amount 0 se kam nahi ho sakta").max(10000000),
  deduct_emi: z.boolean().optional().default(true),
  note: z.string().trim().max(300).nullable().optional(),
});
export type StaffMonthlyPayout = z.infer<typeof staffMonthlyPayoutSchema>;

/** Summary API query — admin kisi staff ka bhi dekh sakta hai. */
export const staffAdvanceSummaryQuerySchema = z.object({
  mechanic_id: z.coerce.number().int().positive().optional(),
  month: z.string().regex(monthRe, "Month YYYY-MM format me ho").optional(),
});
