"use client";
import React, { useState, useEffect, useMemo, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSystemInfo } from "@/lib/queries/system-info";
import {
  clientDetailKey,
  clientDetailOptions,
  type Client,
  type Job,
  type Payment,
} from "@/lib/queries/client-detail";
import { useClientDetailSeed } from "../ClientActionSeed";
import { supabase } from "@/lib/supabase";
import Link from "next/link";
import ZoomableImage from "@/components/ZoomableImage";
import { safeImageSrc } from "@/lib/image-utils";
import WaitingPartsBadge from "@/components/WaitingPartsBadge";
import { fetchOpenPartCounts } from "@/lib/requiredParts";
import { safeBack } from "@/lib/utils";
import { useRouter, useParams } from "next/navigation";
import {
  ArrowLeft,
  Edit3,
  Phone,
  MapPin,
  Loader2,
  User,
  Calendar,
  CreditCard,
  Plus,
  Filter,
  ShoppingCart,
  Wrench,
  Receipt,
  Banknote,
  TrendingUp,
  TrendingDown,
  AlertTriangle,
  CheckCircle2,
  X,
  Printer,
  MessageCircle,
  ExternalLink,
  Trash2,
  PencilLine,
  IndianRupee,
  RefreshCw,
  Search,
  MessageSquare,
  Mail,
  CheckSquare,
  Square,
  FileText,
  Camera,
  Loader,
  UserRound,
  ImageIcon,
  Star,
} from "lucide-react";

import {
  todayIST,
  formatIST,
  parseISTDate,
  toISTString,
  toLocalStr,
  dtLocalToIST,
} from "@/lib/dateUtils";
import { logActivities } from "@/lib/activity";
import { PAYMENT_MODES, PAYMENT_TYPES } from "@/lib/payment-enums";
import { firmVars } from "@/lib/whatsapp";
import { compressImage } from "@/lib/imageCompression";
import { openCamera } from "@/lib/nativeCamera";
import { useImageUpload } from "@/lib/useImageUpload";
import { JOB_STATUS } from "@/lib/status-colors";
import { telLink, smsLink, waChatLink } from "@/lib/clientContacts";
import JobSpotPicker from "@/components/JobSpotPicker";
import PageLoader from "@/components/PageLoader";
import { WaPreviewModalLazy as WaPreviewModal } from "@/components/WaPreviewModalLazy";
import { toast } from "@/lib/toast";
import AllocationChips from "@/app/components/AllocationChips";
import PaymentStateBadge from "@/app/components/PaymentStateBadge";
import PaymentAllocationPicker from "@/app/components/PaymentAllocationPicker";
import { isPaymentAllocationUiEnabled } from "@/lib/payment-allocation-flag";
import { validatePaymentAllocations, type PaymentAllocationDraft } from "@/lib/payment-allocation";
import { reconcilePaymentAllocations } from "@/lib/payment-allocation-client";

// ─────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────
const fmt = (n: number) =>
  new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);

/**
 * BUG FIX 1: Original used new Date(d) which parses "2026-03-01" as UTC midnight.
 * In IST (UTC+5:30) that renders as Feb 28, 11:30 PM → wrong date shown.
 * Fix: detect date-only strings and parse them with parseISTDate().
 */
const fmtDate = (d: string) => {
  if (!d) return "N/A";
  // date-only: "YYYY-MM-DD" — parse as local to avoid UTC shift
  const date = d.length === 10 ? parseISTDate(d) : new Date(d);
  return formatIST(date, { day: "2-digit", month: "short", year: "numeric" });
};

const fmtDateTime = (d: string) => {
  if (!d) return "";
  const date = d.length === 10 ? parseISTDate(d) : new Date(d);
  return formatIST(date, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const getStatusDate = (job: Job) => {
  if (job.status === 5 && job.date_completed) return job.date_completed;
  if (job.date_updated) return job.date_updated;
  return job.date_created;
};

const STATUS_MAP: Record<number, { label: string; cls: string }> = Object.fromEntries(
  Object.entries(JOB_STATUS).map(([k, v]) => [Number(k), { label: v.label, cls: v.cls }])
);

type ClientTabKey = "repairs" | "direct" | "payments" | "loan_payments" | "bills";

/** Allocation draft compare — order-insensitive, paisa-level. */
const allocationSignature = (rows: ReadonlyArray<PaymentAllocationDraft>) =>
  JSON.stringify(
    rows
      .map((a) => [a.sourceType, a.sourceId, Math.round(a.amount * 100)] as const)
      .sort((a, b) => `${a[0]}:${a[1]}`.localeCompare(`${b[0]}:${b[1]}`))
  );

/** New-payment form jaisa hi job label — edit modal me bhi same options. */
const jobOptionLabel = (job: Job, remaining?: number) =>
  `${job.job_id || `#${job.id}`}${job.code ? ` [${job.code}]` : ""} — ${job.item} — ₹${fmt(
    job.amount || 0
  )} · ${JOB_STATUS[job.status]?.label ?? "Unknown"}${
    remaining !== undefined ? ` · Remaining ₹${fmt(remaining)}` : ""
  }`;

// Status badge — jobs page jaisa hi look
const getStatusBadge = (s: number) => {
  const st = JOB_STATUS[s] ?? JOB_STATUS[0];
  return `inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${st.cls}`;
};

// ─────────────────────────────────────────────────────────────
// STAT CARD
// ─────────────────────────────────────────────────────────────
function StatCard({
  label,
  value,
  sub,
  color,
  icon,
}: {
  label: string;
  value: string;
  sub?: string;
  color: "blue" | "emerald" | "red" | "amber" | "violet" | "cyan";
  icon: React.ReactNode;
}) {
  const colorMap = {
    blue: {
      bg: "bg-blue-500/10",
      border: "border-blue-500/20",
      icon: "bg-blue-500/15 border-blue-500/25 text-blue-400",
    },
    emerald: {
      bg: "bg-emerald-500/10",
      border: "border-emerald-500/20",
      icon: "bg-emerald-500/15 border-emerald-500/25 text-emerald-400",
    },
    red: {
      bg: "bg-red-500/10",
      border: "border-red-500/20",
      icon: "bg-red-500/15 border-red-500/25 text-red-400",
    },
    amber: {
      bg: "bg-amber-500/10",
      border: "border-amber-500/20",
      icon: "bg-amber-500/15 border-amber-500/25 text-amber-400",
    },
    violet: {
      bg: "bg-violet-500/10",
      border: "border-violet-500/20",
      icon: "bg-violet-500/15 border-violet-500/25 text-violet-400",
    },
    cyan: {
      bg: "bg-cyan-500/10",
      border: "border-cyan-500/20",
      icon: "bg-cyan-500/15 border-cyan-500/25 text-cyan-400",
    },
  };
  const c = colorMap[color];
  // Mobile-first: icon chhota chip label ke sath upar, amount neeche FULL width — koi truncate nahi
  return (
    <div className={`${c.bg} border ${c.border} rounded-xl p-3 md:p-4 flex flex-col`}>
      <div className="flex items-center gap-2">
        <div
          className={`${c.icon} border rounded-lg w-7 h-7 md:w-8 md:h-8 flex-shrink-0 flex items-center justify-center`}
        >
          {icon}
        </div>
        <p className="text-muted text-[9px] md:text-[10px] font-bold uppercase tracking-wider leading-tight">
          {label}
        </p>
      </div>
      <p className="text-white text-lg md:text-xl font-black mt-2 tabular-nums">{value}</p>
      {sub && <p className="text-muted text-[9px] md:text-[10px] mt-1 leading-snug">{sub}</p>}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// CLIENT AVATAR — photo upload hui ho to photo, warna initials
// ─────────────────────────────────────────────────────────────
function ClientAvatar({ name, imagePath }: { name: string; imagePath?: string }) {
  const src = safeImageSrc(imagePath);
  if (src) {
    return (
      <ZoomableImage
        src={src}
        alt={name}
        width={144}
        height={144}
        className="w-28 h-28 md:w-36 md:h-36 rounded-2xl object-cover flex-shrink-0 shadow-lg border border-white/10"
        onError={(e) => {
          (e.currentTarget as HTMLImageElement).style.display = "none";
        }}
      />
    );
  }
  return <InitialsAvatar name={name} />;
}

function InitialsAvatar({ name }: { name: string }) {
  const initials = name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");

  // Deterministic color from name hash
  const colors = [
    ["from-blue-600 to-blue-800", "text-blue-100"],
    ["from-violet-600 to-violet-800", "text-violet-100"],
    ["from-emerald-600 to-emerald-800", "text-emerald-100"],
    ["from-amber-500 to-amber-700", "text-amber-100"],
    ["from-cyan-600 to-cyan-800", "text-cyan-100"],
    ["from-rose-600 to-rose-800", "text-rose-100"],
  ];
  const idx = name.split("").reduce((s, c) => s + c.charCodeAt(0), 0) % colors.length;
  const [grad, txt] = colors[idx];

  return (
    <div
      className={`w-28 h-28 md:w-36 md:h-36 rounded-2xl bg-gradient-to-br ${grad} flex items-center justify-center flex-shrink-0 shadow-lg border border-white/10`}
    >
      <span className={`${txt} text-3xl font-black tracking-tight`}>{initials}</span>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// MAIN COMPONENT
// ─────────────────────────────────────────────────────────────
export default function ViewClientProfile() {
  const router = useRouter();
  const params = useParams();
  const clientId = parseInt(params.id as string);
  // STEP C kill-switch: OFF par naya tab/chips/badge/reconcile sab hidden.
  const allocationUiEnabled = isPaymentAllocationUiEnabled();
  // Server seed (RSC layout) se pehla render hi final data — loader flash nahi.
  const validId = Number.isFinite(clientId) && clientId > 0;
  const clientSeed = useClientDetailSeed();
  const seedSnap =
    clientSeed && validId && clientSeed.client.id === clientId ? clientSeed : undefined;

  const [client, setClient] = useState<Client | null>(seedSnap?.client ?? null);
  const [dueModal, setDueModal] = useState(false);
  const [fabOpen, setFabOpen] = useState(false);
  const fabRef = useRef<HTMLDivElement>(null);

  // FAB menu bahar click / Escape par auto-close
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (fabRef.current && !fabRef.current.contains(e.target as Node)) setFabOpen(false);
    };
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFabOpen(false);
    };
    if (fabOpen) {
      document.addEventListener("mousedown", h);
      document.addEventListener("keydown", k);
    }
    return () => {
      document.removeEventListener("mousedown", h);
      document.removeEventListener("keydown", k);
    };
  }, [fabOpen]);
  const [dueForm, setDueForm] = useState({ due_date: "", due_remarks: "" });
  const [savingDue, setSavingDue] = useState(false);
  const [jobs, setJobs] = useState<Job[]>(seedSnap?.jobs ?? []);
  const [openPartCounts, setOpenPartCounts] = useState<Map<number, number>>(new Map());
  const [payments, setPayments] = useState<Payment[]>(seedSnap?.payments ?? []);
  const [activeTab, setActiveTab] = useState<ClientTabKey>("repairs");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [hideDelivered, setHideDelivered] = useState(false);
  const [jobSearch, setJobSearch] = useState("");
  const [editingPayment, setEditingPayment] = useState<Payment | null>(null);
  const [editForm, setEditForm] = useState({
    amount: "",
    payment_date: "",
    discount: "",
    payment_mode: "",
    remarks: "",
    payment_type: "",
    bill_no: "",
  });
  // ── STEP C: edit modal me bhi reference + allocation (admin/developer) ──
  const [editRefType, setEditRefType] = useState<"none" | "job" | "sale">("none");
  const [editJobId, setEditJobId] = useState("");
  const [editSaleCode, setEditSaleCode] = useState("");
  const [editAllocations, setEditAllocations] = useState<PaymentAllocationDraft[]>([]);
  const [editOriginalSignature, setEditOriginalSignature] = useState("");
  const [editReason, setEditReason] = useState("Client view reference update");
  const [editSaving, setEditSaving] = useState(false);

  // ── STEP C: allocation read/reconcile (admin+developer only) ──
  // Seed context stale nahi hoti — client refetch par bhi chips survive karte hain.
  const [reconcilePayment, setReconcilePayment] = useState<Payment | null>(null);
  const [reconcileOverrides, setReconcileOverrides] = useState<Record<number, Payment>>({});
  const [reconcileAllocations, setReconcileAllocations] = useState<PaymentAllocationDraft[]>([]);
  const [reconcileReason, setReconcileReason] = useState("");
  const [reconcileSaving, setReconcileSaving] = useState(false);

  // ── BULK STATUS UPDATE (PHP parity: jobs page bulk modal) ──
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [bulkActionLoading, setBulkActionLoading] = useState(false);
  const [bulkDeliverDate, setBulkDeliverDate] = useState("");
  const [bulkStatus, setBulkStatus] = useState("");
  const [waModal, setWaModal] = useState(false);
  const [waText, setWaText] = useState("");
  const [waEdited, setWaEdited] = useState(false);
  const [waGroups, setWaGroups] = useState<Array<{ phone: string; fullname: string; rows: Job[] }>>(
    []
  );
  // Bulk Move (jobs page jaisa) — selected jobs ka spot badlo
  const [bulkMoveOpen, setBulkMoveOpen] = useState(false);
  const [bulkMoveId, setBulkMoveId] = useState<number | null>(null);
  const [bulkMoveName, setBulkMoveName] = useState("");

  // Per-job spot edit (spot column) — single job ka spot badlo
  const [spotEditJob, setSpotEditJob] = useState<Job | null>(null);
  const [spotPickId, setSpotPickId] = useState<number | null>(null);
  const [spotPickName, setSpotPickName] = useState("");
  const [savingSpot, setSavingSpot] = useState(false);

  // Selected jobs ka current status distribution (bulk bar me dikhata hai — jobs page jaisa)
  const selectedStatusCounts = useMemo(() => {
    const counts: Record<number, number> = {};
    jobs.forEach((j) => {
      if (selectedIds.has(j.id)) counts[j.status] = (counts[j.status] || 0) + 1;
    });
    return counts;
  }, [jobs, selectedIds]);

  // ── CLIENT PHOTO ─────────────────────────────────────────────
  const [photoSaving, setPhotoSaving] = useState(false);
  const [photoErr, setPhotoErr] = useState("");
  const [photoPopup, setPhotoPopup] = useState(false);
  const photoRef = React.useRef<HTMLInputElement>(null);
  const photoCamRef = React.useRef<HTMLInputElement>(null);
  const { openCropper, cropperEl } = useImageUpload();

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    // Client card photo square dikhti hai — crop editor pehle.
    const picked = await openCropper(file, { aspect: 1, title: "Client Photo — Crop" });
    if (!picked) return;
    setPhotoSaving(true);
    setPhotoErr("");
    try {
      const compressed = await compressImage(picked);
      if (compressed.bytes > 100 * 1024) {
        setPhotoErr("Image abhi bhi 100KB se bada hai — kam resolution ki photo try karein");
        setPhotoSaving(false);
        return;
      }
      const fd = new FormData();
      fd.append("file", compressed.file);
      fd.append("clientId", String(clientId));
      const res = await fetch("/api/client-photo", { method: "POST", body: fd });
      const json = await res.json();
      if (json.status !== "success") throw new Error(json.msg || "Upload failed");
      setClient((prev) => (prev ? { ...prev, image_path: json.url } : prev));
      invalidateDetail();
      setPhotoSaving(false);
    } catch (err: unknown) {
      setPhotoErr(err instanceof Error ? err.message : "Upload failed");
      setPhotoSaving(false);
    }
  };

  const handlePhotoDelete = async () => {
    if (!confirm("Kya aap client ki photo delete karna chahte hain?")) return;
    setPhotoSaving(true);
    setPhotoErr("");
    try {
      const fd = new FormData();
      fd.append("clientId", String(clientId));
      fd.append("delete", "1");
      const res = await fetch("/api/client-photo", { method: "POST", body: fd });
      const json = await res.json();
      if (json.status !== "success") throw new Error(json.msg || "Delete failed");
      setClient((prev) => (prev ? { ...prev, image_path: undefined } : prev));
      invalidateDetail();
      setPhotoSaving(false);
    } catch (err: unknown) {
      setPhotoErr(err instanceof Error ? err.message : "Delete failed");
      setPhotoSaving(false);
    }
  };

  const [repairBilled, setRepairBilled] = useState(0);
  const [repairDone, setRepairDone] = useState(0);
  const [directBilled, setDirectBilled] = useState(0);
  const [servicePaid, setServicePaid] = useState(0);
  // ── DATA (React Query) ────────────────────────────────────────────────
  // 8 queries ek hi round-trip me; 30s ke andar back/forward navigation par
  // cache-hit (pehle har mount par poora fan-out chalta tha). Server seed
  // available ho to mount par duplicate fetch nahi hota.
  const {
    data: snap,
    isPending,
    error: queryError,
  } = useQuery({
    ...clientDetailOptions(clientId),
    enabled: validId,
    initialData: seedSnap,
  });
  const queryClient = useQueryClient();
  const sysInfo = useSystemInfo();

  // Client photo / job status+spot / payment edit-delete yahan STATE me
  // mutate hote hain — isliye woh useState me hydrate hote hain. Baaki sab
  // seedha snapshot se derive (alag setState nahi).
  const contacts = snap?.contacts ?? [];
  const reminders = snap?.reminders ?? [];
  // Effect ke deps me hai — har render par nayi [] array mat banao.
  const directSales = useMemo(() => snap?.directSales ?? [], [snap]);
  // STEP C: seed (server) first — browser refetch me fields na ho to bhi UI same rahe.
  const allocationBills = allocationUiEnabled
    ? (seedSnap?.allocationBills ?? snap?.allocationBills ?? [])
    : [];
  const canEditAllocations = allocationUiEnabled
    ? (seedSnap?.canEditAllocations ?? snap?.canEditAllocations ?? false)
    : false;
  const allocationReads = useMemo(() => {
    const map = new Map<number, Payment>();
    for (const p of seedSnap?.payments ?? []) {
      if (p.allocations || p.allocationUnallocated != null) map.set(p.id, p);
    }
    for (const p of snap?.payments ?? []) {
      if (p.allocations || p.allocationUnallocated != null) map.set(p.id, p);
    }
    return map;
  }, [seedSnap, snap]);

  /**
   * Edit modal ke liye reference → bill draft. New-payment form jaisi hi
   * capping (remaining > 0 warna billed) — loan payments kabhi nahi aate.
   */
  const buildEditDraft = (
    type: "none" | "job" | "sale",
    jobId: string,
    saleCode: string,
    net: number
  ): PaymentAllocationDraft[] => {
    const bill =
      type === "job"
        ? (() => {
            const job = jobs.find((j) => String(j.id) === jobId);
            return job
              ? allocationBills.find((b) => b.sourceType === "job" && b.sourceId === job.id)
              : undefined;
          })()
        : type === "sale"
          ? allocationBills.find((b) => b.sourceType === "sale" && b.sourceCode === saleCode)
          : undefined;
    if (!bill) return [];
    const cap = bill.remaining > 0 ? bill.remaining : bill.billed;
    const value = Math.min(Math.max(0, net), cap > 0 ? cap : net);
    return value > 0
      ? [
          {
            sourceType: bill.sourceType,
            sourceId: bill.sourceId,
            amount: value,
            sourceCode: bill.sourceCode,
            label: bill.label,
          },
        ]
      : [];
  };

  const remainingForJob = (jobId: number) =>
    allocationBills.find((b) => b.sourceType === "job" && b.sourceId === jobId)?.remaining;

  const editAllocationsAllowed = (p: Payment | null) =>
    allocationUiEnabled && canEditAllocations && p != null && p.loan_id == null;

  const loans = snap?.loans ?? [];
  const loanGiven = snap?.loanGiven ?? 0;
  const loanRepaid = snap?.loanRepaid ?? 0;
  const monthlyEMI = snap?.monthlyEMI ?? 0;
  const loading = isPending && validId;
  const error = !validId
    ? "Client not found"
    : queryError instanceof Error
      ? queryError.message
      : queryError
        ? "Failed to load"
        : null;

  // Local edit ke baad cache bhi fresh kar do — warna 30s ke andar wapas
  // aane par purana data cache se hydrate ho jayega.
  const invalidateDetail = () => {
    void queryClient.invalidateQueries({ queryKey: clientDetailKey(clientId) });
  };

  useEffect(() => {
    if (!snap) return;
    setClient(snap.client);
    setJobs(snap.jobs);
    setPayments(
      snap.payments.map((p) => {
        // Client refetch allocation seed nahi deta — purana seed breakdown preserve karo.
        const seeded = seedSnap?.payments.find((sp) => sp.id === p.id);
        if (p.allocations || p.allocationUnallocated != null || !seeded || p.loan_id != null) {
          return p;
        }
        return {
          ...p,
          allocations: seeded.allocations,
          allocationUnallocated: seeded.allocationUnallocated,
        };
      })
    );
  }, [snap, seedSnap]);

  const openingBal = client?.opening_balance ?? 0;
  const totalBilled = repairBilled + directBilled;
  const finalBalance = openingBal + totalBilled - servicePaid;
  const loanBalance = loanGiven - loanRepaid;
  const netBalance = openingBal + totalBilled + loanGiven - servicePaid - loanRepaid;

  // ── FETCH ──────────────────────────────────────────────────

  // Recalculate service financials
  useEffect(() => {
    // PHP view_client.php: WHERE status = 5 (Delivered only)
    // Only Delivered jobs are billed — matches list page calculation
    setRepairBilled(jobs.filter((j) => j.status === 5).reduce((s, j) => s + (j.amount || 0), 0));
    setRepairDone(jobs.filter((j) => j.status === 2).reduce((s, j) => s + (j.amount || 0), 0));
    setDirectBilled(directSales.reduce((s, d) => s + (d.total_amount || 0), 0));
    // Paid = Amount + Discount (credit) — matches client_api.php
    setServicePaid(
      payments.filter((p) => !p.loan_id).reduce((s, p) => s + (p.amount + (p.discount || 0)), 0)
    );
  }, [jobs, directSales, payments]);

  // ── DATE FILTER ────────────────────────────────────────────
  /**
   * BUG FIX 2: new Date("2026-03-01") parses as UTC midnight.
   * In IST that's 5:30 AM — so any IST transaction from midnight to 5:29 AM
   * falls outside the filter even though it's the same date.
   * Fix: parseISTDate() for date-input values (which are always "YYYY-MM-DD").
   */
  const inRange = (dateStr: string) => {
    if (!dateFrom && !dateTo) return true;
    const d = new Date(dateStr).getTime();
    const from = dateFrom ? parseISTDate(dateFrom).getTime() : -Infinity;
    const to = dateTo ? parseISTDate(dateTo).getTime() + 86_400_000 : Infinity;
    return d >= from && d < to;
  };

  const filteredJobs = jobs.filter((j) => inRange(j.date_created));
  const filteredSales = directSales.filter((s) => inRange(s.date_created));
  const filteredPayments = payments.filter((p) => !p.loan_id && inRange(p.payment_date));
  const filteredLoanPay = payments.filter((p) => !!p.loan_id && inRange(p.payment_date));

  const jobSearchTerm = jobSearch.trim().toLowerCase();
  const visibleJobs = filteredJobs.filter((j) => {
    if (hideDelivered && j.status === 5) return false;
    if (!jobSearchTerm) return true;
    return [
      j.job_id,
      j.uniq_id,
      j.code,
      String(j.id),
      j.item,
      j.fault,
      j.remark,
      String(j.status),
      STATUS_MAP[j.status]?.label,
    ]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(jobSearchTerm));
  });

  useEffect(() => {
    if (
      typeof window !== "undefined" &&
      localStorage.getItem("client_view_hide_delivered") === "1"
    ) {
      setHideDelivered(true);
    }
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      localStorage.setItem("client_view_hide_delivered", hideDelivered ? "1" : "0");
    }
  }, [hideDelivered]);

  useEffect(() => {
    const ids = jobs.map((j) => j.id);
    if (ids.length === 0) {
      setOpenPartCounts(new Map());
      return;
    }
    let alive = true;
    fetchOpenPartCounts(ids)
      .then((m) => {
        if (alive) setOpenPartCounts(m);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [jobs]);

  // ── BULK SELECTION (PHP parity: jobs page) ──────────────────
  const toggleSelect = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === visibleJobs.length && visibleJobs.length > 0) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(visibleJobs.map((j) => j.id)));
    }
  };

  const bulkUpdateStatus = async (newStatus: number) => {
    if (selectedIds.size === 0) {
      toast.error("Select jobs first!");
      return;
    }
    if (!confirm(`${selectedIds.size} jobs ka status change karein?`)) return;

    // Deliver par spot khali karna — occupancy sahi rakhne ke liye (jobs page jaisa)
    let clearLocation = false;
    if (
      newStatus === 5 &&
      jobs.some((j) => selectedIds.has(j.id) && (j.uniq_id || j.location_id))
    ) {
      clearLocation = confirm(
        "Items client ko deliver ho rahe hain — unki location (spot) bhi khali kar dein?"
      );
    }

    setBulkActionLoading(true);
    // datetime-local value par +05:30 stamp zaroori hai warna Postgres use UTC maan ke
    // date agle din dikhati hai (PHP wall-clock as-is save karta tha).
    const updates: Record<string, unknown> = {
      status: newStatus,
      date_updated: toISTString(),
      date_completed: newStatus === 5 ? dtLocalToIST(bulkDeliverDate) || toISTString() : null,
    };
    if (clearLocation) {
      updates.uniq_id = "";
      updates.location_id = null;
    }

    const ids = [...selectedIds];
    const { error } = await supabase.from("transaction_list").update(updates).in("id", ids);

    if (!error) {
      setJobs((prev) =>
        prev.map((j) => (selectedIds.has(j.id) ? ({ ...j, ...updates } as Job) : j))
      );
      invalidateDetail();
      setSelectedIds(new Set());
      setBulkDeliverDate("");
      setBulkStatus("");
      const statusName = STATUS_MAP[newStatus]?.label || String(newStatus);
      // PERF: per-job awaited log (3 serial RTT each) → ek batch, fire-and-forget
      // (1 profile read + 1 insert). N jobs par spinner N× slow ho jata tha.
      void logActivities([
        ...ids.map((id) => {
          const job = jobs.find((j) => j.id === id);
          const oldStatus =
            (job?.status != null ? STATUS_MAP[job.status]?.label : null) ||
            String(job?.status ?? "?");
          return {
            action: "Transaction Status Changed",
            module: "Transactions",
            metaId: id,
            details: `Job #${job?.job_id || id} | ${oldStatus} → ${statusName} | ${job?.item || ""}`,
          };
        }),
        {
          action: "Bulk Status Update",
          module: "Transactions",
          details: `${ids.length} job(s) updated to "${statusName}"`,
        },
      ]);
    } else {
      toast.error("Bulk update failed: " + error.message);
    }
    setBulkActionLoading(false);
  };

  // ── BULK MOVE (jobs page parity) — selected jobs ka spot badlo ──
  const applyBulkMove = async () => {
    if (bulkMoveId == null) {
      toast.error("Pehle spot chuno!");
      return;
    }
    setBulkActionLoading(true);
    const ids = [...selectedIds];
    const { error } = await supabase
      .from("transaction_list")
      .update({ location_id: bulkMoveId, uniq_id: bulkMoveName, date_updated: toISTString() })
      .in("id", ids);
    if (!error) {
      setJobs((prev) =>
        prev.map((j) =>
          selectedIds.has(j.id)
            ? ({ ...j, location_id: bulkMoveId, uniq_id: bulkMoveName } as Job)
            : j
        )
      );
      invalidateDetail();
      // PERF: per-job awaited log → ek batch (fire-and-forget).
      void logActivities(
        ids.map((id) => {
          const job = jobs.find((j) => j.id === id);
          return {
            action: "Moved Job Item",
            module: "Jobs",
            metaId: job?.job_id || id,
            details: `Job #${job?.job_id || id} → ${bulkMoveName} | ${job?.item || ""}`,
          };
        })
      );
      setSelectedIds(new Set());
      setBulkMoveOpen(false);
      setBulkMoveId(null);
      setBulkMoveName("");
    } else {
      toast.error("Move failed: " + error.message);
    }
    setBulkActionLoading(false);
  };

  // ── PER-JOB SPOT EDIT (spot column — single job) ──
  const openSpotEdit = (j: Job) => {
    setSpotEditJob(j);
    setSpotPickId(j.location_id ?? null);
    setSpotPickName(j.uniq_id || "");
  };

  const handleSpotSave = async () => {
    if (!spotEditJob) return;
    setSavingSpot(true);
    const id = spotEditJob.id;
    const { error } = await supabase
      .from("transaction_list")
      .update({ location_id: spotPickId, uniq_id: spotPickName, date_updated: toISTString() })
      .eq("id", id);
    if (!error) {
      setJobs((prev) =>
        prev.map((j) =>
          j.id === id ? ({ ...j, location_id: spotPickId, uniq_id: spotPickName } as Job) : j
        )
      );
      invalidateDetail();
      void logActivities([
        {
          action: "Moved Job Item",
          module: "Jobs",
          metaId: spotEditJob?.job_id || id,
          details: `Job #${spotEditJob?.job_id || id} → ${spotPickName || "No Spot"} | ${spotEditJob?.item || ""}`,
        },
      ]);
      setSpotEditJob(null);
    } else {
      toast.error("Spot update failed: " + error.message);
    }
    setSavingSpot(false);
  };

  // ── BULK WHATSAPP REPORT (PHP parity: sendBulkWhatsAppReport) ──
  const buildBulkWAMessage = (rows: Job[], fullname: string) => {
    const fv = firmVars(sysInfo);
    const businessName = `${fv.firm_owner}, ${fv.firm_name}, ${fv.firm_address}, Mob. ${fv.firm_phone}`;
    const statText = ["Pending", "On-Progress", "Done", "Paid", "Cancelled", "Delivered"];
    let msg =
      `Namaste ${fullname} ji 🙏!\n\n` +
      `Aapke repair jobs ki current status update neeche di gayi hai:\n\n` +
      `----------------------------\n`;
    let totalSum = 0;
    rows.forEach((row, i) => {
      const st = statText[row.status] || "Pending";
      const amt = row.amount || 0;
      totalSum += amt;
      msg +=
        `${i + 1}. *${row.item}*\n` +
        `   Job ID: #${row.job_id}\n` +
        `   Code: #${row.code || ""}\n` +
        `   Status: *${st}*\n`;
      if (row.status === 2 || row.status === 3 || row.status === 5) {
        msg += `   Amount: ₹${amt.toLocaleString("en-IN")}\n`;
      }
      msg += `\n`;
    });
    msg +=
      `----------------------------\n` +
      `*Grand Total: ₹${totalSum.toLocaleString("en-IN")}*\n\n` +
      `Kripya kisi bhi jankari ke liye workshop par sampark karein. 🙏\n\n` +
      `${businessName}`;
    return msg;
  };

  const openBulkWhatsApp = () => {
    if (selectedIds.size === 0) {
      toast.error("Select jobs first!");
      return;
    }
    const selected = filteredJobs.filter((j) => selectedIds.has(j.id));
    const phone = (client?.contact || "").replace(/\D/g, "");
    if (phone.length < 10) {
      toast.error("Client ke paas valid mobile number nahi mila");
      return;
    }
    const groups = [{ phone, fullname: client?.fullName || "Client", rows: selected }];
    setWaGroups(groups);
    setWaEdited(false);
    setWaText(buildBulkWAMessage(selected, client?.fullName || "Client"));
    setWaModal(true);
  };

  const sendBulkWA = () => {
    if (waGroups.length === 0) return;
    const msg = waText;
    if (waGroups.length > 1 && !waEdited) {
      waGroups.forEach((g) => {
        window.open(
          `https://wa.me/91${g.phone}?text=${encodeURIComponent(buildBulkWAMessage(g.rows, g.fullname))}`,
          "_blank"
        );
      });
    } else {
      waGroups.forEach((g) => {
        window.open(`https://wa.me/91${g.phone}?text=${encodeURIComponent(msg)}`, "_blank");
      });
    }
    setWaModal(false);
  };

  const openCombinedInvoice = (billType: "gst" | "non_gst") => {
    if (selectedIds.size === 0) {
      toast.error("Select jobs first!");
      return;
    }
    const ids = [...selectedIds].join(",");
    window.open(`/api/print-combined-invoice?ids=${ids}&bill_type=${billType}`, "_blank");
  };

  // ── PAYMENT CRUD ───────────────────────────────────────────
  const handleDeletePayment = async (id: number) => {
    if (!confirm("Kya aap yeh payment delete karna chahte hain?")) return;
    const { error } = await supabase.from("client_payments").delete().eq("id", id);
    if (error) {
      toast.error("Error: " + error.message);
      return;
    }
    setPayments((prev) => prev.filter((p) => p.id !== id));
    invalidateDetail();
  };

  const openEdit = (p: Payment) => {
    setEditingPayment(p);
    setEditForm({
      amount: p.amount.toString(),
      // BUG FIX 3: p.payment_date may be a UTC ISO timestamp.
      // .split('T')[0] gives the UTC date, not IST.
      // toLocalStr() extracts the date in IST timezone.
      payment_date: toLocalStr(new Date(p.payment_date)),
      discount: (p.discount || 0).toString(),
      payment_mode: p.payment_mode,
      payment_type: p.payment_type || "Full",
      bill_no: p.bill_no || "",
      remarks: p.remarks || "",
    });

    // STEP C: picker ko existing payment_allocations se prefill karo. Purana
    // job_id/bill_no wala payment ho to wahi reference draft me daalo (sirf
    // admin/dev ko UI dikhegi — yahan state sirf ready kar rahe hain).
    const existing = allocationForPayment(p).map((a) => ({ ...a }));
    let refType: "none" | "job" | "sale" = "none";
    let jobId = "";
    let saleCode = "";
    const first = existing[0];
    if (first?.sourceType === "job") {
      refType = "job";
      const job = jobs.find((j) => j.id === first.sourceId || j.job_id === first.sourceCode);
      jobId = job ? String(job.id) : "";
    } else if (first?.sourceType === "sale") {
      refType = "sale";
      saleCode = first.sourceCode ?? "";
    } else if (p.job_id) {
      refType = "job";
      jobId = String(jobs.find((j) => j.job_id === p.job_id)?.id ?? "");
    } else if (p.bill_no) {
      refType = "sale";
      saleCode = p.bill_no;
    }

    let draft = existing;
    if (draft.length === 0 && refType !== "none") {
      draft = buildEditDraft(refType, jobId, saleCode, p.amount + (p.discount || 0));
    }
    setEditRefType(refType);
    setEditJobId(jobId);
    setEditSaleCode(saleCode);
    setEditAllocations(draft);
    setEditOriginalSignature(allocationSignature(draft));
    setEditReason("Client view reference update");
    setEditSaving(false);
  };

  const editNetAmount = (parseFloat(editForm.amount) || 0) + (parseFloat(editForm.discount) || 0);
  const editAllocationAllowed = !!editingPayment && editAllocationsAllowed(editingPayment);
  // Step C UI on ho aur payment loan na ho to legacy Bill No manual edit band —
  // reference sirf admin/developer ke picker se, staff purana ref unchanged rakhta hai.
  const editReferenceManaged =
    !!editingPayment && allocationUiEnabled && editingPayment.loan_id == null;

  /** New-payment form jaisa reference switch — sirf admin/dev ko dikhta hai. */
  const handleEditReferenceType = (type: "none" | "job" | "sale") => {
    setEditRefType(type);
    setEditJobId("");
    setEditSaleCode("");
    setEditAllocations([]);
    setEditForm((prev) => ({ ...prev, bill_no: "" }));
  };

  const handleEditJobChange = (jobId: string) => {
    setEditJobId(jobId);
    setEditAllocations(buildEditDraft("job", jobId, "", editNetAmount));
    setEditForm((prev) => ({ ...prev, bill_no: "" }));
  };

  const handleEditSaleChange = (saleCode: string) => {
    setEditSaleCode(saleCode);
    setEditAllocations(buildEditDraft("sale", "", saleCode, editNetAmount));
    setEditForm((prev) => ({ ...prev, bill_no: saleCode }));
  };

  const handleUpdatePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPayment || editSaving) return;

    // Admin/developer hi existing allocation badal sakta hai (server flag).
    const allocationEditable = editAllocationAllowed;
    const net = (parseFloat(editForm.amount) || 0) + (parseFloat(editForm.discount) || 0);
    let checked: ReturnType<typeof validatePaymentAllocations> | null = null;
    if (allocationEditable) {
      checked = validatePaymentAllocations(editAllocations, net);
      if (!checked.ok) {
        toast.error(checked.errors.join(" "));
        return;
      }
    }
    const allocationsChanged =
      allocationEditable && allocationSignature(editAllocations) !== editOriginalSignature;
    if (allocationsChanged && editReason.trim().length < 3) {
      toast.error("Allocation reason likho (kam se kam 3 letters)");
      return;
    }

    const updates: {
      amount: number;
      payment_date: string;
      discount: number;
      payment_mode: string;
      payment_type: string;
      bill_no?: string | null;
      remarks: string;
      job_id?: string | null;
    } = {
      amount: parseFloat(editForm.amount),
      // BUG FIX 4: Save with IST offset so Supabase stores correct UTC time
      // Plain "2026-03-01" saves as UTC midnight → reads back as Feb 28 in IST
      payment_date: editForm.payment_date
        ? `${editForm.payment_date}T00:00:00+05:30`
        : editForm.payment_date,
      discount: parseFloat(editForm.discount) || 0,
      payment_mode: editForm.payment_mode,
      payment_type: editForm.payment_type || "Full",
      remarks: editForm.remarks,
      // NOTE: net_amount is GENERATED ALWAYS column in DB — never include it in updates
    };

    if (editReferenceManaged) {
      // Reference/admin picker active. Staff ke liye bill_no/job_id update me hi
      // nahi bhejte — DB me purana legacy ref waisa ka waisa rehta hai.
      if (allocationEditable) {
        updates.job_id =
          editRefType === "job"
            ? (jobs.find((j) => String(j.id) === editJobId)?.job_id ?? null)
            : null;
        updates.bill_no = editRefType === "sale" ? editSaleCode || null : null;
      }
    } else {
      // Kill-switch OFF ya loan payment — purana Bill No behavior bilkul same.
      updates.bill_no = editForm.bill_no.trim() || null;
    }

    setEditSaving(true);
    try {
      const { error } = await supabase
        .from("client_payments")
        .update(updates)
        .eq("id", editingPayment.id);
      if (error) throw error;

      const basicPayment: Payment = { ...editingPayment, ...updates };
      // Update local state (use editForm.payment_date for display consistency)
      setPayments((prev) => prev.map((p) => (p.id === editingPayment.id ? basicPayment : p)));

      // Step C: basic save pehle (staff ka existing path waisa hi), phir
      // allocation reconcile. Ek combined API nahi hai — isliye partial-failure
      // ko clearly batate hain aur modal khula rakhte hain.
      if (allocationsChanged && checked?.ok) {
        try {
          const res = await reconcilePaymentAllocations(editingPayment.id, {
            reason: editReason.trim(),
            allocations: checked.allocations,
          });
          setPayments((prev) =>
            prev.map((p) =>
              p.id === res.paymentId
                ? { ...p, allocations: res.allocations, allocationUnallocated: res.unallocated }
                : p
            )
          );
          setReconcileOverrides((prev) => ({
            ...prev,
            [res.paymentId]: {
              ...basicPayment,
              allocations: res.allocations,
              allocationUnallocated: res.unallocated,
            },
          }));
          toast.success("Payment aur allocation dono update ho gaye! ✅");
          // Server seed (RSC layout) ko bhi fresh karo — browser cache se purana
          // breakdown wapas na aaye.
          router.refresh();
        } catch (allocErr) {
          toast.error(
            `Basic fields save ho gaye, par allocations update nahi hue: ${
              allocErr instanceof Error ? allocErr.message : "reconcile fail"
            }. Modal khula hai — dobara try karein.`
          );
          invalidateDetail();
          return;
        }
      }

      invalidateDetail();
      setEditingPayment(null);
    } catch (err) {
      toast.error("Error: " + (err instanceof Error ? err.message : "Payment update nahi hua"));
    } finally {
      setEditSaving(false);
    }
  };

  // ── STEP C: ALLOCATION RECONCILE (admin/developer seed flag) ─
  const allocationForPayment = (p: Payment) =>
    reconcileOverrides[p.id]?.allocations ??
    allocationReads.get(p.id)?.allocations ??
    p.allocations ??
    [];

  const unallocatedForPayment = (p: Payment) =>
    reconcileOverrides[p.id]?.allocationUnallocated ??
    allocationReads.get(p.id)?.allocationUnallocated ??
    p.allocationUnallocated;

  const openReconcile = (p: Payment) => {
    if (!allocationUiEnabled || !canEditAllocations || p.loan_id != null) return;
    let draft = allocationForPayment(p).map((a) => ({ ...a }));
    if (draft.length === 0) {
      // Purana legacy reference — reconcile modal me us bill ko prefill karo.
      const code = p.job_id || p.bill_no;
      const bill = code
        ? allocationBills.find(
            (b) =>
              (p.job_id && b.sourceType === "job" && b.sourceCode === p.job_id) ||
              (p.bill_no && b.sourceType === "sale" && b.sourceCode === p.bill_no)
          )
        : undefined;
      if (bill) {
        const net = p.amount + (p.discount || 0);
        const cap = bill.remaining > 0 ? bill.remaining : bill.billed;
        const value = Math.min(Math.max(0, net), cap > 0 ? cap : net);
        if (value > 0) {
          draft = [
            {
              sourceType: bill.sourceType,
              sourceId: bill.sourceId,
              amount: value,
              sourceCode: bill.sourceCode,
              label: bill.label,
            },
          ];
        }
      }
    }
    setReconcileAllocations(draft);
    setReconcileReason("");
    setReconcilePayment(p);
  };

  const handleReconcileAllocations = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reconcilePayment) return;
    const net = reconcilePayment.amount + (reconcilePayment.discount || 0);
    const checked = validatePaymentAllocations(reconcileAllocations, net);
    if (!checked.ok) {
      toast.error(checked.errors.join(" "));
      return;
    }
    if (reconcileReason.trim().length < 3) {
      toast.error("Reconcile reason likho (kam se kam 3 letters)");
      return;
    }
    setReconcileSaving(true);
    try {
      const res = await reconcilePaymentAllocations(reconcilePayment.id, {
        reason: reconcileReason.trim(),
        allocations: checked.allocations,
      });
      setPayments((prev) =>
        prev.map((p) =>
          p.id === res.paymentId
            ? { ...p, allocations: res.allocations, allocationUnallocated: res.unallocated }
            : p
        )
      );
      setReconcileOverrides((prev) => ({
        ...prev,
        [res.paymentId]: {
          ...reconcilePayment,
          allocations: res.allocations,
          allocationUnallocated: res.unallocated,
        },
      }));
      toast.success("Allocations reconcile ho gayi! ✅");
      invalidateDetail();
      setReconcilePayment(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Allocation reconcile mein galti!");
    } finally {
      setReconcileSaving(false);
    }
  };

  // ── PROMISED DUE DATE ──────────────────────────────────────
  const openDueModal = () => {
    setDueForm({
      due_date: client?.payment_due_date
        ? toLocalStr(new Date(client.payment_due_date))
        : todayIST().slice(0, 10),
      due_remarks: client?.payment_due_remarks || "",
    });
    setDueModal(true);
  };

  const handleSaveDueDate = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!client) return;
    setSavingDue(true);
    try {
      const updates: Record<string, string | null> = {
        payment_due_date: dueForm.due_date ? `${dueForm.due_date}T00:00:00+05:30` : null,
        payment_due_remarks: dueForm.due_remarks.trim() || null,
        date_updated: new Date().toISOString(),
      };
      const { error } = await supabase.from("client_list").update(updates).eq("id", client.id);
      if (error) throw error;
      setClient({
        ...client,
        payment_due_date: dueForm.due_date,
        payment_due_remarks: dueForm.due_remarks.trim() || null,
      });
      invalidateDetail();
      setDueModal(false);
      void logActivities([
        {
          action: "Set Promised Due Date",
          module: "Clients",
          metaId: client.id,
          details: `Client: ${client.fullName} | Due date set`,
        },
      ]);
    } catch (err) {
      toast.error("Error: " + (err instanceof Error ? err.message : String(err)));
    } finally {
      setSavingDue(false);
    }
  };

  // ── LOADING / ERROR ────────────────────────────────────────
  if (loading) {
    return <PageLoader icon={UserRound} label="loading profile..." tone="cyan" />;
  }
  if (error || !client) {
    return (
      <div className="min-h-[80vh] flex flex-col items-center justify-center gap-4 theme-body">
        <p className="text-red-400 font-bold">{error || "Client not found"}</p>
        <button
          onClick={() => safeBack(router, "/clients")}
          className="text-blue-400 hover:underline"
        >
          Go Back
        </button>
      </div>
    );
  }

  // ── TAB CONFIG ─────────────────────────────────────────────
  const TABS: { key: ClientTabKey; label: string; icon: React.ReactNode; count: number }[] = [
    {
      key: "repairs",
      label: "Repair History",
      icon: <Wrench size={14} />,
      count: visibleJobs.length,
    },
    {
      key: "direct",
      label: "Direct Sales",
      icon: <ShoppingCart size={14} />,
      count: filteredSales.length,
    },
    {
      key: "payments",
      label: "All Payments",
      icon: <Receipt size={14} />,
      count: filteredPayments.length,
    },
    {
      key: "loan_payments",
      label: "Loan Payments",
      icon: <CreditCard size={14} />,
      count: filteredLoanPay.length,
    },
    // STEP C: kill-switch OFF par ye tab bilkul nahi dikhta.
    ...(allocationUiEnabled
      ? [
          {
            key: "bills" as const,
            label: "Bills & Adjustments",
            icon: <FileText size={14} />,
            count: allocationBills.length,
          },
        ]
      : []),
  ];

  const thCls = "px-4 py-3 text-left text-[10px] font-bold uppercase tracking-wider text-muted";
  const tdCls = "px-4 py-3 text-sm text-app-2 align-top";
  const trCls = "border-b border-app hover:bg-white/[0.02] transition-colors";

  // ── RENDER ─────────────────────────────────────────────────
  return (
    <div className={`min-h-screen font-sans theme-body ${selectedIds.size > 0 ? "pb-28" : ""}`}>
      {/* Global styles */}
      <style>{`
        .scrollbar-none { scrollbar-width: none; -ms-overflow-style: none; }
        .scrollbar-none::-webkit-scrollbar { display: none; }
      `}</style>
      <div id="vtech-client-statement" className="max-w-7xl mx-auto p-3 md:p-6 space-y-5">
        {/* ── HEADER ── */}
        <div className="rounded-2xl border p-5 flex flex-col md:flex-row md:items-center justify-between gap-5 theme-card">
          {/* Profile — photo + info side-by-side (heights match), niche quick-contact bar */}
          <div className="flex flex-col gap-3">
            <div className="flex items-start gap-4">
              {/* Photo column — delete button photo ke theek neeche */}
              <div className="flex flex-col items-center gap-1.5 flex-shrink-0">
                <div className="relative">
                  <ClientAvatar name={client.fullName} imagePath={client.image_path} />
                  <button
                    onClick={() => setPhotoPopup(!photoPopup)}
                    disabled={photoSaving}
                    className="absolute -bottom-1.5 -right-1.5 w-9 h-9 rounded-full bg-blue-600 hover:bg-blue-700 text-white flex items-center justify-center shadow-lg border-2 border-app-2 transition-colors disabled:opacity-60"
                    title="Photo upload"
                  >
                    {photoSaving ? (
                      <Loader size={16} className="animate-spin" />
                    ) : (
                      <Camera size={16} />
                    )}
                  </button>
                  {photoPopup && (
                    <div className="absolute -bottom-20 right-0 z-50 bg-panel border border-app-2 rounded-xl shadow-2xl p-1.5 min-w-[120px]">
                      <button
                        onClick={() => {
                          setPhotoPopup(false);
                          void openCamera(
                            (f) =>
                              handlePhotoUpload({
                                target: { files: [f], value: "" },
                              } as unknown as React.ChangeEvent<HTMLInputElement>),
                            photoCamRef
                          );
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 text-xs text-white rounded-lg hover:bg-blue-600/20 transition-colors"
                      >
                        <Camera size={12} /> Camera
                      </button>
                      <button
                        onClick={() => {
                          setPhotoPopup(false);
                          photoRef.current?.click();
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 text-xs text-white rounded-lg hover:bg-blue-600/20 transition-colors"
                      >
                        <ImageIcon size={12} /> Gallery
                      </button>
                    </div>
                  )}
                </div>
                {client.image_path && (
                  <button
                    onClick={handlePhotoDelete}
                    disabled={photoSaving}
                    className="w-full flex items-center justify-center gap-1 text-[10px] font-bold py-1.5 px-2 rounded-lg bg-red-500/10 border border-red-500/25 text-red-300 hover:bg-red-500/20 transition-colors disabled:opacity-60"
                    title="Delete photo"
                  >
                    <Trash2 size={11} /> Delete
                  </button>
                )}
                <input
                  ref={photoRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handlePhotoUpload}
                />
                <input
                  ref={photoCamRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={handlePhotoUpload}
                />
              </div>
              {/* Info column */}
              <div className="min-w-0 flex-1">
                <h1 className="text-2xl md:text-3xl font-black text-white uppercase leading-tight tracking-tight break-words">
                  {client.fullName}
                </h1>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1.5 text-xs text-muted font-medium">
                  <span className="flex items-center gap-1">
                    <User size={11} /> ID: #{client.id}
                  </span>
                  <span className="flex items-center gap-1">
                    <Phone size={11} />
                    {client.contact}
                    {contacts.filter(
                      (c) => c.phone.replace(/\D/g, "") !== client.contact.replace(/\D/g, "")
                    ).length > 0 && (
                      <span className="text-[9px] font-black text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 rounded-full px-1.5 py-px">
                        +
                        {
                          contacts.filter(
                            (c) => c.phone.replace(/\D/g, "") !== client.contact.replace(/\D/g, "")
                          ).length
                        }
                      </span>
                    )}
                  </span>
                  {client.address && (
                    <span className="flex items-center gap-1">
                      <MapPin size={11} />
                      {client.address}
                    </span>
                  )}
                  <span className="flex items-center gap-1">
                    <Calendar size={11} />
                    Since {fmtDate(client.date_created)}
                  </span>
                </div>
                {client.payment_due_date && netBalance > 0 && (
                  <span
                    className={`mt-2 inline-flex max-w-full items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-full border ${
                      new Date(client.payment_due_date).getTime() < Date.now()
                        ? "bg-red-500/15 border-red-500/25 text-red-300"
                        : "bg-amber-500/15 border-amber-500/25 text-amber-300"
                    }`}
                  >
                    <Calendar size={11} /> Due: {fmtDate(client.payment_due_date)}
                    {client.payment_due_remarks && (
                      <span
                        className="opacity-80 truncate max-w-[140px]"
                        title={client.payment_due_remarks}
                      >
                        · “{client.payment_due_remarks}”
                      </span>
                    )}
                  </span>
                )}
              </div>
            </div>

            {/* Quick contact — screen ke hisaab se 4 equal tiles */}
            <div className={`grid gap-2 ${client.email ? "grid-cols-4" : "grid-cols-3"}`}>
              <a
                href={`tel:${client.contact}`}
                className="flex flex-col items-center justify-center gap-1 py-2.5 rounded-xl bg-blue-500/10 border border-blue-500/20 text-blue-300 hover:bg-blue-500/25 active:scale-[0.97] transition-all no-underline"
              >
                <Phone size={16} />
                <span className="text-[10px] font-black">Call</span>
              </a>
              <a
                href={`https://wa.me/91${client.contact}`}
                target="_blank"
                rel="noreferrer"
                className="flex flex-col items-center justify-center gap-1 py-2.5 rounded-xl bg-green-500/10 border border-green-500/20 text-green-300 hover:bg-green-500/25 active:scale-[0.97] transition-all no-underline"
              >
                <MessageCircle size={16} />
                <span className="text-[10px] font-black">WhatsApp</span>
              </a>
              <a
                href={`sms:${client.contact}`}
                className="flex flex-col items-center justify-center gap-1 py-2.5 rounded-xl bg-violet-500/10 border border-violet-500/20 text-violet-300 hover:bg-violet-500/25 active:scale-[0.97] transition-all no-underline"
              >
                <MessageSquare size={16} />
                <span className="text-[10px] font-black">SMS</span>
              </a>
              {client.email && (
                <a
                  href={`mailto:${client.email}`}
                  className="flex flex-col items-center justify-center gap-1 py-2.5 rounded-xl bg-cyan-500/10 border border-cyan-500/20 text-cyan-300 hover:bg-cyan-500/25 active:scale-[0.97] transition-all no-underline"
                >
                  <Mail size={16} />
                  <span className="text-[10px] font-black">Email</span>
                </a>
              )}
            </div>

            {/* Multi-contact numbers — har number par Call/WhatsApp/SMS */}
            {contacts.length > 0 && (
              <div className="mt-3 rounded-xl border border-app bg-panel-2 p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-[10px] font-extrabold uppercase tracking-wider text-muted">
                    Contact Numbers
                  </p>
                  <span className="text-[9px] text-muted-2 font-semibold">
                    {contacts.length} number
                  </span>
                </div>
                {contacts.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center gap-2 rounded-lg bg-panel-2 border border-app-2 px-2.5 py-2"
                  >
                    <Star
                      size={12}
                      className={
                        c.is_primary ? "text-amber-400 flex-shrink-0" : "text-muted-2 flex-shrink-0"
                      }
                      fill={c.is_primary ? "currentColor" : "none"}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold text-app-2 truncate">
                        {c.name || "Mobile"}
                        <span className="ml-1.5 text-[9px] font-black uppercase text-muted">
                          {c.label}
                        </span>
                      </p>
                      <p className="text-[10px] text-muted font-mono truncate">{c.phone}</p>
                    </div>
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      <a
                        href={telLink(c.phone)}
                        className="p-2 rounded-lg bg-blue-500/10 border border-blue-500/20 text-blue-300 hover:bg-blue-500/25 active:scale-95 transition-all"
                        title="Call"
                      >
                        <Phone size={12} />
                      </a>
                      <a
                        href={waChatLink(c.phone)}
                        target="_blank"
                        rel="noreferrer"
                        className="p-2 rounded-lg bg-green-500/10 border border-green-500/20 text-green-300 hover:bg-green-500/25 active:scale-95 transition-all"
                        title="WhatsApp"
                      >
                        <MessageCircle size={12} />
                      </a>
                      <a
                        href={smsLink(c.phone)}
                        className="p-2 rounded-lg bg-violet-500/10 border border-violet-500/20 text-violet-300 hover:bg-violet-500/25 active:scale-95 transition-all"
                        title="SMS"
                      >
                        <MessageSquare size={12} />
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {photoErr && <p className="text-[11px] text-red-400 font-semibold">{photoErr}</p>}
          </div>

          {/* Action Buttons — desktop-only; mobile par sticky bottom bar hai */}
          <div className="hidden md:flex md:flex-wrap gap-2">
            <button
              onClick={openDueModal}
              className="flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl font-bold text-sm bg-red-600 hover:bg-red-700 text-white transition-all"
            >
              <Calendar size={15} /> Set Due Date
            </button>
            <Link
              href={`/clients/${client.id}/edit`}
              className="flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl font-bold text-sm bg-blue-600 hover:bg-blue-700 text-white transition-all no-underline"
            >
              <Edit3 size={15} /> Edit
            </Link>
            <Link
              href={`/jobs/new?client_id=${client.id}`}
              className="flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl font-bold text-sm bg-violet-600 hover:bg-violet-700 text-white transition-all no-underline"
            >
              <Plus size={15} /> New Job
            </Link>
            <Link
              href={`/clients/${client.id}/add-payment`}
              className="flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl font-bold text-sm bg-emerald-600 hover:bg-emerald-700 text-white transition-all no-underline"
            >
              <CreditCard size={15} /> Add Payment
            </Link>
            <Link
              href={`/clients/${client.id}/give-loan`}
              className="flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl font-bold text-sm bg-amber-600 hover:bg-amber-700 text-white transition-all no-underline"
            >
              <Banknote size={15} /> Give Loan
            </Link>
            <Link
              href={`/clients/${client.id}/collect-emi`}
              className="flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl font-bold text-sm bg-orange-600 hover:bg-orange-700 text-white transition-all no-underline"
            >
              <TrendingUp size={15} /> Collect EMI
            </Link>
            <Link
              href={`/clients/${client.id}/ledger-print`}
              target="_blank"
              className="flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl font-bold text-sm bg-panel-2 border border-app-2 hover:bg-panel-2 text-app-2 transition-all no-underline"
            >
              <Printer size={15} /> Print Ledger
            </Link>
            <button
              onClick={() => safeBack(router, "/clients")}
              className="flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl font-bold text-sm bg-panel-2 border border-app-2 hover:bg-panel-2 text-app-2 transition-all"
            >
              <ArrowLeft size={15} /> Back
            </button>
          </div>
        </div>

        {/* ── NET BALANCE BANNER ── */}
        <div
          className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
            netBalance > 0
              ? "border-red-500/20 theme-card"
              : netBalance < 0
                ? "border-emerald-500/20 theme-card"
                : "border-muted/20 theme-card"
          }`}
          style={{
            background:
              netBalance > 0
                ? "rgba(239,68,68,0.06)"
                : netBalance < 0
                  ? "rgba(16,185,129,0.06)"
                  : "rgba(100,116,139,0.06)",
          }}
        >
          <div className="flex items-center gap-3">
            <div
              className={`p-2.5 rounded-xl border ${netBalance > 0 ? "bg-red-500/15 border-red-500/25 text-red-400" : netBalance < 0 ? "bg-emerald-500/15 border-emerald-500/25 text-emerald-400" : "bg-muted/15 border-muted/25 text-muted"}`}
            >
              {netBalance > 0 ? <TrendingDown size={18} /> : <TrendingUp size={18} />}
            </div>
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.2em] text-muted">
                {netBalance > 0
                  ? "Net Balance Due from Client"
                  : netBalance < 0
                    ? "Net Advance / Credit"
                    : "Account Fully Settled ✓"}
              </p>
              <p
                className={`text-2xl font-black ${netBalance > 0 ? "text-red-400" : netBalance < 0 ? "text-emerald-400" : "text-muted"}`}
              >
                ₹{fmt(Math.abs(netBalance))}
              </p>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-4 text-right">
            {[
              { label: "Opening", val: openingBal, clr: "text-app-2" },
              { label: "Billed", val: totalBilled, clr: "text-red-300" },
              { label: "Paid", val: servicePaid, clr: "text-emerald-300" },
            ].map((item) => (
              <div key={item.label}>
                <p className="text-[9px] font-black uppercase tracking-wider text-muted-2">
                  {item.label}
                </p>
                <p className={`text-sm font-black ${item.clr}`}>₹{fmt(item.val)}</p>
              </div>
            ))}
          </div>
        </div>

        {/* ── SERVICE STAT CARDS ── */}
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-muted mb-3">
            Service Summary
          </p>
          <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-5 gap-3">
            <StatCard
              label="Opening Balance"
              value={`₹${fmt(openingBal)}`}
              color="blue"
              icon={<IndianRupee size={18} />}
            />
            <StatCard
              label="Total Billed"
              value={`₹${fmt(totalBilled)}`}
              sub="Repairs + Direct Sales"
              color="violet"
              icon={<Receipt size={18} />}
            />
            <StatCard
              label="Done (To Deliver)"
              value={`₹${fmt(repairDone)}`}
              sub="Status Done — billing me nahi"
              color="cyan"
              icon={<Wrench size={18} />}
            />
            <StatCard
              label="Total Received"
              value={`₹${fmt(servicePaid)}`}
              sub="Service payments only"
              color="emerald"
              icon={<CheckCircle2 size={18} />}
            />
            <StatCard
              label={finalBalance >= 0 ? "Due (Service)" : "Advance (Service)"}
              value={`₹${fmt(Math.abs(finalBalance))}`}
              color={finalBalance > 0 ? "red" : "emerald"}
              icon={finalBalance > 0 ? <AlertTriangle size={18} /> : <CheckCircle2 size={18} />}
            />
          </div>
        </div>

        {/* ── LOAN STAT CARDS ── */}
        <div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-muted mb-3">
            Loan / Advance Summary
          </p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <StatCard
              label="Active Loan Balance"
              value={`₹${fmt(loanBalance)}`}
              color="amber"
              icon={<Banknote size={18} />}
            />
            <StatCard
              label="Monthly EMI Due"
              value={`₹${fmt(monthlyEMI)}`}
              color="cyan"
              icon={<TrendingUp size={18} />}
            />
            <StatCard
              label="Loan Repaid"
              value={`₹${fmt(loanRepaid)}`}
              color="emerald"
              icon={<CheckCircle2 size={18} />}
            />
            <StatCard
              label={netBalance >= 0 ? "Net Balance (All) — Due" : "Net Balance — Advance"}
              value={`₹${fmt(Math.abs(netBalance))}`}
              sub={netBalance >= 0 ? "Total Due" : "Advance"}
              color={netBalance > 0 ? "red" : "emerald"}
              icon={<IndianRupee size={18} />}
            />
          </div>
        </div>

        {/* ── ACTIVE LOANS TABLE ── */}
        {loans.length > 0 && (
          <div className="rounded-2xl border overflow-hidden theme-card">
            <div className="px-5 py-4 border-b flex items-center justify-between theme-panel-2">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <Banknote size={16} className="text-amber-400" /> Loan History
              </h2>
              <span className="text-[11px] font-semibold text-amber-400 bg-amber-400/10 border border-amber-400/20 px-2.5 py-0.5 rounded-full">
                {loans.filter((l) => l.status === 1).length} Active ·{" "}
                {loans.filter((l) => l.status === 0).length} Closed
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="theme-panel-2">
                  <tr>
                    {["Loan Date", "Total Payable", "Paid", "Balance", "EMI/Month", "Action"].map(
                      (h) => (
                        <th key={h} className={thCls}>
                          {h}
                        </th>
                      )
                    )}
                  </tr>
                </thead>
                <tbody>
                  {loans.map((loan) => (
                    <tr key={loan.id} className={trCls}>
                      <td className={tdCls}>{fmtDate(loan.loan_date)}</td>
                      <td className={tdCls}>₹{fmt(loan.total_payable)}</td>
                      <td className={`${tdCls} text-emerald-400 font-semibold`}>
                        ₹{fmt(loan.paid || 0)}
                      </td>
                      <td className={`${tdCls} text-red-400 font-black`}>
                        ₹{fmt(loan.balance || 0)}
                      </td>
                      <td className={tdCls}>₹{fmt(loan.emi_amount)}</td>
                      <td className={tdCls}>
                        {loan.status === 0 ? (
                          <span className="text-[11px] font-bold px-3 py-1 rounded-full bg-muted/20 text-muted border border-muted/30">
                            Closed
                          </span>
                        ) : (loan.balance ?? 0) <= 0 ? (
                          <span className="text-[11px] font-bold px-3 py-1 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                            ✓ Cleared
                          </span>
                        ) : (
                          <Link
                            href={`/clients/${client.id}/collect-emi?loan_id=${loan.id}`}
                            className="text-[11px] font-bold px-3 py-1 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 hover:bg-amber-500/30 transition-colors no-underline"
                          >
                            Collect EMI
                          </Link>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ── PAYMENT REMINDERS LOG ── */}
        {reminders.length > 0 && netBalance > 0 && (
          <div className="rounded-2xl border overflow-hidden theme-card">
            <div className="px-5 py-4 border-b flex items-center justify-between theme-panel-2">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <MessageSquare size={16} className="text-green-400" /> Payment Reminders Sent
              </h2>
              <span className="text-[11px] font-semibold text-green-400 bg-green-400/10 border border-green-400/20 px-2.5 py-0.5 rounded-full">
                {reminders.length} total
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="theme-panel-2">
                  <tr>
                    {["Date & Time", "Amount Due", "Channel", "Status", "Remarks"].map((h) => (
                      <th key={h} className={thCls}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {reminders.map((r) => (
                    <tr key={r.id} className={trCls}>
                      <td className={`${tdCls} text-xs whitespace-nowrap`}>
                        {fmtDate(r.reminder_date)}
                      </td>
                      <td className={`${tdCls} text-right font-black text-red-400`}>
                        ₹{fmt(r.amount_due)}
                      </td>
                      <td className={tdCls}>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-green-500/15 text-green-300 border border-green-500/25">
                          <MessageCircle size={10} className="inline mr-1" />
                          {r.channel || "WhatsApp"}
                        </span>
                      </td>
                      <td className={tdCls}>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-500/15 text-blue-300 border border-blue-500/25">
                          {r.status || "Sent"}
                        </span>
                      </td>
                      <td className={`${tdCls} text-xs text-muted`}>{r.remarks || "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* ── DATE FILTER ── */}
        <div className="rounded-2xl border p-4 flex flex-wrap items-center gap-3 theme-card">
          <Filter size={16} className="text-blue-400" />
          <span className="text-[11px] font-bold uppercase tracking-wider text-muted">
            Filter by Date
          </span>
          <div className="flex flex-wrap gap-3 ml-auto">
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="px-3 py-2 rounded-xl text-sm font-medium text-app-2 border border-app bg-panel-2 focus:outline-none focus:border-blue-500"
            />
            <span className="text-muted self-center text-xs">to</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="px-3 py-2 rounded-xl text-sm font-medium text-app-2 border border-app bg-panel-2 focus:outline-none focus:border-blue-500"
            />
            <button
              onClick={() => {
                setDateFrom("");
                setDateTo("");
              }}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-bold text-app-2 border border-app-2 bg-panel-2 hover:bg-panel-2 transition-all"
            >
              <RefreshCw size={13} /> Reset
            </button>
          </div>
        </div>

        {/* ── TABS ── */}
        <div className="rounded-2xl border overflow-hidden theme-card">
          <div className="flex border-b overflow-x-auto scrollbar-none theme-panel-2">
            {TABS.map((tab) => (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                className={`flex items-center gap-2 px-5 py-3.5 text-[11px] font-bold uppercase tracking-wider whitespace-nowrap transition-all ${
                  activeTab === tab.key
                    ? "text-blue-400 border-b-2 border-blue-500 bg-blue-500/5"
                    : "text-muted hover:text-app-2 border-b-2 border-transparent hover:bg-white/[0.02]"
                }`}
              >
                {tab.icon} {tab.label}
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded-full font-black ${
                    activeTab === tab.key ? "bg-blue-500/20 text-blue-400" : "bg-white/5 text-muted"
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            ))}
          </div>

          {/* ── REPAIRS TAB ── */}
          {activeTab === "repairs" && (
            <>
              <div className="p-3 border-b border-app flex flex-wrap items-center gap-3 theme-panel-2">
                <div className="relative flex-1 min-w-[220px]">
                  <Search
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-2"
                    size={15}
                  />
                  <input
                    type="text"
                    value={jobSearch}
                    onChange={(e) => setJobSearch(e.target.value)}
                    placeholder="Search job ID, status, item, fault, code..."
                    className="w-full pl-9 pr-9 py-2 rounded-xl text-sm font-medium text-app-2 border border-app bg-panel-2 placeholder-slate-600 focus:outline-none focus:border-blue-500"
                  />
                  {jobSearch && (
                    <button
                      onClick={() => setJobSearch("")}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-2 hover:text-muted"
                      title="Clear search"
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>
                <label className="flex items-center gap-2 bg-panel-2 border border-app px-3 py-2 rounded-xl cursor-pointer">
                  <input
                    type="checkbox"
                    checked={hideDelivered}
                    onChange={(e) => setHideDelivered(e.target.checked)}
                    className="w-3.5 h-3.5 accent-blue-500"
                  />
                  <span className="text-xs font-bold text-muted">Hide Delivered</span>
                </label>
              </div>
              {/* Desktop table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="theme-panel-2">
                    <tr>
                      <th className={thCls}>
                        <button
                          onClick={toggleSelectAll}
                          className="text-blue-400 hover:text-blue-300 transition-colors"
                          title="Select all"
                        >
                          {selectedIds.size === visibleJobs.length && visibleJobs.length > 0 ? (
                            <CheckSquare size={15} />
                          ) : (
                            <Square size={15} />
                          )}
                        </button>
                      </th>
                      {[
                        "Date",
                        "Job ID",
                        "Item / Model",
                        "Fault",
                        "Location",
                        "Status",
                        "Amount",
                      ].map((h) => (
                        <th key={h} className={thCls}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {visibleJobs.map((job) => {
                      const st = STATUS_MAP[job.status] ?? {
                        label: "Unknown",
                        cls: "bg-muted/20 text-muted border-muted/20",
                      };
                      const isSel = selectedIds.has(job.id);
                      return (
                        <tr
                          key={job.id}
                          className={`${trCls} group ${isSel ? "bg-blue-500/10" : ""}`}
                        >
                          <td className={`${tdCls} w-8`}>
                            <button
                              onClick={() => toggleSelect(job.id)}
                              className="text-blue-400 hover:text-blue-300 transition-colors"
                              title="Select job"
                            >
                              {isSel ? <CheckSquare size={15} /> : <Square size={15} />}
                            </button>
                          </td>
                          <td className={`${tdCls} text-xs text-muted whitespace-nowrap`}>
                            {fmtDate(job.date_created)}
                          </td>
                          <td className={tdCls}>
                            <Link
                              href={`/jobs/${job.id}/view`}
                              className="font-black text-blue-400 hover:text-blue-300 no-underline transition-colors hover:underline"
                            >
                              {job.job_id || `#${job.id}`}
                            </Link>
                            {job.status <= 3 && (openPartCounts.get(job.id) || 0) > 0 && (
                              <WaitingPartsBadge count={openPartCounts.get(job.id)!} />
                            )}
                            {job.code && (
                              <p className="text-[10px] text-muted-2 font-mono mt-0.5">
                                {job.code}
                              </p>
                            )}
                          </td>
                          <td
                            className={`${tdCls} font-semibold text-white max-w-[180px] truncate`}
                          >
                            {job.item}
                          </td>
                          <td className={`${tdCls} text-xs text-muted max-w-[160px] truncate`}>
                            {job.fault || "—"}
                          </td>
                          <td className={`${tdCls} text-xs`}>
                            <div className="flex items-center gap-1.5">
                              {job.uniq_id ? (
                                <Link
                                  href={`/jobs?search=${encodeURIComponent(job.uniq_id)}`}
                                  title="Is spot ke sab jobs"
                                  className="inline-flex items-center gap-1 text-amber-400/90 hover:text-amber-300 no-underline transition-colors"
                                >
                                  <MapPin size={11} className="flex-shrink-0" />
                                  {job.uniq_id}
                                </Link>
                              ) : (
                                <span className="text-muted-2">—</span>
                              )}
                              <button
                                onClick={() => openSpotEdit(job)}
                                title="Spot set karo / badlo"
                                className="inline-flex items-center gap-1 px-1.5 py-1 rounded-md border border-app-2 bg-white/[0.02] text-muted hover:text-amber-400 hover:border-amber-500/40 transition-all"
                              >
                                <PencilLine size={11} />
                              </button>
                            </div>
                          </td>
                          <td className={tdCls}>
                            <span
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold border ${st.cls}`}
                            >
                              {st.label}
                            </span>
                            <p className="text-[9px] text-muted-2 mt-0.5">
                              {fmtDateTime(getStatusDate(job))}
                            </p>
                          </td>
                          <td className={`${tdCls} text-right font-black text-white`}>
                            ₹{fmt(job.amount || 0)}
                          </td>
                        </tr>
                      );
                    })}
                    {visibleJobs.length === 0 && (
                      <tr>
                        <td colSpan={8} className="p-10 text-center text-muted-2 text-sm italic">
                          No repairs found
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              {/* Mobile cards */}
              <div className="md:hidden divide-y divide-[#21293d]">
                {visibleJobs.length === 0 && (
                  <p className="p-8 text-center text-muted-2 text-sm italic">No repairs found</p>
                )}
                {visibleJobs.map((job) => {
                  const st = STATUS_MAP[job.status] ?? {
                    label: "Unknown",
                    cls: "bg-muted/20 text-muted border-muted/20",
                  };
                  const isSel = selectedIds.has(job.id);
                  return (
                    <div
                      key={job.id}
                      className={`p-4 hover:bg-white/[0.02] transition-colors ${isSel ? "bg-blue-500/10" : ""}`}
                    >
                      <div className="flex items-start justify-between gap-3 mb-2">
                        <div className="flex-1 min-w-0">
                          <Link
                            href={`/jobs/${job.id}/view`}
                            className="font-black text-blue-400 text-base no-underline hover:underline"
                          >
                            {job.job_id || `#${job.id}`}
                          </Link>
                          {job.status <= 3 && (openPartCounts.get(job.id) || 0) > 0 && (
                            <WaitingPartsBadge count={openPartCounts.get(job.id)!} />
                          )}
                          <p className="text-sm font-semibold text-white mt-0.5 truncate">
                            {job.item}
                          </p>
                          {job.fault && (
                            <p className="text-xs text-muted mt-0.5 truncate">{job.fault}</p>
                          )}
                        </div>
                        <div className="flex flex-col items-end gap-1.5 flex-shrink-0">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${st.cls}`}
                          >
                            {st.label}
                          </span>
                          <span className="text-[9px] text-muted">
                            {fmtDateTime(getStatusDate(job))}
                          </span>
                          <span className="text-base font-black text-white">
                            ₹{fmt(job.amount || 0)}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-3 text-[10px] text-muted-2">
                        <button
                          onClick={() => toggleSelect(job.id)}
                          className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border transition-all text-[10px] font-bold ${
                            isSel
                              ? "border-blue-500/40 bg-blue-500/10 text-blue-400"
                              : "border-app-2 bg-white/[0.02] text-muted hover:text-blue-400"
                          }`}
                          title="Select job"
                        >
                          {isSel ? <CheckSquare size={13} /> : <Square size={13} />}
                          {isSel ? "Selected" : "Select"}
                        </button>
                        <span>{fmtDate(job.date_created)}</span>
                        <span className="inline-flex items-center gap-1">
                          {job.uniq_id ? (
                            <Link
                              href={`/jobs?search=${encodeURIComponent(job.uniq_id)}`}
                              className="text-amber-400/90 hover:text-amber-300 no-underline inline-flex items-center gap-0.5"
                            >
                              <MapPin size={11} /> {job.uniq_id}
                            </Link>
                          ) : (
                            <span className="text-muted-2">—</span>
                          )}
                          <button
                            onClick={() => openSpotEdit(job)}
                            title="Spot set karo / badlo"
                            className="inline-flex items-center justify-center p-1 rounded-md border border-app-2 bg-white/[0.02] text-muted hover:text-amber-400 hover:border-amber-500/40 transition-all"
                          >
                            <PencilLine size={10} />
                          </button>
                        </span>
                        {job.code && <span className="font-mono">{job.code}</span>}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {/* ── DIRECT SALES TAB ── */}
          {activeTab === "direct" && (
            <>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="theme-panel-2">
                    <tr>
                      {["Date", "Sale Code", "Mode", "Remarks", "Amount", "Action"].map((h) => (
                        <th key={h} className={thCls}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSales.map((sale) => (
                      <tr key={sale.id} className={trCls}>
                        <td className={`${tdCls} text-xs whitespace-nowrap`}>
                          {fmtDate(sale.date_created)}
                        </td>
                        <td className={`${tdCls} font-black font-mono text-xs text-white`}>
                          {sale.sale_code}
                        </td>
                        <td className={`${tdCls} text-xs text-muted`}>{sale.payment_mode}</td>
                        <td className={`${tdCls} text-xs text-muted max-w-[180px] truncate`}>
                          {sale.remarks || "—"}
                        </td>
                        <td className={`${tdCls} text-right font-black text-emerald-400`}>
                          ₹{fmt(sale.total_amount)}
                        </td>
                        <td className={tdCls}>
                          <Link
                            href={`/direct-sales/${sale.id}/view`}
                            className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-400 hover:text-blue-300 no-underline transition-colors"
                          >
                            <ExternalLink size={12} /> View
                          </Link>
                        </td>
                      </tr>
                    ))}
                    {filteredSales.length === 0 && (
                      <tr>
                        <td colSpan={6} className="p-10 text-center text-muted-2 text-sm italic">
                          No direct sales found
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="md:hidden divide-y divide-[#21293d]">
                {filteredSales.length === 0 && (
                  <p className="p-8 text-center text-muted-2 text-sm italic">
                    No direct sales found
                  </p>
                )}
                {filteredSales.map((sale) => (
                  <div key={sale.id} className="p-4 hover:bg-white/[0.02] transition-colors">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        <p className="font-black text-white font-mono text-sm">{sale.sale_code}</p>
                        <p className="text-xs text-muted mt-0.5">{sale.payment_mode}</p>
                        {sale.remarks && (
                          <p className="text-xs text-muted-2 mt-0.5 truncate">{sale.remarks}</p>
                        )}
                        <p className="text-[10px] text-muted-2 mt-1.5">
                          {fmtDate(sale.date_created)}
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-2 flex-shrink-0">
                        <span className="text-base font-black text-emerald-400">
                          ₹{fmt(sale.total_amount)}
                        </span>
                        <Link
                          href={`/direct-sales/${sale.id}/view`}
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-400 hover:text-blue-300 no-underline"
                        >
                          <ExternalLink size={11} /> View
                        </Link>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {/* ── ALL PAYMENTS TAB ── */}
          {activeTab === "payments" && (
            <>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="theme-panel-2">
                    <tr>
                      {[
                        "Date",
                        "Ref. ID",
                        "Type",
                        "Amount",
                        "Discount",
                        "Net Amount",
                        "Mode",
                        "Action",
                      ].map((h) => (
                        <th key={h} className={thCls}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPayments.map((p) => (
                      <tr key={p.id} className={trCls}>
                        <td className={`${tdCls} text-xs whitespace-nowrap`}>
                          {fmtDate(p.payment_date)}
                        </td>
                        <td className={tdCls}>
                          {p.job_id && (
                            <div className="text-[11px] text-muted">
                              Job: <span className="text-app-2">{p.job_id}</span>
                            </div>
                          )}
                          {p.bill_no && (
                            <div className="text-[11px] text-muted">
                              Bill: <span className="text-app-2">{p.bill_no}</span>
                            </div>
                          )}
                          <div className="text-[10px] text-muted-2">PAY-{p.id}</div>
                          {allocationUiEnabled && (
                            <div className="mt-1.5">
                              <AllocationChips
                                allocations={allocationForPayment(p)}
                                unallocated={unallocatedForPayment(p)}
                              />
                            </div>
                          )}
                        </td>
                        <td className={tdCls}>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-violet-500/15 text-violet-300 border border-violet-500/25">
                            {p.payment_type || "Full"}
                          </span>
                        </td>
                        <td className={`${tdCls} text-right`}>₹{fmt(p.amount)}</td>
                        <td className={`${tdCls} text-right text-muted`}>
                          ₹{fmt(p.discount || 0)}
                        </td>
                        {/* Net = Amount + Discount (credit) — matches view_client.php */}
                        <td className={`${tdCls} text-right font-black text-emerald-400`}>
                          ₹{fmt(p.amount + (p.discount || 0))}
                        </td>
                        <td className={tdCls}>{p.payment_mode}</td>
                        <td className={tdCls}>
                          <div className="flex gap-2">
                            <button
                              onClick={() =>
                                window.open(
                                  `/api/print-payment-receipt?paymentId=${p.id}`,
                                  "_blank",
                                  "noopener"
                                )
                              }
                              title={`Payment receipt print karo (PAY-${p.id})`}
                              className="p-1.5 rounded-lg bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25 transition-colors"
                            >
                              <Printer size={13} />
                            </button>
                            <button
                              onClick={() => openEdit(p)}
                              className="p-1.5 rounded-lg bg-blue-500/15 text-blue-400 hover:bg-blue-500/25 transition-colors"
                            >
                              <PencilLine size={13} />
                            </button>
                            <button
                              onClick={() => handleDeletePayment(p.id)}
                              className="p-1.5 rounded-lg bg-red-500/15 text-red-400 hover:bg-red-500/25 transition-colors"
                            >
                              <Trash2 size={13} />
                            </button>
                            {allocationUiEnabled && canEditAllocations && (
                              <button
                                onClick={() => openReconcile(p)}
                                title="Allocations reconcile karo (admin/developer)"
                                className="p-1.5 rounded-lg bg-amber-500/15 text-amber-400 hover:bg-amber-500/25 transition-colors"
                              >
                                <RefreshCw size={13} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                    {filteredPayments.length === 0 && (
                      <tr>
                        <td colSpan={8} className="p-8 text-center text-muted italic">
                          No payments found
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Mobile cards for Payments */}
              <div className="md:hidden divide-y divide-[#21293d]">
                {filteredPayments.length === 0 && (
                  <p className="p-8 text-center text-muted-2 text-sm italic">No payments found</p>
                )}
                {filteredPayments.map((p) => (
                  <div key={p.id} className="p-4 hover:bg-white/[0.02] transition-colors">
                    <div className="flex items-start justify-between gap-3 mb-2">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="font-black text-white text-base">₹{fmt(p.amount)}</p>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-violet-500/15 text-violet-300 border border-violet-500/25">
                            {p.payment_type || "Full"}
                          </span>
                        </div>
                        <p className="text-xs text-muted mt-1 flex items-center gap-1.5 flex-wrap">
                          {p.payment_mode}
                          {p.payment_type && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/25">
                              {p.payment_type}
                            </span>
                          )}
                        </p>
                      </div>
                      <div className="flex flex-col items-end gap-1.5 flex-shrink-0">
                        <span className="text-sm font-black text-emerald-400">
                          Net: ₹{fmt(p.amount + (p.discount || 0))}
                        </span>
                        {p.discount > 0 && (
                          <span className="text-[10px] text-muted">
                            Discount: ₹{fmt(p.discount)}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-[10px] text-muted-2 mt-2 p-2 bg-app rounded-lg">
                      <span>{fmtDate(p.payment_date)}</span>
                      <span>• PAY-{p.id}</span>
                      {p.job_id && <span>• Job: {p.job_id}</span>}
                      {p.bill_no && <span>• Bill: {p.bill_no}</span>}
                    </div>

                    {allocationUiEnabled && (
                      <div className="mt-2">
                        <AllocationChips
                          allocations={allocationForPayment(p)}
                          unallocated={unallocatedForPayment(p)}
                        />
                      </div>
                    )}

                    <div className="flex gap-2 mt-3 justify-end">
                      <button
                        onClick={() =>
                          window.open(
                            `/api/print-payment-receipt?paymentId=${p.id}`,
                            "_blank",
                            "noopener"
                          )
                        }
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25 transition-colors font-bold text-xs"
                      >
                        <Printer size={13} /> Receipt
                      </button>
                      <button
                        onClick={() => openEdit(p)}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-500/15 text-blue-400 hover:bg-blue-500/25 transition-colors font-bold text-xs"
                      >
                        <PencilLine size={13} /> Edit
                      </button>
                      <button
                        onClick={() => handleDeletePayment(p.id)}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-500/15 text-red-400 hover:bg-red-500/25 transition-colors font-bold text-xs"
                      >
                        <Trash2 size={13} /> Delete
                      </button>
                      {allocationUiEnabled && canEditAllocations && (
                        <button
                          onClick={() => openReconcile(p)}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/15 text-amber-400 hover:bg-amber-500/25 transition-colors font-bold text-xs"
                        >
                          <RefreshCw size={13} /> Reconcile
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {/* ── BILLS & ADJUSTMENTS TAB (STEP C) ── */}
          {allocationUiEnabled && activeTab === "bills" && (
            <>
              <div className="px-4 py-3 border-b border-app theme-panel-2">
                <p className="text-[10px] font-semibold text-muted">
                  Money state allocation se aata hai — status=3 (manual Paid) bill par bhi allocated
                  amount dekho.
                </p>
              </div>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="theme-panel-2">
                    <tr>
                      {["Bill", "Total", "Received", "Remaining", "State"].map((h) => (
                        <th key={h} className={thCls}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {allocationBills.map((bill) => (
                      <tr key={`${bill.sourceType}:${bill.sourceId}`} className={trCls}>
                        <td className={tdCls}>
                          <p className="font-bold text-white">{bill.label}</p>
                          {bill.legacy && (
                            <p className="text-[9px] text-amber-300 font-bold mt-0.5">legacy</p>
                          )}
                        </td>
                        <td className={`${tdCls} text-right font-bold text-white`}>
                          ₹{fmt(bill.billed)}
                        </td>
                        <td className={`${tdCls} text-right font-bold text-emerald-400`}>
                          ₹{fmt(bill.received)}
                        </td>
                        <td className={`${tdCls} text-right font-black text-red-300`}>
                          ₹{fmt(Math.max(0, bill.remaining))}
                        </td>
                        <td className={tdCls}>
                          <PaymentStateBadge
                            state={bill.state}
                            legacyStatus={
                              bill.sourceType === "job"
                                ? (jobs.find((j) => j.id === bill.sourceId)?.status ?? null)
                                : null
                            }
                          />
                        </td>
                      </tr>
                    ))}
                    {allocationBills.length === 0 && (
                      <tr>
                        <td colSpan={5} className="p-10 text-center text-muted italic">
                          No bills to adjust
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="md:hidden divide-y divide-[#21293d]">
                {allocationBills.length === 0 && (
                  <p className="p-8 text-center text-muted-2 text-sm italic">No bills to adjust</p>
                )}
                {allocationBills.map((bill) => (
                  <div key={`${bill.sourceType}:${bill.sourceId}`} className="p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="font-bold text-white text-sm">{bill.label}</p>
                        {bill.legacy && (
                          <p className="text-[9px] text-amber-300 font-bold mt-0.5">legacy</p>
                        )}
                      </div>
                      <PaymentStateBadge
                        state={bill.state}
                        legacyStatus={
                          bill.sourceType === "job"
                            ? (jobs.find((j) => j.id === bill.sourceId)?.status ?? null)
                            : null
                        }
                      />
                    </div>
                    <div className="grid grid-cols-3 gap-2 mt-3 text-[10px]">
                      <div>
                        <p className="text-muted uppercase font-bold">Total</p>
                        <p className="text-white font-black">₹{fmt(bill.billed)}</p>
                      </div>
                      <div>
                        <p className="text-muted uppercase font-bold">Received</p>
                        <p className="text-emerald-400 font-black">₹{fmt(bill.received)}</p>
                      </div>
                      <div>
                        <p className="text-muted uppercase font-bold">Remaining</p>
                        <p className="text-red-300 font-black">
                          ₹{fmt(Math.max(0, bill.remaining))}
                        </p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          {/* ── LOAN PAYMENTS TAB ── */}
          {activeTab === "loan_payments" && (
            <>
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="theme-panel-2">
                    <tr>
                      {[
                        "Date",
                        "Loan ID",
                        "Amount",
                        "Discount",
                        "Net Amount",
                        "Mode",
                        "Remarks",
                        "Action",
                      ].map((h) => (
                        <th key={h} className={thCls}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredLoanPay.map((p) => (
                      <tr key={p.id} className={trCls}>
                        <td className={`${tdCls} text-xs whitespace-nowrap`}>
                          {fmtDate(p.payment_date)}
                        </td>
                        <td className={tdCls}>
                          {/* BUG FIX 10: loan_id could be null — String(null) = "null" — guard it */}
                          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/25">
                            LN-{String(p.loan_id ?? 0).padStart(5, "0")}
                          </span>
                        </td>
                        <td className={`${tdCls} text-right`}>₹{fmt(p.amount)}</td>
                        <td className={`${tdCls} text-right text-muted`}>
                          ₹{fmt(p.discount || 0)}
                        </td>
                        {/* Net = Amount + Discount (credit) — matches view_client.php */}
                        <td className={`${tdCls} text-right font-black text-emerald-400`}>
                          ₹{fmt(p.amount + (p.discount || 0))}
                        </td>
                        <td className={tdCls}>
                          <span className="inline-flex items-center gap-1.5 flex-wrap">
                            {p.payment_mode}
                            {p.payment_type && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/25">
                                {p.payment_type}
                              </span>
                            )}
                          </span>
                        </td>
                        <td className={`${tdCls} text-xs text-muted`}>{p.remarks || "—"}</td>
                        <td className={tdCls}>
                          <div className="flex gap-2">
                            <button
                              onClick={() =>
                                window.open(
                                  `/api/print-payment-receipt?paymentId=${p.id}`,
                                  "_blank",
                                  "noopener"
                                )
                              }
                              title={`Payment receipt print karo (PAY-${p.id})`}
                              className="p-1.5 rounded-lg bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25 transition-colors"
                            >
                              <Printer size={13} />
                            </button>
                            <button
                              onClick={() => openEdit(p)}
                              className="p-1.5 rounded-lg bg-blue-500/15 text-blue-400 hover:bg-blue-500/25 transition-colors"
                            >
                              <PencilLine size={13} />
                            </button>
                            <button
                              onClick={() => handleDeletePayment(p.id)}
                              className="p-1.5 rounded-lg bg-red-500/15 text-red-400 hover:bg-red-500/25 transition-colors"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {filteredLoanPay.length === 0 && (
                      <tr>
                        <td colSpan={8} className="p-8 text-center text-muted italic">
                          No loan payments found
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Mobile cards for Loan Payments */}
              <div className="md:hidden divide-y divide-[#21293d]">
                {filteredLoanPay.length === 0 && (
                  <p className="p-8 text-center text-muted-2 text-sm italic">
                    No loan payments found
                  </p>
                )}
                {filteredLoanPay.map((p) => (
                  <div key={p.id} className="p-4 hover:bg-white/[0.02] transition-colors">
                    <div className="flex items-start justify-between gap-3 mb-2">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="font-black text-white text-base">₹{fmt(p.amount)}</p>
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/25">
                            LN-{String(p.loan_id ?? 0).padStart(5, "0")}
                          </span>
                        </div>
                        <p className="text-xs text-muted mt-1">{p.payment_mode}</p>
                      </div>
                      <div className="flex flex-col items-end gap-1.5 flex-shrink-0">
                        <span className="text-sm font-black text-emerald-400">
                          Net: ₹{fmt(p.amount + (p.discount || 0))}
                        </span>
                        {p.discount > 0 && (
                          <span className="text-[10px] text-muted">
                            Discount: ₹{fmt(p.discount)}
                          </span>
                        )}
                      </div>
                    </div>

                    {p.remarks && (
                      <p className="text-xs text-muted mt-2 mb-2 italic">
                        &ldquo;{p.remarks}&rdquo;
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-3 text-[10px] text-muted-2 mt-2 p-2 bg-app rounded-lg">
                      <span>{fmtDate(p.payment_date)}</span>
                      <span>• PAY-{p.id}</span>
                    </div>

                    <div className="flex gap-2 mt-3 justify-end">
                      <button
                        onClick={() =>
                          window.open(
                            `/api/print-payment-receipt?paymentId=${p.id}`,
                            "_blank",
                            "noopener"
                          )
                        }
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500/25 transition-colors font-bold text-xs"
                      >
                        <Printer size={13} /> Receipt
                      </button>
                      <button
                        onClick={() => openEdit(p)}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-500/15 text-blue-400 hover:bg-blue-500/25 transition-colors font-bold text-xs"
                      >
                        <PencilLine size={13} /> Edit
                      </button>
                      <button
                        onClick={() => handleDeletePayment(p.id)}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-500/15 text-red-400 hover:bg-red-500/25 transition-colors font-bold text-xs"
                      >
                        <Trash2 size={13} /> Delete
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      {/* ── STEP C: ALLOCATION RECONCILE MODAL (admin/developer) ── */}
      {reconcilePayment && allocationUiEnabled && canEditAllocations && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-[70] p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl glass border border-[var(--glass-border)] p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-bold theme-heading flex items-center gap-2">
                <RefreshCw size={16} className="text-amber-400" /> Reconcile Allocations
              </h3>
              <button
                onClick={() => setReconcilePayment(null)}
                className="p-1.5 rounded-lg hover:bg-white/10 theme-heading transition-colors"
              >
                <X size={18} />
              </button>
            </div>
            <p className="text-[11px] text-muted mb-3">
              PAY-{reconcilePayment.id} · Net ₹
              {fmt(reconcilePayment.amount + (reconcilePayment.discount || 0))}
            </p>
            <form onSubmit={handleReconcileAllocations} className="space-y-4">
              <div className="rounded-xl border border-app bg-panel-2/40 p-3">
                <PaymentAllocationPicker
                  bills={allocationBills}
                  netAmount={reconcilePayment.amount + (reconcilePayment.discount || 0)}
                  value={reconcileAllocations}
                  onChange={setReconcileAllocations}
                  disabled={reconcileSaving}
                  compact
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-muted mb-1.5">
                  Reason (audit log)
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={reconcileReason}
                  onChange={(e) => setReconcileReason(e.target.value)}
                  placeholder="e.g. wrong job allocation corrected"
                  className="w-full px-3 py-2.5 rounded-xl theme-input text-sm focus:outline-none focus:border-blue-500 transition-colors"
                />
              </div>
              <div className="flex gap-3 pt-1">
                <button
                  type="submit"
                  disabled={reconcileSaving}
                  className="flex-1 py-2.5 rounded-xl font-bold text-sm bg-amber-600 hover:bg-amber-500 !text-white transition-all disabled:opacity-50"
                >
                  {reconcileSaving ? (
                    <>
                      <Loader2 className="inline animate-spin mr-1" size={14} /> Saving…
                    </>
                  ) : (
                    "Save Allocations"
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setReconcilePayment(null)}
                  className="px-5 py-2.5 rounded-xl font-bold text-sm border border-app-2 text-app-2 hover:bg-white/5 transition-all"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── SET PROMISED DUE DATE MODAL ── */}
      {dueModal && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-[70] p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl glass border border-[var(--glass-border)] p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-5">
              <h3 className="text-base font-bold theme-heading flex items-center gap-2">
                <Calendar size={16} className="text-red-500 dark:text-red-400" /> Set Promised Due
                Date
              </h3>
              <button
                onClick={() => setDueModal(false)}
                className="p-1.5 rounded-lg hover:bg-white/10 theme-heading transition-colors"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleSaveDueDate} className="space-y-4">
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-muted dark:text-muted mb-1.5">
                  Promised Due Date
                </label>
                <input
                  type="date"
                  value={dueForm.due_date}
                  onChange={(e) => setDueForm({ ...dueForm, due_date: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl theme-input text-sm focus:outline-none focus:border-blue-500 transition-colors"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-muted dark:text-muted mb-1.5">
                  Remarks / Promise Details
                </label>
                <textarea
                  rows={3}
                  placeholder="e.g. promised to pay full amount via PhonePe"
                  value={dueForm.due_remarks}
                  onChange={(e) => setDueForm({ ...dueForm, due_remarks: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl theme-input text-sm focus:outline-none focus:border-blue-500 transition-colors resize-none placeholder:text-muted dark:placeholder:text-muted"
                />
              </div>
              <div className="flex gap-3 pt-1">
                <button
                  type="submit"
                  disabled={savingDue}
                  className="flex-1 py-2.5 rounded-xl font-bold text-sm bg-blue-600 hover:bg-blue-700 !text-white transition-all disabled:opacity-50 shadow-sm"
                >
                  {savingDue ? (
                    <Loader2 className="inline animate-spin !text-white mr-1" size={14} />
                  ) : null}{" "}
                  Save Due Date
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (!confirm("Kya aap is client ki due date clear karna chahte hain?")) return;
                    setDueForm({ due_date: "", due_remarks: "" });
                    await handleSaveDueDate();
                  }}
                  className="flex-1 py-2.5 rounded-xl font-bold text-sm border border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 transition-all"
                >
                  Clear Due Date
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── EDIT PAYMENT MODAL ── */}
      {editingPayment && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-[70] p-4 backdrop-blur-sm">
          <div className="flex max-h-[calc(100vh-2rem)] w-full max-w-md flex-col overflow-hidden rounded-2xl glass border border-[var(--glass-border)] shadow-2xl">
            <div className="flex items-center justify-between border-b border-app px-6 py-4">
              <h3 className="text-base font-bold theme-heading">Edit Payment</h3>
              <button
                onClick={() => setEditingPayment(null)}
                className="p-1.5 rounded-lg hover:bg-white/10 theme-heading transition-colors"
              >
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleUpdatePayment} className="flex min-h-0 flex-1 flex-col">
              <div className="space-y-4 overflow-y-auto px-6 py-4">
                {[
                  { label: "Amount", key: "amount", type: "number" },
                  { label: "Payment Date", key: "payment_date", type: "date" },
                  { label: "Discount", key: "discount", type: "number" },
                ].map((f) => (
                  <div key={f.key}>
                    <label className="block text-[10px] font-bold uppercase tracking-wider text-muted dark:text-muted mb-1.5">
                      {f.label}
                    </label>
                    <input
                      type={f.type}
                      step="0.01"
                      required={f.key !== "discount"}
                      value={editForm[f.key as keyof typeof editForm]}
                      onChange={(e) => setEditForm({ ...editForm, [f.key]: e.target.value })}
                      className="w-full px-3 py-2.5 rounded-xl theme-input text-sm focus:outline-none focus:border-blue-500 transition-colors"
                    />
                  </div>
                ))}
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-muted dark:text-muted mb-1.5">
                    Payment Mode
                  </label>
                  <select
                    value={editForm.payment_mode}
                    onChange={(e) => setEditForm({ ...editForm, payment_mode: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-xl theme-input text-sm focus:outline-none focus:border-blue-500 transition-colors [color-scheme:light] dark:[color-scheme:dark]"
                  >
                    {PAYMENT_MODES.map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-bold uppercase tracking-wider text-muted dark:text-muted mb-1.5">
                      Payment Type
                    </label>
                    <select
                      value={editForm.payment_type}
                      onChange={(e) => setEditForm({ ...editForm, payment_type: e.target.value })}
                      className="w-full px-3 py-2.5 rounded-xl theme-input text-sm focus:outline-none focus:border-blue-500 transition-colors [color-scheme:light] dark:[color-scheme:dark]"
                    >
                      {PAYMENT_TYPES.map((m) => (
                        <option key={m}>{m}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase tracking-wider text-muted dark:text-muted mb-1.5">
                      Bill No.
                    </label>
                    <input
                      type="text"
                      placeholder="Optional"
                      value={editForm.bill_no}
                      disabled={editReferenceManaged}
                      onChange={(e) => setEditForm({ ...editForm, bill_no: e.target.value })}
                      className="w-full px-3 py-2.5 rounded-xl theme-input text-sm focus:outline-none focus:border-blue-500 transition-colors placeholder:text-muted dark:placeholder:text-muted disabled:opacity-60"
                    />
                    {editReferenceManaged && (
                      <p className="mt-1 text-[10px] leading-relaxed text-muted">
                        {editAllocationAllowed
                          ? "Reference niche wale section se badlein."
                          : "Reference sirf admin/developer badal sakta hai."}
                      </p>
                    )}
                  </div>
                </div>

                {/* STEP C: edit modal me reference + allocation — sirf server flag
                  true (admin/developer) aur non-loan payment ke liye. */}
                {editAllocationAllowed && (
                  <div className="space-y-3 rounded-xl border border-app bg-panel-2/40 p-3">
                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-muted mb-1.5">
                        Reference
                      </label>
                      <div className="flex flex-wrap gap-2">
                        {(
                          [
                            { key: "none", label: "No reference", icon: <Receipt size={11} /> },
                            { key: "job", label: "Job", icon: <Wrench size={11} /> },
                            { key: "sale", label: "Sale", icon: <ShoppingCart size={11} /> },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.key}
                            type="button"
                            disabled={editSaving}
                            onClick={() => handleEditReferenceType(opt.key)}
                            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold border transition-colors disabled:opacity-50 ${
                              editRefType === opt.key
                                ? "bg-blue-600 !text-white border-blue-600"
                                : "border-app-2 text-app-2 hover:bg-white/5"
                            }`}
                          >
                            {opt.icon}
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {editRefType === "job" && (
                      <select
                        disabled={editSaving}
                        value={editJobId}
                        onChange={(e) => handleEditJobChange(e.target.value)}
                        className="w-full px-3 py-2.5 rounded-xl theme-input text-sm focus:outline-none focus:border-blue-500 transition-colors [color-scheme:light] dark:[color-scheme:dark]"
                      >
                        <option value="">— Select a job —</option>
                        {jobs.length === 0 && <option disabled>No jobs found</option>}
                        {jobs.map((job) => (
                          <option key={job.id} value={job.id}>
                            {jobOptionLabel(job, remainingForJob(job.id))}
                          </option>
                        ))}
                      </select>
                    )}

                    {editRefType === "sale" && (
                      <select
                        disabled={editSaving}
                        value={editSaleCode}
                        onChange={(e) => handleEditSaleChange(e.target.value)}
                        className="w-full px-3 py-2.5 rounded-xl theme-input text-sm focus:outline-none focus:border-blue-500 transition-colors [color-scheme:light] dark:[color-scheme:dark]"
                      >
                        <option value="">— Select a sale —</option>
                        {directSales.length === 0 && <option disabled>No sales found</option>}
                        {directSales.map((sale) => (
                          <option key={sale.id} value={sale.sale_code}>
                            {sale.sale_code} — ₹{fmt(sale.total_amount || 0)}
                          </option>
                        ))}
                      </select>
                    )}

                    <PaymentAllocationPicker
                      bills={allocationBills}
                      netAmount={editNetAmount}
                      value={editAllocations}
                      onChange={setEditAllocations}
                      disabled={editSaving}
                      compact
                    />

                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-muted mb-1.5">
                        Allocation reason (audit log)
                      </label>
                      <input
                        type="text"
                        required={allocationSignature(editAllocations) !== editOriginalSignature}
                        minLength={3}
                        disabled={editSaving}
                        value={editReason}
                        onChange={(e) => setEditReason(e.target.value)}
                        placeholder="e.g. corrected job reference"
                        className="w-full px-3 py-2.5 rounded-xl theme-input text-sm focus:outline-none focus:border-blue-500 transition-colors"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-muted dark:text-muted mb-1.5">
                    Remarks
                  </label>
                  <textarea
                    rows={2}
                    value={editForm.remarks}
                    onChange={(e) => setEditForm({ ...editForm, remarks: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-xl theme-input text-sm focus:outline-none focus:border-blue-500 transition-colors resize-none placeholder:text-muted dark:placeholder:text-muted"
                  />
                </div>
              </div>
              <div className="flex gap-3 border-t border-app px-6 py-3">
                <button
                  type="submit"
                  disabled={editSaving}
                  className="flex-1 py-2.5 rounded-xl font-bold text-sm bg-blue-600 hover:bg-blue-700 !text-white transition-all shadow-sm disabled:opacity-50"
                >
                  {editSaving ? (
                    <>
                      <Loader2 className="inline animate-spin mr-1" size={14} /> Saving…
                    </>
                  ) : (
                    "Update"
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setEditingPayment(null)}
                  className="flex-1 py-2.5 rounded-xl font-bold text-sm theme-card theme-heading hover:opacity-80 transition-all"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── BULK ACTION BAR (PHP parity: jobs page) ── */}
      {selectedIds.size > 0 && (
        <div
          className="fixed bottom-5 left-1/2 z-[60] rounded-2xl px-3 py-2.5 flex flex-col md:flex-row flex-wrap items-center justify-center gap-2 md:gap-3 w-[calc(100%-2rem)] md:min-w-[300px] md:max-w-[95vw] bg-white dark:bg-panel border border-app-2 dark:border-app shadow-2xl text-app dark:text-white"
          style={{
            transform: "translateX(-50%)",
            animation: "bulkBarPop 0.35s cubic-bezier(0.34,1.56,0.64,1)",
          }}
        >
          {/* Row 1: info + status + datetime */}
          <div className="flex items-center flex-wrap gap-2 w-full md:w-auto">
            <span className="bg-indigo-600 !text-white rounded-full px-2.5 py-0.5 font-bold text-xs whitespace-nowrap shadow-sm">
              {selectedIds.size} selected
            </span>

            {/* Current status of selected jobs */}
            {Object.entries(selectedStatusCounts).map(([s, n]) => (
              <span
                key={s}
                className={`${getStatusBadge(Number(s))} whitespace-nowrap`}
                title="Current status"
              >
                {STATUS_MAP[Number(s)]?.label}
                {n > 1 ? ` ×${n}` : ""}
              </span>
            ))}

            <select
              value={bulkStatus}
              onChange={(e) => {
                const v = e.target.value;
                setBulkStatus(v);
                if (v === "5" && !bulkDeliverDate) {
                  // IST clock se prefill (browser-local nahi) — "YYYY-MM-DDTHH:mm"
                  setBulkDeliverDate(toISTString().slice(0, 16));
                }
              }}
              className="rounded-lg px-2.5 py-1.5 text-xs font-semibold outline-none cursor-pointer flex-1 md:flex-none md:min-w-[130px] theme-input focus:border-blue-500 transition-all [color-scheme:light] dark:[color-scheme:dark]"
            >
              <option value="" disabled>
                -- New Status --
              </option>
              <option value="0">Pending</option>
              <option value="1">On-Progress</option>
              <option value="2">Done</option>
              <option value="3">Paid</option>
              <option value="4">Cancelled</option>
              <option value="5">Delivered</option>
            </select>
            {bulkStatus === "5" && (
              <input
                type="datetime-local"
                value={bulkDeliverDate}
                onChange={(e) => setBulkDeliverDate(e.target.value)}
                title="Delivery Date & Time"
                className="rounded-lg px-2.5 py-1.5 text-xs outline-none cursor-pointer flex-1 md:flex-none theme-input focus:border-blue-500 transition-all [color-scheme:light] dark:[color-scheme:dark]"
              />
            )}
          </div>

          {/* Row 2: actions */}
          <div className="flex items-center flex-wrap gap-1.5 md:gap-3">
            <button
              onClick={() => {
                if (!bulkStatus) {
                  toast.error("Please select a status first");
                  return;
                }
                bulkUpdateStatus(Number(bulkStatus));
              }}
              disabled={bulkActionLoading}
              className="!text-white border-none rounded-lg px-3 md:px-5 py-1.5 md:py-2 font-bold text-xs md:text-sm cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-60 flex items-center gap-1 whitespace-nowrap bg-emerald-600 hover:bg-emerald-700 shadow-sm"
            >
              <CheckCircle2 size={13} className="!text-white" />{" "}
              {bulkActionLoading ? "Applying..." : "Apply"}
            </button>

            <button
              onClick={() => {
                setBulkMoveId(null);
                setBulkMoveName("");
                setBulkMoveOpen(true);
              }}
              disabled={bulkActionLoading}
              title="Selected jobs ko dusre spot par le jao"
              className="!text-white border-none rounded-lg px-3 md:px-4 py-1.5 md:py-2 font-bold text-xs md:text-sm cursor-pointer transition-opacity hover:opacity-90 disabled:opacity-60 flex items-center gap-1 whitespace-nowrap bg-amber-600 hover:bg-amber-700 shadow-sm"
            >
              <MapPin size={13} className="!text-white" /> Move
            </button>

            <button
              onClick={openBulkWhatsApp}
              className="!text-white border-none rounded-lg px-3 md:px-4 py-1.5 md:py-2 font-bold text-xs md:text-sm cursor-pointer transition-opacity hover:opacity-90 flex items-center gap-1 whitespace-nowrap bg-[#25d366] hover:bg-[#20ba5a] shadow-sm"
            >
              <MessageCircle size={13} className="!text-white" /> WA Report
            </button>

            <button
              onClick={() => openCombinedInvoice("non_gst")}
              className="!text-white border-none rounded-lg px-3 md:px-4 py-1.5 md:py-2 font-bold text-xs md:text-sm cursor-pointer transition-opacity hover:opacity-90 flex items-center gap-1 whitespace-nowrap bg-slate-600 hover:bg-slate-700 shadow-sm"
            >
              <FileText size={13} className="!text-white" /> Estimate
            </button>

            <button
              onClick={() => {
                setSelectedIds(new Set());
                setBulkStatus("");
                setBulkDeliverDate("");
              }}
              className="bg-panel-2 hover:bg-panel-2 dark:bg-white/15 dark:hover:bg-white/25 text-app dark:text-white border border-app-2 dark:border-white/30 rounded-lg px-2.5 md:px-3.5 py-1.5 md:py-2 text-xs md:text-sm cursor-pointer transition-colors flex items-center gap-1 whitespace-nowrap"
            >
              <X size={13} /> Clear
            </button>
          </div>
        </div>
      )}

      {/* ── FAB (mobile) — saare client actions ek menu me ── */}
      <div
        ref={fabRef}
        className="md:hidden fixed bottom-[136px] right-4 z-[60] flex flex-col gap-3 items-end"
      >
        <button
          onClick={() => setFabOpen(!fabOpen)}
          className="w-12 h-12 bg-gradient-to-br from-blue-600 to-blue-700 rounded-full shadow-xl shadow-blue-500/30 flex items-center justify-center !text-white border border-blue-500/30 transition-all active:scale-95"
        >
          <Plus size={22} className={`transition-transform ${fabOpen ? "rotate-45" : ""}`} />
        </button>
        {fabOpen && (
          <div className="absolute bottom-14 right-0 bg-white dark:bg-panel border-2 border-blue-500/40 dark:border-blue-500/50 ring-1 ring-blue-500/30 dark:ring-blue-400/30 rounded-2xl shadow-2xl shadow-black/25 dark:shadow-blue-500/10 py-1.5 w-44 text-sm overflow-hidden">
            {[
              {
                href: `/clients/${client.id}/add-payment`,
                icon: CreditCard,
                label: "Add Payment",
                cls: "text-emerald-600 dark:text-emerald-400",
              },
              {
                href: `/jobs/new?client_id=${client.id}`,
                icon: Plus,
                label: "New Job",
                cls: "text-violet-600 dark:text-violet-400",
              },
              {
                href: `/clients/${client.id}/collect-emi`,
                icon: TrendingUp,
                label: "Collect EMI",
                cls: "text-orange-600 dark:text-orange-400",
              },
              {
                href: `/clients/${client.id}/give-loan`,
                icon: Banknote,
                label: "Give Loan",
                cls: "text-amber-600 dark:text-amber-400",
              },
            ].map(({ href, icon: Icon, label, cls }) => (
              <Link
                key={label}
                href={href}
                onClick={() => setFabOpen(false)}
                className="flex items-center gap-2.5 px-4 py-2.5 hover:bg-white/10 theme-heading transition-colors"
              >
                <Icon size={14} className={cls} /> {label}
              </Link>
            ))}
            <button
              onClick={() => {
                openDueModal();
                setFabOpen(false);
              }}
              className="flex items-center gap-2.5 px-4 py-2.5 hover:bg-white/10 theme-heading transition-colors w-full"
            >
              <Calendar size={14} className="text-red-600 dark:text-red-400" /> Set Due Date
            </button>
            {[
              {
                href: `/clients/${client.id}/edit`,
                icon: Edit3,
                label: "Edit Client",
                cls: "text-blue-600 dark:text-blue-400",
              },
              {
                href: `/clients/${client.id}/ledger-print`,
                icon: Printer,
                label: "Print Ledger",
                cls: "text-cyan-600 dark:text-cyan-400",
                newTab: true,
              },
            ].map(({ href, icon: Icon, label, cls, newTab }) => (
              <Link
                key={label}
                href={href}
                target={newTab ? "_blank" : undefined}
                onClick={() => setFabOpen(false)}
                className="flex items-center gap-2.5 px-4 py-2.5 hover:bg-white/10 theme-heading transition-colors"
              >
                <Icon size={14} className={cls} /> {label}
              </Link>
            ))}
            <hr className="my-1 border-app-2 dark:border-app" />
            <button
              onClick={() => {
                safeBack(router, "/clients");
                setFabOpen(false);
              }}
              className="flex items-center gap-2.5 px-4 py-2.5 hover:bg-white/10 theme-heading transition-colors w-full"
            >
              <ArrowLeft size={14} className="text-muted" /> Back
            </button>
          </div>
        )}
      </div>

      {/* ── BULK MOVE MODAL (jobs page parity) ── */}
      {bulkMoveOpen && (
        <div
          className="fixed inset-0 z-[70] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !bulkActionLoading && setBulkMoveOpen(false)}
        >
          <div
            className="w-full max-w-xs glass border border-[var(--glass-border)] rounded-2xl p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-1">
              <p className="font-black text-white text-sm flex items-center gap-1.5">
                <MapPin size={14} className="text-amber-400" /> Move {selectedIds.size} Job(s)
              </p>
              <button
                onClick={() => setBulkMoveOpen(false)}
                className="text-muted hover:text-white"
              >
                <X size={16} />
              </button>
            </div>
            <p className="text-[10px] text-muted-2 font-bold uppercase tracking-wider mb-3">
              Naya Spot chuno
            </p>
            <JobSpotPicker
              value={bulkMoveId}
              onSelect={(id, spot) => {
                setBulkMoveId(id);
                setBulkMoveName(spot?.name || "");
              }}
            />
            <button
              onClick={applyBulkMove}
              disabled={bulkMoveId == null || bulkActionLoading}
              className="mt-4 w-full bg-amber-600 hover:bg-amber-700 !text-white font-bold text-xs py-2.5 rounded-lg transition-colors disabled:opacity-50"
            >
              {bulkActionLoading ? "Moving…" : `${selectedIds.size} Job(s) Move karo`}
            </button>
          </div>
        </div>
      )}

      {/* ── PER-JOB SPOT EDIT MODAL ── */}
      {spotEditJob && (
        <div
          className="fixed inset-0 z-[70] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !savingSpot && setSpotEditJob(null)}
        >
          <div
            className="w-full max-w-xs glass border border-[var(--glass-border)] rounded-2xl p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-1">
              <p className="font-black text-white text-sm flex items-center gap-1.5">
                <MapPin size={14} className="text-amber-400" /> Spot — Job #{spotEditJob.job_id}
              </p>
              <button
                onClick={() => !savingSpot && setSpotEditJob(null)}
                className="text-muted hover:text-white"
              >
                <X size={16} />
              </button>
            </div>
            <p className="text-[10px] text-muted-2 font-bold uppercase tracking-wider mb-3">
              Is job ka spot chuno (ya hatao)
            </p>
            <JobSpotPicker
              value={spotPickId}
              onSelect={(id, spot) => {
                setSpotPickId(id);
                setSpotPickName(spot?.name || "");
              }}
            />
            <button
              onClick={handleSpotSave}
              disabled={savingSpot}
              className="mt-4 w-full bg-amber-600 hover:bg-amber-700 !text-white font-bold text-xs py-2.5 rounded-lg transition-colors disabled:opacity-50"
            >
              {savingSpot ? "Saving…" : "Spot Save karo"}
            </button>
          </div>
        </div>
      )}

      {/* ── WHATSAPP MODAL (PHP parity: jobs page) ── */}
      {waModal && (
        <WaPreviewModal
          title="Send WhatsApp Message"
          message={waText}
          onMessageChange={(v) => {
            setWaText(v);
            setWaEdited(true);
          }}
          onSend={() => sendBulkWA()}
          onClose={() => setWaModal(false)}
        />
      )}
      {cropperEl}
    </div>
  );
}
