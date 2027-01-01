"use client";

import React, { useEffect, useState, useCallback } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import AdminPage from "@/app/components/AdminPage";
import PageLoader from "@/components/PageLoader";
import { WaPreviewModalLazy as WaPreviewModal } from "@/components/WaPreviewModalLazy";
import { supabase } from "@/lib/supabase";
import { logActivity } from "@/lib/activity";
import { correctReceivedPoPricing } from "@/lib/poPricing";
import { updatePoFreightPayer, type FreightPayer } from "@/lib/poFreight";
import { toast } from "@/lib/toast";
import {
  ArrowLeft,
  ClipboardList,
  Truck,
  User,
  CalendarDays,
  StickyNote,
  PackageX,
  Printer,
  Pencil,
  ArrowRight,
  Trash2,
  CheckCircle2,
  XCircle,
  Loader2,
  X,
  MessageCircle,
  Copy,
} from "lucide-react";

type POStatus = "pending" | "ordered" | "partially_received" | "received" | "cancelled";

type PODetail = {
  id: number;
  po_code: string;
  supplier_id: number | null;
  contact_person_id: number | null;
  status: POStatus;
  expected_date: string | null;
  notes: string | null;
  total_amount: number;
  estimated_total?: number | null;
  expenses: number;
  freight_paid_by?: FreightPayer | null;
  received_date: string | null;
  date_created: string;
};

type POItemRow = {
  id: number;
  product_id: number;
  qty_ordered: number;
  qty_received: number;
  unit_cost: number;
  estimated_unit_cost?: number | null;
};

const fmtDate = (d: string | null) =>
  d
    ? new Date(d + (d.length === 10 ? "T00:00:00" : "")).toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : "—";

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

const STATUS_FLOW: POStatus[] = ["pending", "ordered", "partially_received", "received"];

export default function PurchaseOrderDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = Number(params.id);

  const [loading, setLoading] = useState(true);
  const [po, setPo] = useState<PODetail | null>(null);
  const [supplierName, setSupplierName] = useState<string | null>(null);
  const [personName, setPersonName] = useState<string | null>(null);
  const [items, setItems] = useState<
    Array<
      POItemRow & {
        product_name: string;
        master_cost: number;
        master_sell: number;
        estimate_basis: number;
        estimate_source: "supplier" | "global" | "cost_price";
      }
    >
  >([]);
  const [acting, setActing] = useState(false);
  const [estBusy, setEstBusy] = useState(false);
  const [firmName, setFirmName] = useState("");
  const [firmMobile, setFirmMobile] = useState("");
  const [firmAddress, setFirmAddress] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [supplierPhone, setSupplierPhone] = useState("");
  // WhatsApp modal state
  const [waModalOpen, setWaModalOpen] = useState(false);
  const [waMessage, setWaMessage] = useState("");
  const [waPhone, setWaPhone] = useState("");

  // Receive modal state
  const [showReceive, setShowReceive] = useState(false);
  const [receiveQtys, setReceiveQtys] = useState<Record<number, number>>({});
  const [receiveCosts, setReceiveCosts] = useState<
    Record<number, { unit_cost: number; sell_price: number }>
  >({});
  const [receiveExpenses, setReceiveExpenses] = useState(0);
  const [receiveFreightPayer, setReceiveFreightPayer] = useState<FreightPayer>("us");
  const [allowUnpriced, setAllowUnpriced] = useState(false);

  // Received PO price correction
  const [showCorrectPrice, setShowCorrectPrice] = useState(false);
  const [correctCosts, setCorrectCosts] = useState<Record<number, number>>({});
  const [correctExpenses, setCorrectExpenses] = useState(0);
  const [correctFreightPayer, setCorrectFreightPayer] = useState<FreightPayer>("us");
  const [correctBusy, setCorrectBusy] = useState(false);
  const [correctErr, setCorrectErr] = useState<string | null>(null);

  const fetchPO = useCallback(async () => {
    if (!id || isNaN(id)) {
      setLoading(false);
      return;
    }
    const poRes = await supabase
      .from("purchase_orders")
      // `*` intentional: freight_paid_by purane DB par missing ho to bhi safe.
      .select("*")
      .eq("id", id)
      .maybeSingle();
    const header = (poRes.data || null) as PODetail | null;
    if (!header) {
      setPo(null);
      setLoading(false);
      return;
    }

    header.status = (
      ["pending", "ordered", "partially_received", "received", "cancelled"].includes(
        header.status as string
      )
        ? header.status
        : "pending"
    ) as POStatus;

    const [supRes, pRes, itRes, sysRes] = await Promise.all([
      header.supplier_id
        ? supabase
            .from("suppliers")
            .select("name, contact")
            .eq("id", header.supplier_id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      header.contact_person_id
        ? supabase
            .from("supplier_contact_persons")
            .select("name")
            .eq("id", header.contact_person_id)
            .maybeSingle()
        : Promise.resolve({ data: null }),
      supabase
        .from("purchase_order_items")
        .select("id, product_id, qty_ordered, qty_received, unit_cost, estimated_unit_cost")
        .eq("purchase_order_id", id),
      supabase.from("system_info").select("meta_field, meta_value"),
    ]);

    const supName = (supRes.data as { name: string; contact: string | null } | null)?.name || null;
    const supPhone =
      (supRes.data as { name: string; contact: string | null } | null)?.contact || "";
    const person = (pRes.data as { name: string } | null)?.name || null;
    const itemRows = (itRes.data || []) as POItemRow[];

    type ProdRow = { id: number; name: string; cost_price: number; price: number };
    let prodMap = new Map<number, ProdRow>();
    const globalLatestMap = new Map<number, number>();
    const supplierLatestMap = new Map<number, number>();
    if (itemRows.length) {
      const pIds = [...new Set(itemRows.map((i) => i.product_id))];
      const { data: prods } = await supabase
        .from("product_list")
        .select("id, name, cost_price, price")
        .in("id", pIds);
      prodMap = new Map((prods || []).map((p: ProdRow) => [p.id, p]));

      // Latest purchase cost per product (inventory_list se), product cost_price fallback.
      const { data: globalRows } = await supabase
        .from("inventory_list")
        .select("product_id, purchase_cost, stock_date, id")
        .in("product_id", pIds)
        .gt("purchase_cost", 0)
        .order("stock_date", { ascending: false })
        .order("id", { ascending: false });
      (globalRows || []).forEach((r: { product_id: number; purchase_cost: number }) => {
        if (!globalLatestMap.has(r.product_id))
          globalLatestMap.set(r.product_id, Number(r.purchase_cost) || 0);
      });

      if (header.supplier_id) {
        const { data: supRows } = await supabase
          .from("inventory_list")
          .select("product_id, purchase_cost, stock_date, id")
          .in("product_id", pIds)
          .eq("supplier_id", header.supplier_id)
          .gt("purchase_cost", 0)
          .order("stock_date", { ascending: false })
          .order("id", { ascending: false });
        (supRows || []).forEach((r: { product_id: number; purchase_cost: number }) => {
          if (!supplierLatestMap.has(r.product_id))
            supplierLatestMap.set(r.product_id, Number(r.purchase_cost) || 0);
        });
      }
    }

    setPo(header);
    setSupplierName(supName);
    setSupplierPhone(supPhone);
    setPersonName(person);
    setItems(
      itemRows.map((i) => {
        const prod = prodMap.get(i.product_id);
        const costPrice = Number(prod?.cost_price) || 0;
        const supplierLatest = header.supplier_id ? supplierLatestMap.get(i.product_id) : undefined;
        const globalLatest = globalLatestMap.get(i.product_id);
        const basis =
          supplierLatest && supplierLatest > 0
            ? supplierLatest
            : globalLatest && globalLatest > 0
              ? globalLatest
              : costPrice;
        const source: "supplier" | "global" | "cost_price" =
          supplierLatest && supplierLatest > 0
            ? "supplier"
            : globalLatest && globalLatest > 0
              ? "global"
              : "cost_price";
        return {
          ...i,
          product_name: prod?.name || `#${i.product_id}`,
          master_cost: costPrice,
          master_sell: Number(prod?.price) || 0,
          estimate_basis: basis,
          estimate_source: source,
        };
      })
    );

    // Firm info
    const sysInfo: Record<string, string> = {};
    (sysRes.data || []).forEach((r: { meta_field: string; meta_value: string }) => {
      sysInfo[r.meta_field] = r.meta_value;
    });
    setFirmName(sysInfo.name || "V-Technologies");
    setFirmMobile(sysInfo.contact || "");
    setFirmAddress(sysInfo.address || "");

    // Owner name (logged-in user)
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
        setOwnerName(prof?.full_name || user.user_metadata?.full_name || "");
      }
    } catch {
      /* ignore */
    }

    setLoading(false);
  }, [id]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await fetchPO();
      if (cancelled) return;
    })();
    return () => {
      cancelled = true;
    };
  }, [fetchPO]);

  // Initialize receive defaults when modal opens.
  // Price fields product master (cost_price / price) se prefill hote hain —
  // adhiktar supplier same cost par bhejta hai; alag ho to user override kare.
  useEffect(() => {
    if (showReceive) {
      const qtys: Record<number, number> = {};
      const costs: Record<number, { unit_cost: number; sell_price: number }> = {};
      items.forEach((i) => {
        const outstanding = Math.max(0, i.qty_ordered - i.qty_received);
        qtys[i.product_id] = outstanding;
        if (outstanding > 0 && (i.master_cost > 0 || i.master_sell > 0)) {
          costs[i.product_id] = {
            unit_cost: i.master_cost,
            sell_price: i.master_sell,
          };
        }
      });
      setReceiveQtys(qtys);
      setReceiveCosts(costs);
      setReceiveExpenses(0);
      setReceiveFreightPayer(po?.freight_paid_by === "supplier" ? "supplier" : "us");
      setAllowUnpriced(false);
    }
  }, [showReceive, items, po?.freight_paid_by]);

  const updateStatus = async (status: POStatus) => {
    if (!po) return;
    if (status === "received") {
      toast.error(
        "Status se 'received' mat karo — Receive flow use karo (price capture ke saath)."
      );
      return;
    }
    const label = status === "cancelled" ? "Cancel" : `Mark as "${status}"`;
    if (!confirm(`${label} PO ${po.po_code}?`)) return;
    setActing(true);
    try {
      const payload: Record<string, unknown> = { status };
      const { error } = await supabase.from("purchase_orders").update(payload).eq("id", po.id);
      if (error) throw error;
      await logActivity("PO Status Updated", "Inventory", po.id, `PO: ${po.po_code} → ${status}`);
      fetchPO();
    } catch (err) {
      toast.error("Failed: " + (err instanceof Error ? err.message : String(err)));
    } finally {
      setActing(false);
    }
  };

  const deletePo = async () => {
    if (!po) return;
    if (!confirm(`Delete PO ${po.po_code}?`)) return;
    setActing(true);
    try {
      const { error } = await supabase.from("purchase_orders").delete().eq("id", po.id);
      if (error) throw error;
      await logActivity("PO Deleted", "Inventory", po.id, `PO: ${po.po_code} deleted`);
      router.push("/inventory/purchase-orders");
    } catch (err) {
      toast.error("Failed: " + (err instanceof Error ? err.message : String(err)));
      setActing(false);
    }
  };

  const submitReceive = async () => {
    if (!po) return;
    setActing(true);
    try {
      const lines = items
        .map((i) => {
          const qty = receiveQtys[i.product_id] || 0;
          const cost = receiveCosts[i.product_id];
          return {
            product_id: i.product_id,
            qty,
            unit_cost: cost?.unit_cost || 0,
            sell_price: cost?.sell_price || 0,
          };
        })
        .filter((l) => l.qty > 0);
      if (lines.length === 0) throw new Error("Enter a quantity for at least one item");
      if (!allowUnpriced && lines.some((l) => l.unit_cost <= 0)) {
        throw new Error(
          "Har received line ka purchase price > 0 required hai. Price nahi hai to 'Unpriced' confirm karo."
        );
      }

      const { error } = await supabase.rpc("receive_po_receipt", {
        p_po_id: po.id,
        p_lines: lines,
        p_expenses: receiveExpenses || 0,
      });
      if (error) throw new Error(error.message);

      const freight = await updatePoFreightPayer(po.id, receiveFreightPayer);
      if (!freight.ok) {
        toast.warning(
          "PO receive ho gaya, par freight payer save nahi hua. Migration 20261204 apply karo."
        );
      }

      await logActivity(
        "PO Received",
        "Inventory",
        po.id,
        `PO: ${po.po_code} | ${lines.length} line(s) received | freight by ${receiveFreightPayer}`
      );
      setShowReceive(false);
      fetchPO();
    } catch (err) {
      toast.error("Failed: " + (err instanceof Error ? err.message : String(err)));
    } finally {
      setActing(false);
    }
  };

  if (loading) {
    return (
      <AdminPage title="Purchase Order" subtitle="Loading...">
        <PageLoader icon={ClipboardList} label="loading PO..." tone="emerald" />
      </AdminPage>
    );
  }

  if (!po) {
    return (
      <AdminPage title="Purchase Order" subtitle="Not found">
        <div className="p-6 text-center space-y-4">
          <PackageX size={32} className="mx-auto text-muted-2" />
          <p className="text-sm text-muted">This purchase order does not exist.</p>
          <Link
            href="/inventory/purchase-orders"
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-xs font-bold transition-all"
          >
            <ArrowLeft size={13} /> Back to Purchase Orders
          </Link>
        </div>
      </AdminPage>
    );
  }

  const statusMeta = STATUS_META[po.status] || STATUS_META.pending;
  const totalReceived = items.reduce((s, i) => s + (i.qty_received || 0), 0);
  const totalOrdered = items.reduce((s, i) => s + (i.qty_ordered || 0), 0);
  const outstanding = totalOrdered - totalReceived;
  const progressPct = totalOrdered > 0 ? Math.round((totalReceived / totalOrdered) * 100) : 0;
  const currentStep = STATUS_FLOW.indexOf(po.status);
  const canEdit = po.status === "pending" || po.status === "cancelled";
  const canReceive =
    (po.status === "ordered" || po.status === "partially_received") && outstanding > 0;
  const canMarkOrdered = po.status === "pending";
  const canCancel =
    po.status === "pending" || po.status === "ordered" || po.status === "partially_received";
  const canDelete = po.status === "pending";

  const receivedItems = items.filter((i) => (i.qty_received || 0) > 0);
  const canCorrectPrice =
    (po.status === "received" || po.status === "partially_received") && receivedItems.length > 0;
  const correctTotal = receivedItems.reduce(
    (s, i) => s + (i.qty_received || 0) * (correctCosts[i.id] || 0),
    0
  );
  const correctMissing = receivedItems.filter((i) => (correctCosts[i.id] || 0) <= 0);

  const itemsCostEstimate = items.reduce(
    (s, i) => s + (i.qty_ordered || 0) * (i.estimate_basis || 0),
    0
  );
  const currentCostEstimate = itemsCostEstimate + (Number(po.expenses) || 0);
  const saveEstimate = async (value: number) => {
    if (!po) return;
    setEstBusy(true);
    try {
      const { error: poErr } = await supabase
        .from("purchase_orders")
        .update({ estimated_total: value, date_updated: new Date().toISOString() })
        .eq("id", po.id);
      if (poErr) throw poErr;
      // Per-item estimate bhi update karo (latest purchase cost / cost_price basis)
      await Promise.all(
        items.map((i) =>
          supabase
            .from("purchase_order_items")
            .update({ estimated_unit_cost: i.estimate_basis || 0 })
            .eq("id", i.id)
        )
      );
      await logActivity(
        "PO Estimate Updated",
        "Inventory",
        po.id,
        `PO: ${po.po_code} | internal est. ₹${value.toFixed(2)}`
      );
      await fetchPO();
    } catch (err) {
      toast.error("Failed: " + (err instanceof Error ? err.message : String(err)));
    } finally {
      setEstBusy(false);
    }
  };

  const openCorrectPrice = () => {
    setCorrectCosts(Object.fromEntries(receivedItems.map((i) => [i.id, Number(i.unit_cost) || 0])));
    setCorrectExpenses(Number(po.expenses) || 0);
    setCorrectFreightPayer(po.freight_paid_by === "supplier" ? "supplier" : "us");
    setCorrectErr(null);
    setShowCorrectPrice(true);
  };

  const submitCorrectPrice = async () => {
    if (correctMissing.length > 0) {
      setCorrectErr(
        `Purchase price required: ${correctMissing.map((i) => i.product_name).join(", ")}`
      );
      return;
    }
    setCorrectBusy(true);
    setCorrectErr(null);
    try {
      const result = await correctReceivedPoPricing({
        poId: po.id,
        poCode: po.po_code,
        lines: receivedItems.map((i) => ({
          itemId: i.id,
          productId: i.product_id,
          qtyReceived: i.qty_received,
          unitCost: correctCosts[i.id] || 0,
        })),
        expenses: correctExpenses,
        freightPaidBy: correctFreightPayer,
      });
      if (result.freightWarning) toast.warning(result.freightWarning);
      setShowCorrectPrice(false);
      await fetchPO();
    } catch (err) {
      setCorrectErr(err instanceof Error ? err.message : String(err));
    } finally {
      setCorrectBusy(false);
    }
  };

  const openWhatsApp = () => {
    if (!po) return;
    const itemsList = items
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
    const msg = [
      `Namaste ${supplierName || "Supplier"},`,
      "",
      `Purchase Order: *${po.po_code}*`,
      `Date: ${fmtDate(po.date_created)}`,
      "",
      "Items:",
      itemsList,
      "",
      `Total Items: ${items.length}`,
      po.notes ? `Notes: ${po.notes}` : "",
      "",
      "—",
      ownerName,
      cleanAddress,
      firmMobile,
    ]
      .filter(Boolean)
      .join("\n");

    setWaMessage(msg);
    setWaPhone(supplierPhone.replace(/[^0-9]/g, ""));
    setWaModalOpen(true);
  };

  // Receive modal helpers
  const receiveTotalQty = items.reduce((s, i) => s + (receiveQtys[i.product_id] || 0), 0);
  const receiveCost = (pid: number) => receiveCosts[pid]?.unit_cost || 0;
  const receiveSell = (pid: number) => receiveCosts[pid]?.sell_price || 0;
  const expensePerUnit = receiveTotalQty > 0 ? receiveExpenses / receiveTotalQty : 0;
  const receiveLines = items.filter((i) => (receiveQtys[i.product_id] || 0) > 0);
  const missingPriceLines = receiveLines.filter((i) => receiveCost(i.product_id) <= 0);
  const dueImpact =
    receiveLines.reduce(
      (s, i) => s + (receiveQtys[i.product_id] || 0) * receiveCost(i.product_id),
      0
    ) + (receiveFreightPayer === "supplier" ? receiveExpenses || 0 : 0);
  const blockReceive = receiveTotalQty > 0 && missingPriceLines.length > 0 && !allowUnpriced;

  return (
    <AdminPage title={po.po_code} subtitle="Purchase Order">
      <div className="space-y-4">
        {/* ── Top bar ── */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <Link
            href="/inventory/purchase-orders"
            className="text-sm text-muted hover:text-white flex items-center gap-1 transition-colors"
          >
            <ArrowLeft size={14} /> Back to Purchase Orders
          </Link>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={() => window.open(`/api/print-purchase-order?po_id=${po.id}`, "_blank")}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-bold transition-all active:scale-95"
            >
              <Printer size={13} /> Print
            </button>
            {supplierPhone && (
              <button
                onClick={openWhatsApp}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-green-600 hover:bg-green-500 text-white rounded-lg text-xs font-bold transition-all active:scale-95"
              >
                <MessageCircle size={13} /> WhatsApp
              </button>
            )}
            <button
              onClick={() => {
                const meta = {
                  supplier_id: po.supplier_id,
                  notes: po.notes || "",
                  expected_date: po.expected_date || "",
                  items: items.map((i) => ({
                    product_id: i.product_id,
                    product_name: i.product_name,
                    qty: i.qty_ordered > 0 ? i.qty_ordered : 1,
                  })),
                };
                try {
                  window.sessionStorage.setItem("po_repeat_meta", JSON.stringify(meta));
                } catch {
                  /* ignore */
                }
                router.push("/inventory/purchase-orders?repeat=1");
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-violet-600 hover:bg-violet-500 text-white rounded-lg text-xs font-bold transition-all active:scale-95"
            >
              <Copy size={13} /> Repeat PO
            </button>
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold border ${statusMeta.cls}`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dot}`} />
              {statusMeta.label}
            </span>
          </div>
        </div>

        {/* ── STATUS STEPPER ── */}
        <div className="bg-panel border border-app rounded-2xl p-4">
          <div className="flex items-center justify-between gap-1">
            {STATUS_FLOW.map((s, idx) => {
              const isActive = idx <= currentStep && po.status !== "cancelled";
              const isCurrent = idx === currentStep;
              return (
                <React.Fragment key={s}>
                  <div className="flex flex-col items-center gap-1.5 flex-1">
                    <div
                      className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-black border-2 transition-all ${
                        isActive
                          ? "border-emerald-500 bg-emerald-500/20 text-emerald-400"
                          : "border-app bg-panel-2 text-app"
                      } ${isCurrent ? "ring-2 ring-emerald-500/30" : ""}`}
                    >
                      {idx + 1}
                    </div>
                    <span
                      className={`text-[9px] font-bold uppercase tracking-wider ${isActive ? "text-muted" : "text-app"}`}
                    >
                      {s === "partially_received"
                        ? "Partial"
                        : s.charAt(0).toUpperCase() + s.slice(1)}
                    </span>
                  </div>
                  {idx < STATUS_FLOW.length - 1 && (
                    <div
                      className={`h-0.5 flex-1 mt-[-14px] rounded ${idx < currentStep ? "bg-emerald-500" : "bg-panel-2"}`}
                    />
                  )}
                </React.Fragment>
              );
            })}
          </div>
        </div>

        {/* ── PROGRESS BAR ── */}
        <div className="bg-panel border border-app rounded-2xl p-4">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] font-black uppercase tracking-widest text-muted-2">
              Receive Progress
            </span>
            <span className="text-sm font-black text-emerald-400">{progressPct}%</span>
          </div>
          <div className="w-full h-3 bg-panel-2 rounded-full overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-500"
              style={{
                width: `${progressPct}%`,
                background:
                  progressPct === 100
                    ? "linear-gradient(90deg, #10b981, #34d399)"
                    : "linear-gradient(90deg, #0ea5e9, #14b8a6)",
              }}
            />
          </div>
          <div className="flex items-center justify-between mt-2 text-[11px] text-muted">
            <span>
              {totalReceived} received of {totalOrdered} ordered
            </span>
            <span>{outstanding} outstanding</span>
          </div>
        </div>

        {(po.status === "received" || po.status === "partially_received") &&
          po.total_amount <= 0 && (
            <div className="flex items-start gap-3 rounded-2xl border border-amber-500/25 bg-amber-500/10 p-4">
              <Pencil size={15} className="mt-0.5 flex-shrink-0 text-amber-400" />
              <div className="flex-1">
                <p className="text-sm font-black text-amber-400">
                  Unpriced PO — supplier due me amount post nahi hua
                </p>
                <p className="mt-1 text-xs text-amber-200/80">
                  Invoice/purchase price enter karo. Total, stock cost aur supplier due ek saath
                  update ho jayenge.
                </p>
              </div>
              <button
                onClick={openCorrectPrice}
                disabled={acting}
                className="flex-shrink-0 rounded-xl border border-amber-500/30 bg-amber-500/15 px-3 py-1.5 text-xs font-black text-amber-300 transition hover:bg-amber-500/25 disabled:opacity-50"
              >
                Enter Price
              </button>
            </div>
          )}

        {/* ── ACTION BAR ── */}
        <div className="bg-panel border border-app rounded-2xl p-4 flex items-center gap-2 flex-wrap">
          {canMarkOrdered && (
            <button
              onClick={() => updateStatus("ordered")}
              disabled={acting}
              className="flex items-center gap-1.5 px-4 py-2 bg-sky-600 hover:bg-sky-500 text-white rounded-xl text-xs font-bold transition-all active:scale-95 disabled:opacity-50"
            >
              <Truck size={13} /> Mark Ordered
            </button>
          )}
          {canReceive && (
            <button
              onClick={() => setShowReceive(true)}
              disabled={acting}
              className="flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold transition-all active:scale-95 disabled:opacity-50"
            >
              <ArrowRight size={13} /> Receive ({outstanding} pending)
            </button>
          )}
          {canCorrectPrice && (
            <button
              onClick={openCorrectPrice}
              disabled={acting}
              className="flex items-center gap-1.5 px-4 py-2 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-400 rounded-xl text-xs font-bold transition-all active:scale-95 disabled:opacity-50"
            >
              <Pencil size={13} /> {po.total_amount > 0 ? "Correct Pricing" : "Enter Invoice Price"}
            </button>
          )}
          {canEdit && (
            <Link
              href="/inventory/purchase-orders"
              className="flex items-center gap-1.5 px-4 py-2 bg-panel-2 hover:bg-amber-600/30 border border-app hover:border-amber-500/40 text-muted hover:text-amber-400 rounded-xl text-xs font-bold transition-all"
            >
              <Pencil size={13} /> Edit PO
            </Link>
          )}
          {canCancel && (
            <button
              onClick={() => updateStatus("cancelled")}
              disabled={acting}
              className="flex items-center gap-1.5 px-4 py-2 bg-panel-2 hover:bg-red-600/30 border border-app hover:border-red-500/40 text-muted hover:text-red-400 rounded-xl text-xs font-bold transition-all disabled:opacity-50"
            >
              <XCircle size={13} /> Cancel
            </button>
          )}
          {canDelete && (
            <button
              onClick={deletePo}
              disabled={acting}
              className="flex items-center gap-1.5 px-4 py-2 bg-panel-2 hover:bg-red-600/30 border border-app hover:border-red-500/40 text-muted hover:text-red-400 rounded-xl text-xs font-bold transition-all ml-auto disabled:opacity-50"
            >
              <Trash2 size={13} /> Delete
            </button>
          )}
          {acting && <Loader2 size={14} className="animate-spin text-muted" />}
        </div>

        {/* ── Order Details ── */}
        <div className="bg-panel border border-app rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-app flex items-center gap-2">
            <ClipboardList size={13} className="text-violet-400" />
            <h3 className="text-[10px] font-black uppercase tracking-widest text-muted-2">
              Order Details
            </h3>
          </div>
          <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-violet-500/10 border border-violet-500/20 flex items-center justify-center flex-shrink-0">
                <Truck size={14} className="text-violet-400" />
              </div>
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-muted-2">
                  Supplier
                </p>
                {po.supplier_id ? (
                  <Link
                    href={`/suppliers/${po.supplier_id}`}
                    className="text-sm font-bold text-app-2 hover:text-blue-400 transition-colors"
                  >
                    {supplierName || `#${po.supplier_id}`}
                  </Link>
                ) : (
                  <p className="text-sm font-bold text-app-2">—</p>
                )}
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-blue-500/10 border border-blue-500/20 flex items-center justify-center flex-shrink-0">
                <User size={14} className="text-blue-400" />
              </div>
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-muted-2">
                  Contact Person
                </p>
                <p className="text-sm font-bold text-app-2">{personName || "—"}</p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-sky-500/10 border border-sky-500/20 flex items-center justify-center flex-shrink-0">
                <CalendarDays size={14} className="text-sky-400" />
              </div>
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-muted-2">
                  Expected Date
                </p>
                <p className="text-sm font-bold text-app-2">{fmtDate(po.expected_date)}</p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-sky-500/10 border border-sky-500/20 flex items-center justify-center flex-shrink-0">
                <CalendarDays size={14} className="text-sky-400" />
              </div>
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-muted-2">
                  Created / Received
                </p>
                <p className="text-sm font-bold text-app-2">
                  {fmtDate(po.date_created)} · {fmtDate(po.received_date)}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-lg bg-amber-500/10 border border-amber-500/20 flex items-center justify-center flex-shrink-0">
                <ClipboardList size={14} className="text-amber-400" />
              </div>
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-muted-2">
                  Total Amount
                </p>
                <p className="text-sm font-bold text-muted italic">
                  {po.total_amount > 0 ? (
                    `₹${po.total_amount.toLocaleString("en-IN")}`
                  ) : po.status === "received" || po.status === "partially_received" ? (
                    <span className="not-italic font-black text-amber-400">
                      Unpriced — due not posted
                    </span>
                  ) : (
                    "As per supplier invoice"
                  )}
                </p>
              </div>
            </div>
            {(po.expenses || 0) > 0 && (
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-rose-500/10 border border-rose-500/20 flex items-center justify-center flex-shrink-0">
                  <Truck size={14} className="text-rose-400" />
                </div>
                <div>
                  <p className="text-[10px] font-black uppercase tracking-widest text-muted-2">
                    Expenses
                  </p>
                  <p className="text-sm font-bold text-rose-400">
                    ₹{(po.expenses || 0).toLocaleString("en-IN")}
                    <span className="ml-1 text-[10px] font-bold text-muted-2">
                      ·{" "}
                      {po.freight_paid_by === "supplier" ? "Supplier paid (due me)" : "Paid by us"}
                    </span>
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ── Internal Estimate (not shared with supplier) ── */}
        <div className="bg-panel border border-dashed border-app rounded-2xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[10px] font-black uppercase tracking-widest text-muted-2">
              Internal Estimate (not shared with supplier)
            </h3>
            <span className="text-[9px] text-amber-400 font-bold">Approximate only</span>
          </div>
          {po.estimated_total && po.estimated_total > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
              <div className="bg-panel-2 border border-app rounded-xl p-3">
                <p className="text-[9px] font-black uppercase tracking-widest text-muted-2">
                  Estimated Total
                </p>
                <p className="font-black text-emerald-400">
                  ₹
                  {Number(po.estimated_total).toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                </p>
              </div>
              <div className="bg-panel-2 border border-app rounded-xl p-3">
                <p className="text-[9px] font-black uppercase tracking-widest text-muted-2">
                  Actual Total
                </p>
                <p className="font-black text-blue-400">
                  {po.total_amount > 0
                    ? `₹${po.total_amount.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`
                    : "As per invoice"}
                </p>
              </div>
              <div className="bg-panel-2 border border-app rounded-xl p-3">
                <p className="text-[9px] font-black uppercase tracking-widest text-muted-2">
                  Variance (Actual − Est.)
                </p>
                <p
                  className={`font-black ${
                    po.total_amount > po.estimated_total ? "text-red-400" : "text-emerald-400"
                  }`}
                >
                  {po.total_amount > 0
                    ? `${po.total_amount > po.estimated_total ? "+" : ""}${(
                        po.total_amount - po.estimated_total
                      ).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`
                    : "—"}
                </p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-muted-2">No internal estimate recorded for this PO.</p>
          )}
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <p className="text-[10px] text-muted-2">
              Current estimate (items ₹
              {itemsCostEstimate.toLocaleString("en-IN", {
                maximumFractionDigits: 2,
              })}{" "}
              + expenses ₹
              {(Number(po.expenses) || 0).toLocaleString("en-IN", {
                maximumFractionDigits: 2,
              })}
              ): ₹{currentCostEstimate.toLocaleString("en-IN", { maximumFractionDigits: 2 })}
            </p>
            <button
              type="button"
              disabled={
                estBusy ||
                currentCostEstimate <= 0 ||
                po.status === "received" ||
                po.status === "partially_received"
              }
              onClick={() => saveEstimate(currentCostEstimate)}
              className="px-3 py-1.5 bg-panel-2 hover:bg-emerald-600/20 border border-app hover:border-emerald-500/40 text-muted hover:text-emerald-400 rounded-lg text-xs font-bold transition-all disabled:opacity-50"
              title={
                po.status === "received" || po.status === "partially_received"
                  ? "Estimate locked after receive"
                  : ""
              }
            >
              {estBusy
                ? "Saving..."
                : po.status === "received" || po.status === "partially_received"
                  ? "Estimate locked"
                  : po.estimated_total && po.estimated_total > 0
                    ? "Update estimate"
                    : "Save as estimate"}
            </button>
          </div>
          <p className="text-[9px] text-muted-2">
            Based on supplier-specific/latest purchase cost (fallback product cost price) × qty.
            Supplier-facing print and WhatsApp are unchanged.
          </p>
        </div>

        {/* ── Notes ── */}
        {po.notes && (
          <div className="bg-panel border border-app rounded-2xl p-5">
            <div className="flex items-center gap-2 mb-2.5">
              <StickyNote size={13} className="text-muted" />
              <h3 className="text-[10px] font-black uppercase tracking-widest text-muted-2">
                Notes
              </h3>
            </div>
            <p className="text-sm text-muted whitespace-pre-wrap">{po.notes}</p>
          </div>
        )}

        {/* ── Items ── */}
        <div className="bg-panel border border-app rounded-2xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-app flex items-center justify-between gap-3">
            <h3 className="text-[10px] font-black uppercase tracking-widest text-muted-2">Items</h3>
            <span className="text-[11px] text-muted">
              {items.length} line{items.length === 1 ? "" : "s"}
            </span>
          </div>
          {items.length === 0 ? (
            <p className="text-xs text-muted-2 text-center py-8">No items found for this PO.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-[10px] font-black uppercase tracking-widest text-muted-2 border-b border-app">
                    <th className="text-left px-4 py-3">Product</th>
                    <th className="text-center px-4 py-3">Ordered</th>
                    <th className="text-center px-4 py-3">Received</th>
                    <th className="text-center px-4 py-3">Outstanding</th>
                    <th className="text-center px-4 py-3">Est. Unit</th>
                    <th className="text-center px-4 py-3">Est. Amt</th>
                    <th className="text-center px-4 py-3">Actual Unit</th>
                    <th className="text-center px-4 py-3">Actual Amt</th>
                    <th className="text-center px-4 py-3">Diff</th>
                    <th className="text-center px-4 py-3 w-32">Progress</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#1a2234]">
                  {items.map((item) => {
                    const itemOutstanding = Math.max(
                      0,
                      (item.qty_ordered || 0) - (item.qty_received || 0)
                    );
                    const itemPct =
                      item.qty_ordered > 0
                        ? Math.round((item.qty_received / item.qty_ordered) * 100)
                        : 0;
                    return (
                      <tr key={item.id} className="hover:bg-white/[0.02]">
                        <td className="px-4 py-3 text-app-2">
                          <Link
                            href={`/inventory/${item.product_id}`}
                            className="text-blue-400 hover:underline"
                          >
                            {item.product_name}
                          </Link>
                        </td>
                        <td className="px-4 py-3 text-center text-muted">{item.qty_ordered}</td>
                        <td className="px-4 py-3 text-center text-emerald-400 font-bold">
                          {item.qty_received}
                        </td>
                        <td className="px-4 py-3 text-center text-amber-400 font-bold">
                          {itemOutstanding}
                        </td>
                        <td
                          className="px-4 py-3 text-center text-muted"
                          title={(() => {
                            if (item.estimated_unit_cost && item.estimated_unit_cost > 0)
                              return "Saved estimate";
                            // basis source
                            return "Latest purchase cost / cost price";
                          })()}
                        >
                          {(() => {
                            const est =
                              item.estimated_unit_cost && item.estimated_unit_cost > 0
                                ? item.estimated_unit_cost
                                : item.estimate_basis && item.estimate_basis > 0
                                  ? item.estimate_basis
                                  : 0;
                            if (est <= 0) return "—";
                            const hasSaved =
                              item.estimated_unit_cost && item.estimated_unit_cost > 0;
                            const sourceLabel =
                              item.estimate_source === "supplier"
                                ? "Supplier latest"
                                : item.estimate_source === "global"
                                  ? "Global latest"
                                  : "Cost price";
                            return (
                              <span title={hasSaved ? "Saved estimate" : sourceLabel}>
                                {`₹${Number(est).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`}
                                {!hasSaved && (
                                  <span className="ml-1 text-[8px] text-amber-400">*</span>
                                )}
                              </span>
                            );
                          })()}
                        </td>
                        <td className="px-4 py-3 text-center text-emerald-400 font-bold">
                          {(() => {
                            const est =
                              item.estimated_unit_cost && item.estimated_unit_cost > 0
                                ? item.estimated_unit_cost
                                : item.estimate_basis && item.estimate_basis > 0
                                  ? item.estimate_basis
                                  : 0;
                            const amt = (item.qty_ordered || 0) * est;
                            return amt > 0
                              ? `₹${amt.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`
                              : "—";
                          })()}
                        </td>
                        <td className="px-4 py-3 text-center text-blue-400 font-bold">
                          {item.unit_cost > 0
                            ? `₹${Number(item.unit_cost).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`
                            : "—"}
                        </td>
                        <td className="px-4 py-3 text-center text-blue-400 font-bold">
                          {item.unit_cost > 0
                            ? `₹${((item.qty_ordered || 0) * item.unit_cost).toLocaleString(
                                "en-IN",
                                {
                                  maximumFractionDigits: 2,
                                }
                              )}`
                            : "—"}
                        </td>
                        <td className="px-4 py-3 text-center font-bold">
                          {(() => {
                            const est =
                              item.estimated_unit_cost && item.estimated_unit_cost > 0
                                ? item.estimated_unit_cost
                                : item.estimate_basis && item.estimate_basis > 0
                                  ? item.estimate_basis
                                  : 0;
                            if (!(est > 0 && item.unit_cost > 0)) return "—";
                            const diff = item.unit_cost - est;
                            const totalDiff = (item.qty_received || 0) * diff;
                            return (
                              <span
                                className={diff > 0 ? "text-red-400" : "text-emerald-400"}
                                title={`Per unit: ${diff > 0 ? "+" : ""}${diff.toLocaleString("en-IN", { maximumFractionDigits: 2 })} · Total: ${totalDiff > 0 ? "+" : ""}${totalDiff.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`}
                              >
                                {diff > 0 ? "+" : ""}
                                {diff.toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                                {item.qty_received > 0 && (
                                  <span className="block text-[9px] opacity-70">
                                    {totalDiff > 0 ? "+" : ""}
                                    {totalDiff.toLocaleString("en-IN", {
                                      maximumFractionDigits: 0,
                                    })}
                                  </span>
                                )}
                              </span>
                            );
                          })()}
                        </td>
                        <td className="px-4 py-3">
                          <div className="w-full h-1.5 bg-panel-2 rounded-full overflow-hidden">
                            <div
                              className="h-full rounded-full transition-all"
                              style={{
                                width: `${itemPct}%`,
                                background: itemPct === 100 ? "#10b981" : "#0ea5e9",
                              }}
                            />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="bg-panel-2 border-t-2 border-app font-bold">
                    <td className="px-4 py-3 text-app-2">Total</td>
                    <td className="px-4 py-3 text-center text-app-2">{totalOrdered}</td>
                    <td className="px-4 py-3 text-center text-emerald-400">{totalReceived}</td>
                    <td className="px-4 py-3 text-center text-amber-400">{outstanding}</td>
                    <td className="px-4 py-3 text-center text-muted">—</td>
                    <td className="px-4 py-3 text-center text-emerald-400">
                      ₹
                      {items
                        .reduce((s, i) => {
                          const est =
                            i.estimated_unit_cost && i.estimated_unit_cost > 0
                              ? i.estimated_unit_cost
                              : i.estimate_basis && i.estimate_basis > 0
                                ? i.estimate_basis
                                : 0;
                          return s + (i.qty_ordered || 0) * est;
                        }, 0)
                        .toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                    </td>
                    <td className="px-4 py-3 text-center text-blue-400">—</td>
                    <td className="px-4 py-3 text-center text-blue-400">
                      ₹
                      {items
                        .reduce((s, i) => s + (i.qty_ordered || 0) * (i.unit_cost || 0), 0)
                        .toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                    </td>
                    <td className="px-4 py-3 text-center">—</td>
                    <td className="px-4 py-3"></td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* ═══════════════════════════════ RECEIVE MODAL ═══════════════════════════════ */}
      {showReceive && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/75 sm:backdrop-blur-sm"
            onClick={() => !acting && setShowReceive(false)}
          />
          <div className="relative w-full max-w-2xl bg-panel border border-app rounded-2xl overflow-hidden shadow-2xl shadow-black/50 max-h-[90vh] flex flex-col">
            <div className="h-0.5 w-full bg-gradient-to-r from-emerald-500 to-teal-600" />
            <div className="flex items-center justify-between px-5 py-4 border-b border-app">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl flex items-center justify-center border bg-emerald-500/10 border-emerald-500/25">
                  <Truck size={16} className="text-emerald-400" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-white leading-none">
                    Receive Stock
                  </h3>
                  <p className="text-[10px] text-muted-2 font-bold mt-0.5 uppercase tracking-wider">
                    Prices pre-filled from product master — edit if changed
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowReceive(false)}
                disabled={acting}
                className="w-8 h-8 flex items-center justify-center rounded-lg bg-panel-2 hover:bg-white/5 text-muted hover:text-app-2 border border-app transition-all"
              >
                <X size={15} />
              </button>
            </div>

            <div className="px-5 py-4 space-y-3 overflow-y-auto">
              {/* Expenses */}
              <div className="bg-panel-2 border border-app rounded-xl p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold text-app-2">Total PO Expenses</div>
                    <div className="text-[10px] text-muted-2">
                      Freight, handling, packing (distributed per unit)
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <span className="text-muted text-sm font-bold">₹</span>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={receiveExpenses || ""}
                      onChange={(e) => setReceiveExpenses(Math.max(0, Number(e.target.value) || 0))}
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
                      onClick={() => setReceiveFreightPayer("us")}
                      className={`rounded-lg border px-3 py-1.5 text-[11px] font-bold transition ${
                        receiveFreightPayer === "us"
                          ? "border-sky-500/30 bg-sky-500/15 text-sky-400"
                          : "border-app bg-panel text-muted hover:text-app-2"
                      }`}
                    >
                      Humne direct pay kiya
                    </button>
                    <button
                      type="button"
                      onClick={() => setReceiveFreightPayer("supplier")}
                      className={`rounded-lg border px-3 py-1.5 text-[11px] font-bold transition ${
                        receiveFreightPayer === "supplier"
                          ? "border-amber-500/30 bg-amber-500/15 text-amber-400"
                          : "border-app bg-panel text-muted hover:text-app-2"
                      }`}
                    >
                      Supplier ne pay kiya — due me add
                    </button>
                  </div>
                  <p className="mt-1 text-[10px] text-muted-2">
                    {receiveFreightPayer === "supplier"
                      ? "Freight amount supplier ke khate me payable add hoga."
                      : "Freight stock cost me add hoga, par supplier due nahi badhega."}
                  </p>
                </div>
              </div>

              {/* Per-item */}
              {items.map((item) => {
                const outstanding = Math.max(0, item.qty_ordered - item.qty_received);
                if (outstanding <= 0) return null;
                const qty = receiveQtys[item.product_id] || 0;
                const uc = receiveCost(item.product_id);
                const sp = receiveSell(item.product_id);
                const costWithExpense = uc + expensePerUnit;
                return (
                  <div
                    key={item.id}
                    className="bg-panel-2 border border-app rounded-xl p-3 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-app-2 truncate">
                          {item.product_name}
                        </div>
                        <div className="text-[10px] text-muted-2 mt-0.5">
                          Open: <span className="text-emerald-400 font-bold">{outstanding}</span>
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
                            const v = Math.max(
                              0,
                              Math.min(outstanding, Number(e.target.value) || 0)
                            );
                            setReceiveQtys((q) => ({ ...q, [item.product_id]: v }));
                          }}
                          className="w-20 px-3 py-2 bg-panel border border-app text-app-2 rounded-lg outline-none focus:border-emerald-500/60 text-sm text-center"
                        />
                      </div>
                    </div>
                    {qty > 0 && (
                      <div className="grid grid-cols-2 gap-2.5">
                        <div>
                          <label className="block text-[9px] font-extrabold uppercase tracking-widest text-muted-2 mb-1">
                            Purchase Price (₹)
                          </label>
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={uc || ""}
                            onChange={(e) =>
                              setReceiveCosts((c) => ({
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
                            Sell Price (₹)
                          </label>
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={sp || ""}
                            onChange={(e) =>
                              setReceiveCosts((c) => ({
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
                        {uc > 0 && (
                          <div className="col-span-2 flex items-center gap-2 text-[10px] text-muted border-t border-app pt-2">
                            <span>Cost: ₹{uc.toFixed(2)}</span>
                            {expensePerUnit > 0 && (
                              <>
                                {" "}
                                + ₹{expensePerUnit.toFixed(2)} exp ={" "}
                                <span className="text-emerald-400 font-bold">
                                  ₹{costWithExpense.toFixed(2)}
                                </span>
                              </>
                            )}
                            {sp > 0 && costWithExpense > 0 && (
                              <span className="ml-auto text-amber-400 font-bold">
                                Margin:{" "}
                                {(((sp - costWithExpense) / costWithExpense) * 100).toFixed(1)}%
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}

              {missingPriceLines.length > 0 && (
                <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-3">
                  <p className="text-xs font-black text-amber-400">
                    Purchase price missing:{" "}
                    {missingPriceLines.map((i) => i.product_name).join(", ")}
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
                <span className="text-xl font-black text-emerald-400">{receiveTotalQty} units</span>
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
                onClick={() => setShowReceive(false)}
                disabled={acting}
                className="px-5 py-3 bg-panel-2 hover:bg-white/5 border border-app text-muted hover:text-app-2 rounded-xl font-bold text-sm transition-all"
              >
                Cancel
              </button>
              <button
                onClick={submitReceive}
                disabled={acting || receiveTotalQty <= 0 || blockReceive}
                className="flex items-center gap-2 px-6 py-3 rounded-xl font-extrabold text-sm transition-all active:scale-[0.98] disabled:opacity-60 shadow-lg bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-500/20"
              >
                {acting ? (
                  <>
                    <Loader2 size={16} className="animate-spin" /> Saving...
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={16} /> Confirm Receive
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ═══════════════ CORRECT RECEIVED PO PRICING ═══════════════ */}
      {showCorrectPrice && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
          <div
            className="absolute inset-0 bg-black/75 sm:backdrop-blur-sm"
            onClick={() => !correctBusy && setShowCorrectPrice(false)}
          />
          <div className="relative flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-app bg-panel shadow-2xl shadow-black/50">
            <div className="h-0.5 w-full bg-gradient-to-r from-amber-500 to-orange-600" />
            <div className="flex items-center justify-between border-b border-app px-5 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-amber-500/25 bg-amber-500/10">
                  <Pencil size={16} className="text-amber-400" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold leading-none text-white">
                    Correct Invoice Pricing
                  </h3>
                  <p className="mt-0.5 text-[10px] font-bold uppercase tracking-wider text-muted-2">
                    {po.po_code} · received qty locked
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowCorrectPrice(false)}
                disabled={correctBusy}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-app bg-panel-2 text-muted transition-all hover:bg-white/5 hover:text-app-2"
              >
                <X size={15} />
              </button>
            </div>

            <div className="space-y-3 overflow-y-auto px-5 py-4">
              {correctErr && (
                <div className="rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-2 text-xs font-bold text-red-400">
                  {correctErr}
                </div>
              )}

              {receivedItems.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-app bg-panel-2 p-3"
                >
                  <div className="min-w-0">
                    <div className="truncate text-xs font-bold text-app-2">{item.product_name}</div>
                    <div className="mt-0.5 text-[10px] text-muted-2">
                      Received:{" "}
                      <span className="font-bold text-emerald-400">{item.qty_received}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <span className="text-sm font-bold text-muted">₹</span>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={correctCosts[item.id] || ""}
                      onChange={(e) =>
                        setCorrectCosts((c) => ({
                          ...c,
                          [item.id]: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      placeholder="Purchase price"
                      className="w-32 rounded-lg border border-app bg-panel px-3 py-2 text-right text-sm text-app-2 outline-none focus:border-amber-500/60"
                    />
                  </div>
                </div>
              ))}

              <div className="rounded-xl border border-app bg-panel-2 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold text-app-2">PO Expenses</div>
                    <div className="text-[10px] text-muted-2">
                      Freight/handling — stock cost me add hota hai
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <span className="text-sm font-bold text-muted">₹</span>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={correctExpenses || ""}
                      onChange={(e) => setCorrectExpenses(Math.max(0, Number(e.target.value) || 0))}
                      placeholder="0"
                      className="w-28 rounded-lg border border-app bg-panel px-3 py-2 text-right text-sm text-app-2 outline-none focus:border-amber-500/60"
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
                      onClick={() => setCorrectFreightPayer("us")}
                      className={`rounded-lg border px-3 py-1.5 text-[11px] font-bold transition ${
                        correctFreightPayer === "us"
                          ? "border-sky-500/30 bg-sky-500/15 text-sky-400"
                          : "border-app bg-panel text-muted hover:text-app-2"
                      }`}
                    >
                      Humne direct pay kiya
                    </button>
                    <button
                      type="button"
                      onClick={() => setCorrectFreightPayer("supplier")}
                      className={`rounded-lg border px-3 py-1.5 text-[11px] font-bold transition ${
                        correctFreightPayer === "supplier"
                          ? "border-amber-500/30 bg-amber-500/15 text-amber-400"
                          : "border-app bg-panel text-muted hover:text-app-2"
                      }`}
                    >
                      Supplier ne pay kiya — due me add
                    </button>
                  </div>
                  <p className="mt-1 text-[10px] text-muted-2">
                    {correctFreightPayer === "supplier"
                      ? "Freight amount supplier khata due me add hoga."
                      : "Freight stock cost me add hoga, supplier due nahi badhega."}
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-3 py-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-emerald-300">PO goods total</span>
                  <span className="text-base font-black text-emerald-400">
                    ₹{correctTotal.toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between text-[11px]">
                  <span className="text-emerald-200/80">Supplier khata due become</span>
                  <span className="font-black text-amber-300">
                    ₹
                    {(
                      correctTotal + (correctFreightPayer === "supplier" ? correctExpenses : 0)
                    ).toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                  </span>
                </div>
                <p className="mt-1 text-[10px] text-emerald-200/70">
                  Save par PO total, stock purchase cost aur product cost price update honge.
                </p>
              </div>

              {correctMissing.length > 0 && (
                <p className="text-[11px] font-bold text-amber-400">
                  Price required: {correctMissing.map((i) => i.product_name).join(", ")}
                </p>
              )}
            </div>

            <div className="flex items-center justify-end gap-3 border-t border-app px-5 py-4">
              <button
                onClick={() => setShowCorrectPrice(false)}
                disabled={correctBusy}
                className="rounded-xl border border-app bg-panel-2 px-5 py-3 text-sm font-bold text-muted transition-all hover:bg-white/5 hover:text-app-2"
              >
                Cancel
              </button>
              <button
                onClick={submitCorrectPrice}
                disabled={correctBusy || correctMissing.length > 0}
                className="flex items-center gap-2 rounded-xl bg-amber-600 px-6 py-3 text-sm font-extrabold text-white shadow-lg shadow-amber-500/20 transition-all hover:bg-amber-500 active:scale-[0.98] disabled:opacity-60"
              >
                {correctBusy ? (
                  <>
                    <Loader2 size={16} className="animate-spin" /> Saving...
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={16} /> Save Price
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── WHATSAPP MODAL (Sprint 3 #14: shared preview) ── */}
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
    </AdminPage>
  );
}
