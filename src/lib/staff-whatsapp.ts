import { waLink } from "@/lib/whatsapp";

export type StaffAdvanceInfo = {
  name: string;
  amount: number;
  datePaid: string;
  paymentId?: number | null;
  reason?: string | null;
};

const inr = (n: number) =>
  "₹" +
  (Number(n) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Date-only ISO (YYYY-MM-DD) ko IST me format karo — timezone shift nahi. */
export function fmtAdvanceDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T00:00:00+05:30` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(d);
}

/** Staff ko advance/payment ki WhatsApp message (payment ID ke saath). */
export function staffAdvanceMessage(info: StaffAdvanceInfo): string {
  const lines = [`Namaste ${info.name} ji 🙏`, "", "Advance / payment ki jaankari:"];
  if (info.paymentId != null) lines.push(`Payment ID: #${info.paymentId}`);
  lines.push(`Amount: ${inr(info.amount)}`);
  lines.push(`Date: ${fmtAdvanceDate(info.datePaid)}`);
  if (info.reason && info.reason.trim()) lines.push(`Note: ${info.reason.trim()}`);
  lines.push("", "— V-Tech");
  return lines.join("\n");
}

/** WhatsApp link staff ke contact number ke liye. */
export function staffAdvanceWaLink(
  phone: string | null | undefined,
  info: StaffAdvanceInfo
): string {
  return waLink(phone || "", staffAdvanceMessage(info));
}

/** Month key (YYYY-MM) ko "Jan 2027" jaisa dikhao. */
export function fmtLoanMonth(month: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})$/.exec(month || "");
  if (!m) return month || "—";
  const d = new Date(Number(m[1]), Number(m[2]) - 1, 1);
  return new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric" }).format(d);
}

export type StaffLoanPlanInfo = {
  name: string;
  loanId?: number | null;
  principal: number;
  emi: number;
  months?: number | null;
  startMonth?: string | null;
  outstanding?: number | null;
};

/** Staff ko loan / EMI plan ki WhatsApp message. */
export function staffLoanPlanMessage(info: StaffLoanPlanInfo): string {
  const lines = [`Namaste ${info.name} ji 🙏`, "", "Aapke advance ka EMI plan:"];
  if (info.loanId != null) lines.push(`Loan ID: #${info.loanId}`);
  lines.push(`Total advance: ${inr(info.principal)}`);
  lines.push(`EMI: ${inr(info.emi)} / month`);
  if (info.months && info.months > 0) lines.push(`Tenure: ${info.months} months`);
  if (info.startMonth) lines.push(`Start month: ${fmtLoanMonth(info.startMonth)}`);
  if (info.outstanding != null) lines.push(`Bacha hua: ${inr(info.outstanding)}`);
  lines.push("Interest: 0% (sirf advance wapsi)");
  lines.push("", "EMI har mahine salary se kaat kar record hogi.", "— V-Tech");
  return lines.join("\n");
}

export type StaffEmiInfo = {
  name: string;
  loanId?: number | null;
  month: string;
  amount: number;
  remaining?: number | null;
};

/** Staff ko EMI record hone ki WhatsApp receipt. */
export function staffEmiMessage(info: StaffEmiInfo): string {
  const lines = [`Namaste ${info.name} ji 🙏`, "", "EMI record ho gayi:"];
  if (info.loanId != null) lines.push(`Loan ID: #${info.loanId}`);
  lines.push(`Month: ${fmtLoanMonth(info.month)}`);
  lines.push(`Amount: ${inr(info.amount)}`);
  if (info.remaining != null) lines.push(`Bacha hua: ${inr(info.remaining)}`);
  lines.push("", "— V-Tech");
  return lines.join("\n");
}

export function staffLoanWaLink(phone: string | null | undefined, info: StaffLoanPlanInfo): string {
  return waLink(phone || "", staffLoanPlanMessage(info));
}

export function staffEmiWaLink(phone: string | null | undefined, info: StaffEmiInfo): string {
  return waLink(phone || "", staffEmiMessage(info));
}

/** Staff ko is mahine ki EMI due ka WhatsApp reminder. */
export function staffEmiReminderMessage(info: StaffEmiInfo): string {
  const lines = [`Namaste ${info.name} ji 🙏`, "", "EMI reminder:"];
  if (info.loanId != null) lines.push(`Loan ID: #${info.loanId}`);
  lines.push(`Month: ${fmtLoanMonth(info.month)}`);
  lines.push(`EMI due: ${inr(info.amount)}`);
  if (info.remaining != null) lines.push(`Bacha hua: ${inr(info.remaining)}`);
  lines.push("", "EMI is mahine salary se kaat kar record hogi.", "— V-Tech");
  return lines.join("\n");
}

export function staffEmiReminderWaLink(
  phone: string | null | undefined,
  info: StaffEmiInfo
): string {
  return waLink(phone || "", staffEmiReminderMessage(info));
}

export type StaffPrepaymentInfo = {
  name: string;
  loanId: number;
  amount: number;
  method: string;
  remaining: number;
  emi: number;
  monthsLeft?: number | null;
  closed?: boolean;
};

/** Staff ko lump-sum prepayment aur nayi EMI schedule ka WhatsApp receipt. */
export function staffPrepaymentMessage(info: StaffPrepaymentInfo): string {
  const lines = [`Namaste ${info.name} ji 🙏`, "", "Loan prepayment mil gayi:"];
  lines.push(`Loan ID: #${info.loanId}`);
  lines.push(`Jama: ${inr(info.amount)} (${info.method === "cash" ? "Cash" : "Salary"})`);
  lines.push(`Naya outstanding: ${inr(info.remaining)}`);
  if (info.closed) {
    lines.push("Aapka loan poora chuk gaya — loan closed ✅");
  } else {
    lines.push(`Nayi EMI: ${inr(info.emi)} / month`);
    if (info.monthsLeft && info.monthsLeft > 0) lines.push(`Ab ${info.monthsLeft} EMI baki`);
  }
  lines.push("", "— V-Tech");
  return lines.join("\n");
}

export function staffPrepaymentWaLink(
  phone: string | null | undefined,
  info: StaffPrepaymentInfo
): string {
  return waLink(phone || "", staffPrepaymentMessage(info));
}
