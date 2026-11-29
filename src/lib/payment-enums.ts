// ============================================================================
// payment-enums.ts — client_payments ke DB enum values (single source of truth)
//
// Live test DB (gzop...) par 29 Nov 2026 ko verify kiya gaya:
//   payment_mode_type = Cash | UPI | NEFT | Cheque | Bank Transfer | PhonePe/GPay
//   payment_type_type = Full | Partial | Advance | On Account
//
// Kisi bhi client_payments write UI/API me inhi values ka istemal karo.
// "Credit Card", "Online", "Card", "Bank", "Loan EMI", "Cash" (payment_type me)
// DB enum me nahi hain — unhe kabhi submit mat karo.
// ============================================================================

export const PAYMENT_MODES = [
  "Cash",
  "UPI",
  "NEFT",
  "Cheque",
  "Bank Transfer",
  "PhonePe/GPay",
] as const;

export type PaymentMode = (typeof PAYMENT_MODES)[number];

export const PAYMENT_TYPES = ["Full", "Partial", "Advance", "On Account"] as const;

export type PaymentType = (typeof PAYMENT_TYPES)[number];
