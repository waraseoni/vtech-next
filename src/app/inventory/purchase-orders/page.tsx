"use client";
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { useServerSeed } from "@/app/components/ServerSeed";
import type { PurchaseOrdersSeed } from "../purchaseOrdersSeed";
import { todayIST } from "@/lib/dateUtils";
import SearchableSelect from "@/components/SearchableSelect";
import SupplierPicker from "@/components/SupplierPicker";
import { logActivity } from "@/lib/activity";
import { updatePoFreightPayer, type FreightPayer } from "@/lib/poFreight";
import { toast } from "@/lib/toast";
import PageLoader from "@/components/PageLoader";
import { WaPreviewModalLazy as WaPreviewModal } from "@/components/WaPreviewModalLazy";
import {
  Plus,
  Trash2,
  RefreshCw,
  X,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Truck,
  ClipboardList,
  ArrowRight,
  FileText,
  Wallet,
  CalendarDays,
  Search,
  Clock,
  ArrowLeft,
  Pencil,
  Eye,
  Printer,
  MessageCircle,
} from "lucide-react";

type POStatus = "pending" | "ordered" | "partially_received" | "received" | "cancelled";

interface PO {
  id: number;
  po_code: string;
  supplier_id: number | null;
  contact_person_id?: number | null;
  transaction_id: number | null;
  supplier_name: string;
  supplier_phone: string;
  person_name?: string;
  status: POStatus;
  expected_date: string | null;
  notes: string;
  total_amount: number;
  estimated_total?: number | null;
  expenses?: number | null;
  freight_paid_by?: "us" | "supplier" | null;
  received_date: string | null;
  date_created: string;
  items: POItem[];
}

interface POItem {
  id: number;
  product_id: number;
  product_name: string;
  qty_ordered: number;
  qty_received: number;
  unit_cost: number;
  master_cost: number;
  master_sell: number;
}

interface DraftItem {
  product_id: number;
  product_name: string;
  qty: number;
}

const STATUS_META: Record<POStatus, { label: string; cls: string; dot: string }> = {
  pending: {
    label: "Pending",
    cls: "bg-amber-500/10 text-amber-400 border-amber-500/20",
    dot: "bg-amber-400",
  },
  ordered: {
    label: "Ordered",
    cls: "bg-sky-500/10 text-sky-400 border-sky-500/20",
    dot: "bg-sky-400",
  },
  partially_received: {
    label: "Partially Received",
    cls: "bg-teal-500/10 text-teal-400 border-teal-500/20",
    dot: "bg-teal-400",
  },
  received: {
    label: "Received",
    cls: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
    dot: "bg-emerald-400",
  },
  cancelled: {
    label: "Cancelled",
    cls: "bg-red-500/10 text-red-400 border-red-500/20",
    dot: "bg-red-400",
  },
};

const fmtDate = (d: string | null) =>
  d
    ? new Date(d + (d.length === 10 ? "T00:00:00" : "")).toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : "—";

export default function PurchaseOrdersPage() {
  const seed = useServerSeed<PurchaseOrdersSeed>("inventory-purchase-orders");
  const [search, setSearch] = useState("");
  const [statusF, setStatusF] = useState<"all" | POStatus>("all");
  const [modalOpen, setModalOpen] = useState(false);
  const [acting, setActing] = useState<number | null>(null);
  const [receiveTarget, setReceiveTarget] = useState<PO | null>(null);
  const [editTarget, setEditTarget] = useState<PO | null>(null);
  const [initialDraft, setInitialDraft] = useState<DraftItem[] | null>(null);
  const [initialSupplierId, setInitialSupplierId] = useState("");
  const [initialNotes, setInitialNotes] = useState("");
  const [initialExpectedDate, setInitialExpectedDate] = useState("");
  const [recalcBusy, setRecalcBusy] = useState(false);

  // Repeat PO handling: ?repeat=1 + sessionStorage po_repeat_meta
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("repeat") !== "1") return;
    try {
      const raw = window.sessionStorage.getItem("po_repeat_meta");
      window.sessionStorage.removeItem("po_repeat_meta");
      if (!raw) return;
      const meta = JSON.parse(raw) as {
        supplier_id?: number | null;
        notes?: string;
        expected_date?: string;
        items?: Array<{ product_id: number; product_name: string; qty: number }>;
      };
      if (meta.items?.length) {
        setInitialDraft(
          meta.items.map((i) => ({
            product_id: i.product_id,
            product_name: i.product_name || "",
            qty: i.qty > 0 ? i.qty : 1,
          }))
        );
      }
      setInitialSupplierId(meta.supplier_id ? String(meta.supplier_id) : "");
      setInitialNotes(meta.notes || "");
      setInitialExpectedDate(meta.expected_date || "");
      setModalOpen(true);
      // Clean URL
      const url = new URL(window.location.href);
      url.searchParams.delete("repeat");
      window.history.replaceState({}, "", url.toString());
    } catch {
      /* ignore */
    }
  }, []);
  // WhatsApp modal state
  const [waModalOpen, setWaModalOpen] = useState(false);
  const [waMessage, setWaMessage] = useState("");
  const [waPhone, setWaPhone] = useState("");

  const fetchPos = useCallback(async (): Promise<PurchaseOrdersSeed> => {
    try {
      const [poRes, supRes, personRes, sysRes] = await Promise.all([
        // `*` intentional: naya freight_paid_by column missing DB par bhi safe.
        supabase.from("purchase_orders").select("*").order("date_created", { ascending: false }),
        supabase.from("suppliers").select("id, name, contact").eq("delete_flag", 0),
        supabase
          .from("supplier_contact_persons")
          .select("id, supplier_id, name")
          .order("is_primary", { ascending: false }),
        supabase.from("system_info").select("meta_field, meta_value"),
      ]);
      const supplierMap = new Map(
        (supRes.data || []).map((s: { id: number; name: string; contact: string | null }) => [
          s.id,
          { name: s.name, phone: s.contact || "" },
        ])
      );
      const personById = new Map(
        (personRes.data || []).map((p) => [p.id, { supplier_id: p.supplier_id, name: p.name }])
      );
      const poRows = (poRes.data || []) as Array<{
        id: number;
        po_code: string;
        supplier_id: number | null;
        contact_person_id?: number | null;
        transaction_id: number | null;
        status: string;
        expected_date: string | null;
        notes: string;
        total_amount: number;
        estimated_total?: number | null;
        expenses?: number | null;
        freight_paid_by?: "us" | "supplier" | null;
        received_date: string | null;
        date_created: string;
      }>;

      const itemMap = new Map<number, POItem[]>();
      if (poRows.length) {
        const { data: itRes } = await supabase
          .from("purchase_order_items")
          .select("*")
          .in(
            "purchase_order_id",
            poRows.map((p) => p.id)
          );
        const prodIds = [...new Set((itRes || []).map((i) => i.product_id))];
        const { data: prodRes } = prodIds.length
          ? await supabase
              .from("product_list")
              .select("id, name, cost_price, price")
              .in("id", prodIds)
          : { data: [] as Array<{ id: number; name: string; cost_price: number; price: number }> };
        const prodMap = new Map(
          (prodRes || []).map(
            (p: { id: number; name: string; cost_price: number; price: number }) => [p.id, p]
          )
        );
        (itRes || []).forEach((i) => {
          const list = itemMap.get(i.purchase_order_id) || [];
          const prod = prodMap.get(i.product_id);
          list.push({
            id: i.id,
            product_id: i.product_id,
            product_name: prod?.name || `#${i.product_id}`,
            qty_ordered: i.qty_ordered,
            qty_received: i.qty_received,
            unit_cost: i.unit_cost,
            master_cost: Number(prod?.cost_price) || 0,
            master_sell: Number(prod?.price) || 0,
          });
          itemMap.set(i.purchase_order_id, list);
        });
      }

      // Extract firm info
      const sysInfo: Record<string, string> = {};
      (sysRes.data || []).forEach((r: { meta_field: string; meta_value: string }) => {
        sysInfo[r.meta_field] = r.meta_value;
      });
      const firmName = sysInfo.name || "V-Technologies";
      const firmMobile = sysInfo.contact || "";
      const firmAddress = sysInfo.address || "";

      // Owner name (logged-in user)
      let ownerName = "";
      try {
        const {
          data: { user },
        } = await supabase.auth.getUser();
        if (user) {
          const { data: prof } = await supabase
            .from("profiles")
            .select("full_name")
            .eq("id", user.id)
            .maybeSingle();
          ownerName = prof?.full_name || user.user_metadata?.full_name || "";
        }
      } catch {
        /* ignore */
      }

      return {
        pos: poRows.map((p) => ({
          ...p,
          supplier_name: p.supplier_id ? supplierMap.get(p.supplier_id)?.name || "Unknown" : "—",
          supplier_phone: p.supplier_id ? supplierMap.get(p.supplier_id)?.phone || "" : "",
          person_name:
            p.contact_person_id && personById.get(p.contact_person_id)
              ? personById.get(p.contact_person_id)!.name
              : undefined,
          status: p.status as POStatus,
          items: itemMap.get(p.id) || [],
        })),
        firmName,
        firmMobile,
        firmAddress,
        ownerName,
      };
    } catch (err) {
      console.error(err);
      throw err;
    }
  }, []);

  const {
    data,
    isPending: loading,
    isFetching: refreshing,
    refetch: refetchPos,
  } = useQuery({
    queryKey: ["purchase-orders"],
    queryFn: fetchPos,
    initialData: seed,
    staleTime: 30_000,
  });
  const pos = useMemo(() => data?.pos ?? [], [data]);
  const firmName = data?.firmName ?? "V-Technologies";
  const firmMobile = data?.firmMobile ?? "";
  const firmAddress = data?.firmAddress ?? "";
  const ownerName = data?.ownerName ?? "";

  const recalcAllEstimates = useCallback(async () => {
    setRecalcBusy(true);
    try {
      const { data: poRows } = await supabase
        .from("purchase_orders")
        .select("id, supplier_id, estimated_total, expenses");
      if (!poRows?.length) return;
      const poIds = poRows.map((p: { id: number }) => p.id);
      const { data: itemRows } = await supabase
        .from("purchase_order_items")
        .select("purchase_order_id, product_id, qty_ordered")
        .in("purchase_order_id", poIds);
      const prodIds = [
        ...new Set((itemRows || []).map((i: { product_id: number }) => i.product_id)),
      ];
      const { data: prods } = prodIds.length
        ? await supabase.from("product_list").select("id, cost_price").in("id", prodIds)
        : { data: [] };
      const prodCost = new Map(
        (prods || []).map((p: { id: number; cost_price: number }) => [
          p.id,
          Number(p.cost_price) || 0,
        ])
      );
      // Latest purchase cost (global)
      const { data: invRows } = await supabase
        .from("inventory_list")
        .select("product_id, purchase_cost, stock_date, id, supplier_id")
        .gt("purchase_cost", 0)
        .order("stock_date", { ascending: false })
        .order("id", { ascending: false });
      const globalLatest = new Map<number, number>();
      (invRows || []).forEach(
        (r: { product_id: number; purchase_cost: number; supplier_id: number | null }) => {
          if (!globalLatest.has(r.product_id))
            globalLatest.set(r.product_id, Number(r.purchase_cost) || 0);
        }
      );
      // supplier-specific: group by supplier
      const bySupplier = new Map<number, Map<number, number>>();
      (invRows || []).forEach(
        (r: { product_id: number; purchase_cost: number; supplier_id: number | null }) => {
          if (!r.supplier_id) return;
          if (!bySupplier.has(r.supplier_id)) bySupplier.set(r.supplier_id, new Map());
          const m = bySupplier.get(r.supplier_id)!;
          if (!m.has(r.product_id)) m.set(r.product_id, Number(r.purchase_cost) || 0);
        }
      );

      const itemsByPo = new Map<number, Array<{ product_id: number; qty_ordered: number }>>();
      (itemRows || []).forEach(
        (i: { purchase_order_id: number; product_id: number; qty_ordered: number }) => {
          const list = itemsByPo.get(i.purchase_order_id) || [];
          list.push({ product_id: i.product_id, qty_ordered: i.qty_ordered });
          itemsByPo.set(i.purchase_order_id, list);
        }
      );

      let updated = 0;
      for (const po of poRows as Array<{
        id: number;
        supplier_id: number | null;
        estimated_total: number | null;
        expenses: number | null;
      }>) {
        // Only recalc POs without an estimate
        if (po.estimated_total && po.estimated_total > 0) continue;
        const its = itemsByPo.get(po.id) || [];
        if (its.length === 0) continue;
        const supMap = po.supplier_id ? bySupplier.get(po.supplier_id) : undefined;
        let itemsEst = 0;
        for (const it of its) {
          const supplierLatest = supMap?.get(it.product_id);
          const global = globalLatest.get(it.product_id);
          const basis =
            supplierLatest && supplierLatest > 0
              ? supplierLatest
              : global && global > 0
                ? global
                : prodCost.get(it.product_id) || 0;
          itemsEst += (it.qty_ordered || 0) * basis;
        }
        const total = itemsEst + (Number(po.expenses) || 0);
        if (total <= 0) continue;
        // Update PO estimated_total
        await supabase
          .from("purchase_orders")
          .update({ estimated_total: total, date_updated: new Date().toISOString() })
          .eq("id", po.id);
        // Update per-item estimated_unit_cost
        const poItems = await supabase
          .from("purchase_order_items")
          .select("id, product_id")
          .eq("purchase_order_id", po.id);
        await Promise.all(
          (poItems.data || []).map((i: { id: number; product_id: number }) => {
            const supplierLatest = supMap?.get(i.product_id);
            const global = globalLatest.get(i.product_id);
            const basis =
              supplierLatest && supplierLatest > 0
                ? supplierLatest
                : global && global > 0
                  ? global
                  : prodCost.get(i.product_id) || 0;
            return supabase
              .from("purchase_order_items")
              .update({ estimated_unit_cost: basis })
              .eq("id", i.id);
          })
        );
        updated++;
      }
      await logActivity(
        "PO Estimates Recalculated",
        "Inventory",
        0,
        `Recalculated ${updated} PO(s) without estimate`
      );
      refetchPos();
      toast.success(`Recalculated estimates for ${updated} PO(s)`);
    } catch (err) {
      toast.error("Failed: " + (err instanceof Error ? err.message : String(err)));
    } finally {
      setRecalcBusy(false);
    }
  }, [refetchPos]);

  useEffect(() => {
    try {
      const qs = window.location.search;
      if (qs.includes("create=draft")) {
        const raw = window.sessionStorage.getItem("po_draft");
        if (raw) {
          const parsed = JSON.parse(raw) as DraftItem[];
          if (Array.isArray(parsed) && parsed.length) {
            setInitialDraft(parsed);
            setModalOpen(true);
          }
        }
        window.sessionStorage.removeItem("po_draft");
        const supplierRaw = window.sessionStorage.getItem("po_draft_supplier");
        if (supplierRaw) {
          try {
            setInitialSupplierId(JSON.parse(supplierRaw));
          } catch {
            /* ignore */
          }
          window.sessionStorage.removeItem("po_draft_supplier");
        }
        const sp = new URLSearchParams(qs);
        const supId = sp.get("supplier");
        if (supId) setInitialSupplierId(supId);
      }
    } catch (err) {
      console.error(err);
    }
  }, []);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") setModalOpen(false);
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  useEffect(() => {
    document.body.style.overflow = modalOpen ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [modalOpen]);

  const updateStatus = async (po: PO, status: POStatus) => {
    if (status === "received") {
      toast.error(
        "Status se 'received' mat karo — Receive flow use karo (price capture ke saath)."
      );
      return;
    }
    if (!confirm(`Mark PO ${po.po_code} as "${status}"?`)) return;
    setActing(po.id);
    try {
      const payload: Record<string, unknown> = { status, date_updated: new Date().toISOString() };
      const { error } = await supabase.from("purchase_orders").update(payload).eq("id", po.id);
      if (error) throw error;
      await logActivity(
        "PO Status Updated",
        "Inventory",
        po.id,
        `PO: ${po.po_code} | Status → ${status}`
      );
      refetchPos();
    } catch (err) {
      toast.error("Failed: " + (err instanceof Error ? err.message : String(err)));
    } finally {
      setActing(null);
    }
  };

  const submitReceive = async (
    target: PO,
    payload: {
      lineQtys: Record<number, number>;
      lineCosts: Record<number, { unit_cost: number; sell_price: number }>;
      expenses: number;
      freightPaidBy: FreightPayer;
      allowUnpriced: boolean;
    }
  ) => {
    setActing(target.id);
    try {
      const lines = target.items
        .map((i) => {
          const qty = payload.lineQtys[i.product_id] || 0;
          const cost = payload.lineCosts[i.product_id];
          return {
            product_id: i.product_id,
            qty,
            unit_cost: cost?.unit_cost || 0,
            sell_price: cost?.sell_price || 0,
          };
        })
        .filter((l) => l.qty > 0);
      if (lines.length === 0) throw new Error("Enter a quantity for at least one item");
      if (!payload.allowUnpriced && lines.some((l) => l.unit_cost <= 0)) {
        throw new Error(
          "Har received line ka purchase price > 0 required hai. Price nahi hai to 'Unpriced' confirm karo."
        );
      }

      const { data, error } = await supabase.rpc("receive_po_receipt", {
        p_po_id: target.id,
        p_lines: lines,
        p_expenses: payload.expenses || 0,
      });
      if (error) throw new Error(error.message);
      const totalReceived = (data as Array<{ qty_total_received: number }> | null)?.reduce(
        (s, r) => s + r.qty_total_received,
        0
      );

      const freight = await updatePoFreightPayer(target.id, payload.freightPaidBy);
      if (!freight.ok) {
        toast.warning(
          "PO receive ho gaya, par freight payer save nahi hua. Migration 20261204 apply karo."
        );
      }

      await logActivity(
        "PO Received",
        "Inventory",
        target.id,
        `PO: ${target.po_code} | ${lines.length} line(s) received (${totalReceived} units in) | freight by ${payload.freightPaidBy}`
      );
      setReceiveTarget(null);
      refetchPos();
    } catch (err) {
      toast.error("Failed: " + (err instanceof Error ? err.message : String(err)));
    } finally {
      setActing(null);
    }
  };

  const deletePo = async (po: PO) => {
    if (po.status !== "pending") {
      toast.warning("Only pending POs can be deleted");
      return;
    }
    if (!confirm(`Delete PO ${po.po_code}?`)) return;
    const { error } = await supabase.from("purchase_orders").delete().eq("id", po.id);
    if (!error) {
      await logActivity("PO Deleted", "Inventory", po.id, `PO: ${po.po_code} deleted`);
      refetchPos();
    } else toast.error("Failed: " + error.message);
  };

  const buildWhatsAppMessage = (po: PO) => {
    const itemsList = po.items
      .map((item, idx) => `${idx + 1}. ${item.product_name} — Qty: ${item.qty_ordered}`)
      .join("\n");
    // Strip owner/firm name from address start to avoid repetition
    const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const cleanAddress = firmAddress
      .replace(
        new RegExp(
          `^\\s*(?:${[ownerName, firmName].filter(Boolean).map(esc).join("|")})\\s*[,\-–.]?\\s*`,
          "i"
        ),
        ""
      )
      .trim();
    return [
      `Namaste ${po.supplier_name},`,
      "",
      `Purchase Order: *${po.po_code}*`,
      `Date: ${fmtDate(po.date_created)}`,
      "",
      "Items:",
      itemsList,
      "",
      `Total Items: ${po.items.length}`,
      po.notes ? `Notes: ${po.notes}` : "",
      "",
      "—",
      ownerName,
      cleanAddress,
      firmMobile,
    ]
      .filter(Boolean)
      .join("\n");
  };

  const openWhatsApp = (po: PO) => {
    setWaMessage(buildWhatsAppMessage(po));
    setWaPhone(po.supplier_phone.replace(/[^0-9]/g, ""));
    setWaModalOpen(true);
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return pos.filter((p) => {
      if (statusF !== "all" && p.status !== statusF) return false;
      if (
        q &&
        !p.po_code.toLowerCase().includes(q) &&
        !p.supplier_name.toLowerCase().includes(q) &&
        !(p.person_name || "").toLowerCase().includes(q)
      )
        return false;
      return true;
    });
  }, [pos, search, statusF]);

  const totals = useMemo(
    () => ({
      pending: pos.filter((p) => p.status === "pending").length,
      ordered: pos.filter((p) => p.status === "ordered").length,
      received: pos.reduce((s, p) => s + (p.status === "received" ? p.total_amount : 0), 0),
      all: pos.length,
    }),
    [pos]
  );

  if (loading) {
    return <PageLoader icon={ClipboardList} label="Loading Purchase Orders..." tone="blue" />;
  }

  return (
    <div className="min-h-screen bg-app font-sans pb-16">
      {/* ── HERO ── */}
      <div className="relative overflow-hidden bg-app border-b border-app">
        <div
          className="absolute inset-0 opacity-[0.025]"
          style={{
            backgroundImage: "radial-gradient(circle, #fff 1px, transparent 1px)",
            backgroundSize: "24px 24px",
          }}
        />
        <div className="hidden sm:block absolute -top-16 -right-16 w-64 h-64 bg-emerald-600/8 rounded-full blur-3xl pointer-events-none" />
        <div className="relative max-w-7xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <Link
                href="/inventory"
                className="flex-shrink-0 p-2.5 bg-panel hover:bg-panel-2 border border-app rounded-xl text-muted hover:text-white transition-all"
                title="Back to Inventory"
              >
                <ArrowLeft size={16} />
              </Link>
              <div className="relative">
                <div className="w-14 h-14 bg-gradient-to-br from-emerald-600 to-teal-700 rounded-2xl flex items-center justify-center shadow-2xl shadow-emerald-500/30">
                  <ClipboardList size={26} className="text-white" />
                </div>
                <div className="absolute -bottom-1 -right-1 w-4 h-4 bg-blue-500 rounded-full border-2 border-app" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="text-2xl sm:text-3xl font-black text-white tracking-tight leading-none">
                    Purchase Orders
                  </h1>
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[9px] font-black uppercase tracking-wider">
                    New
                  </span>
                </div>
                <p className="text-muted-2 text-xs font-bold uppercase tracking-[0.2em] mt-1">
                  Reorder → PO → Stock-in
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Link
                href="/suppliers"
                className="flex items-center gap-1.5 px-3 py-2 bg-panel hover:bg-panel-2 border border-app text-muted hover:text-white rounded-xl text-xs font-bold transition-all"
              >
                <Truck size={13} /> Suppliers
              </Link>
              <button
                onClick={() => refetchPos()}
                disabled={refreshing}
                className="flex items-center gap-1.5 px-3 py-2 bg-panel hover:bg-panel-2 border border-app text-muted hover:text-white rounded-xl text-xs font-bold transition-all"
              >
                <RefreshCw size={13} className={refreshing ? "animate-spin" : ""} />
                {refreshing ? "Refreshing..." : "Refresh"}
              </button>
              <button
                onClick={recalcAllEstimates}
                disabled={recalcBusy}
                className="flex items-center gap-1.5 px-3 py-2 bg-panel hover:bg-panel-2 border border-app text-muted hover:text-white rounded-xl text-xs font-bold transition-all disabled:opacity-50"
                title="Recalculate internal estimates for POs without one"
              >
                {recalcBusy ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <RefreshCw size={13} />
                )}
                {recalcBusy ? "Recalculating..." : "Recalc Estimates"}
              </button>
              <button
                onClick={() => setModalOpen(true)}
                className="flex items-center gap-1.5 px-3 py-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white rounded-xl text-xs font-bold transition-all shadow-lg shadow-emerald-500/20"
              >
                <Plus size={13} /> New Purchase Order
              </button>
            </div>
          </div>

          {/* Stat cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-6">
            {[
              {
                label: "Total POs",
                value: totals.all,
                icon: FileText,
                color: "from-blue-600/20 to-blue-700/5",
                border: "border-blue-500/20",
                text: "text-blue-400",
              },
              {
                label: "Pending",
                value: totals.pending,
                icon: Clock,
                color: "from-amber-600/20 to-amber-700/5",
                border: "border-amber-500/20",
                text: "text-amber-400",
              },
              {
                label: "Ordered",
                value: totals.ordered,
                icon: Truck,
                color: "from-sky-600/20 to-sky-700/5",
                border: "border-sky-500/20",
                text: "text-sky-400",
              },
              {
                label: "Received Val",
                value: `₹${(totals.received / 1000).toFixed(1)}K`,
                icon: Wallet,
                color: "from-emerald-600/20 to-emerald-700/5",
                border: "border-emerald-500/20",
                text: "text-emerald-400",
              },
            ].map(({ label, value, icon: Icon, color, border, text }) => (
              <div
                key={label}
                className={`relative bg-gradient-to-br ${color} border ${border} rounded-2xl px-4 py-3.5 overflow-hidden hover:scale-[1.02] transition-transform`}
              >
                <div className="flex items-start justify-between">
                  <div>
                    <div className={`text-xl font-black ${text}`}>{value}</div>
                    <div className="text-[9px] text-muted-2 font-bold uppercase tracking-widest mt-0.5">
                      {label}
                    </div>
                  </div>
                  <Icon size={16} className={`${text} opacity-50`} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* ── FILTER BAR ── */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4">
        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center">
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-2" size={15} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search PO code or supplier..."
              className="w-full pl-10 pr-10 py-2.5 bg-panel border border-app text-app-2 placeholder-slate-600 rounded-xl text-sm focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/20 outline-none transition-all"
            />
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {(
              ["all", "pending", "ordered", "partially_received", "received", "cancelled"] as const
            ).map((f) => (
              <button
                key={f}
                onClick={() => setStatusF(f)}
                className={`shrink-0 whitespace-nowrap px-3.5 py-2.5 rounded-xl text-xs font-bold border transition-all ${
                  statusF === f
                    ? "bg-emerald-600 text-white border-emerald-600"
                    : "bg-panel text-muted-2 border-app hover:border-emerald-500/30 hover:text-muted"
                }`}
              >
                {f === "all"
                  ? "All"
                  : f === "partially_received"
                    ? "Partial"
                    : f[0].toUpperCase() + f.slice(1)}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* ── PO LIST ── */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6">
        {filtered.length === 0 ? (
          <div className="bg-panel border border-app rounded-2xl py-20 text-center">
            <ClipboardList size={36} className="mx-auto text-app mb-3" />
            <p className="text-muted-2 font-bold text-sm">No purchase orders found</p>
            <p className="text-app text-xs mt-1">Create one from the top-right button</p>
          </div>
        ) : (
          <div className="space-y-3">
            {filtered.map((po) => {
              const meta = STATUS_META[po.status];
              const remaining = po.items.reduce((s, i) => s + (i.qty_ordered - i.qty_received), 0);
              return (
                <div
                  key={po.id}
                  className="bg-panel border border-app rounded-2xl overflow-hidden hover:border-app-2 transition-colors"
                >
                  {/* Header row */}
                  <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-app bg-panel-2">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center">
                        <FileText size={16} className="text-emerald-400" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <Link
                            href={`/inventory/purchase-orders/${po.id}`}
                            className="font-black text-white text-sm hover:text-emerald-300 transition-colors"
                          >
                            {po.po_code}
                          </Link>
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-extrabold border ${meta.cls}`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${meta.dot}`} />
                            {meta.label}
                          </span>
                        </div>
                        <div className="text-[11px] text-muted-2 mt-0.5">
                          {po.supplier_id != null ? (
                            <Link
                              href={`/suppliers/${po.supplier_id}`}
                              className="text-muted hover:text-blue-400 transition-colors"
                            >
                              {po.supplier_name}
                            </Link>
                          ) : (
                            po.supplier_name
                          )}{" "}
                          · {fmtDate(po.date_created)}
                          {po.person_name && (
                            <>
                              {" "}
                              · <b className="text-muted font-bold">{po.person_name}</b>
                            </>
                          )}
                        </div>
                        {po.transaction_id != null && (
                          <Link
                            href={`/jobs/${po.transaction_id}/view`}
                            className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-600/10 border border-indigo-500/30 text-[10px] font-bold text-indigo-300 hover:bg-indigo-600/25 transition-colors"
                          >
                            <ClipboardList size={10} /> Job #{po.transaction_id} se
                          </Link>
                        )}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/inventory/purchase-orders/${po.id}`}
                        title="View PO"
                        className="p-2 bg-panel-2 hover:bg-blue-600/30 border border-app hover:border-blue-500/40 rounded-lg text-muted hover:text-blue-400 transition-all"
                      >
                        <Eye size={13} />
                      </Link>
                      <button
                        title="Print / Download PDF"
                        onClick={() =>
                          window.open(`/api/print-purchase-order?po_id=${po.id}`, "_blank")
                        }
                        className="p-2 bg-panel-2 hover:bg-emerald-600/30 border border-app hover:border-emerald-500/40 rounded-lg text-muted hover:text-emerald-400 transition-all"
                      >
                        <Printer size={13} />
                      </button>
                      {po.supplier_phone && (
                        <button
                          title="Send WhatsApp to Supplier"
                          onClick={() => openWhatsApp(po)}
                          className="p-2 bg-panel-2 hover:bg-green-600/30 border border-app hover:border-green-500/40 rounded-lg text-muted hover:text-green-400 transition-all"
                        >
                          <MessageCircle size={13} />
                        </button>
                      )}
                      {(po.status === "pending" || po.status === "cancelled") && (
                        <button
                          onClick={() => setEditTarget(po)}
                          title="Edit PO"
                          className="p-2 bg-panel-2 hover:bg-amber-600/30 border border-app hover:border-amber-500/40 rounded-lg text-muted hover:text-amber-400 transition-all"
                        >
                          <Pencil size={13} />
                        </button>
                      )}
                      <span className="text-xs text-muted font-bold mr-2">
                        {po.items.length} item{po.items.length === 1 ? "" : "s"}
                      </span>
                      {(po.status === "ordered" || po.status === "partially_received") &&
                        remaining > 0 && (
                          <button
                            onClick={() => setReceiveTarget(po)}
                            className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold transition-all active:scale-95"
                          >
                            <ArrowRight size={12} />
                            {po.status === "partially_received"
                              ? `Receive ${remaining} more`
                              : `Receive (${remaining})`}
                          </button>
                        )}
                      {po.status === "pending" && (
                        <>
                          <button
                            onClick={() => updateStatus(po, "ordered")}
                            disabled={acting === po.id}
                            className="flex items-center gap-1.5 px-3 py-1.5 bg-sky-600 hover:bg-sky-500 text-white rounded-lg text-xs font-bold transition-all active:scale-95"
                          >
                            <Truck size={12} /> Mark Ordered
                          </button>
                          <button
                            onClick={() => updateStatus(po, "cancelled")}
                            disabled={acting === po.id}
                            className="px-3 py-1.5 bg-panel-2 hover:bg-red-600/30 border border-app hover:border-red-500/40 text-muted hover:text-red-400 rounded-lg text-xs font-bold transition-all"
                          >
                            Cancel
                          </button>
                        </>
                      )}
                      {po.status === "pending" && (
                        <button
                          onClick={() => deletePo(po)}
                          disabled={acting === po.id}
                          className="p-2 bg-panel-2 hover:bg-red-600/30 border border-app hover:border-red-500/40 rounded-lg text-muted hover:text-red-400 transition-all"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Body: items */}
                  <div className="px-5 py-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      {po.items.map((item) => {
                        return (
                          <div
                            key={item.id}
                            className="bg-panel-2 border border-app rounded-xl p-3"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <Link
                                href={`/inventory/${item.product_id}`}
                                className="text-xs font-bold text-app-2 hover:text-emerald-300 transition-colors truncate"
                              >
                                {item.product_name}
                              </Link>
                            </div>
                            <div className="flex items-center justify-between mt-2.5">
                              <div className="flex items-center gap-2">
                                <span className="text-[10px] text-app font-bold uppercase tracking-wider">
                                  Ordered
                                </span>
                                <span className="text-sm font-black text-app-2">
                                  {item.qty_ordered}
                                </span>
                              </div>
                              {item.qty_received > 0 && (
                                <div className="flex items-center gap-2">
                                  <span className="text-[10px] text-emerald-600 font-bold uppercase tracking-wider">
                                    Recv
                                  </span>
                                  <span className="text-sm font-black text-emerald-400">
                                    {item.qty_received}
                                  </span>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                      {po.items.length === 0 && (
                        <p className="text-app text-xs">No items on this PO.</p>
                      )}
                    </div>

                    {po.notes && (
                      <p className="text-[11px] text-muted-2 mt-3 border-t border-app pt-3">
                        <span className="text-app font-bold">Notes:</span> {po.notes}
                      </p>
                    )}
                    {po.estimated_total && po.estimated_total > 0 && (
                      <p className="text-[10px] text-muted-2 mt-2 border-t border-app pt-2">
                        <span className="text-app font-bold">Internal est:</span> ₹
                        {Number(po.estimated_total).toLocaleString("en-IN", {
                          maximumFractionDigits: 2,
                        })}
                        {po.total_amount > 0 && (
                          <>
                            {" "}
                            · Actual: ₹
                            {Number(po.total_amount).toLocaleString("en-IN", {
                              maximumFractionDigits: 2,
                            })}{" "}
                            ({po.total_amount > po.estimated_total ? "+" : ""}
                            {(po.total_amount - po.estimated_total).toLocaleString("en-IN", {
                              maximumFractionDigits: 2,
                            })}
                            )
                          </>
                        )}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ── CREATE / EDIT PO MODAL ── */}
      {(modalOpen || editTarget) && (
        <CreatePOModal
          editing={editTarget}
          initialDraft={initialDraft}
          initialSupplierId={initialSupplierId}
          initialNotes={initialNotes}
          initialExpectedDate={initialExpectedDate}
          onClose={() => {
            setModalOpen(false);
            setEditTarget(null);
            setInitialDraft(null);
            setInitialSupplierId("");
            setInitialNotes("");
            setInitialExpectedDate("");
          }}
          onSaved={() => {
            setModalOpen(false);
            setEditTarget(null);
            setInitialDraft(null);
            setInitialSupplierId("");
            setInitialNotes("");
            setInitialExpectedDate("");
            refetchPos();
          }}
        />
      )}

      {/* ── RECEIVE MODAL ── */}
      {receiveTarget && (
        <ReceiveStockModal
          target={receiveTarget}
          busy={acting === receiveTarget.id}
          onClose={() => setReceiveTarget(null)}
          onSubmit={(payload) => submitReceive(receiveTarget, payload)}
        />
      )}

      {/* ── WHATSAPP MODAL ── */}
      {/* ══ WHATSAPP MODAL (Sprint 3 #14: shared preview) ══ */}
      {waModalOpen && (
        <WaPreviewModal
          title="WhatsApp Message"
          message={waMessage}
          onMessageChange={(v) => setWaMessage(v)}
          onSend={(finalText) => {
            window.open(`https://wa.me/${waPhone}?text=${encodeURIComponent(finalText)}`, "_blank");
            setWaModalOpen(false);
          }}
          onClose={() => setWaModalOpen(false)}
          sendLabel="Send on WhatsApp"
        />
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────────────────
function CreatePOModal({
  onClose,
  onSaved,
  initialDraft,
  initialSupplierId,
  initialNotes,
  initialExpectedDate,
  editing,
}: {
  onClose: () => void;
  onSaved: () => void;
  initialDraft?: DraftItem[] | null;
  initialSupplierId?: string;
  initialNotes?: string;
  initialExpectedDate?: string;
  editing?: PO | null;
}) {
  const [supplierId, setSupplierId] = useState<string>(
    editing?.supplier_id ? String(editing.supplier_id) : initialSupplierId || ""
  );
  const [lines, setLines] = useState<DraftItem[]>(() =>
    editing && editing.items.length
      ? editing.items.map((l) => ({
          product_id: l.product_id,
          product_name: l.product_name || "",
          qty: l.qty_ordered > 0 ? l.qty_ordered : 1,
        }))
      : initialDraft && initialDraft.length
        ? initialDraft.map((l) => ({
            product_id: l.product_id,
            product_name: l.product_name || "",
            qty: l.qty > 0 ? l.qty : 1,
          }))
        : [{ product_id: 0, product_name: "", qty: 1 }]
  );
  const [expectedDate, setExpectedDate] = useState(
    editing?.expected_date || initialExpectedDate || ""
  );
  const [notes, setNotes] = useState(editing?.notes || initialNotes || "");
  const [contactPerson, setContactPerson] = useState(
    editing?.contact_person_id != null ? String(editing.contact_person_id) : ""
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showEstimate, setShowEstimate] = useState(false);
  const [estimateExpenses, setEstimateExpenses] = useState(0);
  const [historyProductId, setHistoryProductId] = useState<number | null>(null);

  // P1 bridge: "required parts → PO" conversion se partIds + source job aate hain.
  // CreatePOModal mount hone par ek baar utha kar clear kar lete hain.
  const [partsMeta] = useState<{ partIds: number[]; transactionId?: number | null } | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      const raw = window.sessionStorage.getItem("po_parts_meta");
      window.sessionStorage.removeItem("po_parts_meta");
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { partIds?: number[]; transactionId?: number | null };
      if (!parsed.partIds?.length) return null;
      return { partIds: parsed.partIds, transactionId: parsed.transactionId };
    } catch {
      return null;
    }
  });

  const today = todayIST();
  const overlayRef = useRef<HTMLDivElement>(null);

  const { data: products = [] } = useQuery({
    queryKey: ["po-products"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("product_list")
        .select("id, name, cost_price, price, alert_quantity")
        .eq("delete_flag", 0)
        .eq("status", 1)
        .order("name");
      if (error) throw error;
      return (data || []).map((p) => ({
        id: p.id,
        name: p.name,
        cost_price: Number(p.cost_price) || 0,
        price: Number(p.price) || 0,
        alert_quantity: Number(p.alert_quantity) || 0,
      }));
    },
    staleTime: 30_000,
  });

  // Latest purchase cost per product (inventory_list se). Estimate ke liye
  // last purchase cost use karo; agar history nahi to product cost_price fallback.
  const { data: lastPurchaseCostRows = [] } = useQuery({
    queryKey: ["po-last-purchase-costs"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("inventory_list")
        .select("id, product_id, purchase_cost, stock_date")
        .gt("purchase_cost", 0)
        .order("stock_date", { ascending: false })
        .order("id", { ascending: false });
      if (error) throw error;
      return data || [];
    },
    staleTime: 30_000,
  });

  // Supplier-specific latest purchase cost (jab supplier selected ho)
  const { data: supplierPurchaseCostRows = [] } = useQuery({
    queryKey: ["po-supplier-purchase-costs", supplierId],
    enabled: !!supplierId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("inventory_list")
        .select("id, product_id, purchase_cost, stock_date, supplier_id")
        .eq("supplier_id", Number(supplierId))
        .gt("purchase_cost", 0)
        .order("stock_date", { ascending: false })
        .order("id", { ascending: false });
      if (error) throw error;
      return data || [];
    },
    staleTime: 30_000,
  });

  // Price history for selected product (modal)
  const { data: priceHistoryRows = [] } = useQuery({
    queryKey: ["po-price-history", historyProductId],
    enabled: !!historyProductId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("inventory_list")
        .select("id, stock_date, purchase_cost, supplier_id, quantity")
        .eq("product_id", historyProductId as number)
        .gt("purchase_cost", 0)
        .order("stock_date", { ascending: false })
        .limit(8);
      if (error) throw error;
      const supIds = [
        ...new Set(
          (data || []).map((r: { supplier_id: number | null }) => r.supplier_id).filter(Boolean)
        ),
      ];
      const { data: sups } = supIds.length
        ? await supabase.from("suppliers").select("id, name").in("id", supIds)
        : { data: [] as Array<{ id: number; name: string }> };
      const supMap = new Map((sups || []).map((s) => [s.id, s.name]));
      return (data || []).map((r: { supplier_id: number | null }) => ({
        ...r,
        supplier_name: r.supplier_id ? supMap.get(r.supplier_id) || "—" : "—",
      }));
    },
    staleTime: 30_000,
  });

  // Available stock per product (quick reorder suggestion ke liye)
  const { data: stockRows = [] } = useQuery({
    queryKey: ["po-stock-suggestions"],
    queryFn: async () => {
      const { data, error } = await supabase.from("inventory_list").select("product_id, quantity");
      if (error) throw error;
      const map = new Map<number, number>();
      (data || []).forEach((r: { product_id: number; quantity: number }) => {
        map.set(r.product_id, (map.get(r.product_id) || 0) + (Number(r.quantity) || 0));
      });
      return [...map.entries()].map(([product_id, available]) => ({ product_id, available }));
    },
    staleTime: 30_000,
  });

  // Supplier badalne par uske contact persons load karo.
  // Edit mode mein pehli baar (mount par) contactPerson prefill preserve karo.
  const isFirstRun = useRef(true);
  useEffect(() => {
    if (isFirstRun.current) isFirstRun.current = false;
    else setContactPerson("");
  }, [supplierId]);

  const { data: persons = [] } = useQuery({
    queryKey: ["supplier-contact-persons", supplierId],
    enabled: !!supplierId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("supplier_contact_persons")
        .select("id, name, is_primary")
        .eq("supplier_id", Number(supplierId))
        .order("is_primary", { ascending: false });
      if (error) throw error;
      return ((data || []) as Array<{ id: number; name: string; is_primary: boolean }>).map(
        (p) => ({ id: p.id, name: p.name, is_primary: p.is_primary })
      );
    },
    staleTime: 30_000,
  });

  const setLine = (idx: number, patch: Partial<DraftItem>) =>
    setLines((ls) => ls.map((l, i) => (i === idx ? { ...l, ...patch } : l)));

  const total = 0; // Price TBD — entered during receive

  const latestPurchaseCostByProduct = useMemo(() => {
    const map = new Map<number, number>();
    (lastPurchaseCostRows as Array<{ product_id: number; purchase_cost: number }>).forEach((r) => {
      if (!map.has(r.product_id)) map.set(r.product_id, Number(r.purchase_cost) || 0);
    });
    return map;
  }, [lastPurchaseCostRows]);

  const supplierLatestPurchaseCostByProduct = useMemo(() => {
    const map = new Map<number, number>();
    (supplierPurchaseCostRows as Array<{ product_id: number; purchase_cost: number }>).forEach(
      (r) => {
        if (!map.has(r.product_id)) map.set(r.product_id, Number(r.purchase_cost) || 0);
      }
    );
    return map;
  }, [supplierPurchaseCostRows]);

  const costByProduct = useMemo(() => {
    const map = new Map<number, number>();
    (products as Array<{ id: number; cost_price?: number }>).forEach((p) => {
      const supplierLatest = supplierId ? supplierLatestPurchaseCostByProduct.get(p.id) : undefined;
      const globalLatest = latestPurchaseCostByProduct.get(p.id);
      const basis =
        supplierLatest && supplierLatest > 0
          ? supplierLatest
          : globalLatest && globalLatest > 0
            ? globalLatest
            : Number(p.cost_price) || 0;
      map.set(p.id, basis);
    });
    return map;
  }, [products, supplierId, supplierLatestPurchaseCostByProduct, latestPurchaseCostByProduct]);
  const priceByProduct = useMemo(
    () =>
      new Map(
        (products as Array<{ id: number; price?: number }>).map((p) => [p.id, Number(p.price) || 0])
      ),
    [products]
  );
  const estimateLines = lines
    .map((l, idx) => ({ l, idx }))
    .filter(({ l }) => l.product_id > 0 && l.qty > 0)
    .map(({ l, idx }) => {
      const unitCost = costByProduct.get(l.product_id) || 0;
      const sellPrice = priceByProduct.get(l.product_id) || 0;
      return {
        ...l,
        lineIndex: idx,
        unitCost,
        sellPrice,
        amount: unitCost * l.qty,
        sellAmount: sellPrice * l.qty,
      };
    });
  const estimateItemsTotal = estimateLines.reduce((s, l) => s + l.amount, 0);
  const estimateTotal = estimateItemsTotal + (Number(estimateExpenses) || 0);
  const estimateSellTotal = estimateLines.reduce((s, l) => s + l.sellAmount, 0);
  const estimateMargin = estimateSellTotal - estimateTotal;

  const availableByProduct = useMemo(
    () =>
      new Map(
        (stockRows as Array<{ product_id: number; available: number }>).map((r) => [
          r.product_id,
          r.available,
        ])
      ),
    [stockRows]
  );
  const suggestedQtyByProduct = useMemo(() => {
    const map = new Map<number, number>();
    (products as Array<{ id: number; alert_quantity?: number }>).forEach((p) => {
      const available = availableByProduct.get(p.id) || 0;
      const alert = Number(p.alert_quantity) || 0;
      map.set(p.id, alert > 0 ? Math.max(0, alert - available) : 0);
    });
    return map;
  }, [products, availableByProduct]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const valid = lines.filter((l) => l.product_id > 0 && l.qty > 0);
    if (valid.length === 0) {
      setError("Add at least one product");
      return;
    }

    setSaving(true);
    try {
      const headerPayload: Record<string, unknown> = {
        supplier_id: supplierId ? Number(supplierId) : null,
        contact_person_id: contactPerson ? Number(contactPerson) : null,
        expected_date: expectedDate || null,
        notes: notes.trim(),
        total_amount: total,
        estimated_total: estimateTotal,
      };

      if (editing) {
        const { error: upErr } = await supabase
          .from("purchase_orders")
          .update(headerPayload)
          .eq("id", editing.id);
        if (upErr) throw upErr;

        const { error: delItemsErr } = await supabase
          .from("purchase_order_items")
          .delete()
          .eq("purchase_order_id", editing.id);
        if (delItemsErr) throw delItemsErr;

        const { error: itErr } = await supabase.from("purchase_order_items").insert(
          valid.map((l) => ({
            purchase_order_id: editing.id,
            product_id: l.product_id,
            qty_ordered: l.qty,
            qty_received: 0,
            unit_cost: 0,
            estimated_unit_cost: costByProduct.get(l.product_id) || 0,
          }))
        );
        if (itErr) throw itErr;

        await logActivity(
          "PO Updated",
          "Inventory",
          editing.id,
          `PO: ${editing.po_code} | ${valid.length} item(s) | internal est. ₹${estimateTotal.toFixed(2)}`
        );
        onSaved();
        return;
      }

      const poCode = "PO-" + Date.now().toString().slice(-6);
      const createPayload: Record<string, unknown> = {
        ...headerPayload,
        po_code: poCode,
        status: "pending",
      };
      if (partsMeta?.transactionId) createPayload.transaction_id = partsMeta.transactionId;
      const { data: po, error: poErr } = await supabase
        .from("purchase_orders")
        .insert([createPayload])
        .select()
        .single();
      if (poErr) throw poErr;

      const { error: itErr } = await supabase.from("purchase_order_items").insert(
        valid.map((l) => ({
          purchase_order_id: po.id,
          product_id: l.product_id,
          qty_ordered: l.qty,
          qty_received: 0,
          unit_cost: 0,
          estimated_unit_cost: costByProduct.get(l.product_id) || 0,
        }))
      );
      if (itErr) throw itErr;

      // P1 bridge: converted required parts ko banaye gaye PO se link karo
      // (PO place matlab supplier order — parts ab "Ordered" status).
      if (partsMeta?.partIds?.length) {
        const { error: linkErr } = await supabase
          .from("job_required_parts")
          .update({ purchase_order_id: po.id, status: 1 })
          .in("id", partsMeta.partIds);
        if (linkErr) throw linkErr;
      }

      await logActivity(
        "PO Created",
        "Inventory",
        po.id,
        `PO: ${poCode} | ${valid.length} item(s) | internal est. ₹${estimateTotal.toFixed(2)}`
      );
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  };

  const addLine = () => setLines((ls) => [...ls, { product_id: 0, product_name: "", qty: 1 }]);
  const removeLine = (idx: number) =>
    setLines((ls) => (ls.length > 1 ? ls.filter((_, i) => i !== idx) : ls));

  return (
    <div
      ref={overlayRef}
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center px-0 sm:px-4 pt-0 sm:pt-4 pb-[72px] md:pb-0"
      onClick={(e) => {
        if (e.target === overlayRef.current) onClose();
      }}
    >
      <div className="absolute inset-0 bg-black/75 sm:backdrop-blur-sm" />
      <div
        className="relative w-full sm:max-w-2xl bg-panel border border-app sm:rounded-2xl rounded-t-3xl overflow-hidden shadow-2xl shadow-black/50 max-h-[calc(100dvh-72px)] md:max-h-[90vh] flex flex-col"
        style={{ animation: "slideUp 0.22s cubic-bezier(0.34,1.56,0.64,1)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="h-0.5 w-full bg-gradient-to-r from-emerald-500 to-teal-600" />
        <div className="flex items-center justify-between px-5 py-4 border-b border-app">
          <div className="flex items-center gap-3">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center border ${
                editing
                  ? "bg-amber-500/10 border-amber-500/25"
                  : "bg-emerald-500/10 border-emerald-500/25"
              }`}
            >
              {editing ? (
                <Pencil size={16} className="text-amber-400" />
              ) : (
                <Plus size={16} className="text-emerald-400" />
              )}
            </div>
            <div>
              <h3 className="text-base font-extrabold text-white leading-none">
                {editing ? `Edit ${editing.po_code}` : "New Purchase Order"}
              </h3>
              <p className="text-[10px] text-muted-2 font-bold mt-0.5 uppercase tracking-wider">
                {editing ? "Update supplier, dates & line items" : "Reorder stock from supplier"}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center rounded-lg bg-panel-2 hover:bg-white/5 text-muted hover:text-app-2 border border-app transition-all"
          >
            <X size={15} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto">
          <div className="px-5 py-5 space-y-5">
            {error && (
              <div className="flex items-center gap-2.5 bg-red-500/8 border border-red-500/20 rounded-xl px-4 py-3">
                <AlertCircle size={14} className="text-red-400 flex-shrink-0" />
                <p className="text-red-400 text-xs font-bold">{error}</p>
              </div>
            )}

            {/* Supplier + expected date */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-[10px] font-extrabold uppercase tracking-widest text-muted-2 mb-2.5">
                  Supplier (Optional)
                </label>
                <SupplierPicker
                  value={supplierId || null}
                  onSelect={(v) => setSupplierId(v || "")}
                  placeholder="-- Select Supplier --"
                  clearLabel="-- No Supplier --"
                />
              </div>
              <div>
                <label className="block text-[10px] font-extrabold uppercase tracking-widest text-muted-2 mb-2.5">
                  <span className="flex items-center gap-1.5">
                    <CalendarDays size={10} className="text-app" /> Expected Date
                  </span>
                </label>
                <input
                  type="date"
                  value={expectedDate}
                  min={editing ? undefined : today}
                  onChange={(e) => setExpectedDate(e.target.value)}
                  className="w-full px-4 py-3 bg-panel-2 border border-app text-app-2 rounded-xl outline-none focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/20 transition-all text-sm [color-scheme:dark]"
                />
              </div>
            </div>

            {/* Contact person (optional) */}
            {supplierId && persons.length > 0 && (
              <div>
                <label className="block text-[10px] font-extrabold uppercase tracking-widest text-muted-2 mb-2.5">
                  Contact Person (Optional)
                </label>
                <select
                  value={contactPerson}
                  onChange={(e) => setContactPerson(e.target.value)}
                  className="w-full px-4 py-3 bg-panel-2 border border-app text-app-2 rounded-xl outline-none focus:border-emerald-500/60 focus:ring-1 focus:ring-emerald-500/20 transition-all text-sm [color-scheme:dark]"
                >
                  <option value="">-- Koi bhi person --</option>
                  {persons.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {p.is_primary ? " (Primary)" : ""}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Line items */}
            <div>
              <label className="block text-[10px] font-extrabold uppercase tracking-widest text-muted-2 mb-2.5">
                Products to Reorder
              </label>
              <div className="space-y-2.5">
                {lines.map((l, idx) => (
                  <div
                    key={idx}
                    className="relative bg-panel-2 border border-app rounded-xl p-3 space-y-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => removeLine(idx)}
                      className="absolute top-3 right-3 z-10 p-2 bg-panel-2 hover:bg-red-600/30 border border-app hover:border-red-500/40 rounded-lg text-muted hover:text-red-400 transition-all"
                    >
                      <X size={13} />
                    </button>
                    <div className="pr-11">
                      <SearchableSelect
                        value={l.product_id || null}
                        options={products.map((p) => ({ id: p.id, label: p.name }))}
                        onSelect={(v) => {
                          const found = products.find((p) => String(p.id) === v);
                          setLine(idx, {
                            product_id: found ? found.id : 0,
                            product_name: found ? found.name : "",
                          });
                        }}
                        placeholder="-- Select Product --"
                        searchPlaceholder="Search product..."
                        emptyText="No product found"
                      />
                    </div>
                    <div className="grid grid-cols-1 gap-2.5">
                      <div>
                        <label className="block text-[9px] font-extrabold uppercase tracking-widest text-muted-2 mb-1.5">
                          Qty
                        </label>
                        <input
                          type="number"
                          min={1}
                          value={l.qty}
                          onChange={(e) =>
                            setLine(idx, { qty: Math.max(1, Number(e.target.value)) })
                          }
                          className="w-full px-3 py-2.5 bg-panel border border-app text-app-2 rounded-xl outline-none focus:border-emerald-500/60 text-sm"
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={addLine}
                className="mt-2.5 w-full py-2.5 rounded-xl border border-dashed border-app hover:border-emerald-500/40 hover:bg-emerald-500/5 text-muted hover:text-emerald-400 text-xs font-bold transition-all"
              >
                + Add another product
              </button>
            </div>

            {/* Internal cost estimate (not shared with supplier) */}
            <div className="rounded-xl border border-dashed border-app bg-panel-2/60 p-4 space-y-3">
              <label className="flex items-center gap-2 text-xs font-bold text-muted cursor-pointer">
                <input
                  type="checkbox"
                  checked={showEstimate}
                  onChange={(e) => setShowEstimate(e.target.checked)}
                  className="accent-emerald-500"
                />
                Show internal cost estimate (not shared with supplier)
              </label>
              {showEstimate && (
                <div className="space-y-3">
                  <p className="text-[10px] text-amber-400 font-bold">
                    Approximate only. Based on supplier-specific/latest purchase cost (fallback
                    product cost price). Supplier will not see this.
                  </p>
                  {estimateLines.length === 0 ? (
                    <p className="text-[11px] text-muted-2">Add products to see estimate.</p>
                  ) : (
                    <>
                      {estimateLines.some((l) => l.unitCost <= 0) && (
                        <p className="text-[10px] text-red-400 font-bold">
                          Missing cost for:{" "}
                          {estimateLines
                            .filter((l) => l.unitCost <= 0)
                            .map((l) => l.product_name || `#${l.product_id}`)
                            .join(", ")}
                        </p>
                      )}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[9px] font-extrabold uppercase tracking-widest text-muted-2 mb-1">
                            Internal expenses (freight/handling)
                          </label>
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={estimateExpenses || ""}
                            onChange={(e) =>
                              setEstimateExpenses(Math.max(0, Number(e.target.value) || 0))
                            }
                            placeholder="0"
                            className="w-full px-3 py-2 bg-panel border border-app text-app-2 rounded-lg outline-none focus:border-emerald-500/60 text-sm"
                          />
                        </div>
                        <div className="flex items-end justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              const rows = [
                                ["Product", "Last Cost", "Qty", "Amount"],
                                ...estimateLines.map((l) => [
                                  l.product_name || `#${l.product_id}`,
                                  String(l.unitCost),
                                  String(l.qty),
                                  String(l.amount),
                                ]),
                                ["Expenses", "", "", String(estimateExpenses)],
                                ["Estimated Total", "", "", String(estimateTotal)],
                              ];
                              const csv = rows
                                .map((r) =>
                                  r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")
                                )
                                .join("\n");
                              const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
                              const url = URL.createObjectURL(blob);
                              const a = document.createElement("a");
                              a.href = url;
                              a.download = `po-estimate-${Date.now()}.csv`;
                              a.click();
                              URL.revokeObjectURL(url);
                            }}
                            className="px-3 py-2 bg-panel border border-app text-muted hover:text-app-2 rounded-lg text-xs font-bold"
                          >
                            Export CSV
                          </button>
                        </div>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="text-muted-2 border-b border-app">
                              <th className="text-left py-1.5 font-bold">Product</th>
                              <th className="text-right py-1.5 font-bold">Last Cost</th>
                              <th className="text-right py-1.5 font-bold">Qty</th>
                              <th className="text-right py-1.5 font-bold">Amount</th>
                              <th className="text-right py-1.5 font-bold">Suggested</th>
                              <th className="text-right py-1.5 font-bold">History</th>
                            </tr>
                          </thead>
                          <tbody>
                            {estimateLines.map((l, idx) => (
                              <tr key={idx} className="border-b border-app/60">
                                <td className="py-1.5 text-app-2 truncate max-w-[180px]">
                                  {l.product_name || `#${l.product_id}`}
                                </td>
                                <td className="py-1.5 text-right text-muted">
                                  {l.unitCost > 0 ? `₹${l.unitCost.toLocaleString("en-IN")}` : "—"}
                                </td>
                                <td className="py-1.5 text-right text-app-2">{l.qty}</td>
                                <td className="py-1.5 text-right font-bold text-emerald-400">
                                  {l.unitCost > 0
                                    ? `₹${l.amount.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`
                                    : "—"}
                                </td>
                                <td className="py-1.5 text-right">
                                  {(() => {
                                    const suggested = suggestedQtyByProduct.get(l.product_id) || 0;
                                    if (suggested <= 0)
                                      return <span className="text-muted-2">—</span>;
                                    return (
                                      <button
                                        type="button"
                                        onClick={() => setLine(l.lineIndex, { qty: suggested })}
                                        className="text-[10px] text-amber-400 hover:text-amber-300 font-bold"
                                        title="Apply suggested qty"
                                      >
                                        {suggested} use
                                      </button>
                                    );
                                  })()}
                                </td>
                                <td className="py-1.5 text-right">
                                  <button
                                    type="button"
                                    onClick={() => setHistoryProductId(l.product_id)}
                                    className="text-[10px] text-blue-400 hover:text-blue-300 font-bold"
                                  >
                                    View
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                        <div className="bg-panel border border-app rounded-lg p-2">
                          <div className="text-muted-2 font-bold uppercase tracking-widest text-[9px]">
                            Est. Cost
                          </div>
                          <div className="font-black text-emerald-400">
                            ₹{estimateTotal.toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                          </div>
                        </div>
                        <div className="bg-panel border border-app rounded-lg p-2">
                          <div className="text-muted-2 font-bold uppercase tracking-widest text-[9px]">
                            Est. Sell Value
                          </div>
                          <div className="font-black text-blue-400">
                            ₹
                            {estimateSellTotal.toLocaleString("en-IN", {
                              maximumFractionDigits: 2,
                            })}
                          </div>
                        </div>
                        <div className="bg-panel border border-app rounded-lg p-2">
                          <div className="text-muted-2 font-bold uppercase tracking-widest text-[9px]">
                            Est. Margin
                          </div>
                          <div
                            className={`font-black ${estimateMargin >= 0 ? "text-emerald-400" : "text-red-400"}`}
                          >
                            ₹{estimateMargin.toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                          </div>
                        </div>
                      </div>
                    </>
                  )}
                  {historyProductId && (
                    <div className="rounded-lg border border-app bg-panel p-3 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-app-2">Price history</span>
                        <button
                          type="button"
                          onClick={() => setHistoryProductId(null)}
                          className="text-[10px] text-muted hover:text-app-2"
                        >
                          Close
                        </button>
                      </div>
                      {(
                        priceHistoryRows as Array<{
                          id: number;
                          stock_date: string;
                          purchase_cost: number;
                          supplier_id: number | null;
                          quantity: number;
                          supplier_name: string;
                        }>
                      ).length === 0 ? (
                        <p className="text-[10px] text-muted-2">No purchase history.</p>
                      ) : (
                        <div className="space-y-1">
                          {(
                            priceHistoryRows as Array<{
                              id: number;
                              stock_date: string;
                              purchase_cost: number;
                              supplier_id: number | null;
                              quantity: number;
                              supplier_name: string;
                            }>
                          ).map((r) => (
                            <div
                              key={r.id}
                              className="flex items-center justify-between text-[10px] text-muted-2"
                            >
                              <span>
                                {r.stock_date} · {r.supplier_name} · qty {r.quantity}
                              </span>
                              <span className="font-bold text-app-2">
                                ₹{Number(r.purchase_cost).toLocaleString("en-IN")}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Notes */}
            <div>
              <label className="block text-[10px] font-extrabold uppercase tracking-widest text-muted-2 mb-2.5">
                Notes (Optional)
              </label>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={2}
                placeholder="e.g. Urgent restock, shelf placement..."
                className="w-full px-4 py-3 bg-panel-2 border border-app text-app-2 placeholder-slate-700 rounded-xl outline-none focus:border-emerald-500/60 text-sm resize-none"
              />
            </div>
          </div>

          {/* Footer */}
          <div className="px-5 py-4 border-t border-app flex items-center gap-3">
            <div className="flex-1">
              <span className="text-[10px] text-app font-bold uppercase tracking-widest block">
                Price
              </span>
              <span className="text-sm font-bold text-muted">As per supplier invoice</span>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-3 bg-panel-2 hover:bg-white/5 border border-app text-muted hover:text-app-2 rounded-xl font-bold text-sm transition-all"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex items-center gap-2 px-6 py-3 rounded-xl font-extrabold text-sm transition-all active:scale-[0.98] disabled:opacity-60 shadow-lg bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-500/20"
            >
              {saving ? (
                <>
                  <Loader2 size={16} className="animate-spin" /> Saving...
                </>
              ) : (
                <>
                  <CheckCircle2 size={16} /> {editing ? "Save Changes" : "Create PO"}
                </>
              )}
            </button>
          </div>
        </form>
      </div>

      <style>{`
        @keyframes slideUp {
          from { opacity: 0; transform: translateY(24px) scale(0.97); }
          to   { opacity: 1; transform: translateY(0)    scale(1);    }
        }
      `}</style>
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────────────────
function ReceiveStockModal({
  target,
  busy,
  onClose,
  onSubmit,
}: {
  target: PO;
  busy: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    lineQtys: Record<number, number>;
    lineCosts: Record<number, { unit_cost: number; sell_price: number }>;
    expenses: number;
    freightPaidBy: FreightPayer;
    allowUnpriced: boolean;
  }) => void;
}) {
  const [qtys, setQtys] = useState<Record<number, number>>(() => {
    const init: Record<number, number> = {};
    target.items.forEach((i) => {
      init[i.product_id] = Math.max(0, i.qty_ordered - i.qty_received);
    });
    return init;
  });
  // Product master (cost_price / price) se prefill — adhiktar supplier same
  // cost par bhejta hai; alag ho to user override kare.
  const [costs, setCosts] = useState<Record<number, { unit_cost: number; sell_price: number }>>(
    () => {
      const init: Record<number, { unit_cost: number; sell_price: number }> = {};
      target.items.forEach((i) => {
        const outstanding = Math.max(0, i.qty_ordered - i.qty_received);
        if (outstanding > 0 && (i.master_cost > 0 || i.master_sell > 0)) {
          init[i.product_id] = { unit_cost: i.master_cost, sell_price: i.master_sell };
        }
      });
      return init;
    }
  );
  const [expenses, setExpenses] = useState(0);
  const [freightPaidBy, setFreightPaidBy] = useState<FreightPayer>(
    target.freight_paid_by === "supplier" ? "supplier" : "us"
  );
  const [allowUnpriced, setAllowUnpriced] = useState(false);

  const totalReceiving = target.items.reduce((s, i) => s + (qtys[i.product_id] || 0), 0);
  const allFull = target.items.every(
    (i) => (qtys[i.product_id] || 0) >= i.qty_ordered - i.qty_received
  );

  const getCost = (pid: number) => costs[pid]?.unit_cost || 0;
  const getSell = (pid: number) => costs[pid]?.sell_price || 0;
  const getExpensePerUnit = totalReceiving > 0 ? expenses / totalReceiving : 0;
  const receivingLines = target.items.filter((i) => (qtys[i.product_id] || 0) > 0);
  const missingPriceLines = receivingLines.filter((i) => getCost(i.product_id) <= 0);
  const dueImpact =
    receivingLines.reduce((s, i) => s + (qtys[i.product_id] || 0) * getCost(i.product_id), 0) +
    (freightPaidBy === "supplier" ? expenses : 0);
  const blockSubmit = totalReceiving > 0 && missingPriceLines.length > 0 && !allowUnpriced;

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/75 sm:backdrop-blur-sm" onClick={onClose} />
      <div className="relative w-full max-w-2xl bg-panel border border-app rounded-2xl overflow-hidden shadow-2xl shadow-black/50 max-h-[90vh] flex flex-col">
        <div className="h-0.5 w-full bg-gradient-to-r from-emerald-500 to-teal-600" />
        <div className="flex items-center justify-between px-5 py-4 border-b border-app">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl flex items-center justify-center border bg-emerald-500/10 border-emerald-500/25">
              <Truck size={16} className="text-emerald-400" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-white leading-none">
                Receive Stock — {target.po_code}
              </h3>
              <p className="text-[10px] text-muted-2 font-bold mt-0.5 uppercase tracking-wider">
                Prices pre-filled from product master — edit if changed
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center rounded-lg bg-panel-2 hover:bg-white/5 text-muted hover:text-app-2 border border-app transition-all"
          >
            <X size={15} />
          </button>
        </div>

        <div className="px-5 py-4 space-y-3 overflow-y-auto">
          {/* PO Expenses */}
          <div className="bg-panel-2 border border-app rounded-xl p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-bold text-app-2">Total PO Expenses</div>
                <div className="text-[10px] text-muted-2">
                  Freight, handling, packing etc. (distributed per unit)
                </div>
              </div>
              <div className="flex items-center gap-1">
                <span className="text-muted text-sm font-bold">₹</span>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={expenses || ""}
                  onChange={(e) => setExpenses(Math.max(0, Number(e.target.value) || 0))}
                  placeholder="0"
                  className="w-28 px-3 py-2 bg-panel border border-app text-app-2 rounded-lg outline-none focus:border-emerald-500/60 text-sm text-right"
                />
              </div>
            </div>
            <div>
              <p className="mb-1 text-[9px] font-extrabold uppercase tracking-widest text-muted-2">
                Freight kisne pay kiya?
              </p>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setFreightPaidBy("us")}
                  className={`rounded-lg border px-3 py-1.5 text-[11px] font-bold transition ${
                    freightPaidBy === "us"
                      ? "border-sky-500/30 bg-sky-500/15 text-sky-400"
                      : "border-app bg-panel text-muted hover:text-app-2"
                  }`}
                >
                  Humne direct pay kiya
                </button>
                <button
                  type="button"
                  onClick={() => setFreightPaidBy("supplier")}
                  className={`rounded-lg border px-3 py-1.5 text-[11px] font-bold transition ${
                    freightPaidBy === "supplier"
                      ? "border-amber-500/30 bg-amber-500/15 text-amber-400"
                      : "border-app bg-panel text-muted hover:text-app-2"
                  }`}
                >
                  Supplier ne pay kiya — due me add
                </button>
              </div>
              <p className="mt-1 text-[10px] text-muted-2">
                {freightPaidBy === "supplier"
                  ? "Freight amount supplier ke khate me payable add hoga."
                  : "Freight stock cost me add hoga, par supplier due nahi badhega."}
              </p>
            </div>
          </div>

          {/* Per-item receive */}
          {target.items.map((item) => {
            const outstanding = Math.max(0, item.qty_ordered - item.qty_received);
            if (outstanding <= 0) return null;
            const qty = qtys[item.product_id] || 0;
            const uc = getCost(item.product_id);
            const sp = getSell(item.product_id);
            const costWithExpense = uc + getExpensePerUnit;
            return (
              <div
                key={item.id}
                className="bg-panel-2 border border-app rounded-xl p-3 space-y-2.5"
              >
                {/* Header row */}
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-app-2 truncate">{item.product_name}</div>
                    <div className="text-[10px] text-muted-2 mt-0.5">
                      Ordered {item.qty_ordered} · Recv {item.qty_received} ·{" "}
                      <span className="text-emerald-400 font-bold">Open {outstanding}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] text-muted-2 font-bold">Qty:</span>
                    <input
                      type="number"
                      min={0}
                      max={outstanding}
                      value={qty}
                      onChange={(e) => {
                        const v = Math.max(0, Math.min(outstanding, Number(e.target.value) || 0));
                        setQtys((q) => ({ ...q, [item.product_id]: v }));
                      }}
                      className="w-20 px-3 py-2 bg-panel border border-app text-app-2 rounded-lg outline-none focus:border-emerald-500/60 text-sm text-center"
                    />
                  </div>
                </div>
                {/* Price fields */}
                {qty > 0 && (
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[9px] font-extrabold uppercase tracking-widest text-muted-2 mb-1">
                        Purchase Price (₹ / unit)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={uc || ""}
                        onChange={(e) =>
                          setCosts((c) => ({
                            ...c,
                            [item.product_id]: {
                              ...c[item.product_id],
                              unit_cost: Math.max(0, Number(e.target.value) || 0),
                            },
                          }))
                        }
                        placeholder="Supplier price"
                        className="w-full px-3 py-2 bg-panel border border-app text-app-2 rounded-lg outline-none focus:border-emerald-500/60 text-sm"
                      />
                      {item.master_cost > 0 && (
                        <p className="mt-1 text-[9px] text-muted-2">
                          Product master: ₹{item.master_cost.toFixed(2)}
                          {uc > 0 && Math.abs(uc - item.master_cost) > 0.001 && (
                            <span className="text-amber-400 font-bold"> · changed</span>
                          )}
                        </p>
                      )}
                    </div>
                    <div>
                      <label className="block text-[9px] font-extrabold uppercase tracking-widest text-muted-2 mb-1">
                        Sell Price (₹ / unit)
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={sp || ""}
                        onChange={(e) =>
                          setCosts((c) => ({
                            ...c,
                            [item.product_id]: {
                              ...c[item.product_id],
                              sell_price: Math.max(0, Number(e.target.value) || 0),
                            },
                          }))
                        }
                        placeholder="Our selling price"
                        className="w-full px-3 py-2 bg-panel border border-app text-app-2 rounded-lg outline-none focus:border-emerald-500/60 text-sm"
                      />
                    </div>
                    {/* Calculated cost price */}
                    {uc > 0 && (
                      <div className="col-span-2 flex items-center gap-2 text-[10px] text-muted border-t border-app pt-2">
                        <span>Cost Price = ₹{uc.toFixed(2)}</span>
                        {getExpensePerUnit > 0 && (
                          <>
                            {" "}
                            + ₹{getExpensePerUnit.toFixed(2)} expense ={" "}
                            <span className="text-emerald-400 font-bold">
                              ₹{costWithExpense.toFixed(2)}
                            </span>
                          </>
                        )}
                        {sp > 0 && costWithExpense > 0 && (
                          <span className="ml-auto text-amber-400 font-bold">
                            Margin: {(((sp - costWithExpense) / costWithExpense) * 100).toFixed(1)}%
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {target.items.every((i) => i.qty_ordered - i.qty_received <= 0) && (
            <p className="text-muted-2 text-sm font-bold text-center py-6">
              Nothing left to receive on this PO.
            </p>
          )}

          {missingPriceLines.length > 0 && (
            <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-3">
              <p className="text-xs font-black text-amber-400">
                Purchase price missing: {missingPriceLines.map((i) => i.product_name).join(", ")}
              </p>
              <p className="mt-1 text-[10px] text-amber-200/80">
                Price ke bina receive karoge to supplier due ₹0 rahega.
              </p>
              <label className="mt-2 flex cursor-pointer items-start gap-2 text-[11px] font-bold text-amber-300">
                <input
                  type="checkbox"
                  checked={allowUnpriced}
                  onChange={(e) => setAllowUnpriced(e.target.checked)}
                  className="mt-0.5 accent-amber-500"
                />
                <span>
                  Price abhi nahi hai — Unpriced ke roop me save karo (baad me correct karna)
                </span>
              </label>
            </div>
          )}
        </div>

        <div className="px-5 py-4 border-t border-app flex items-center gap-3">
          <div className="flex-1">
            <span className="text-[10px] text-app font-bold uppercase tracking-widest block">
              Receiving
            </span>
            <span className="text-xl font-black text-emerald-400">{totalReceiving} units</span>
            {expenses > 0 && totalReceiving > 0 && (
              <span className="block text-[10px] text-muted-2 font-bold mt-0.5">
                + ₹{expenses.toLocaleString("en-IN")} expenses (₹{getExpensePerUnit.toFixed(2)}
                /unit)
              </span>
            )}
            <span className="block text-[10px] text-app font-bold mt-0.5">
              {allFull && totalReceiving > 0
                ? "Will mark PO as Received"
                : "PO stays Partially Received"}
            </span>
            <span className="mt-1 block text-[10px] font-bold text-amber-400">
              {missingPriceLines.length > 0
                ? allowUnpriced
                  ? "Missing-price lines supplier due me add nahi honge"
                  : "Enter price to post supplier due"
                : `Supplier due +₹${dueImpact.toLocaleString("en-IN", {
                    maximumFractionDigits: 2,
                  })}`}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-3 bg-panel-2 hover:bg-white/5 border border-app text-muted hover:text-app-2 rounded-xl font-bold text-sm transition-all"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy || totalReceiving <= 0 || blockSubmit}
            onClick={() =>
              onSubmit({
                lineQtys: qtys,
                lineCosts: costs,
                expenses,
                freightPaidBy,
                allowUnpriced,
              })
            }
            className="flex items-center gap-2 px-6 py-3 rounded-xl font-extrabold text-sm transition-all active:scale-[0.98] disabled:opacity-60 shadow-lg bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-500/20"
          >
            {busy ? <Loader2 size={16} className="animate-spin" /> : <ArrowRight size={16} />}
            {busy ? "Receiving..." : "Receive"}
          </button>
        </div>
      </div>
    </div>
  );
}
