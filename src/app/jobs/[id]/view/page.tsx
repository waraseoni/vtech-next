"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { supabase } from "@/lib/supabase";
import { useQuery } from "@tanstack/react-query";
import { useSystemInfo } from "@/lib/queries/system-info";
import { jobViewOptions, type JobDetail, type TransactionImage } from "@/lib/queries/job-view";
import { useJobViewSeed } from "./JobViewSeedProvider";
import { GeoPin } from "@/app/components/ViewOnlyBanner";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { safeBack } from "@/lib/utils";
import Image from "next/image";
import { safeImageSrc } from "@/lib/image-utils";
import {
  ArrowLeft,
  Wrench,
  User,
  Clock,
  Package,
  Settings2,
  AlertTriangle,
  CheckCircle2,
  IndianRupee,
  Printer,
  Edit,
  Trash2,
  Loader2,
  Box,
  Banknote,
  Send,
  Camera,
  Plus,
  X,
  CheckCircle,
  FileText,
  RefreshCw,
  Image as ImageIcon,
  Upload,
  Loader,
  ChevronLeft,
  ChevronRight,
  MapPin,
  ClipboardList,
} from "lucide-react";
import PageLoader from "@/components/PageLoader";
import { WaPreviewModalLazy as WaPreviewModal } from "@/components/WaPreviewModalLazy";
import Lightbox from "@/components/Lightbox";
import JobSpotPicker from "@/components/JobSpotPicker";
import DeviceIdentity from "@/components/DeviceIdentity";
import JobRequiredParts from "@/components/JobRequiredParts";
import WaitingPartsBadge from "@/components/WaitingPartsBadge";
import { fetchOpenPartCounts } from "@/lib/requiredParts";
import { dueLabel } from "@/lib/client-due";
import { expectsFault, faultFieldLabel } from "@/lib/serviceType";
import { jobReference } from "@/lib/jobReference";
import { logActivity } from "@/lib/activity";
import { substituteTemplate, firmVars, resolveTemplate } from "@/lib/whatsapp";
import { compressImage } from "@/lib/imageCompression";
import { openCamera } from "@/lib/nativeCamera";
import { JOB_STATUS } from "@/lib/status-colors";
import { logger } from "@/lib/logger";
import { toast } from "@/lib/toast";
import { requireAdmin } from "@/lib/requireAdmin";
import { useImageUpload } from "@/lib/useImageUpload";
import {
  fetchAllocationBills,
  recordPaymentWithAllocations,
} from "@/lib/payment-allocation-client";
import { isPaymentAllocationUiEnabled } from "@/lib/payment-allocation-flag";
import {
  deriveBillPaymentState,
  validatePaymentAllocations,
  type BillAllocationOption,
  type PaymentAllocationDraft,
} from "@/lib/payment-allocation";
import PaymentAllocationPicker from "@/app/components/PaymentAllocationPicker";
import PaymentStateBadge from "@/app/components/PaymentStateBadge";

// ─── IST HELPERS ─────────────────────────────────────────────────────────────
// Legacy PHP/MariaDB activity logs predate the Next.js handover (Aug 15, 2026)
// and use `user_id` = id from the PHP `users` table (id 4 = Vikram Jain). The
// new system uses 0 = Admin or mechanic_list.id (id 4 = Neelesh). Id spaces
// collide, so resolve names by date against this cutoff.
const LEGACY_CUTOFF_MS = new Date("2026-08-15T00:00:00.000Z").getTime();
function fmtDate(d: string | null) {
  if (!d) return "N/A";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(new Date(d));
}
function fmtDateTime(d: string | null) {
  if (!d) return "N/A";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(d));
}
// Compact PHP-style timestamp for timeline: "14/08 20:57"
function fmtLogTime(d: string | null) {
  if (!d) return "";
  const p = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(d));
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  return `${g("day")}/${g("month")} ${g("hour")}:${g("minute")}`;
}
function nowIST(): string {
  const p = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? "00";
  return `${g("year")}-${g("month")}-${g("day")}T${g("hour")}:${g("minute")}:${g("second")}+05:30`;
}
function todayISTStr(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const p: Record<string, string> = {};
  parts.forEach((x) => {
    p[x.type] = x.value;
  });
  return `${p.year}-${p.month}-${p.day}`;
}
// Convert ISO/DB date to YYYY-MM-DD for <input type="date">
function toDateInput(d: string | null): string {
  if (!d) return todayISTStr();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(d));
  const p: Record<string, string> = {};
  parts.forEach((x) => {
    p[x.type] = x.value;
  });
  return `${p.year}-${p.month}-${p.day}`;
}

// HH:MM (IST) - delivery pre-fill ke liye
function fmtTimeHM(d: string | null): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(d ?? Date.now()));
}

// ─── TYPES ───────────────────────────────────────────────────────────────────
interface ActivityEntry {
  id: number;
  user_id: number | string;
  action: string;
  module?: string;
  details: string;
  date_created: string;
  geo_lat?: number | null;
  geo_lng?: number | null;
  geo_distance_m?: number | null;
}

// ─── STATUS CONFIG ────────────────────────────────────────────────────────────
const STATUS_MAP: Record<
  number,
  {
    label: string;
    explanation: string;
    cls: string;
    badgeColor: string; // Bootstrap-like color name for PHP-style badge
  }
> = {
  0: { label: "Pending", explanation: "Kaam shuru nahi hua hai", badgeColor: "secondary", cls: "" },
  1: {
    label: "On-Progress",
    explanation: "Kaam chal raha hai, jald ready hoga",
    badgeColor: "primary",
    cls: "",
  },
  2: { label: "Done", explanation: "Kaam pura ho gaya hai", badgeColor: "info", cls: "" },
  3: { label: "Paid", explanation: "Bill chuka diya gaya hai", badgeColor: "success", cls: "" },
  4: {
    label: "Cancelled",
    explanation: "Transaction radd kar diya gaya hai",
    badgeColor: "danger",
    cls: "",
  },
  5: {
    label: "Delivered",
    explanation: "Aapko item mil chuka hai",
    badgeColor: "warning",
    cls: "",
  },
};
Object.entries(JOB_STATUS).forEach(([k, v]) => {
  if (STATUS_MAP[Number(k)]) STATUS_MAP[Number(k)].cls = v.cls;
});

// PHP-style badge colors mapped to Tailwind
const BADGE_COLORS: Record<string, { bg: string; text: string; border: string }> = {
  secondary: { bg: "bg-slate-600", text: "text-white", border: "border-slate-700" },
  primary: { bg: "bg-blue-600", text: "text-white", border: "border-blue-700" },
  info: { bg: "bg-cyan-500", text: "text-white", border: "border-cyan-600" },
  success: { bg: "bg-green-600", text: "text-white", border: "border-green-700" },
  danger: { bg: "bg-red-600", text: "text-white", border: "border-red-700" },
  warning: { bg: "bg-yellow-500", text: "text-app", border: "border-yellow-600" },
};

const DEL_STATUS: Record<number, string> = { 0: "In Shop", 1: "Delivered" };
const FIRM = {
  name: "V-Technologies",
  contact: "9179105875",
  address: "Jabalpur",
  owner: "Vikram Jain",
};

// Step C UI kill-switch: OFF par purana direct job_id write hi chalega.
const ALLOC_UI = isPaymentAllocationUiEnabled();

// Job status → WhatsApp template key (PHP: pending=0, repairing=1, ready=2, delivered=3/5, cancelled=4)
const STATUS_WA_KEY: Record<number, string> = {
  0: "whatsapp_status_pending",
  1: "whatsapp_status_repairing",
  2: "whatsapp_status_ready",
  3: "whatsapp_status_delivered",
  4: "whatsapp_status_cancelled",
  5: "whatsapp_status_delivered",
};

// ─── FIELDSET COMPONENT (PHP jaisi styling) ───────────────────────────────────
function Fieldset({
  title,
  icon: Icon,
  children,
  color = "primary",
}: {
  title: string;
  icon?: React.ElementType;
  children: React.ReactNode;
  color?: "primary" | "success" | "info" | "danger";
}) {
  const colors = {
    primary: "text-blue-400 border-blue-500/30",
    success: "text-emerald-400 border-emerald-500/30",
    info: "text-cyan-400 border-cyan-500/30",
    danger: "text-red-400 border-red-500/30",
  };
  return (
    <fieldset
      className={`border-2 min-w-0 ${colors[color].split(" ")[1]} rounded-lg bg-panel-2 mb-4`}
    >
      <legend
        className={`px-3 py-1 text-sm font-bold ${colors[color].split(" ")[0]} ml-3 flex items-center gap-1.5`}
      >
        {Icon && <Icon size={14} />}
        {title}
      </legend>
      <div className="px-4 pb-4 pt-1">{children}</div>
    </fieldset>
  );
}

// ─── INFO ROW ─────────────────────────────────────────────────────────────────
function InfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <p className="mb-1.5 text-sm">
      <span className="font-semibold text-muted">{label}:</span>{" "}
      <span className="text-app-2">{value}</span>
    </p>
  );
}

// ─── MAIN PAGE ────────────────────────────────────────────────────────────────
export default function JobDetailsPage() {
  const params = useParams();
  const router = useRouter();
  const jobId = params.id as string;

  // Server layout (RSC) ne ye snapshot bheja hai — state seed se init karo
  // taaki pehla client render hi final data ho (effect/loader flash na ho).
  const numId = Number(jobId?.trim());
  const validId = Boolean(jobId) && Number.isFinite(numId) && numId > 0;
  const viewSeed = useJobViewSeed();
  const seedSnap = viewSeed && validId && viewSeed.job.id === numId ? viewSeed : undefined;

  const [job, setJob] = useState<JobDetail | null>(seedSnap?.job ?? null);
  const [images, setImages] = useState<TransactionImage[]>(seedSnap?.images ?? []);
  const [activityLogs, setActivityLogs] = useState<ActivityEntry[]>([]);
  const [userNames, setUserNames] = useState<Record<string, string>>({});
  const [deleting, setDeleting] = useState(false);
  const [waitOpen, setWaitOpen] = useState(0);

  useEffect(() => {
    const numId = Number(jobId?.trim());
    if (!Number.isFinite(numId) || numId <= 0) return;
    let alive = true;
    fetchOpenPartCounts([numId])
      .then((m) => {
        if (alive) setWaitOpen(m.get(numId) ?? 0);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [jobId, job?.status]);

  // ── Spot picker (Locate row — "Change") ─────────────────────────
  const [showSpotModal, setShowSpotModal] = useState(false);
  const [spotPickId, setSpotPickId] = useState<number | null>(null);
  const [spotPickName, setSpotPickName] = useState("");
  const [savingSpot, setSavingSpot] = useState(false);

  // ── Item photo upload/delete ─────────────────────────────────
  const [uploading, setUploading] = useState(false);
  const [photoErr, setPhotoErr] = useState("");
  const [imgPopup, setImgPopup] = useState(false);
  // Item photo par click → zoom lightbox (index of images[])
  const [zoomIdx, setZoomIdx] = useState<number | null>(null);
  const [editingPhoto, setEditingPhoto] = useState(false);
  const imgInputRef = useRef<HTMLInputElement>(null);
  const imgCamInputRef = useRef<HTMLInputElement>(null);
  const { openCropper, cropperEl } = useImageUpload();

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = "";
    if (files.length === 0 || !job) return;
    setUploading(true);
    setPhotoErr("");
    try {
      // Pick → har photo crop (Cancel = baaki chhod do) → compress → upload
      const picked: File[] = [];
      for (const f of files) {
        const out = await openCropper(f, { title: "Item Photo", maxDim: 1600 });
        if (!out) break;
        picked.push(out);
      }
      if (picked.length === 0) {
        setUploading(false);
        return;
      }
      const numId = Number(jobId?.trim());
      const compressed = await Promise.all(picked.map((f) => compressImage(f)));
      const over = compressed.filter((c) => c.bytes > 100 * 1024);
      if (over.length > 0) {
        setPhotoErr(
          `${over.length} image(s) abhi bhi 100KB se bade hain — kam resolution try karein`
        );
        setUploading(false);
        return;
      }
      const fd = new FormData();
      fd.append("action", "upload");
      fd.append("transactionId", String(numId));
      compressed.forEach((c) => fd.append("files", c.file));
      const res = await fetch("/api/job-images", { method: "POST", body: fd });
      const json = await res.json();
      if (json.status !== "success") throw new Error(json.msg || "Upload failed");
      setImages((prev) => [...(json.uploaded as TransactionImage[]), ...prev]);
      setUploading(false);
    } catch (err: unknown) {
      setPhotoErr(err instanceof Error ? err.message : "Upload failed");
      setUploading(false);
    }
  };

  const handleImageDelete = async (img: TransactionImage) => {
    if (!confirm("Kya aap ye photo delete karna chahte hain?")) return;
    setPhotoErr("");
    try {
      const fd = new FormData();
      fd.append("action", "delete");
      fd.append("transactionId", String(Number(jobId?.trim())));
      fd.append("imageId", String(img.id));
      fd.append("imagePath", img.image_path);
      const res = await fetch("/api/job-images", { method: "POST", body: fd });
      const json = await res.json();
      if (json.status !== "success") throw new Error(json.msg || "Delete failed");
      setImages((prev) => prev.filter((i) => i.id !== img.id));
    } catch (err: unknown) {
      setPhotoErr(err instanceof Error ? err.message : "Delete failed");
    }
  };

  // Photo edit: lightbox band → download → crop → nayi upload → purani row delete
  const editItemPhoto = async () => {
    const idx = zoomIdx;
    const img = idx !== null ? images[idx] : null;
    if (!img || editingPhoto) return;
    setZoomIdx(null);
    setEditingPhoto(true);
    setPhotoErr("");
    try {
      const src = safeImageSrc(img.image_path);
      const res = await fetch(src);
      if (!res.ok) throw new Error("Photo download fail");
      const blob = await res.blob();
      const file = new File([blob], img.image_path.split("/").pop() || "photo.jpg", {
        type: blob.type || "image/jpeg",
      });
      const cropped = await openCropper(file, { title: "Edit Item Photo", maxDim: 1600 });
      if (!cropped) return;
      const compressed = await compressImage(cropped);
      if (compressed.bytes > 100 * 1024) {
        setPhotoErr("Cropped image abhi bhi 100KB se badi hai — kam resolution try karein");
        return;
      }
      const numId = Number(jobId?.trim());
      const fd = new FormData();
      fd.append("action", "upload");
      fd.append("transactionId", String(numId));
      fd.append("files", compressed.file);
      const upRes = await fetch("/api/job-images", { method: "POST", body: fd });
      const upJson = await upRes.json();
      if (upJson.status !== "success") throw new Error(upJson.msg || "Upload failed");
      const newImg = (upJson.uploaded as TransactionImage[])[0];
      if (!newImg) throw new Error("Upload failed");
      setImages((prev) => prev.map((im, i) => (i === idx ? newImg : im)));
      // Purani row best-effort delete (nayi photo save ho chuki hai)
      const dfd = new FormData();
      dfd.append("action", "delete");
      dfd.append("transactionId", String(numId));
      dfd.append("imageId", String(img.id));
      dfd.append("imagePath", img.image_path);
      fetch("/api/job-images", { method: "POST", body: dfd }).catch(() => {});
    } catch (err: unknown) {
      setPhotoErr(err instanceof Error ? err.message : "Edit failed");
    } finally {
      setEditingPhoto(false);
      setZoomIdx(idx); // updated photo ke saath lightbox wapas
    }
  };

  // Status modal
  const [showStatusModal, setShowStatusModal] = useState(false);
  // Sprint 3 #14: WA preview (direct open nahi)
  const [waPreview, setWaPreview] = useState<{ phone: string; msg: string } | null>(null);
  const [newStatus, setNewStatus] = useState(seedSnap?.job.status ?? 0);
  const [deliveryDate, setDeliveryDate] = useState(
    seedSnap ? toDateInput(seedSnap.job.date_completed) : ""
  ); // for Delivered status
  const [deliveryTime, setDeliveryTime] = useState(
    seedSnap ? fmtTimeHM(seedSnap.job.date_completed) : ""
  ); // HH:MM
  const [updatingStatus, setUpdatingStatus] = useState(false);

  // Payment modal
  const [showPayModal, setShowPayModal] = useState(false);
  const [payAmount, setPayAmount] = useState("");
  const [payDiscount, setPayDiscount] = useState("0");
  const [payMode, setPayMode] = useState("Cash");
  const [payType, setPayType] = useState("Full");
  const [payBillNo, setPayBillNo] = useState("");
  const [payDate, setPayDate] = useState(todayISTStr());
  const [payRemarks, setPayRemarks] = useState("");
  const [savingPay, setSavingPay] = useState(false);
  // Step C: is job ka allocation-backed bill + payment draft.
  const [allocBills, setAllocBills] = useState<BillAllocationOption[]>([]);
  const [billErr, setBillErr] = useState("");
  const [payAllocations, setPayAllocations] = useState<PaymentAllocationDraft[]>([]);
  const [allocTouched, setAllocTouched] = useState(false);
  const billFetchSeq = useRef(0);

  // ── ACTIVITY LOG ────────────────────────────────────────────────────────────
  // Fetches activity history for this job from BOTH modules:
  //   - 'Jobs' (new Next.js system logs)
  //   - 'Transactions' (legacy PHP system logs — already in the same table)
  const loadActivity = useCallback(
    async (row: { id: number; job_id?: string; user_id?: number } | null) => {
      if (!row) {
        setActivityLogs([]);
        return;
      }
      const jobIdStr = String(row.id);
      const jobNoStr = String(row.job_id ?? "").trim();
      const metaIds = jobNoStr && jobNoStr !== jobIdStr ? [jobIdStr, jobNoStr] : [jobIdStr];
      const { data: actRows, error: actErr } = await supabase
        .from("activity_logs")
        .select(
          "id, user_id, action, module, details, date_created, geo_lat, geo_lng, geo_distance_m"
        )
        .in("module", ["Jobs", "Transactions"])
        .in("meta_id", metaIds)
        .order("date_created", { ascending: false })
        .limit(60);
      if (actErr) {
        logger.warn("activity fetch:", actErr.message);
      }

      const actList = (actRows || []).filter((a) => a.action && a.date_created) as ActivityEntry[];
      setActivityLogs(actList);
      // User names: resolve via server route (users table is RLS-blocked for anon).
      //   Legacy PHP/MariaDB logs (all modules, before Aug 15 2026) → `users` table
      //   New system logs → 0 = Admin, else mechanic_list
      //   Also include job creator (job.user_id) so "Job Created" shows a name.
      const userIds = [
        ...new Set(
          [...actList.map((a) => Number(a.user_id)), row.user_id ? Number(row.user_id) : 0].filter(
            (n) => n > 0
          )
        ),
      ];
      if (userIds.length > 0) {
        try {
          const res = await fetch(`/api/activity-users?ids=${userIds.join(",")}`);
          const json = await res.json();
          const nm: Record<string, string> = {};
          (actList || []).forEach((a) => {
            const id = String(a.user_id);
            const isLegacy = new Date(a.date_created).getTime() < LEGACY_CUTOFF_MS;
            if (Number(a.user_id) === 0) {
              nm[id] = "Admin";
            } else if (isLegacy && json.users?.[id]) {
              nm[id] = json.users[id];
            } else if (json.mechanics?.[id]) {
              nm[id] = json.mechanics[id];
            } else if (json.users?.[id]) {
              nm[id] = json.users[id];
            } else {
              nm[id] = `User #${id}`;
            }
          });
          // Also map job creator name (row.user_id) — not in actList
          const creatorId = row.user_id ? String(row.user_id) : "";
          if (creatorId && !nm[creatorId] && Number(creatorId) > 0) {
            nm[creatorId] =
              json.mechanics?.[creatorId] || json.users?.[creatorId] || `User #${creatorId}`;
          }
          setUserNames(nm);
        } catch (err) {
          logger.warn("activity user-name fetch:", err);
        }
      }
    },
    []
  );

  // ── DATA (React Query cache + RSC seed) ───────────────────────────────────
  const {
    data: snap,
    isPending,
    isError,
    refetch,
  } = useQuery({
    ...jobViewOptions(numId),
    enabled: validId,
    initialData: seedSnap,
  });

  const loading = isPending;
  const userRole = snap?.userRole ?? "staff";
  const firmInfo = useSystemInfo();
  const prevJob = snap?.prevJob ?? null;
  const nextJob = snap?.nextJob ?? null;
  const client = snap?.client ?? null;
  const mechanic = snap?.mechanic ?? null;
  const products = snap?.products ?? [];
  const services = snap?.services ?? [];

  useEffect(() => {
    if (jobId && !validId) router.push("/jobs");
  }, [jobId, validId, router]);

  useEffect(() => {
    if (isError) router.push("/jobs");
  }, [isError, router]);

  // Snapshot -> local state. job/images user ke action se patch hote hain
  // isliye state me rakhe; baaki sab snapshot se derived hain.
  useEffect(() => {
    if (!snap) return;
    setJob(snap.job);
    setImages(snap.images);
    setNewStatus(snap.job.status);
    setDeliveryDate(toDateInput(snap.job.date_completed));
    setDeliveryTime(fmtTimeHM(snap.job.date_completed));
  }, [snap]);

  // Step C: client ke bills (allocation-backed). Error non-blocking — purana
  // payment flow / job bill fallback chalte rehte hain.
  const loadAllocationBills = useCallback(async (clientId: number) => {
    const seq = ++billFetchSeq.current;
    try {
      const list = await fetchAllocationBills(clientId);
      if (seq !== billFetchSeq.current) return;
      setAllocBills(list);
      setBillErr("");
    } catch (err) {
      if (seq !== billFetchSeq.current) return;
      setAllocBills([]);
      setBillErr(err instanceof Error ? err.message : "Bills load nahi ho paye");
    }
  }, []);

  useEffect(() => {
    if (!ALLOC_UI || !client?.id) {
      setAllocBills([]);
      setBillErr("");
      return;
    }
    void loadAllocationBills(client.id);
  }, [client?.id, loadAllocationBills]);

  const netPay = Math.max(
    0,
    Math.round(((parseFloat(payAmount) || 0) + (parseFloat(payDiscount) || 0)) * 100) / 100
  );
  const thisJobBill =
    allocBills.find((b) => b.sourceType === "job" && b.sourceId === job?.id) ?? null;

  // Amount type karte hi is job ke liye draft prefill — user ne chhuya to dubara
  // nahi badalte (manual split/amount safe).
  useEffect(() => {
    if (!ALLOC_UI || !showPayModal || allocTouched || !job || netPay <= 0) return;
    const remaining = thisJobBill ? Math.max(0, thisJobBill.remaining) : Math.max(0, job.amount);
    const amount = Math.min(netPay, remaining);
    setPayAllocations(
      amount > 0
        ? [
            {
              sourceType: "job",
              sourceId: job.id,
              amount,
              sourceCode: job.job_id,
              label: `Job #${job.job_id}`,
            },
          ]
        : []
    );
  }, [showPayModal, allocTouched, netPay, job, thisJobBill]);

  // Job/ya status badla -> activity timeline refresh.
  useEffect(() => {
    if (job) loadActivity(job);
  }, [job, loadActivity]);
  // ── WHATSAPP ───────────────────────────────────────────────────────────────
  const sendWA = () => {
    if (!job || !client) return;
    const phone = client.contact?.replace(/\D/g, "");
    if (!phone || phone.length < 10) {
      toast.error("Valid mobile number nahi mila!");
      return;
    }
    const name = [client.firstname, client.middlename, client.lastname].filter(Boolean).join(" ");
    const amt = (job.amount || 0).toLocaleString("en-IN");
    const key = STATUS_WA_KEY[job.status] || "whatsapp_status_pending";
    const tpl = resolveTemplate(firmInfo, key);
    const msg = substituteTemplate(tpl, {
      client_name: name,
      item: job.item,
      // Naye template me {{service_type}} ho to bhar dete hain; purane templates
      // par koi asar nahi (unknown keys substituteTemplate ignore karta hai).
      service_type: job.service_type_name ?? "",
      job_id: job.job_id,
      code: job.code,
      amount: amt,
      ...firmVars(firmInfo),
    });
    // Sprint 3 #14: preview modal se guzro — direct open nahi
    setWaPreview({ phone, msg });
  };

  // ── UPDATE STATUS ──────────────────────────────────────────────────────────
  const handleStatusUpdate = async () => {
    if (!job) return;
    setUpdatingStatus(true);
    const updates: Record<string, unknown> = {
      status: newStatus,
      date_updated: nowIST(),
    };
    // Delivery date: use user-provided date+time when status = 5
    if (newStatus === 5) {
      const dateStr = deliveryDate || todayISTStr();
      const timeStr = deliveryTime || "00:00";
      // Combine date + time with IST offset
      updates.date_completed = `${dateStr}T${timeStr}:00+05:30`;
      // Delivery par spot khali karna? (jobs list ke bulk action jaisa hi)
      if (job.uniq_id || job.location_id) {
        if (
          window.confirm(
            `Item client ko deliver ho raha hai — uski location (spot "${job.uniq_id}") bhi khali kar dein?`
          )
        ) {
          updates.uniq_id = "";
          updates.location_id = null;
        }
      }
    }
    const { error } = await supabase.from("transaction_list").update(updates).eq("id", job.id);
    if (error) {
      toast.error("Status update failed: " + error.message);
    } else {
      setJob({ ...job, ...updates } as JobDetail);
      // PERF: log sirf audit hai — modal ko block nahi karta (3 RTT fire-and-forget).
      void logActivity(
        "Updated Job Status",
        "Jobs",
        job.job_id,
        `Job #${job.job_id} | ${STATUS_MAP[job.status]?.label} → ${STATUS_MAP[newStatus]?.label} | ${job.item}`
      );
      toast.success(`Status "${STATUS_MAP[newStatus]?.label}" update ho gaya!`);
      setShowStatusModal(false);
    }
    setUpdatingStatus(false);
  };

  // ── CHANGE SPOT (Locate row — JobSpotPicker) ─────────────────────────────
  const openSpotPicker = () => {
    if (!job) return;
    setSpotPickId(job.location_id ?? null);
    setSpotPickName(job.uniq_id || "");
    setShowSpotModal(true);
  };

  const handleSpotSave = async () => {
    if (!job) return;
    setSavingSpot(true);
    const updates = {
      location_id: spotPickId,
      uniq_id: spotPickName,
      date_updated: nowIST(),
    };
    const { error } = await supabase.from("transaction_list").update(updates).eq("id", job.id);
    if (error) {
      toast.error("Spot update failed: " + error.message);
    } else {
      setJob({ ...job, ...updates } as JobDetail);
      void logActivity(
        "Moved Job Item",
        "Jobs",
        job.job_id,
        `Job #${job.job_id} → ${spotPickName || "No Spot"} | ${job.item}`
      );
      toast.success("Spot update ho gaya!");
      setShowSpotModal(false);
    }
    setSavingSpot(false);
  };

  // ── ADD PAYMENT ────────────────────────────────────────────────────────────
  const openPayModal = () => {
    setPayAllocations([]);
    setAllocTouched(false);
    setShowPayModal(true);
    if (ALLOC_UI && client?.id) void loadAllocationBills(client.id);
  };

  const handleAddPayment = async () => {
    if (!client || !job) return;
    const amt = parseFloat(payAmount);
    const disc = parseFloat(payDiscount) || 0;
    if (isNaN(amt) || amt <= 0) {
      toast.error("Valid amount enter karo!");
      return;
    }
    setSavingPay(true);
    try {
      if (ALLOC_UI) {
        // RPC is job allocation se legacy `job_id` bhi apne aap bhar deta hai.
        const checked = validatePaymentAllocations(payAllocations, netPay);
        if (!checked.ok) {
          toast.error(checked.errors.join(" "));
          setSavingPay(false);
          return;
        }
        const saved = await recordPaymentWithAllocations({
          clientId: client.id,
          amount: amt,
          discount: disc,
          paymentDate: payDate || todayISTStr(),
          paymentMode: payMode,
          paymentType: payType,
          remarks: payRemarks.trim() || null,
          allocations: checked.allocations,
        });
        if (saved.unallocated > 0) {
          toast.success(`Payment save ho gayi! ₹${saved.unallocated.toFixed(2)} on account.`);
        } else {
          toast.success("Payment save ho gayi!");
        }
      } else {
        // Kill-switch OFF: purana direct write (job_id ke saath).
        const { error } = await supabase.from("client_payments").insert({
          client_id: client.id,
          job_id: job.job_id,
          amount: amt,
          discount: disc,
          payment_mode: payMode,
          payment_type: payType,
          bill_no: payBillNo.trim() || null,
          remarks: payRemarks.trim() || null,
          payment_date: payDate || `${todayISTStr()}T00:00:00+05:30`,
        });
        if (error) throw new Error(error.message);
        toast.success("Payment save ho gayi!");
      }

      void logActivity(
        "Added Job Payment",
        "Jobs",
        job.job_id,
        `Job #${job.job_id} | ₹${amt} (${payMode}, ${payType}) | Client: ${client.firstname} ${client.lastname}`
      );
      setShowPayModal(false);
      setPayAmount("");
      setPayDiscount("0");
      setPayRemarks("");
      setPayBillNo("");
      setPayType("Full");
      setPayDate(todayISTStr());
      setPayAllocations([]);
      setAllocTouched(false);
      void refetch();
      if (ALLOC_UI) void loadAllocationBills(client.id);
    } catch (err) {
      toast.error("Payment save nahi hua: " + (err instanceof Error ? err.message : "unknown"));
    } finally {
      setSavingPay(false);
    }
  };

  // ── DELETE ─────────────────────────────────────────────────────────────────
  const handleDelete = async () => {
    if (!requireAdmin(userRole, "delete")) return;
    if (!confirm("Kya aap pakka is job ko delete karna chahte hain?")) return;
    setDeleting(true);
    const { error } = await supabase
      .from("transaction_list")
      .update({ del_status: 1 })
      .eq("id", jobId);
    if (!error) {
      void logActivity(
        "Deleted Job",
        "Jobs",
        job?.job_id,
        `Job #${job?.job_id} | ${job?.item || "Unknown"} | Client: ${client?.firstname || ""} ${client?.lastname || ""}`
      );
      router.replace("/jobs");
    } else {
      toast.error("Delete failed!");
      setDeleting(false);
    }
  };

  // ── PRINT ──────────────────────────────────────────────────────────────────
  const handlePrint = () => {
    if (!job) return;
    const faultRequired = expectsFault({ expects_fault: job.service_type_expects_fault });
    const svcHtml =
      services.length > 0
        ? `<table border="1" style="border-collapse:collapse;width:100%;margin:8px 0"><thead><tr style="background:#001f3f;color:#fff"><th style="padding:6px">Service</th><th style="padding:6px;text-align:right">Price</th></tr></thead><tbody>${services.map((s) => `<tr><td style="padding:5px">${s.service_name || s.service_id}</td><td style="padding:5px;text-align:right">Rs.${s.price.toFixed(2)}</td></tr>`).join("")}</tbody></table>`
        : "";
    const prodHtml =
      products.length > 0
        ? `<table border="1" style="border-collapse:collapse;width:100%;margin:8px 0"><thead><tr style="background:#001f3f;color:#fff"><th style="padding:6px">Product</th><th style="padding:6px;text-align:center">Qty</th><th style="padding:6px;text-align:right">Price</th><th style="padding:6px;text-align:right">Total</th></tr></thead><tbody>${products.map((p) => `<tr><td style="padding:5px">${p.product_name || p.product_id}</td><td style="padding:5px;text-align:center">${p.qty}</td><td style="padding:5px;text-align:right">Rs.${p.price.toFixed(2)}</td><td style="padding:5px;text-align:right">Rs.${(p.qty * p.price).toFixed(2)}</td></tr>`).join("")}</tbody></table>`
        : "";
    const win = window.open("", `Bill_${job.job_id}`, "width=900,height=700");
    if (!win) {
      toast.warning("Popup blocked! Browser mein allow karo.");
      return;
    }
    win.document
      .write(`<!DOCTYPE html><html><head><meta charset="utf-8"/><title>Job Bill - ${job.job_id}</title>
<style>*{box-sizing:border-box;margin:0;padding:0}body{font-family:Arial,sans-serif;font-size:13px;color:#333;padding:20px}
h1{font-size:18px;font-weight:900;color:#001f3f;margin-bottom:2px}h2{font-size:12px;color:#555;margin-bottom:10px}
hr{border:1px solid #001f3f;margin:8px 0}.total{font-size:16px;font-weight:900;margin-top:12px;color:#155724}
@page{margin:1cm;size:A4}</style></head><body>
<h1>${firmInfo.name || FIRM.name}</h1><h2>${firmInfo.owner || FIRM.owner} | ${firmInfo.address || FIRM.address} | ${firmInfo.contact || FIRM.contact}</h2><hr/>
<p><b>Job ID:</b> ${job.job_id}&nbsp;&nbsp;<b>Code:</b> ${job.code}&nbsp;&nbsp;<b>Status:</b> ${STATUS_MAP[job.status]?.label}</p>
<p><b>Client:</b> ${[client?.firstname, client?.middlename, client?.lastname].filter(Boolean).join(" ")}&nbsp;&nbsp;<b>Contact:</b> ${client?.contact || ""}</p>
<p><b>Item:</b> ${job.item}${job.service_type_name ? `&nbsp;&nbsp;<b>Service Type:</b> ${job.service_type_name}` : ""}</p>
<p><b>${faultFieldLabel(faultRequired).replace(" *", "")}:</b> ${job.fault}</p>
<p><b>Mechanic:</b> ${mechanic ? [mechanic.firstname, mechanic.middlename, mechanic.lastname].filter(Boolean).join(" ") : "N/A"}&nbsp;&nbsp;<b>Date:</b> ${fmtDate(job.date_created)}</p>
${job.date_completed ? `<p><b>Delivered:</b> ${fmtDateTime(job.date_completed)}</p>` : ""}
${svcHtml}${prodHtml}
<p class="total">Total Bill Amount: Rs.${job.amount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</p>
</body></html>`);
    win.document.close();
    win.onload = () => {
      win.print();
      win.onafterprint = () => win.close();
    };
    setTimeout(() => {
      if (win && !win.closed) {
        win.print();
        win.onafterprint = () => win.close();
      }
    }, 800);
  };

  // ── LOADING ────────────────────────────────────────────────────────────────
  if (loading)
    return <PageLoader icon={ClipboardList} label="loading transaction..." tone="blue" />;
  if (!job) return null;

  const st = STATUS_MAP[job.status] || STATUS_MAP[0];
  const badge = BADGE_COLORS[st.badgeColor];
  // Money state workflow status se alag — badge sirf allocation-backed bills se.
  const moneyBill = thisJobBill ?? {
    sourceType: "job" as const,
    sourceId: job.id,
    sourceCode: job.job_id,
    label: `Job #${job.job_id}`,
    billed: job.amount,
    received: 0,
    remaining: job.amount,
    state: deriveBillPaymentState(job.amount, 0),
  };
  const moneyState = moneyBill.state;
  const viewFaultRequired = expectsFault({ expects_fault: job.service_type_expects_fault });
  const clientName = client
    ? [client.firstname, client.middlename, client.lastname].filter(Boolean).join(" ")
    : `Client #${job.client_name}`;
  // Client ka poora outstanding — jobs list ke badge jaisa hi calculation
  const clientDue = dueLabel(snap?.clientDue ?? 0);
  const clientDueCls =
    clientDue.type === "due"
      ? "bg-red-500/15 text-red-400 border-red-500/30"
      : clientDue.type === "advance"
        ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
        : "bg-slate-700/50 text-muted border-muted/30";
  const mechName = mechanic
    ? [mechanic.firstname, mechanic.middlename, mechanic.lastname].filter(Boolean).join(" ")
    : null;
  const productsTotal = products.reduce((s, p) => s + p.price * p.qty, 0);
  const servicesTotal = services.reduce((s, s2) => s + s2.price, 0);

  // ── RENDER ─────────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-app font-sans">
      {/* ── PAGE CONTENT ─────────────────────────────────────────────────────── */}
      <div className="py-4 px-3 md:px-6 text-app-2">
        <div className="max-w-5xl mx-auto">
          {/* Card */}
          <div className="bg-panel rounded shadow-sm border border-app">
            {/* Card Header — PHP style navy */}
            <div className="bg-app text-white rounded-t px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-app">
              <h5 className="font-bold text-base flex items-center gap-2 m-0">
                <FileText size={16} />
                Transaction Details — {job.job_id} ({job.code})
                {job.status <= 3 && waitOpen > 0 && <WaitingPartsBadge count={waitOpen} />}
              </h5>
              <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center sm:flex-wrap">
                <Link
                  href={`/clients/${job.client_name}/view`}
                  className="flex items-center justify-center gap-1.5 bg-cyan-600 hover:bg-cyan-700 text-white px-3 py-1.5 rounded text-xs font-semibold no-underline transition-colors"
                >
                  <User size={12} /> View Client
                </Link>
                <Link
                  href={`/api/print-bill?job_id=${job.job_id}&bill_type=gst`}
                  target="_blank"
                  className="flex items-center justify-center gap-1.5 bg-green-600 hover:bg-green-700 text-white px-3 py-1.5 rounded text-xs font-semibold no-underline transition-colors"
                >
                  <FileText size={12} /> GST Bill
                </Link>
                <Link
                  href={`/api/print-bill?job_id=${job.job_id}&type=thermal`}
                  target="_blank"
                  className="flex items-center justify-center gap-1.5 bg-slate-700 hover:bg-slate-800 text-white px-3 py-1.5 rounded text-xs font-semibold no-underline transition-colors"
                >
                  <Printer size={12} /> Thermal Receipt
                </Link>
                <button
                  onClick={handlePrint}
                  className="flex items-center justify-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded text-xs font-semibold transition-colors"
                >
                  <Printer size={12} /> Print Bill
                </button>
                <button
                  onClick={() => safeBack(router, "/jobs")}
                  className="col-span-2 flex items-center justify-center gap-1.5 bg-slate-600 hover:bg-slate-700 text-white border border-muted px-3 py-1.5 rounded text-xs font-semibold transition-colors sm:col-span-1"
                >
                  <ArrowLeft size={12} /> Back
                </button>
                <button
                  onClick={() => prevJob && router.push(`/jobs/${prevJob.id}/view`)}
                  disabled={!prevJob}
                  title={prevJob ? `Job ${prevJob.job_id}` : "No previous job"}
                  className="flex items-center justify-center gap-1.5 bg-slate-700 hover:bg-slate-600 text-white border border-muted px-3 py-1.5 rounded text-xs font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ChevronLeft size={12} /> Prev
                </button>
                <button
                  onClick={() => nextJob && router.push(`/jobs/${nextJob.id}/view`)}
                  disabled={!nextJob}
                  title={nextJob ? `Job ${nextJob.job_id}` : "No next job"}
                  className="flex items-center justify-center gap-1.5 bg-slate-700 hover:bg-slate-600 text-white border border-muted px-3 py-1.5 rounded text-xs font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Next <ChevronRight size={12} />
                </button>
              </div>
            </div>

            {/* Card Body */}
            <div className="p-4 text-app-2">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                {/* ── LEFT COLUMN (7/12) ─────────────────────────────────── */}
                <div className="lg:col-span-7 lg:border-r lg:border-app lg:pr-4 min-w-0">
                  {/* Client + Job Info row */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-2">
                    {/* Client Info */}
                    <Fieldset title="Client Information" icon={User} color="primary">
                      <InfoRow
                        label="Name"
                        value={
                          <span className="inline-flex flex-wrap items-center gap-2">
                            <Link
                              href={`/clients/${job.client_name}/view`}
                              className="text-blue-400 font-semibold hover:underline"
                            >
                              {clientName}
                            </Link>
                            <span
                              className={`border px-1.5 py-0.5 rounded-full text-[9px] font-bold ${clientDueCls}`}
                              title="Client ka total outstanding balance (jobs + direct sales + loans − payments)"
                            >
                              {clientDue.type === "due"
                                ? `Due ₹${clientDue.amount.toFixed(0)}`
                                : clientDue.type === "advance"
                                  ? `Adv ₹${clientDue.amount.toFixed(0)}`
                                  : "Bal 0"}
                            </span>
                          </span>
                        }
                      />
                      {client?.contact && (
                        <InfoRow
                          label="Contact"
                          value={
                            <a href={`tel:${client.contact}`} className="text-blue-400">
                              {client.contact}
                            </a>
                          }
                        />
                      )}
                      {client?.address && (
                        <InfoRow
                          label="Address"
                          value={<span className="text-muted text-xs">{client.address}</span>}
                        />
                      )}
                      {client?.email && (
                        <InfoRow
                          label="Email"
                          value={<span className="text-muted text-xs">{client.email}</span>}
                        />
                      )}
                    </Fieldset>

                    {/* Job Details */}
                    <Fieldset title="Job Details" icon={Wrench} color="info">
                      <InfoRow
                        label="Mechanic"
                        value={mechName || <em className="text-muted-2">Not Assigned</em>}
                      />
                      <InfoRow label="Received" value={fmtDateTime(job.date_created)} />
                      <InfoRow
                        label="Job No."
                        value={
                          <span className="font-bold">
                            {jobReference(job.job_id, job.brand_job_no)}
                          </span>
                        }
                      />
                      <InfoRow
                        label="Code"
                        value={<span className="font-bold font-mono">{job.code}</span>}
                      />
                      <InfoRow
                        label="Locate"
                        value={
                          <span className="flex items-center gap-2 flex-wrap">
                            {job.location_id || job.uniq_id ? (
                              <Link
                                href={
                                  job.location_id
                                    ? `/jobs?spot=${job.location_id}`
                                    : `/jobs?search=${encodeURIComponent(job.uniq_id || "")}`
                                }
                                className="text-amber-400 hover:text-amber-300 flex items-center gap-1"
                              >
                                <MapPin size={12} />
                                {job.uniq_id}
                              </Link>
                            ) : (
                              <em className="text-muted-2">N/A</em>
                            )}
                            <button
                              onClick={openSpotPicker}
                              title="Spot set karo / badlo"
                              className="inline-flex items-center gap-1 px-2 py-1 rounded text-[10px] font-bold border border-app-2 bg-white/[0.02] text-muted hover:text-amber-400 hover:border-amber-500/40 transition-all"
                            >
                              <MapPin size={11} />
                              Change
                            </button>
                          </span>
                        }
                      />
                      <InfoRow label="Del. Status" value={DEL_STATUS[job.del_status]} />
                    </Fieldset>
                  </div>

                  {/* Item Description */}
                  <Fieldset title="Item Description" icon={Box} color="primary">
                    <InfoRow
                      label="Item / Model"
                      value={<span className="font-semibold">{job.item}</span>}
                    />
                    <DeviceIdentity job={job} className="mb-3" />
                    {job.service_type_name && (
                      <div className="mb-3 flex items-center gap-2">
                        <span className="text-muted text-xs font-semibold">Service Type:</span>
                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border border-blue-500/30 bg-blue-500/10 text-blue-300">
                          {job.service_type_name}
                          {!viewFaultRequired && " · Fault optional"}
                        </span>
                      </div>
                    )}
                    <div className="mb-1.5 text-sm">
                      <span className="font-semibold text-muted">
                        {faultFieldLabel(viewFaultRequired).replace(" *", "")}:
                      </span>
                      <p className="mt-0.5 text-app-2 whitespace-pre-line">
                        {job.fault || <em className="text-muted-2">—</em>}
                      </p>
                    </div>
                    <div className="text-sm">
                      <span className="font-semibold text-muted">Remarks:</span>
                      <p className="mt-0.5 text-muted whitespace-pre-line">
                        {job.remark?.trim() || <em className="text-muted-2">No remarks</em>}
                      </p>
                    </div>
                  </Fieldset>

                  {/* Services */}
                  {services.length > 0 && (
                    <Fieldset title="Services Availed" icon={Settings2} color="primary">
                      <div className="overflow-x-auto">
                        <table className="w-full border border-app text-sm">
                          <thead className="bg-app text-app-2">
                            <tr>
                              <th className="px-3 py-2 text-left">Service</th>
                              <th className="px-3 py-2 text-center">HSN/SAC</th>
                              <th className="px-3 py-2 text-right">Charge</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#21293d]">
                            {services.map((s, i) => (
                              <tr key={i} className={i % 2 === 0 ? "bg-panel-2" : "bg-panel"}>
                                <td className="px-3 py-2 text-app-2">
                                  {s.service_name || `Service #${s.service_id}`}
                                </td>
                                <td className="px-3 py-2 text-center text-muted text-xs">
                                  {s.hsn || "—"}
                                </td>
                                <td className="px-3 py-2 text-right font-medium text-app-2">
                                  Rs.{s.price.toFixed(2)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                          <tfoot className="bg-app font-bold border-t border-app">
                            <tr>
                              <td colSpan={2} className="px-3 py-2 text-right text-sm text-muted">
                                Services Total:
                              </td>
                              <td className="px-3 py-2 text-right text-emerald-400">
                                Rs.{servicesTotal.toFixed(2)}
                              </td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    </Fieldset>
                  )}

                  {/* Products */}
                  {products.length > 0 && (
                    <Fieldset title="Products Used" icon={Package} color="success">
                      <div className="overflow-x-auto">
                        <table className="w-full border border-app text-sm">
                          <thead className="bg-emerald-900/50 text-emerald-300">
                            <tr>
                              <th className="px-3 py-2 text-left">Product</th>
                              <th className="px-3 py-2 text-center">HSN</th>
                              <th className="px-3 py-2 text-center">Qty</th>
                              <th className="px-3 py-2 text-right">Price</th>
                              <th className="px-3 py-2 text-right">Total</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#21293d]">
                            {products.map((p, i) => (
                              <tr key={i} className={i % 2 === 0 ? "bg-panel-2" : "bg-panel"}>
                                <td className="px-3 py-2 text-app-2">
                                  {p.product_name || `Product #${p.product_id}`}
                                </td>
                                <td className="px-3 py-2 text-center text-muted text-xs">
                                  {p.hsn || "—"}
                                </td>
                                <td className="px-3 py-2 text-center text-muted">{p.qty}</td>
                                <td className="px-3 py-2 text-right text-muted">
                                  Rs.{p.price.toFixed(2)}
                                </td>
                                <td className="px-3 py-2 text-right font-medium text-app-2">
                                  Rs.{(p.qty * p.price).toFixed(2)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                          <tfoot className="bg-app font-bold border-t border-app">
                            <tr>
                              <td colSpan={4} className="px-3 py-2 text-right text-sm text-muted">
                                Products Total:
                              </td>
                              <td className="px-3 py-2 text-right text-emerald-400">
                                Rs.{productsTotal.toFixed(2)}
                              </td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>
                    </Fieldset>
                  )}

                  {/* Required Saman / Waiting for Part Purchase */}
                  <JobRequiredParts
                    numId={job.id}
                    jobStatus={job.status}
                    onToast={(t) =>
                      t.type === "error" ? toast.error(t.msg) : toast.success(t.msg)
                    }
                  />
                </div>

                {/* ── RIGHT COLUMN (5/12) ────────────────────────────────── */}
                <div className="lg:col-span-5 min-w-0">
                  {/* Current Status — PHP style big badge */}
                  <div className="text-center mb-5">
                    <p className="text-muted font-semibold text-sm mb-2">Current Job Status</p>
                    <span
                      className={`inline-block px-8 py-4 rounded-sm shadow-sm font-black text-2xl ${badge.bg} ${badge.text} border ${badge.border}`}
                      style={{ minWidth: "90%" }}
                    >
                      {st.label}
                    </span>
                    <p className="text-muted text-sm mt-2 italic">{st.explanation}</p>
                    {ALLOC_UI && (
                      <div className="mt-3 flex items-center justify-center gap-2 border-t border-app pt-3">
                        <span className="text-muted text-xs font-semibold">Payment state:</span>
                        <PaymentStateBadge state={moneyState} legacyStatus={job.status} />
                      </div>
                    )}
                    {job.status === 5 && job.date_completed && (
                      <div className="mt-3 text-emerald-400 border-t border-app pt-3">
                        <CheckCircle2 className="inline mr-1" size={16} />
                        <span className="font-semibold">Delivered On:</span>
                        <br />
                        <span className="text-lg font-bold">{fmtDateTime(job.date_completed)}</span>
                      </div>
                    )}
                  </div>

                  {/* Item Photos */}
                  <Fieldset
                    title={`Item Photos (${images.length})`}
                    icon={ImageIcon}
                    color="primary"
                  >
                    <div className="flex items-center gap-2 mb-3">
                      <button
                        onClick={() => setImgPopup(!imgPopup)}
                        disabled={uploading}
                        className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 transition-colors disabled:opacity-60"
                      >
                        {uploading ? (
                          <Loader size={13} className="animate-spin" />
                        ) : (
                          <Upload size={13} />
                        )}
                        {uploading ? "Uploading..." : "Upload Photos"}
                      </button>
                      {imgPopup && (
                        <div className="relative">
                          <div className="absolute top-full left-0 mt-1 z-50 bg-panel border border-app-2 rounded-xl shadow-2xl p-1.5 min-w-[140px]">
                            <button
                              onClick={() => {
                                setImgPopup(false);
                                void openCamera(
                                  (f) =>
                                    handleImageUpload({
                                      target: { files: [f], value: "" },
                                    } as unknown as React.ChangeEvent<HTMLInputElement>),
                                  imgCamInputRef
                                );
                              }}
                              className="w-full flex items-center gap-2 px-3 py-2 text-xs text-white rounded-lg hover:bg-blue-600/20 transition-colors"
                            >
                              <Camera size={12} /> Camera
                            </button>
                            <button
                              onClick={() => {
                                setImgPopup(false);
                                imgInputRef.current?.click();
                              }}
                              className="w-full flex items-center gap-2 px-3 py-2 text-xs text-white rounded-lg hover:bg-blue-600/20 transition-colors"
                            >
                              <ImageIcon size={12} /> Gallery
                            </button>
                          </div>
                        </div>
                      )}
                      <span className="text-[10px] text-muted">
                        JPEG/PNG · ≤100KB · auto-compressed
                      </span>
                      <input
                        ref={imgInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        className="hidden"
                        onChange={handleImageUpload}
                      />
                      <input
                        ref={imgCamInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        capture="environment"
                        className="hidden"
                        onChange={handleImageUpload}
                      />
                    </div>
                    {photoErr && (
                      <p className="text-[11px] text-red-400 font-semibold mb-2">{photoErr}</p>
                    )}
                    {images.length > 0 ? (
                      <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                        {images.map((img, idx) => (
                          <div key={img.id} className="relative group">
                            <Image
                              src={safeImageSrc(img.image_path)}
                              alt="Item"
                              width={640}
                              height={128}
                              className="w-full h-32 object-cover rounded-lg border border-app hover:opacity-80 transition-opacity cursor-zoom-in"
                              onClick={() => setZoomIdx(idx)}
                              onError={(e) => {
                                (e.target as HTMLImageElement).style.display = "none";
                              }}
                            />
                            <button
                              onClick={() => handleImageDelete(img)}
                              className="absolute -top-1.5 -right-1.5 w-7 h-7 rounded-full bg-red-600 hover:bg-red-700 text-white flex items-center justify-center shadow-lg border-2 border-app-2 transition-colors"
                              title="Delete photo"
                            >
                              <X size={13} />
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-muted italic">
                        Koi photo upload nahi hui. Item ka photo add karein.
                      </p>
                    )}
                  </Fieldset>

                  {/* Billing Summary */}
                  <div className="border border-emerald-500/25 rounded bg-emerald-500/5 p-4 mb-4">
                    <h5 className="text-emerald-400 font-bold text-center mb-3">Billing Summary</h5>
                    {(services.length > 0 || products.length > 0) && (
                      <div className="mb-3 space-y-1">
                        {services.length > 0 && (
                          <div className="flex justify-between text-sm text-muted">
                            <span>Services ({services.length})</span>
                            <span>Rs.{servicesTotal.toFixed(2)}</span>
                          </div>
                        )}
                        {products.length > 0 && (
                          <div className="flex justify-between text-sm text-muted">
                            <span>Products ({products.length})</span>
                            <span>Rs.{productsTotal.toFixed(2)}</span>
                          </div>
                        )}
                        <hr className="border-emerald-500/20" />
                      </div>
                    )}
                    <div className="flex justify-between items-center border-b border-emerald-500/25 pb-2 mb-2">
                      <span className="font-medium text-sm text-muted">Total Amount:</span>
                      <span className="text-2xl font-black text-white">
                        Rs.{job.amount.toFixed(2)}
                      </span>
                    </div>
                    <div className="text-center">
                      <p className="text-3xl font-black text-emerald-400">
                        Rs.{job.amount.toFixed(2)}
                      </p>
                      <p className="text-muted text-xs mt-1">Final Payable Amount</p>
                    </div>
                    {ALLOC_UI &&
                      moneyState === "paid" &&
                      job.status !== 3 &&
                      job.status !== 4 &&
                      job.status !== 5 && (
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded border border-emerald-500/25 bg-emerald-500/5 px-3 py-2">
                          <p className="text-[11px] text-emerald-300">
                            Bill fully settled — workflow status abhi {st.label} hai.
                          </p>
                          <button
                            onClick={() => {
                              setShowPayModal(false);
                              setNewStatus(3);
                              setShowStatusModal(true);
                            }}
                            className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold text-emerald-300 hover:bg-emerald-500/20 transition-colors"
                          >
                            Mark Paid?
                          </button>
                        </div>
                      )}
                    {(job.mechanic_amount > 0 || job.mechanic_commission_amount > 0) && (
                      <div className="mt-3 pt-3 border-t border-emerald-500/20 space-y-1">
                        {job.mechanic_amount > 0 && (
                          <div className="flex justify-between text-xs text-muted">
                            <span>Mechanic Amount:</span>
                            <span>Rs.{job.mechanic_amount.toFixed(0)}</span>
                          </div>
                        )}
                        {job.mechanic_commission_amount > 0 && (
                          <div className="flex justify-between text-xs text-muted">
                            <span>Commission:</span>
                            <span>Rs.{job.mechanic_commission_amount.toFixed(0)}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* WhatsApp Button */}
                  <button
                    onClick={sendWA}
                    className="w-full bg-green-500 hover:bg-green-600 text-white py-3 rounded font-bold text-sm flex items-center justify-center gap-2 shadow-sm mb-4 transition-colors"
                  >
                    <Send size={16} /> Send Status on WhatsApp
                  </button>

                  {/* Activity Timeline — Job Created pinned + activity_logs events + current status (actual timing) */}
                  <Fieldset title="Activity Timeline" icon={Clock} color="info">
                    {(() => {
                      // Real activity entries — chronological (oldest first)
                      const entries = activityLogs.slice().reverse();
                      // Parse status transition from either format:
                      //   PHP:  "Job ID: 28921, Done → Delivered" / "Bulk Update → Delivered"
                      //   New:  "Status changed to: Done"
                      const parseTransition = (
                        details: string
                      ): { to: string; from?: string } | null => {
                        const m1 = details.match(/Status changed to:\s*(.+)/);
                        if (m1) return { to: m1[1].trim() };
                        const m2 = details.match(/(?:→|->)\s*([A-Za-z][A-Za-z\s-]*?)\s*$/);
                        if (m2) {
                          const arrowIdx = Math.max(
                            details.lastIndexOf("→"),
                            details.lastIndexOf("->")
                          );
                          const before = details.slice(0, arrowIdx).trim();
                          const fromMatch = before.match(/,?\s*([A-Za-z][A-Za-z\s-]*)$/);
                          return { to: m2[1].trim(), from: fromMatch?.[1]?.trim() };
                        }
                        return null;
                      };
                      const statusColor = (label: string) => {
                        const map: Record<string, string> = {
                          "On-Progress": "bg-blue-500/20 border-blue-500/50 text-blue-400",
                          Done: "bg-teal-500/20 border-teal-500/50 text-teal-400",
                          Paid: "bg-emerald-500/20 border-emerald-500/50 text-emerald-400",
                          Cancelled: "bg-red-500/20 border-red-500/50 text-red-400",
                          Delivered: "bg-purple-500/20 border-purple-500/50 text-purple-400",
                        };
                        return map[label] || "";
                      };
                      const statusIcon = (label: string) => {
                        const map: Record<string, React.ReactNode> = {
                          "On-Progress": <Settings2 size={13} />,
                          Done: <CheckCircle size={13} />,
                          Paid: <Banknote size={13} />,
                          Cancelled: <AlertTriangle size={13} />,
                          Delivered: <CheckCircle2 size={13} />,
                        };
                        return map[label] || null;
                      };
                      const entryIcon = (act: ActivityEntry, transition: { to: string } | null) => {
                        const lower = act.action.toLowerCase();
                        if (lower.includes("payment"))
                          return {
                            icon: <Banknote size={13} />,
                            cls: "bg-emerald-500/20 border-emerald-500/50 text-emerald-400",
                          };
                        if (lower.includes("deleted"))
                          return {
                            icon: <Trash2 size={13} />,
                            cls: "bg-red-500/20 border-red-500/50 text-red-400",
                          };
                        if (lower.includes("status") || transition) {
                          const sc = statusColor(transition?.to || "");
                          if (sc)
                            return {
                              icon: statusIcon(transition!.to) || <Settings2 size={13} />,
                              cls: sc,
                            };
                          return {
                            icon: <Settings2 size={13} />,
                            cls: "bg-blue-500/20 border-blue-500/50 text-blue-400",
                          };
                        }
                        if (lower.includes("update"))
                          return {
                            icon: <Edit size={13} />,
                            cls: "bg-cyan-500/20 border-cyan-500/50 text-cyan-400",
                          };
                        if (lower.includes("created"))
                          return {
                            icon: <Plus size={13} />,
                            cls: "bg-blue-500/20 border-blue-500/50 text-blue-400",
                          };
                        return {
                          icon: <Settings2 size={13} />,
                          cls: "bg-blue-500/20 border-blue-500/50 text-blue-400",
                        };
                      };
                      const whoName = (user_id: number | string) => {
                        if (Number(user_id) === 0) return "Admin";
                        return userNames[String(user_id)] || `User #${user_id}`;
                      };
                      const statusBadges = [1, 2, 3, 4, 5].filter((s) => s <= job.status);
                      const fallbackBadges: Record<
                        number,
                        { label: string; icon: React.ReactNode; color: string }
                      > = {
                        1: { label: "On-Progress", icon: <Settings2 size={12} />, color: "blue" },
                        2: { label: "Done", icon: <CheckCircle size={12} />, color: "teal" },
                        3: { label: "Paid", icon: <Banknote size={12} />, color: "emerald" },
                        4: { label: "Cancelled", icon: <AlertTriangle size={12} />, color: "red" },
                        5: {
                          label: "Delivered",
                          icon: <CheckCircle2 size={12} />,
                          color: "purple",
                        },
                      };
                      const colorClasses: Record<string, string> = {
                        blue: "bg-blue-500/20 border-blue-500/50 text-blue-400",
                        teal: "bg-teal-500/20 border-teal-500/50 text-teal-400",
                        emerald: "bg-emerald-500/20 border-emerald-500/50 text-emerald-400",
                        red: "bg-red-500/20 border-red-500/50 text-red-400",
                        purple: "bg-purple-500/20 border-purple-500/50 text-purple-400",
                      };
                      return (
                        <div className="space-y-0">
                          {/* Job Created — always pinned (real date_created) */}
                          <div className="flex gap-3">
                            <div className="flex flex-col items-center">
                              <div className="w-8 h-8 rounded-full bg-blue-500/20 border-2 border-blue-500/50 flex items-center justify-center">
                                <Plus size={14} className="text-blue-400" />
                              </div>
                              {entries.length > 0 && (
                                <div className="w-px flex-1 bg-panel-2 mt-1" />
                              )}
                            </div>
                            <div className="flex-1 pb-4">
                              <p className="text-sm text-app-2 font-medium">Job Created</p>
                              <p className="text-[11px] text-muted-2 mt-1">
                                {fmtLogTime(job.date_created)} ·{" "}
                                <span className="text-muted">{whoName(job.user_id)}</span>
                              </p>
                            </div>
                          </div>

                          {/* Activity log entries — real facts only */}
                          {entries.map((act, idx) => {
                            const transition = parseTransition(act.details);
                            const st = entryIcon(act, transition);
                            const isLast = idx === entries.length - 1;
                            const title = act.action;
                            return (
                              <div key={act.id ?? idx} className="flex gap-3">
                                <div className="flex flex-col items-center">
                                  <div
                                    className={`w-8 h-8 rounded-full border-2 flex items-center justify-center ${st.cls}`}
                                  >
                                    {st.icon}
                                  </div>
                                  {!isLast && <div className="w-px flex-1 bg-panel-2 mt-1" />}
                                </div>
                                <div className="flex-1 pb-4">
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <p className="text-sm text-app-2 font-medium">{title}</p>
                                    {transition?.to && (
                                      <span
                                        className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border ${statusColor(transition.to) || "border-app text-muted"}`}
                                      >
                                        {transition.to}
                                      </span>
                                    )}
                                  </div>
                                  {act.details && act.details !== title && (
                                    <p className="text-xs text-muted mt-0.5">{act.details}</p>
                                  )}
                                  <p className="text-[11px] text-muted-2 mt-1">
                                    {fmtLogTime(act.date_created)} •{" "}
                                    <span className="text-muted">{whoName(act.user_id)}</span>
                                    {/* GEOFENCE Phase 6: bahar se hua kaam → map pin */}
                                    <GeoPin
                                      lat={act.geo_lat}
                                      lng={act.geo_lng}
                                      distanceM={act.geo_distance_m}
                                    />
                                  </p>
                                </div>
                              </div>
                            );
                          })}

                          {/* Fallback: no activity logs recorded — show current status (real fields only) */}
                          {entries.length === 0 &&
                            statusBadges.map((s, idx) => {
                              const st = fallbackBadges[s];
                              const isLast = idx === statusBadges.length - 1;
                              return (
                                <div key={s} className="flex gap-3">
                                  <div className="flex flex-col items-center">
                                    <div
                                      className={`w-8 h-8 rounded-full border-2 flex items-center justify-center ${colorClasses[st.color]}`}
                                    >
                                      {st.icon}
                                    </div>
                                    {!isLast && <div className="w-px flex-1 bg-panel-2 mt-1" />}
                                  </div>
                                  <div
                                    className={`flex-1 pb-4 ${s === job.status ? "" : "opacity-60"}`}
                                  >
                                    <p className="text-sm text-app-2 font-medium">
                                      {s === job.status ? `${st.label} (current)` : st.label}
                                    </p>
                                    {s === 5 && job.date_completed && (
                                      <p className="text-[11px] text-muted-2 mt-1">
                                        {fmtLogTime(job.date_completed)}
                                      </p>
                                    )}
                                    {s !== 5 && (
                                      <p className="text-[11px] text-muted-2 mt-1">
                                        {fmtLogTime(job.date_updated)}
                                      </p>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                        </div>
                      );
                    })()}
                  </Fieldset>
                </div>
              </div>

              {/* ── ACTION BUTTONS (bottom — PHP style) ───────────────────── */}
              <hr className="my-4 border-app" />
              <div className="grid grid-cols-2 gap-2 justify-center sm:flex sm:flex-wrap">
                <button
                  onClick={() => {
                    setNewStatus(job.status);
                    setShowStatusModal(true);
                  }}
                  className="flex items-center justify-center gap-1.5 bg-blue-600 hover:bg-blue-700 text-white px-5 py-2.5 rounded font-semibold text-sm shadow-sm transition-colors"
                >
                  <RefreshCw size={15} /> Update Status
                </button>
                <Link
                  href={`/jobs/${job.id}/edit`}
                  className="flex items-center justify-center gap-1.5 bg-cyan-600 hover:bg-cyan-700 text-white px-5 py-2.5 rounded font-semibold text-sm shadow-sm transition-colors no-underline"
                >
                  <Edit size={15} /> Edit Transaction
                </Link>
                <button
                  onClick={handlePrint}
                  className="flex items-center justify-center gap-1.5 bg-panel-2 hover:bg-panel-2 text-app-2 border border-app-2 px-5 py-2.5 rounded font-semibold text-sm shadow-sm transition-colors"
                >
                  <Printer size={15} /> Print Page
                </button>
                <Link
                  href={`/api/print-bill?job_id=${job.job_id}&type=thermal`}
                  target="_blank"
                  className="flex items-center justify-center gap-1.5 bg-panel-2 hover:bg-panel-2 text-app-2 border border-app-2 px-5 py-2.5 rounded font-semibold text-sm shadow-sm transition-colors no-underline"
                >
                  <Printer size={15} /> Thermal Receipt
                </Link>
                <button
                  onClick={openPayModal}
                  className="flex items-center justify-center gap-1.5 bg-green-600 hover:bg-green-700 text-white px-5 py-2.5 rounded font-semibold text-sm shadow-sm transition-colors"
                >
                  <Plus size={15} /> Add Payment
                </button>
                {userRole === "admin" && (
                  <button
                    onClick={handleDelete}
                    disabled={deleting}
                    className="flex items-center justify-center gap-1.5 bg-red-600 hover:bg-red-700 text-white px-5 py-2.5 rounded font-semibold text-sm shadow-sm transition-colors disabled:opacity-50"
                  >
                    <Trash2 size={15} /> {deleting ? "Deleting..." : "Delete Transaction"}
                  </button>
                )}
              </div>
            </div>
            {/* /card-body */}
          </div>
          {/* /card */}
        </div>
      </div>

      {/* ══ UPDATE STATUS MODAL ══════════════════════════════════════════════ */}
      {showStatusModal && (
        <div
          className="fixed inset-0 bg-black/60 z-[70] flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowStatusModal(false);
          }}
        >
          <div className="bg-panel rounded-lg shadow-2xl w-full max-w-md overflow-hidden border border-app">
            {/* Modal Header */}
            <div className="bg-[#001f3f] text-white px-5 py-3.5 flex items-center justify-between">
              <h3 className="font-bold text-base flex items-center gap-2">
                <RefreshCw size={16} /> Update Transaction Status
              </h3>
              <button
                onClick={() => setShowStatusModal(false)}
                className="text-white/70 hover:text-white"
              >
                <X size={18} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 space-y-4">
              <div>
                <label className="block text-sm font-semibold text-muted mb-1.5">New Status</label>
                <select
                  value={newStatus}
                  onChange={(e) => setNewStatus(parseInt(e.target.value))}
                  className="w-full border border-app-2 rounded px-3 py-2.5 text-sm text-app-2 focus:outline-none focus:border-blue-500 bg-app"
                >
                  {Object.entries(STATUS_MAP).map(([val, info]) => (
                    <option key={val} value={val}>
                      {info.label} — {info.explanation}
                    </option>
                  ))}
                </select>
              </div>

              {/* Status preview badge */}
              <div className="text-center">
                <span
                  className={`inline-block px-5 py-2 rounded font-bold text-sm ${BADGE_COLORS[STATUS_MAP[newStatus]?.badgeColor]?.bg} ${BADGE_COLORS[STATUS_MAP[newStatus]?.badgeColor]?.text}`}
                >
                  {STATUS_MAP[newStatus]?.label}
                </span>
                <p className="text-muted text-xs mt-1">{STATUS_MAP[newStatus]?.explanation}</p>
              </div>

              {/* ── Delivery Date/Time — only when status = 5 (Delivered) ── */}
              {newStatus === 5 && (
                <div className="bg-emerald-500/5 border border-emerald-500/25 rounded-lg p-4 space-y-3">
                  <p className="text-emerald-400 font-semibold text-sm flex items-center gap-1.5">
                    <CheckCircle2 size={15} /> Delivery Date & Time
                  </p>
                  <p className="text-muted text-xs">
                    Agar delivery pehle ho gayi thi aur ab entry kar rahe hain, to sahi date aur
                    time enter karein.
                  </p>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-muted mb-1">
                        Delivery Date
                      </label>
                      <input
                        type="date"
                        value={deliveryDate}
                        onChange={(e) => setDeliveryDate(e.target.value)}
                        max={todayISTStr()}
                        className="w-full border border-app-2 rounded px-3 py-2 text-sm text-app-2 focus:outline-none focus:border-green-500 focus:ring-1 focus:ring-green-200 [color-scheme:light]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-muted mb-1">
                        Delivery Time
                      </label>
                      <input
                        type="time"
                        value={deliveryTime}
                        onChange={(e) => setDeliveryTime(e.target.value)}
                        className="w-full border border-app-2 rounded px-3 py-2 text-sm text-app-2 focus:outline-none focus:border-green-500 focus:ring-1 focus:ring-green-200 [color-scheme:light]"
                      />
                    </div>
                  </div>
                  {deliveryDate && deliveryTime && (
                    <p className="text-emerald-400 text-xs font-medium text-center">
                      Saved as: {fmtDateTime(`${deliveryDate}T${deliveryTime}:00`)}
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-4 bg-panel-2 border-t border-app flex gap-3 justify-end flex-wrap">
              <button
                onClick={() => setShowStatusModal(false)}
                className="px-5 py-2 bg-panel-2 border border-app-2 text-muted rounded font-medium text-sm hover:bg-panel-2 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleStatusUpdate}
                disabled={updatingStatus}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded font-semibold text-sm disabled:opacity-50 flex items-center gap-2 transition-colors"
              >
                {updatingStatus ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    Updating...
                  </>
                ) : (
                  <>
                    <RefreshCw size={14} />
                    Update Status
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══ ADD PAYMENT MODAL ════════════════════════════════════════════════ */}
      {showPayModal && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-2 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowPayModal(false);
          }}
        >
          <div className="flex max-h-[calc(100vh-1rem)] w-full flex-col overflow-hidden rounded-2xl border border-app bg-panel shadow-2xl sm:max-h-[calc(100vh-2rem)] sm:max-w-md">
            <div className="flex shrink-0 items-center justify-between bg-[#001f3f] px-5 py-3.5 text-white">
              <h3 className="font-bold text-base flex items-center gap-2">
                <IndianRupee size={16} /> Record New Payment
              </h3>
              <button
                onClick={() => setShowPayModal(false)}
                className="text-white/70 hover:text-white"
              >
                <X size={18} />
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
              <div className="bg-blue-500/10 border border-blue-500/20 rounded px-3 py-2 text-sm">
                <span className="font-semibold text-blue-400">{clientName}</span>
                <span className="text-muted-2 mx-2">·</span>
                <span className="text-muted">Job #{job.job_id}</span>
                <span className="text-muted-2 mx-2">·</span>
                <span className="text-muted">
                  Bill: <span className="font-bold text-white">Rs.{job.amount.toFixed(2)}</span>
                </span>
              </div>

              {ALLOC_UI && (
                <div className="rounded-lg border border-app bg-panel-2 p-3 space-y-2.5">
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-muted">Bill</p>
                      <p className="text-sm font-bold text-app-2">
                        Rs.{moneyBill.billed.toFixed(2)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-muted">Received</p>
                      <p className="text-sm font-bold text-emerald-400">
                        Rs.{moneyBill.received.toFixed(2)}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] uppercase tracking-wider text-muted">Remaining</p>
                      <p className="text-sm font-bold text-amber-300">
                        Rs.{Math.max(0, moneyBill.remaining).toFixed(2)}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center justify-center gap-2 border-t border-app pt-2">
                    <PaymentStateBadge state={moneyState} legacyStatus={job.status} />
                  </div>
                  {thisJobBill ? (
                    <PaymentAllocationPicker
                      bills={[thisJobBill]}
                      netAmount={netPay}
                      value={payAllocations}
                      onChange={(next) => {
                        setAllocTouched(true);
                        setPayAllocations(next);
                      }}
                      disabled={savingPay}
                      compact
                    />
                  ) : (
                    <p className="text-[11px] text-amber-300">
                      {billErr
                        ? `Bill state unavailable: ${billErr}`
                        : "Bill state load ho raha hai..."}{" "}
                      Payment is job se link hoga, status unchanged rahega.
                    </p>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-muted mb-1.5">
                    Amount (Rs.) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    placeholder="0.00"
                    className="w-full border border-app-2 rounded px-3 py-2.5 text-sm text-app-2 bg-app focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-muted mb-1.5">
                    Discount (Rs.)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={payDiscount}
                    onChange={(e) => setPayDiscount(e.target.value)}
                    placeholder="0.00"
                    className="w-full border border-app-2 rounded px-3 py-2.5 text-sm text-app-2 bg-app focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              {payAmount && (
                <div className="bg-emerald-500/5 border border-emerald-500/20 rounded px-4 py-2.5 flex justify-between items-center">
                  <span className="text-xs text-muted font-semibold">Net Settled</span>
                  <span className="text-emerald-400 font-black text-base">
                    Rs.
                    {((parseFloat(payAmount) || 0) + (parseFloat(payDiscount) || 0)).toLocaleString(
                      "en-IN",
                      { minimumFractionDigits: 2 }
                    )}
                  </span>
                </div>
              )}

              {!ALLOC_UI && (
                <div>
                  <label className="block text-xs font-semibold text-muted mb-1.5">Bill No.</label>
                  <input
                    type="text"
                    value={payBillNo}
                    onChange={(e) => setPayBillNo(e.target.value)}
                    placeholder="Optional — e.g. INV-001"
                    className="w-full border border-app-2 rounded px-3 py-2.5 text-sm text-app-2 bg-app focus:outline-none focus:border-blue-500"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-muted mb-1.5">
                    Payment Date
                  </label>
                  <input
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="w-full border border-app-2 rounded px-3 py-2.5 text-sm text-app-2 bg-app focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-muted mb-1.5">
                    Payment Type
                  </label>
                  <select
                    value={payType}
                    onChange={(e) => setPayType(e.target.value)}
                    className="w-full border border-app-2 rounded px-3 py-2.5 text-sm text-app-2 bg-app focus:outline-none focus:border-blue-500"
                  >
                    {["Full", "Partial", "Advance", "On Account"].map((m) => (
                      <option key={m}>{m}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-muted mb-1.5">
                  Payment Mode *
                </label>
                <select
                  value={payMode}
                  onChange={(e) => setPayMode(e.target.value)}
                  className="w-full border border-app-2 rounded px-3 py-2.5 text-sm text-app-2 bg-app focus:outline-none focus:border-blue-500"
                >
                  {["Cash", "PhonePe/GPay", "UPI", "NEFT", "Cheque", "Bank Transfer"].map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-muted mb-1.5">Remarks</label>
                <input
                  type="text"
                  value={payRemarks}
                  onChange={(e) => setPayRemarks(e.target.value)}
                  placeholder="Koi notes..."
                  className="w-full border border-app-2 rounded px-3 py-2.5 text-sm text-app-2 bg-app focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap gap-3 border-t border-app bg-panel-2 px-5 py-4">
              <button
                onClick={() => setShowPayModal(false)}
                className="flex-1 py-2.5 bg-panel-2 border border-app-2 text-muted rounded font-medium text-sm hover:bg-panel-2 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleAddPayment}
                disabled={savingPay}
                className="flex-1 py-2.5 bg-green-600 hover:bg-green-700 text-white rounded font-semibold text-sm disabled:opacity-50 flex items-center justify-center gap-2 transition-colors"
              >
                {savingPay ? (
                  <>
                    <Loader2 size={14} className="animate-spin" />
                    Saving...
                  </>
                ) : (
                  <>
                    <Plus size={14} />
                    Save Payment
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══ CHANGE SPOT MODAL ═════════════════════════════════════════════════ */}
      {showSpotModal && (
        <div
          className="fixed inset-0 z-[70] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !savingSpot && setShowSpotModal(false)}
        >
          <div
            className="w-full max-w-xs bg-panel border border-app rounded-2xl p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-1">
              <p className="font-black text-white text-sm flex items-center gap-1.5">
                <MapPin size={14} className="text-amber-400" /> Job Spot
              </p>
              <button
                onClick={() => !savingSpot && setShowSpotModal(false)}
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

      {/* ══ WA PREVIEW (Sprint 3 #14) ═══════════════════════════════════════════ */}
      {waPreview && (
        <WaPreviewModal
          title="Send WhatsApp Message"
          message={waPreview.msg}
          onMessageChange={(v) => setWaPreview({ ...waPreview, msg: v })}
          onSend={(finalText) => {
            window.open(
              `https://wa.me/91${waPreview.phone}?text=${encodeURIComponent(finalText)}`,
              "_blank"
            );
            setWaPreview(null);
          }}
          onClose={() => setWaPreview(null)}
        />
      )}

      {/* ══ ITEM PHOTO ZOOM (click → lightbox, arrows se gallery) ═════════════ */}
      {zoomIdx !== null && images[zoomIdx] && (
        <Lightbox
          src={safeImageSrc(images[zoomIdx].image_path)}
          alt="Item photo"
          srcs={images.map((i) => safeImageSrc(i.image_path))}
          index={zoomIdx}
          onIndexChange={setZoomIdx}
          onEdit={editItemPhoto}
          onClose={() => setZoomIdx(null)}
        />
      )}

      {cropperEl}
    </div>
  );
}
