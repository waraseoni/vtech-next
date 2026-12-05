"use client";
// ─────────────────────────────────────────────────────────────────
// BUG FIX 1: `firstDay` and `daysInMonth` were declared twice —
//   once inside useEffect (unused) and once outside for rendering.
//   Removed the redundant declarations inside useEffect.
//
// BUG FIX 2: `window.history.pushState` was used directly instead
//   of Next.js router — bypasses React's routing, can cause
//   state/URL mismatch. Replaced with router.push().
//
// BUG FIX 3: `window.location.reload()` in onUpdate was a full
//   hard reload — replaced with a state-based refetch trigger.
// ─────────────────────────────────────────────────────────────────
import { useState, useEffect, useCallback, useMemo, useRef, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import ZoomableImage from "@/components/ZoomableImage";
import {
  ChevronLeft,
  ChevronRight,
  Calendar,
  Loader2,
  TrendingUp,
  Users,
  CheckCircle2,
  Clock,
  X,
  Edit3,
  Search,
} from "lucide-react";
import { useSearchParams, useRouter } from "next/navigation";
import AttendanceModal from "./AttendanceModal";
import { currentMonthIST, parseISTDate, fmtTimeIST, todayIST } from "@/lib/dateUtils";
import { computeDay, fmtMins, nowIST } from "@/lib/attendance-hours";
import { autoClosePrevDaysFor } from "@/lib/attendance-derive";
import { bizDutyFromMeta, dutyFor, fmtDuty, type Duty, type DutyScheduleRow } from "@/lib/duty";
import { logActivity } from "@/lib/activity";
import { toast } from "@/lib/toast";
import { requireAdmin } from "@/lib/requireAdmin";
interface Mechanic {
  id: number;
  name: string;
  image: string | null;
}
interface DayData {
  day: number;
  status: 0 | 1 | 2 | 3;
  isSunday: boolean;
  /** Aaj se aage ka din — edit/tooltip locked (sirf current + past interactive). */
  isFuture: boolean;
  timeIn: string;
  timeOut: string;
  hours: string;
  // P3 (engine): effective out / OT / duty — tooltip + audit ke liye
  outAuto: boolean;
  working: boolean;
  otMin: number;
  dutyMin: number;
  lateMin: number;
  /** Us din ki duty range "10:00 – 20:00" (mid-month change ho to alag ho sakta). */
  dutyRange: string;
  /** Us din ki working minutes (engine se) — MTD total ke liye. */
  workedMin: number;
}
interface MechanicMonthData {
  mechanic: Mechanic;
  days: DayData[];
  fullDays: number;
  halfDays: number;
  absentDays: number;
  /** Naam ke neeche dikhne ke liye — month-end tak applicable duty range. */
  dutyLabel: string;
  /** Mahine ki ab tak ki total working minutes (current month = aaj tak). */
  monthMins: number;
}

/** Report header ke "Close pending days" button ke liye ek row. */
type PendingClose = {
  id: number; // attendance_list.id
  dateStr: string;
  mechName: string;
  timeIn: string; // "HH:MM:SS" — compute ke liye as-is chahiye
  duty: Duty;
};

const mechInitials = (name: string) =>
  name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("") || name.charAt(0);

const MechAvatar = ({
  image,
  name,
  cls = "w-7 h-7 text-[10px]",
}: {
  image?: string | null;
  name: string;
  cls?: string;
}) =>
  image ? (
    <ZoomableImage
      src={image}
      alt={name}
      width={28}
      height={28}
      className={`${cls} rounded-full object-cover flex-shrink-0 border border-white/10 ring-1 ring-blue-500/10`}
      onError={(e) => {
        (e.currentTarget as HTMLImageElement).style.display = "none";
      }}
    />
  ) : (
    <div
      className={`${cls} bg-gradient-to-br from-blue-600/30 to-indigo-600/30 border border-blue-500/30 rounded-full flex items-center justify-center font-black text-blue-400 flex-shrink-0`}
    >
      {mechInitials(name)}
    </div>
  );

// Day status → pill classes for the calendar heatmap
const dayPillCls = (status: 0 | 1 | 2 | 3, isSunday: boolean): string => {
  if (status === 0) return "bg-app text-muted-2 border border-app"; // future / no data
  if (status === 1) return "bg-emerald-500 text-white shadow-sm shadow-emerald-900/40";
  if (status === 3) return "bg-amber-500 text-white shadow-sm shadow-amber-900/30";
  if (isSunday) return "bg-[#1a0505] text-red-500 border border-red-900/30"; // Sunday absent
  return "bg-red-600/70 text-white shadow-sm shadow-red-900/30"; // Weekday absent
};

/** Calendar cell tone — heatmap se softer, kyunki cell me 3 lines text hoti hain. */
const calendarCellCls = (status: 0 | 1 | 2 | 3, isSunday: boolean): string => {
  if (status === 0) return "bg-app/60 border-app text-muted-2";
  if (status === 1) return "bg-emerald-500/10 border-emerald-500/30";
  if (status === 3) return "bg-amber-500/10 border-amber-500/30";
  if (isSunday) return "bg-red-500/[0.06] border-red-500/20";
  return "bg-red-500/10 border-red-500/25";
};

// ── Day helpers (cell rendering + detail tooltip) ───────────────────────────
const pad2 = (n: number) => String(n).padStart(2, "0");

const STATUS_WORD: Record<number, string> = {
  0: "Upcoming",
  1: "Present",
  2: "Absent",
  3: "Half Day",
};

const STATUS_BADGE_CLS: Record<number, string> = {
  0: "border bg-app text-muted-2",
  1: "border bg-emerald-500/15 border-emerald-500/30 text-emerald-400",
  2: "border bg-red-500/15 border-red-500/30 text-red-400",
  3: "border bg-amber-500/15 border-amber-500/30 text-amber-400",
};

const STATUS_LETTER: Record<number, string> = { 1: "P", 2: "A", 3: "H" };

/** "Thu, 01 Oct, 2026" — IST date string ko sahi timezone me render. */
const dayLabel = (dateStr: string): string =>
  new Date(`${dateStr}T00:00:00+05:30`).toLocaleDateString("en-IN", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });

/**
 * Cell ki dusri line (D1): worked hours — kyunki aage salary hours se banegi.
 * Hours na ho (status-only row) to status letter; status 0 to kuch nahi.
 */
const cellSub = (day: DayData): string | null => {
  if (day.status === 0) return null;
  if (day.hours !== "—") return day.hours.replace(/\s+/g, "");
  return STATUS_LETTER[day.status] ?? null;
};

const cellAria = (day: DayData): string => {
  const parts = [`${day.day} ${STATUS_WORD[day.status]}`];
  if (day.timeIn) parts.push(`in ${fmtTimeIST(day.timeIn)}`);
  if (day.timeOut) parts.push(`out ${fmtTimeIST(day.timeOut)}${day.outAuto ? " (auto)" : ""}`);
  if (day.hours !== "—") parts.push(`total ${day.hours}`);
  if (day.otMin > 0) parts.push(`ot ${fmtMins(day.otMin)}`);
  return parts.join(", ");
};

type TipAnchor = { left: number; top: number; width: number; height: number };

type TipState = {
  mechanicId: number;
  dateStr: string;
  day: DayData;
  anchor: TipAnchor;
};

/**
 * Detail tooltip — sirf click/tap se khulta hai aur tab tak khula rehta hai
 * jab tak user bahar click / Esc / close na kare. Hover se open-close flicker
 * nahi hota, isliye padhne ka time milta hai (desktop + touch same behaviour).
 * portal + fixed positioning kyunki calendar cell ke andar clip ho jata.
 */
function DayTip({
  tip,
  dutyLabel,
  isAdmin,
  onEdit,
  onClose,
}: {
  tip: TipState;
  /** Staff ki current duty (label/DB basis) — tooltip isi ko match kare (§9). */
  dutyLabel?: string;
  isAdmin: boolean;
  onEdit: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 0, top: 0, ready: false });

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const W = el.offsetWidth || 200;
    const H = el.offsetHeight || 150;
    const PAD = 8;
    let left = tip.anchor.left + tip.anchor.width / 2 - W / 2;
    left = Math.min(Math.max(PAD, left), Math.max(PAD, window.innerWidth - W - PAD));
    let top = tip.anchor.top + tip.anchor.height + PAD;
    if (top + H > window.innerHeight - PAD) top = Math.max(PAD, tip.anchor.top - PAD - H);
    setPos({ left, top, ready: true });
  }, [tip]);

  const d = tip.day;
  const rows = [
    { label: "In", value: fmtTimeIST(d.timeIn || null), cls: "text-emerald-400" },
    { label: "Out", value: fmtTimeIST(d.timeOut || null), cls: "text-red-400" },
    { label: "Total", value: d.hours, cls: "text-blue-400" },
  ];
  // P3: duty/OT/late — salary isi data se banegi, pehle se tooltip me.
  // §9: Duty HAMESHA current/DB (label) basis par dikhe; us din ki purani duty
  // sirf note me ("us din …") — tooltip DB/modal se match + history bhi dikhe.
  const curDuty = dutyLabel || d.dutyRange;
  const dutyChanged = !!d.dutyRange && !!curDuty && d.dutyRange !== curDuty;
  const meta = [
    {
      label: "Duty",
      value: curDuty || "—",
      sub: dutyChanged ? `us din ${d.dutyRange}` : d.dutyMin > 0 ? fmtMins(d.dutyMin) : "",
      cls: "text-indigo-300",
    },
    {
      label: "OT",
      value: d.otMin > 0 ? fmtMins(d.otMin) : "—",
      sub: "",
      cls: d.otMin > 0 ? "text-amber-400" : "text-muted-2",
    },
    {
      label: "Late",
      value: d.lateMin > 0 ? `${d.lateMin}m` : "—",
      sub: "",
      cls: d.lateMin > 0 ? "text-red-400" : "text-muted-2",
    },
  ];

  return createPortal(
    <div
      ref={ref}
      data-testid="day-tip"
      role="dialog"
      aria-label={`${dayLabel(tip.dateStr)} detail`}
      className="w-[200px] rounded-xl border border-app bg-panel p-2.5 shadow-2xl"
      style={{
        position: "fixed",
        left: pos.left,
        top: pos.top,
        zIndex: 60,
        visibility: pos.ready ? "visible" : "hidden",
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-white font-black text-[11px] leading-tight">{dayLabel(tip.dateStr)}</p>
          <span
            className={`mt-1 inline-block text-[9px] font-black px-1.5 py-0.5 rounded-md ${STATUS_BADGE_CLS[d.status]}`}
          >
            {STATUS_WORD[d.status]}
          </span>
        </div>
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="text-muted-2 hover:text-white transition-colors shrink-0"
        >
          <X size={12} />
        </button>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-1">
        {rows.map((r) => (
          <div
            key={r.label}
            className="bg-app border border-app rounded-lg px-1 py-1.5 text-center"
          >
            <p className="text-[8px] font-black uppercase tracking-wider text-muted-2">{r.label}</p>
            <p className={`text-[11px] font-black tabular-nums ${r.cls}`}>{r.value}</p>
          </div>
        ))}
      </div>
      <div className="mt-1 grid grid-cols-3 gap-1">
        {meta.map((r) => (
          <div key={r.label} className="bg-app border border-app rounded-lg px-1 py-1 text-center">
            <p className="text-[8px] font-black uppercase tracking-wider text-muted-2">{r.label}</p>
            <p className={`text-[10px] font-black tabular-nums ${r.cls}`}>{r.value}</p>
            {r.sub && <p className="text-[8px] font-bold text-muted-2">{r.sub}</p>}
          </div>
        ))}
      </div>
      {d.outAuto && (
        <p className="mt-1.5 text-[9px] font-black text-amber-400/90">
          Auto-checkout @ duty end · OT 0
        </p>
      )}
      {d.working && (
        <p className="mt-1.5 text-[9px] font-black text-emerald-400/90">Working now…</p>
      )}
      {isAdmin && (
        <button
          type="button"
          onClick={onEdit}
          className="mt-2 w-full flex items-center justify-center gap-1 px-2 py-1.5 bg-blue-600/10 border border-blue-500/20 rounded-lg text-blue-400 text-[10px] font-bold hover:bg-blue-600/20 transition-all"
        >
          <Edit3 size={10} />
          Edit
        </button>
      )}
    </div>,
    document.body
  );
}

/**
 * Ek staff ka month card — PC "All Staff" overview grid + mobile cards dono
 * yahi use karte hain. Date par click karne se wahi DayTip khulta hai;
 * future dates locked hain (koi tooltip/edit nahi). `onOpenCalendar` sirf
 * PC overview me diya jata hai.
 */
function StaffMonthCard({
  md,
  month,
  monthName,
  firstDay,
  DOW_LABELS,
  tip,
  onClickCell,
  onOpenCalendar,
}: {
  md: MechanicMonthData;
  month: string;
  monthName: string;
  firstDay: number;
  DOW_LABELS: string[];
  tip: TipState | null;
  onClickCell: (el: HTMLDivElement, mId: number, dateStr: string, day: DayData) => void;
  onOpenCalendar?: () => void;
}) {
  const effectiveDays = md.fullDays + md.halfDays * 0.5;
  const workingDays = md.days.filter((d) => d.status !== 0).length;
  const attendanceRate = workingDays > 0 ? (effectiveDays / workingDays) * 100 : 0;

  return (
    <div className="bg-panel border border-app rounded-2xl p-3.5 shadow-sm space-y-3">
      {/* Card Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <MechAvatar image={md.mechanic.image} name={md.mechanic.name} cls="w-9 h-9 text-xs" />
          <div className="min-w-0">
            <p className="text-app dark:text-white font-black text-sm truncate">
              {md.mechanic.name}
            </p>
            <p className="text-[10px] text-muted font-medium leading-tight">
              {monthName} · <span className="font-bold text-indigo-300">Duty {md.dutyLabel}</span>
              <span
                className="ml-2 font-bold text-blue-300"
                title={`Mahine ki total working hours (aaj tak) — ${md.monthMins} min`}
              >
                Total {fmtMins(md.monthMins)}
              </span>
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 flex-shrink-0">
          <span className="text-[10px] font-black text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-1.5 py-0.5 rounded-md">
            P:{md.fullDays}
          </span>
          <span className="text-[10px] font-black text-amber-400 bg-amber-500/10 border border-amber-500/20 px-1.5 py-0.5 rounded-md">
            H:{md.halfDays}
          </span>
          <span className="text-[10px] font-black text-red-400 bg-red-500/10 border border-red-500/20 px-1.5 py-0.5 rounded-md">
            A:{md.absentDays}
          </span>
        </div>
      </div>

      {/* Attendance Progress Bar */}
      <div className="space-y-1">
        <div className="flex justify-between text-[10px] font-bold">
          <span className="text-muted">Attendance Rate</span>
          <span
            className={
              attendanceRate >= 80
                ? "text-emerald-400"
                : attendanceRate >= 50
                  ? "text-amber-400"
                  : "text-red-400"
            }
          >
            {attendanceRate.toFixed(0)}%
          </span>
        </div>
        <div className="h-1.5 bg-app rounded-full border border-app overflow-hidden">
          <div
            className={`h-full rounded-full transition-all ${
              attendanceRate >= 80
                ? "bg-emerald-500"
                : attendanceRate >= 50
                  ? "bg-amber-500"
                  : "bg-red-500"
            }`}
            style={{ width: `${Math.min(100, attendanceRate)}%` }}
          />
        </div>
      </div>

      {/* Calendar Mini-Heatmap */}
      <div>
        {/* Day-of-week headers */}
        <div className="grid grid-cols-7 gap-0.5 mb-0.5">
          {DOW_LABELS.map((d, i) => (
            <div
              key={i}
              className={`text-[9px] font-black text-center py-0.5 ${
                i === 0 ? "text-red-500" : "text-muted-2"
              }`}
            >
              {d}
            </div>
          ))}
        </div>
        {/* Empty offset cells + day cells */}
        <div className="grid grid-cols-7 gap-0.5">
          {Array.from({ length: firstDay }).map((_, i) => (
            <div key={`empty-${i}`} className="aspect-square" />
          ))}
          {md.days.map((day) => {
            const dateStr = `${month}-${pad2(day.day)}`;
            const sub = cellSub(day);
            const isActive = tip?.mechanicId === md.mechanic.id && tip.dateStr === dateStr;
            const locked = day.isFuture;
            return (
              <div
                key={day.day}
                role={locked ? undefined : "button"}
                tabIndex={locked ? undefined : 0}
                aria-pressed={locked ? undefined : isActive}
                aria-label={cellAria(day)}
                data-att-cell={locked ? undefined : ""}
                onClick={
                  locked
                    ? undefined
                    : (e) => onClickCell(e.currentTarget, md.mechanic.id, dateStr, day)
                }
                onKeyDown={
                  locked
                    ? undefined
                    : (e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onClickCell(e.currentTarget, md.mechanic.id, dateStr, day);
                        }
                      }
                }
                className={`aspect-square flex flex-col items-center justify-center gap-[1px] rounded-md font-black leading-none transition-all ${
                  locked ? "cursor-default" : "cursor-pointer"
                } ${dayPillCls(day.status, day.isSunday)} ${
                  isActive ? "ring-2 ring-blue-400" : locked ? "" : "hover:scale-105"
                }`}
              >
                {/* Date HAMESHA visible — attendance lagne par bhi kabhi hide nahi hota */}
                <span className={day.status === 0 ? "text-[10px] text-app" : "text-[9px]"}>
                  {day.day}
                </span>
                {sub && <span className="text-[8px]">{sub}</span>}
              </div>
            );
          })}
        </div>
      </div>

      {/* Footer summary — Edit sirf detail strip me (wahi source of truth) */}
      <div className="pt-2 border-t border-app flex items-center justify-between gap-2">
        <span className="text-[10px] font-bold text-muted">
          Effective: <span className="text-blue-400">{effectiveDays.toFixed(1)} days</span>
        </span>
        {onOpenCalendar && (
          <button
            type="button"
            onClick={onOpenCalendar}
            className="flex items-center gap-1 px-2 py-1 rounded-lg bg-blue-500/10 border border-blue-500/20 text-blue-400 text-[10px] font-bold hover:bg-blue-600 hover:text-white transition-all"
          >
            <Calendar size={11} /> Calendar
          </button>
        )}
      </div>
    </div>
  );
}

export default function MonthlyReport({
  userRole,
  mechanicId,
}: {
  userRole: "admin" | "staff" | "developer";
  mechanicId: number | null;
}) {
  const searchParams = useSearchParams();
  const router = useRouter();

  const monthParam = searchParams.get("month");
  const [month, setMonth] = useState(monthParam || currentMonthIST());

  useEffect(() => {
    if (monthParam && monthParam !== month) {
      setMonth(monthParam);
    }
  }, [monthParam, month]);

  const [mechanicsData, setMechanicsData] = useState<MechanicMonthData[]>([]);
  // PC par do views: "overview" = sabhi staff cards ek saath (default),
  // "calendar" = ek staff ka detailed in/out calendar. Dono me horizontal
  // scroll nahi — isliye 31-column heatmap table ki zarurat nahi.
  const layoutParam = searchParams.get("layout");
  const [reportLayout, setReportLayout] = useState<"overview" | "calendar">(
    layoutParam === "calendar" ? "calendar" : "overview"
  );
  const [staffQuery, setStaffQuery] = useState("");
  const [selectedMechanicId, setSelectedMechanicId] = useState<number | null>(() => {
    const n = Number(searchParams.get("staff"));
    return Number.isFinite(n) && n > 0 ? n : null;
  });
  const [modalOpen, setModalOpen] = useState(false);
  const [selected, setSelected] = useState<{
    mechanicId: number;
    mechanicName: string;
    mechanicImage: string | null;
    date: string;
    timeIn?: string;
    timeOut?: string;
  } | null>(null);
  const [closing, setClosing] = useState(false);
  // Detail tooltip — sirf click/tap se. Hover par open/close nahi hota.
  const [tip, setTip] = useState<TipState | null>(null);
  // §4.3 lazy auto-close — sirf ek baar per mount (refresh/month-change par na dohraaye).
  const lazyClosedRef = useRef(false);

  const fetchData = useCallback(async () => {
    let mechQuery = supabase
      .from("mechanic_list")
      .select("id, firstname, lastname, image_path")
      .eq("status", 1);
    if (userRole === "staff") {
      mechQuery = mechanicId ? mechQuery.eq("id", mechanicId) : mechQuery.eq("id", 0);
    }
    const { data: mechs, error: mechErr } = await mechQuery.order("firstname");
    if (mechErr || !mechs || mechs.length === 0) {
      return { rows: [] as MechanicMonthData[], pending: [] as PendingClose[], dutyChanges: 0 };
    }

    const d = parseISTDate(month + "-01");
    const y = d.getFullYear();
    const m = d.getMonth() + 1;
    const daysInMonth = new Date(y, m, 0).getDate();
    const startDate = `${month}-01`;
    const endDate = `${month}-${daysInMonth.toString().padStart(2, "0")}`;

    const { data: attData } = await supabase
      .from("attendance_list")
      .select("id, mechanic_id, curr_date, status, time_in, time_out")
      .gte("curr_date", startDate)
      .lte("curr_date", endDate);

    const now = new Date();
    const todayStr = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);

    // §9: label/tooltips ka "current duty" basis — aaj (modal parity; future
    // row kabhi label na badle), purane mahine me month-end (historical).
    const labelBasis = endDate < todayStr ? endDate : todayStr;

    // P3: duty history (batch — N+1 nahi) + shop fallback, dono ek saath.
    const mechIds = mechs.map((m) => m.id);
    const [dutyRes, sysRes] = await Promise.all([
      supabase
        .from("staff_duty_schedule")
        .select("mechanic_id, duty_start, duty_end, break_minutes, effective_from")
        .in("mechanic_id", mechIds)
        .lte("effective_from", endDate)
        .order("effective_from", { ascending: false }),
      supabase
        .from("system_info")
        .select("meta_field, meta_value")
        .in("meta_field", ["biz_open", "biz_close"]),
    ]);
    const bizDuty = bizDutyFromMeta(
      (sysRes.data as Array<{ meta_field: string; meta_value: string | null }>) || []
    );
    const dutyRows = (dutyRes.data || []) as DutyScheduleRow[];
    // Mahine ke beech me duty badli? (effective_from strictly 01 tarikh ke baad)
    const dutyChanges = dutyRows.filter(
      (r) => r.effective_from > startDate && r.effective_from <= endDate
    ).length;
    const nowInfo = nowIST();
    const pending: PendingClose[] = [];

    const result: MechanicMonthData[] = mechs.map((mech) => {
      const sched = dutyRows.filter((r) => r.mechanic_id === mech.id);
      const mechName = `${mech.firstname} ${mech.lastname}`.trim();
      const days: DayData[] = [];
      let fullDays = 0,
        halfDays = 0,
        absentDays = 0;
      for (let day = 1; day <= daysInMonth; day++) {
        const dateStr = `${month}-${day.toString().padStart(2, "0")}`;
        const att = attData?.find((a) => a.mechanic_id === mech.id && a.curr_date === dateStr);
        const isUpcoming = dateStr >= todayStr;
        let status: 0 | 1 | 2 | 3;
        if (att) {
          status = att.status as 1 | 2 | 3;
        } else if (isUpcoming) {
          status = 0;
        } else {
          status = 2;
        }
        if (status === 1) fullDays++;
        else if (status === 3) halfDays++;
        else if (status === 2) absentDays++;
        const timeIn = (att?.time_in as string)?.slice(0, 5) || "";
        const rawOut = (att?.time_out as string)?.slice(0, 5) || "";
        // Us din ki applicable duty (history se) → engine (auto-checkout + OT).
        const duty = dutyFor(sched, dateStr, bizDuty);
        const c = att
          ? computeDay(
              {
                curr_date: dateStr,
                status: Number(att.status),
                time_in: (att.time_in as string) ?? null,
                time_out: (att.time_out as string) ?? null,
              },
              duty,
              nowInfo
            )
          : null;

        // P3 "Close pending days": purana din + check-in ho chuka + checkout nahi.
        if (
          att?.id != null &&
          att.time_in &&
          !att.time_out &&
          dateStr < todayStr &&
          (att.status === 1 || att.status === 3)
        ) {
          pending.push({
            id: Number(att.id),
            dateStr,
            mechName,
            timeIn: att.time_in as string,
            duty,
          });
        }

        days.push({
          day,
          status,
          isSunday: parseISTDate(dateStr).getDay() === 0,
          isFuture: dateStr > todayStr,
          timeIn,
          timeOut: c?.effOut ?? rawOut, // effective (auto ya real)
          hours: c && c.workedMin > 0 ? fmtMins(c.workedMin) : "—",
          outAuto: c?.isAutoClosed ?? false,
          working: c?.working ?? false,
          otMin: c?.otMin ?? 0,
          dutyMin: c?.dutyMin ?? 0,
          lateMin: c?.lateInMin ?? 0,
          dutyRange: fmtDuty(duty),
          workedMin: c && c.workedMin > 0 ? c.workedMin : 0,
        });
      }
      return {
        mechanic: {
          id: mech.id,
          name: mechName,
          image: (mech.image_path as string) || null,
        },
        days,
        fullDays,
        halfDays,
        absentDays,
        // Naam ke neeche: current duty (labelBasis = aaj/month-end) — modal se match.
        dutyLabel: fmtDuty(dutyFor(sched, labelBasis, bizDuty)),
        // MTD total — current month me future days 0 hain to sum "aaj tak" hi hai.
        monthMins: days.reduce((s, d) => s + d.workedMin, 0),
      };
    });
    return { rows: result, pending, dutyChanges };
  }, [month, userRole, mechanicId]);

  // Current month ka report live hai — checkout/check-in doosre tab se ho to
  // bhi data stale na dikhe (focus/mount + 30s poll).
  const isCurrentMonth = month === currentMonthIST();

  // Har mount par naya fetch nahi — 30s tak cache-hit; pending-close/editor
  // save ke baad refetch().
  const {
    data: report,
    isPending: loading,
    refetch,
  } = useQuery({
    queryKey: ["monthly-report", month, userRole, mechanicId],
    queryFn: fetchData,
    // Attendance time-sensitive hai: doosre tab/page par checkout hote hi
    // wapas aane par turant fresh data mile. Current month me 30s poll bhi,
    // taaki page khula rehne par bhi In/Out/Work update ho.
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchInterval: isCurrentMonth ? 30_000 : false,
  });

  // P3: purane din jisme check-in hai par checkout nahi → header button se close.
  const pendingClose = report?.pending ?? [];
  // P3: is mahine kitni duty changes hui (header note).
  const dutyChanges = report?.dutyChanges ?? 0;

  // Rows locally mutate hoti hain (attendance editor) — query sirf hydrate karti hai.
  useEffect(() => {
    if (report) setMechanicsData(report.rows);
  }, [report]);

  // Staff list/month badla aur selected staff gayab ho gaya → pehle staff par fallback.
  useEffect(() => {
    if (selectedMechanicId == null) return;
    if (!mechanicsData.some((m) => m.mechanic.id === selectedMechanicId)) {
      setSelectedMechanicId(null);
    }
  }, [mechanicsData, selectedMechanicId]);

  // URL ↔ view/staff sync — refresh, back/forward aur shared link par wahi view.
  // Sirf string param par depend (searchParams object identity par nahi).
  const staffParam = searchParams.get("staff");
  useEffect(() => {
    setReportLayout(layoutParam === "calendar" ? "calendar" : "overview");
  }, [layoutParam]);

  useEffect(() => {
    const n = Number(staffParam);
    if (Number.isFinite(n) && n > 0) setSelectedMechanicId(n);
  }, [staffParam]);

  // §4.3 lazy: report kholne par purane open rows ek hi batch me auto-close
  // (non-fatal, ek baar per mount) — kuch close hua to silent refresh (bina
  // spinner) taaki pending list/persisted cols turant sahi dikhein.
  useEffect(() => {
    if (lazyClosedRef.current || !mechanicsData.length) return;
    lazyClosedRef.current = true;
    autoClosePrevDaysFor(mechanicsData.map((md) => md.mechanic.id))
      .then((n) => {
        if (n > 0) void refetch();
      })
      .catch(() => undefined);
  }, [mechanicsData, refetch]);

  // Click-only tooltip: Esc, bahar click ya scroll par band. Hover par khula
  // nahi rehta, isliye cursor hilne se padhne ka time khatam nahi hota.
  useEffect(() => {
    if (!tip) return;
    const close = () => setTip(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Element | null;
      // Tooltip ke andar (Edit/Close) aur kisi bhi interactive date cell par
      // click ko ignore karo — cell ka apna click handler toggle karega.
      if (target?.closest('[data-testid="day-tip"]')) return;
      if (target?.closest("[data-att-cell]")) return;
      close();
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onMouseDown, true);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onMouseDown, true);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [tip]);

  useEffect(() => {
    setTip(null);
  }, [month]);

  // Report URL — month ke saath layout/staff bhi preserve, taaki refresh/share
  // par wahi view khule. Overview me `staff` param ki zarurat nahi.
  const reportUrl = useCallback(
    (nextLayout: "overview" | "calendar", nextMonth: string, staffId?: number | null) => {
      const params = new URLSearchParams(searchParams.toString());
      params.set("view", "report");
      params.set("month", nextMonth);
      params.set("layout", nextLayout);
      const id = staffId ?? selectedMechanicId ?? mechanicsData[0]?.mechanic.id ?? null;
      if (nextLayout === "calendar" && id) params.set("staff", String(id));
      else params.delete("staff");
      return `/attendance?${params.toString()}`;
    },
    [searchParams, selectedMechanicId, mechanicsData]
  );

  const switchLayout = (next: "overview" | "calendar", staffId?: number | null) => {
    if (next === "calendar" && staffId) setSelectedMechanicId(staffId);
    setReportLayout(next);
    router.replace(reportUrl(next, month, staffId));
  };

  const openStaffCalendar = (id: number) => switchLayout("calendar", id);

  const changeMonth = (delta: -1 | 1) => {
    const d = parseISTDate(month + "-01");
    d.setMonth(d.getMonth() + delta);
    const newMonth = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
    }).format(d);
    setMonth(newMonth);
    router.push(reportUrl(reportLayout, newMonth));
  };

  // ── Detail tooltip (D2): sirf click/tap se khulta hai aur tab tak khula
  // rehta hai jab tak bahar click / Esc / Close na ho. Future dates locked.
  const anchorOf = (el: HTMLDivElement): TipAnchor => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  };

  const clickTip = (el: HTMLDivElement, mId: number, dateStr: string, day: DayData) => {
    if (day.isFuture) return; // aaj se aage — koi detail/edit nahi
    const anchor = anchorOf(el);
    setTip((prev) =>
      prev && prev.mechanicId === mId && prev.dateStr === dateStr
        ? null
        : { mechanicId: mId, dateStr, day, anchor }
    );
  };

  const closeTip = () => setTip(null);

  // Popover ke andar Edit (admin) — data hamesha fresh `mechanicsData` se.
  const openEditFromTip = () => {
    if (!tip) return;
    // Double safety: future date ke liye edit kabhi na khule (UI me locked hai).
    if (tip.day.isFuture || tip.dateStr > todayIST()) return;
    if (!requireAdmin(userRole, "manage")) return;
    const md = mechanicsData.find((m) => m.mechanic.id === tip.mechanicId);
    if (!md) return;
    const day = md.days.find((d) => `${month}-${pad2(d.day)}` === tip.dateStr);
    setSelected({
      mechanicId: md.mechanic.id,
      mechanicName: md.mechanic.name,
      mechanicImage: md.mechanic.image ?? null,
      date: tip.dateStr,
      timeIn: day?.timeIn,
      timeOut: day?.timeOut,
    });
    setTip(null);
    setModalOpen(true);
  };

  // P3: ek click me saare purane pending din close — time_out = duty_end,
  // worked_min = engine output, OT 0 (auto-close par OT band). Ek-ek karke
  // batch (supabase-js me bulk-in-row-update nahi), log bhi ek hi.
  const closePendingDays = async () => {
    if (!requireAdmin(userRole, "manage")) return;
    if (!pendingClose.length || closing) return;
    const ok = window.confirm(
      `${pendingClose.length} pending day(s) close karein?\n` +
        `Har staff ka time_out duty_end set hoga (auto-checkout, OT 0).`
    );
    if (!ok) return;
    setClosing(true);
    const nowInfo = nowIST();
    let done = 0;
    for (const p of pendingClose) {
      const c = computeDay(
        { curr_date: p.dateStr, status: 1, time_in: p.timeIn, time_out: null },
        p.duty,
        nowInfo
      );
      // Safety: sirf wahi din jo engine ki auto-close rule me aata hai.
      if (!c.effOut || !c.isAutoClosed) continue;
      const { error } = await supabase
        .from("attendance_list")
        .update({
          time_out: c.effOut,
          worked_min: c.workedMin,
          ot_min: c.otMin, // auto = 0
          duty_min: c.dutyMin,
          is_auto_closed: true,
        })
        .eq("id", p.id);
      if (!error) done++;
    }
    setClosing(false);
    if (done > 0) {
      await logActivity(
        "Closed Pending Attendance Days",
        "Attendance",
        undefined,
        `${done} day(s) auto-closed (time_out = duty_end)`
      );
      toast.success(`${done} pending day(s) closed (auto-checkout).`);
      void refetch();
    } else {
      toast.error("Koi day close nahi hua.");
    }
  };

  const updateAttendanceInUI = (mechId: number, dateStr: string, newStatus: 0 | 1 | 2 | 3) => {
    setMechanicsData((prev) =>
      prev.map((md) => {
        if (md.mechanic.id !== mechId) return md;
        const updatedDays = md.days.map((day) => {
          const dayDateStr = `${month}-${day.day.toString().padStart(2, "0")}`;
          if (dayDateStr !== dateStr) return day;
          return { ...day, status: newStatus };
        });
        let fullDays = 0,
          halfDays = 0,
          absentDays = 0;
        updatedDays.forEach((d) => {
          if (d.status === 1) fullDays++;
          else if (d.status === 3) halfDays++;
          else if (d.status === 2) absentDays++;
        });
        return { ...md, days: updatedDays, fullDays, halfDays, absentDays };
      })
    );
  };

  // Overall monthly stats
  const overallStats = useMemo(() => {
    const totalStaff = mechanicsData.length;
    const totalFullDays = mechanicsData.reduce((s, m) => s + m.fullDays, 0);
    const totalHalfDays = mechanicsData.reduce((s, m) => s + m.halfDays, 0);
    const totalAbsent = mechanicsData.reduce((s, m) => s + m.absentDays, 0);
    const totalEffective = mechanicsData.reduce((s, m) => s + m.fullDays + m.halfDays * 0.5, 0);
    const totalMinutes = mechanicsData.reduce((s, m) => s + m.monthMins, 0);
    const daysInMonth =
      mechanicsData.length > 0 ? mechanicsData[0].days.filter((d) => d.status !== 0).length : 0;
    const overallRate =
      totalStaff > 0 && daysInMonth > 0
        ? ((totalFullDays + totalHalfDays * 0.5) / (totalStaff * daysInMonth)) * 100
        : 0;
    return {
      totalStaff,
      totalFullDays,
      totalHalfDays,
      totalAbsent,
      totalEffective,
      totalMinutes,
      overallRate,
    };
  }, [mechanicsData]);

  // Many staff → overview me naam se search (8 se kam par input hide).
  const filteredStaff = useMemo(() => {
    const q = staffQuery.trim().toLowerCase();
    return q
      ? mechanicsData.filter((m) => m.mechanic.name.toLowerCase().includes(q))
      : mechanicsData;
  }, [mechanicsData, staffQuery]);

  if (loading)
    return (
      <div className="bg-panel border border-app rounded-2xl p-12 flex flex-col items-center justify-center gap-3">
        <Loader2 size={28} className="animate-spin text-blue-500" />
        <p className="text-muted text-xs font-bold">Loading monthly report...</p>
      </div>
    );

  if (mechanicsData.length === 0)
    return (
      <div className="bg-panel border border-dashed border-app rounded-2xl p-12 text-center">
        <Users size={24} className="text-muted-2 mx-auto mb-2" />
        <p className="text-muted font-bold text-sm">
          {userRole === "staff"
            ? "No mechanic profile linked to your account. Contact admin."
            : "No active mechanics found."}
        </p>
      </div>
    );

  const firstDay = parseISTDate(month + "-01").getDay(); // 0 = Sunday
  const monthName = parseISTDate(month + "-01").toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
  const todayStr = todayIST();
  const DOW_LABELS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
  // PC calendar ka active staff — selection na ho to pehla staff.
  const activeReport =
    mechanicsData.find((m) => m.mechanic.id === selectedMechanicId) ?? mechanicsData[0];

  return (
    <div className="space-y-3.5">
      {/* ── Month Navigator + KPI Summary ── */}
      <div className="bg-panel border border-app rounded-2xl p-3 sm:p-3.5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        {/* Month Switcher */}
        <div className="flex items-center gap-1 bg-app p-1 rounded-xl border border-app">
          <button
            onClick={() => changeMonth(-1)}
            className="w-7 h-7 flex items-center justify-center rounded-lg text-muted hover:text-white hover:bg-white/5 transition-all"
            title="Previous Month"
          >
            <ChevronLeft size={15} />
          </button>
          <div className="relative flex items-center gap-1.5 px-2 py-0.5">
            <Calendar size={13} className="text-blue-400 flex-shrink-0" />
            <span className="text-xs font-bold text-white min-w-[120px] text-center">
              {monthName}
            </span>
            <input
              type="month"
              value={month}
              onChange={(e) => {
                setMonth(e.target.value);
                router.push(reportUrl(reportLayout, e.target.value));
              }}
              className="w-full h-full opacity-0 absolute inset-0 cursor-pointer [color-scheme:dark]"
              title="Pick Month"
            />
          </div>
          <button
            onClick={() => changeMonth(1)}
            className="w-7 h-7 flex items-center justify-center rounded-lg text-muted hover:text-white hover:bg-white/5 transition-all"
            title="Next Month"
          >
            <ChevronRight size={15} />
          </button>
          {!isCurrentMonth && (
            <button
              onClick={() => {
                const cur = currentMonthIST();
                setMonth(cur);
                router.push(reportUrl(reportLayout, cur));
              }}
              className="ml-1 px-2 py-0.5 rounded-lg bg-blue-500/10 border border-blue-500/20 text-blue-400 text-[10px] font-bold hover:bg-blue-500 hover:text-white transition-all"
            >
              This Month
            </button>
          )}
        </div>

        {/* P3: auto-checkout — purane pending din ek click me band (admin only) */}
        {(userRole === "admin" || userRole === "developer") && pendingClose.length > 0 && (
          <button
            onClick={closePendingDays}
            disabled={closing}
            className="self-start flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-400 text-[10px] font-black uppercase tracking-wider hover:bg-amber-500 hover:text-black transition-all disabled:opacity-50 disabled:pointer-events-none"
            title="In purane dinon ka time_out duty_end set hoga (auto-checkout, OT 0)"
          >
            <Clock size={12} />
            {closing ? "Closing..." : `Close ${pendingClose.length} pending`}
          </button>
        )}

        {/* P3: duty month ke beech me badli → hours har din us din ki duty se */}
        {dutyChanges > 0 && (
          <div
            className="self-start flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-500/10 border border-indigo-500/20 text-indigo-300 text-[10px] font-black uppercase tracking-wider"
            title="Kuch staff ki duty is mahine ke beech me badli — har din us din ki applicable duty se hours/OT nikale gaye."
          >
            <Clock size={12} />
            Duty changed ×{dutyChanges}
          </div>
        )}

        {/* Compact KPI Pills */}
        <div className="flex items-center gap-2 flex-wrap">
          {/* PC view toggle — admin/staff dono ke liye; mobile par cards hi hain */}
          <div className="hidden md:flex items-center gap-1 bg-app p-1 rounded-xl border border-app">
            <button
              type="button"
              data-testid="layout-overview"
              aria-pressed={reportLayout === "overview"}
              onClick={() => switchLayout("overview")}
              title="All Staff — sabhi staff ke month cards ek saath (no horizontal scroll)"
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold transition-all ${
                reportLayout === "overview"
                  ? "bg-blue-600 text-white shadow-sm shadow-blue-600/30"
                  : "text-muted hover:text-app dark:hover:text-white"
              }`}
            >
              <Users size={11} /> All Staff
            </button>
            <button
              type="button"
              data-testid="layout-calendar"
              aria-pressed={reportLayout === "calendar"}
              onClick={() => switchLayout("calendar")}
              title="Calendar — ek staff ka detailed In/Out + worked hours"
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold transition-all ${
                reportLayout === "calendar"
                  ? "bg-blue-600 text-white shadow-sm shadow-blue-600/30"
                  : "text-muted hover:text-app dark:hover:text-white"
              }`}
            >
              <Calendar size={11} /> Calendar
            </button>
          </div>
          <div
            className="flex items-center gap-1.5 px-3 py-1.5 bg-app border border-app rounded-xl"
            title="Is mahine ki total working hours (aaj tak)"
          >
            <Clock size={12} className="text-blue-400" />
            <span className="text-[10px] font-bold text-blue-400 uppercase tracking-wider">
              Hours
            </span>
            <span className="text-xs font-black text-app dark:text-white">
              {fmtMins(overallStats.totalMinutes)}
            </span>
          </div>
          <div className="flex items-center gap-1.5 px-3 py-1.5 bg-app border border-app rounded-xl">
            <TrendingUp size={12} className="text-blue-400" />
            <span className="text-[10px] font-bold text-blue-400 uppercase tracking-wider">
              Rate
            </span>
            <span className="text-xs font-black text-app dark:text-white">
              {overallStats.overallRate.toFixed(0)}%
            </span>
          </div>
          <div className="flex items-center gap-1.5 px-3 py-1.5 bg-app border border-emerald-500/20 rounded-xl">
            <CheckCircle2 size={12} className="text-emerald-400" />
            <span className="text-[10px] font-bold text-emerald-400">
              {overallStats.totalFullDays}
            </span>
            <span className="text-[9px] text-muted font-bold uppercase">Full</span>
          </div>
          <div className="flex items-center gap-1.5 px-3 py-1.5 bg-app border border-amber-500/20 rounded-xl">
            <Clock size={12} className="text-amber-400" />
            <span className="text-[10px] font-bold text-amber-400">
              {overallStats.totalHalfDays}
            </span>
            <span className="text-[9px] text-muted font-bold uppercase">Half</span>
          </div>
          <div className="flex items-center gap-1.5 px-3 py-1.5 bg-app border border-red-500/20 rounded-xl">
            <X size={12} className="text-red-400" />
            <span className="text-[10px] font-bold text-red-400">{overallStats.totalAbsent}</span>
            <span className="text-[9px] text-muted font-bold uppercase">Absent</span>
          </div>
        </div>
      </div>

      {/* ── PC All Staff Overview (md+) — sabhi cards ek saath, no h-scroll ── */}
      {reportLayout === "overview" && (
        <div className="hidden md:block space-y-2.5" data-testid="staff-overview">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] font-bold text-muted">
              All Staff — {mechanicsData.length} staff · {monthName}
              <span className="ml-2 text-muted-2 font-medium">
                Date par click karein — detail tooltip khulega; future dates locked hain.
              </span>
            </p>
            {(mechanicsData.length > 8 || staffQuery) && (
              <div className="relative">
                <Search
                  size={12}
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-2 pointer-events-none"
                />
                <input
                  value={staffQuery}
                  onChange={(e) => setStaffQuery(e.target.value)}
                  placeholder="Search staff…"
                  className="w-44 bg-app border border-app rounded-xl pl-7 pr-2.5 py-1.5 text-[11px] font-bold text-app placeholder:text-[color:var(--muted-2)] focus:outline-none focus:border-blue-500/50"
                />
              </div>
            )}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {filteredStaff.map((md) => (
              <StaffMonthCard
                key={md.mechanic.id}
                md={md}
                month={month}
                monthName={monthName}
                firstDay={firstDay}
                DOW_LABELS={DOW_LABELS}
                tip={tip}
                onClickCell={clickTip}
                onOpenCalendar={() => openStaffCalendar(md.mechanic.id)}
              />
            ))}
          </div>
          {filteredStaff.length === 0 && (
            <div className="bg-panel border border-dashed border-app rounded-2xl p-8 text-center text-muted text-xs font-bold">
              &quot;{staffQuery}&quot; se koi staff nahi mila.
            </div>
          )}
        </div>
      )}

      {/* ── Desktop Calendar (md+) — In/Out + worked hours per date, no h-scroll ── */}
      {reportLayout === "calendar" && (
        <div className="hidden md:block" data-testid="pc-calendar">
          {activeReport && (
            <div className="bg-panel border border-app rounded-2xl shadow-sm overflow-hidden">
              {/* Staff selector — 8 tak chips, usse zyada par compact dropdown */}
              <div className="p-2.5 sm:p-3 border-b border-app">
                {mechanicsData.length > 8 ? (
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-bold text-muted uppercase tracking-wider">
                      Staff
                    </span>
                    <select
                      value={activeReport.mechanic.id}
                      onChange={(e) => switchLayout("calendar", Number(e.target.value))}
                      className="flex-1 max-w-sm bg-app border border-app rounded-xl px-2.5 py-1.5 text-[11px] font-bold text-app focus:outline-none focus:border-blue-500/50"
                    >
                      {mechanicsData.map((md) => (
                        <option key={md.mechanic.id} value={md.mechanic.id}>
                          {md.mechanic.name} — {fmtMins(md.monthMins)} · P{md.fullDays} H
                          {md.halfDays} A{md.absentDays}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {mechanicsData.map((md) => {
                      const active = md.mechanic.id === activeReport.mechanic.id;
                      return (
                        <button
                          key={md.mechanic.id}
                          type="button"
                          onClick={() => switchLayout("calendar", md.mechanic.id)}
                          title={`${md.mechanic.name} — ${fmtMins(md.monthMins)} total`}
                          className={`flex items-center gap-2 rounded-xl border px-2.5 py-1.5 transition-all ${
                            active
                              ? "bg-blue-500/10 border-blue-500/40 ring-1 ring-blue-500/30"
                              : "bg-app border-app hover:border-blue-500/30"
                          }`}
                        >
                          <MechAvatar
                            image={md.mechanic.image}
                            name={md.mechanic.name}
                            cls="w-6 h-6 text-[9px]"
                          />
                          <span className="text-left min-w-0">
                            <span
                              className={`block text-[11px] font-bold truncate max-w-[130px] ${
                                active ? "text-blue-400" : "text-app dark:text-white"
                              }`}
                            >
                              {md.mechanic.name}
                            </span>
                            <span className="block text-[9px] text-muted font-bold whitespace-nowrap">
                              {fmtMins(md.monthMins)} · P{md.fullDays} H{md.halfDays} A
                              {md.absentDays}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Selected staff header */}
              <div className="p-3 border-b border-app flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <MechAvatar
                    image={activeReport.mechanic.image}
                    name={activeReport.mechanic.name}
                    cls="w-9 h-9 text-xs"
                  />
                  <div className="min-w-0">
                    <p className="text-app dark:text-white font-black text-sm truncate">
                      {activeReport.mechanic.name}
                    </p>
                    <p className="text-[10px] text-muted font-medium truncate">
                      {monthName} ·{" "}
                      <span className="font-bold text-indigo-300">
                        Duty {activeReport.dutyLabel}
                      </span>
                      <span
                        className="ml-2 font-bold text-blue-300"
                        title={`Mahine ki total working hours (aaj tak) — ${activeReport.monthMins} min`}
                      >
                        Total {fmtMins(activeReport.monthMins)}
                      </span>
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[10px] font-black text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 rounded-md">
                    P: {activeReport.fullDays}
                  </span>
                  <span className="text-[10px] font-black text-amber-400 bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 rounded-md">
                    H: {activeReport.halfDays}
                  </span>
                  <span className="text-[10px] font-black text-red-400 bg-red-500/10 border border-red-500/20 px-2 py-0.5 rounded-md">
                    A: {activeReport.absentDays}
                  </span>
                  <span className="text-[10px] font-black text-blue-400 bg-blue-500/10 border border-blue-500/20 px-2 py-0.5 rounded-md">
                    Eff: {(activeReport.fullDays + activeReport.halfDays * 0.5).toFixed(1)}
                  </span>
                </div>
              </div>

              {/* Calendar grid */}
              <div className="p-2 sm:p-3">
                <div className="grid grid-cols-7 gap-1 sm:gap-1.5 mb-1">
                  {DOW_LABELS.map((d, i) => (
                    <div
                      key={d}
                      className={`text-[9px] sm:text-[10px] font-black text-center py-0.5 ${
                        i === 0 ? "text-red-500" : "text-muted-2"
                      }`}
                    >
                      {d}
                    </div>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
                  {Array.from({ length: firstDay }).map((_, i) => (
                    <div key={`pc-empty-${i}`} className="min-h-[74px] xl:min-h-[86px]" />
                  ))}
                  {activeReport.days.map((day) => {
                    const dateStr = `${month}-${pad2(day.day)}`;
                    const isActive =
                      tip?.mechanicId === activeReport.mechanic.id && tip.dateStr === dateStr;
                    const isToday = dateStr === todayStr;
                    const locked = day.isFuture;
                    const chipCls =
                      day.status === 1
                        ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-400"
                        : day.status === 3
                          ? "bg-amber-500/15 border-amber-500/30 text-amber-400"
                          : day.status === 2
                            ? "bg-red-500/15 border-red-500/30 text-red-400"
                            : "bg-app border-app text-muted-2";
                    return (
                      <div
                        key={day.day}
                        role={locked ? undefined : "button"}
                        tabIndex={locked ? undefined : 0}
                        aria-label={cellAria(day)}
                        aria-pressed={locked ? undefined : isActive}
                        data-att-cell={locked ? undefined : ""}
                        onClick={
                          locked
                            ? undefined
                            : (e) =>
                                clickTip(e.currentTarget, activeReport.mechanic.id, dateStr, day)
                        }
                        onKeyDown={
                          locked
                            ? undefined
                            : (e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  clickTip(e.currentTarget, activeReport.mechanic.id, dateStr, day);
                                }
                              }
                        }
                        className={`min-h-[74px] xl:min-h-[86px] min-w-0 rounded-lg border p-1.5 flex flex-col text-left transition-all select-none ${
                          locked ? "cursor-default" : "cursor-pointer"
                        } ${calendarCellCls(day.status, day.isSunday)} ${
                          isActive
                            ? "ring-2 ring-blue-400"
                            : locked
                              ? ""
                              : "hover:border-blue-500/50"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span
                            className={`inline-flex items-center justify-center text-[11px] font-black w-5 h-5 rounded-full ${
                              isToday
                                ? "bg-blue-600 text-white"
                                : day.isSunday
                                  ? "text-red-400"
                                  : "text-app dark:text-white"
                            }`}
                          >
                            {day.day}
                          </span>
                          {day.status !== 0 && (
                            <span
                              className={`text-[8px] font-black px-1 py-[1px] rounded border leading-none ${chipCls}`}
                            >
                              {STATUS_LETTER[day.status]}
                            </span>
                          )}
                        </div>
                        <div className="mt-auto pt-1 space-y-[2px] text-[9px] sm:text-[10px] leading-tight min-w-0">
                          {day.status === 0 ? (
                            <span className="text-muted-2">—</span>
                          ) : day.timeIn ? (
                            <>
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="text-muted-2 font-bold">In</span>
                                <span
                                  className="font-bold text-emerald-400 whitespace-nowrap"
                                  title={fmtTimeIST(day.timeIn)}
                                >
                                  {fmtTimeIST(day.timeIn)}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="text-muted-2 font-bold">Out</span>
                                <span
                                  className="font-bold text-red-400 whitespace-nowrap"
                                  title={
                                    day.timeOut
                                      ? `${fmtTimeIST(day.timeOut)}${day.outAuto ? " (auto checkout)" : ""}`
                                      : "Checkout pending"
                                  }
                                >
                                  {day.timeOut ? fmtTimeIST(day.timeOut) : "—"}
                                  {day.outAuto && day.timeOut ? "*" : ""}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 min-w-0 border-t border-app/70 pt-[2px]">
                                <span className="text-muted-2 font-bold">Work</span>
                                <span className="font-black text-blue-400 whitespace-nowrap">
                                  {day.hours}
                                </span>
                              </div>
                            </>
                          ) : (
                            <span
                              className={`font-black ${
                                day.status === 2 ? "text-red-400" : "text-amber-400"
                              }`}
                            >
                              {STATUS_WORD[day.status]}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <p className="mt-2 text-[9px] text-muted-2">
                  * auto checkout (duty end). Date par click = detail + admin edit; future dates
                  locked.
                </p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Mobile Calendar Cards (< md) ── */}
      <div className="md:hidden grid grid-cols-1 gap-3">
        {mechanicsData.map((md) => (
          <StaffMonthCard
            key={md.mechanic.id}
            md={md}
            month={month}
            monthName={monthName}
            firstDay={firstDay}
            DOW_LABELS={DOW_LABELS}
            tip={tip}
            onClickCell={clickTip}
          />
        ))}
      </div>

      {/* Detail tooltip — click/tap se, portal → body */}
      {tip && (
        <DayTip
          tip={tip}
          dutyLabel={mechanicsData.find((m) => m.mechanic.id === tip.mechanicId)?.dutyLabel}
          isAdmin={userRole === "admin"}
          onEdit={openEditFromTip}
          onClose={closeTip}
        />
      )}

      {/* Admin edit modal */}
      {modalOpen && selected && userRole === "admin" && (
        <AttendanceModal
          mechanicId={selected.mechanicId}
          mechanicName={selected.mechanicName}
          mechanicImage={selected.mechanicImage}
          date={selected.date}
          initialTimeIn={selected.timeIn}
          initialTimeOut={selected.timeOut}
          onClose={() => {
            setModalOpen(false);
            setSelected(null);
          }}
          onUpdate={(newStatus) => {
            updateAttendanceInUI(selected.mechanicId, selected.date, newStatus);
            setModalOpen(false);
            setSelected(null);
            setTip(null);
            setTimeout(() => void refetch(), 100);
          }}
        />
      )}
    </div>
  );
}
