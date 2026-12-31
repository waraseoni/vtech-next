"use client";
import { ChevronLeft, ChevronRight, CalendarDays } from "lucide-react";

/** IST current month key (YYYY-MM). */
export function currentMonthKey(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")?.value ?? "1970";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  return `${y}-${m}`;
}

export function isValidMonthKey(m: string | null | undefined): m is string {
  return !!m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);
}

/** YYYY-MM me delta months jodo (negative = pichhle). */
export function addMonthKey(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  if (!y || !m) return month;
  return new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric" }).format(
    new Date(Date.UTC(y, m - 1, 1))
  );
}

export function monthStartDate(month: string): string {
  return `${month}-01`;
}

export function monthEndDate(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month}-${String(last).padStart(2, "0")}`;
}

/**
 * Month navigation strip: Prev | Month | Next | This Month.
 * `month = null` ka matlab custom date range (label "Custom").
 * Next current month se aage disabled rehta hai.
 */
export default function MonthNav({
  month,
  onChange,
  maxMonth = currentMonthKey(),
}: {
  month: string | null;
  onChange: (month: string) => void;
  maxMonth?: string;
}) {
  const nowKey = currentMonthKey();
  const base = month || maxMonth;
  const nextDisabled = base >= maxMonth;
  const isCurrent = month === nowKey;

  return (
    <div className="inline-flex items-center gap-1 bg-panel border border-app rounded-xl p-1 print:hidden">
      <button
        type="button"
        onClick={() => onChange(addMonthKey(base, -1))}
        className="w-7 h-7 flex items-center justify-center rounded-lg text-muted hover:text-white hover:bg-panel-2 transition-colors"
        title="Pichhla mahina"
        aria-label="Previous month"
      >
        <ChevronLeft size={14} />
      </button>
      <span className="min-w-[92px] text-center text-xs font-black text-white px-1 inline-flex items-center justify-center gap-1.5">
        <CalendarDays size={12} className="text-blue-400" />
        {month ? monthLabel(month) : "Custom"}
      </span>
      <button
        type="button"
        onClick={() => onChange(addMonthKey(base, 1))}
        disabled={nextDisabled}
        className="w-7 h-7 flex items-center justify-center rounded-lg text-muted hover:text-white hover:bg-panel-2 transition-colors disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-muted"
        title="Agla mahina"
        aria-label="Next month"
      >
        <ChevronRight size={14} />
      </button>
      <button
        type="button"
        onClick={() => onChange(nowKey)}
        disabled={isCurrent}
        className="px-2.5 h-7 rounded-lg bg-blue-600/20 border border-blue-500/30 text-[10px] font-black uppercase tracking-wider text-blue-300 hover:bg-blue-600/30 transition-colors disabled:opacity-40"
        title="Is mahine par wapas"
      >
        This Month
      </button>
    </div>
  );
}
