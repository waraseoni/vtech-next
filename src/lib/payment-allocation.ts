// ============================================================================
// payment-allocation.ts — Step C pure money helpers
//
// client_payments = cash event; payment_allocations = bill adjustment.
// Ye file DB access nahi karti — sirf state derive aur input validate karti hai.
// Balance formula (status=5 billing, loan_id repayment) isse touch nahi hota.
// ============================================================================

export type AllocationSourceType = "job" | "sale";

export type BillPaymentState = "unpaid" | "partial" | "paid" | "advance";
export type PaymentAllocationState = "on_account" | "fully_allocated" | "partially_allocated";

export type PaymentAllocationDraft = {
  sourceType: AllocationSourceType;
  sourceId: number;
  amount: number;
  sourceCode?: string | null;
  /** UI label only — DB me store nahi hota. */
  label?: string | null;
};

export type AllocationBill = {
  sourceType: AllocationSourceType;
  sourceId: number;
  sourceCode: string;
  label: string;
  billed: number;
  /** Legacy `job_id` / `bill_no` se derived ho to true. */
  legacy?: boolean;
};

export type BillAllocationOption = AllocationBill & {
  received: number;
  remaining: number;
  state: BillPaymentState;
};

export type AllocationValidationSuccess = {
  ok: true;
  allocations: PaymentAllocationDraft[];
  allocated: number;
  unallocated: number;
  state: PaymentAllocationState;
};

export type AllocationValidationFailure = {
  ok: false;
  errors: string[];
};

export type AllocationValidation = AllocationValidationSuccess | AllocationValidationFailure;

/** 1 paisa tolerance — plan me `Math.abs(allocated - billed) <= 0.01` likha hai. */
const PAISE_TOLERANCE = 1;

/** Bill fully settle ho chuka hai (remaining 0 ya negative). Seed + API dono yahi use karte hain. */
export function isSettledBill(bill: Pick<BillAllocationOption, "remaining">): boolean {
  return bill.remaining <= 0.009;
}

export function toPaise(value: number): number {
  if (!Number.isFinite(value)) return Number.NaN;
  return Math.round(value * 100);
}

export function fromPaise(value: number): number {
  return value / 100;
}

/** money values ko 2 decimal par normalize karta hai (DB numeric(10,2) jaisa). */
export function normalizeMoney(value: number): number {
  return fromPaise(toPaise(value));
}

/**
 * Bill-level money state. `status=3 Paid` se derive mat karna — sirf allocations se.
 * Overpay block nahi; `advance` badge dikhaana hai.
 */
export function deriveBillPaymentState(billed: number, allocated: number): BillPaymentState {
  const billPaise = toPaise(billed);
  const paidPaise = toPaise(allocated);
  if (!Number.isFinite(billPaise) || !Number.isFinite(paidPaise) || paidPaise <= 0) {
    return "unpaid";
  }
  if (billPaise <= 0) return "advance";

  const diff = paidPaise - billPaise;
  if (Math.abs(diff) <= PAISE_TOLERANCE) return "paid";
  return diff > 0 ? "advance" : "partial";
}

/** Payment-level state: koi allocation nahi = On account/Advance. */
export function derivePaymentAllocationState(
  netAmount: number,
  allocations: ReadonlyArray<{ amount: number }>
): PaymentAllocationState {
  const netPaise = toPaise(netAmount);
  const allocatedPaise = allocations.reduce((sum, row) => sum + toPaise(row.amount), 0);
  if (!Number.isFinite(netPaise) || allocatedPaise <= 0) return "on_account";
  if (allocatedPaise >= netPaise) return "fully_allocated";
  return "partially_allocated";
}

export function sumAllocations(allocations: ReadonlyArray<{ amount: number }>): number {
  return fromPaise(allocations.reduce((sum, row) => sum + toPaise(row.amount), 0));
}

/** Bill list ko allocation totals ke saath UI-ready options me badalta hai. */
export function buildBillAllocationOptions(
  bills: ReadonlyArray<AllocationBill>,
  allocations: ReadonlyArray<PaymentAllocationDraft> = []
): BillAllocationOption[] {
  return bills.map((bill) => {
    const received = sumAllocations(
      allocations.filter((a) => a.sourceType === bill.sourceType && a.sourceId === bill.sourceId)
    );
    return {
      ...bill,
      received,
      remaining: normalizeMoney(bill.billed - received),
      state: deriveBillPaymentState(bill.billed, received),
    };
  });
}

/**
 * API/RPC bhejne se pehle client + server validation.
 * - negative/zero amount block
 * - unknown sourceType block
 * - duplicate (sourceType, sourceId) merge (UI duplicate na ho, DB unique bhi safe)
 * - sum > net_amount (amount + discount) block
 * - under-allocation allowed → "On account"
 */
export function validatePaymentAllocations(
  raw: unknown,
  netAmount: number,
  bills?: ReadonlyArray<BillAllocationOption>
): AllocationValidation {
  const netPaise = toPaise(netAmount);
  if (!Number.isFinite(netPaise) || netPaise <= 0) {
    return { ok: false, errors: ["Payment amount valid nahi hai."] };
  }
  if (raw === undefined || raw === null || raw === "") return emptyValidation(netPaise);
  if (!Array.isArray(raw)) {
    return { ok: false, errors: ["Allocations array honi chahiye."] };
  }

  const errors: string[] = [];
  const merged = new Map<string, { draft: PaymentAllocationDraft; paise: number; order: number }>();
  let order = 0;

  for (const item of raw) {
    if (!item || typeof item !== "object") {
      errors.push("Har allocation object hona chahiye.");
      continue;
    }
    const row = item as Record<string, unknown>;
    const sourceType = row.sourceType;
    if (sourceType !== "job" && sourceType !== "sale") {
      errors.push("Source type sirf job ya sale ho sakta hai.");
      continue;
    }

    const sourceId = Number(row.sourceId);
    if (!Number.isInteger(sourceId) || sourceId <= 0) {
      errors.push("Source ID valid nahi hai.");
      continue;
    }

    const amount = Number(row.amount);
    const paise = toPaise(amount);
    if (!Number.isFinite(paise) || paise <= 0) {
      errors.push(`Allocation amount ₹${String(row.amount ?? "")} valid nahi hai.`);
      continue;
    }

    const sourceCode =
      typeof row.sourceCode === "string" && row.sourceCode.trim() ? row.sourceCode.trim() : null;
    const label = typeof row.label === "string" && row.label.trim() ? row.label.trim() : null;
    const key = `${sourceType}:${sourceId}`;
    const existing = merged.get(key);

    if (existing) {
      existing.paise += paise;
      existing.draft.amount = fromPaise(existing.paise);
      if (!existing.draft.sourceCode && sourceCode) existing.draft.sourceCode = sourceCode;
      if (!existing.draft.label && label) existing.draft.label = label;
    } else {
      merged.set(key, {
        draft: {
          sourceType,
          sourceId,
          amount: fromPaise(paise),
          sourceCode,
          label,
        },
        paise,
        order: order++,
      });
    }
  }

  // Bill-level guard (optional): kisi bill ke remaining se zyada adjust mat hone do.
  if (bills) {
    for (const entry of merged.values()) {
      const d = entry.draft;
      const bill = bills.find((b) => b.sourceType === d.sourceType && b.sourceId === d.sourceId);
      if (!bill) {
        errors.push(
          `${d.label || d.sourceCode || `Bill #${d.sourceId}`} available nahi hai (settled ya delete).`
        );
        continue;
      }
      if (bill.remaining <= 0.009) {
        errors.push(
          `${d.label || d.sourceCode || `Bill #${d.sourceId}`} fully settle ho chuka hai.`
        );
        continue;
      }
      if (entry.paise > toPaise(bill.remaining)) {
        errors.push(
          `${d.label || d.sourceCode || `Bill #${d.sourceId}`} ka remaining ₹${normalizeMoney(bill.remaining).toFixed(2)} hai — isse zyada adjust nahi ho sakta.`
        );
      }
    }
  }

  if (errors.length > 0) return { ok: false, errors };

  const allocations = [...merged.values()]
    .sort((a, b) => a.order - b.order)
    .map((entry) => entry.draft);
  const allocatedPaise = [...merged.values()].reduce((sum, entry) => sum + entry.paise, 0);

  if (allocatedPaise > netPaise) {
    const excess = fromPaise(allocatedPaise - netPaise);
    return {
      ok: false,
      errors: [
        `Allocation total payment se zyada hai — ₹${excess.toFixed(2)} kam karein ya On account chhod dein.`,
      ],
    };
  }

  return {
    ok: true,
    allocations,
    allocated: fromPaise(allocatedPaise),
    unallocated: fromPaise(netPaise - allocatedPaise),
    state: derivePaymentAllocationState(netAmount, allocations),
  };
}

function emptyValidation(netPaise: number): AllocationValidationSuccess {
  return {
    ok: true,
    allocations: [],
    allocated: 0,
    unallocated: fromPaise(netPaise),
    state: "on_account",
  };
}
