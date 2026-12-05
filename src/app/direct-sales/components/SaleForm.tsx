"use client";
import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { supabase, getCachedUser } from "@/lib/supabase";
import { fetchStockByProducts } from "@/lib/inventoryStock";
import {
  Plus,
  Trash2,
  Save,
  Loader2,
  Package,
  CreditCard,
  Banknote,
  Smartphone,
  Building2,
  MessageSquare,
  ShoppingCart,
  AlertTriangle,
  Minus,
  UserCog,
} from "lucide-react";
import { logActivity } from "@/lib/activity";
import { safeBack } from "@/lib/utils";
import { directSaleKey } from "@/lib/queries/direct-sale";
import SearchableSelect from "@/components/SearchableSelect";
import { toast } from "@/lib/toast";

// ─── Types ────────────────────────────────────────────────────────────────────
export interface Product {
  id: number;
  name: string;
  price: number;
  available_stock: number;
}
export interface SaleItem {
  product_id: number;
  product_name: string;
  qty: number;
  price: number;
  original_qty: number; // BUG FIX: was optional — caused undefined arithmetic
  available_stock: number;
}
interface SaleFormProps {
  mode: "new" | "edit";
  saleId?: number;
  initial?: SaleFormSeed;
}
type DbRow = ReturnType<typeof JSON.parse>;
type SaleItemRow = { product_id: number; qty: number; price: number };

/** Server layout/page se aane wala first-paint seed (optional). */
export interface SaleFormSeed {
  userRole: "admin" | "staff";
  mechanicId: number | null;
  clients: { id: number; name: string }[];
  mechanics: { id: number; name: string }[];
  products: Product[];
  sale?: {
    row: DbRow;
    client_id: number | null;
    mechanic_id: number | null;
    payment_mode: string | null;
    remarks: string | null;
    items: SaleItem[];
  };
}

// ─── Payment modes ────────────────────────────────────────────────────────────
const PAYMENT_MODES = [
  {
    value: "Cash",
    icon: Banknote,
    color: "text-emerald-400",
    active: "border-emerald-500/60 bg-emerald-500/10",
  },
  {
    value: "UPI",
    icon: Smartphone,
    color: "text-cyan-400",
    active: "border-cyan-500/60 bg-cyan-500/10",
  },
  {
    value: "Card",
    icon: CreditCard,
    color: "text-blue-400",
    active: "border-blue-500/60 bg-blue-500/10",
  },
  {
    value: "Bank Transfer",
    icon: Building2,
    color: "text-amber-400",
    active: "border-amber-500/60 bg-amber-500/10",
  },
];

// ─── Shared input styles ──────────────────────────────────────────────────────
const inputCls =
  "w-full bg-panel-2 border border-app text-app-2 rounded-xl px-4 py-2.5 text-sm outline-none focus:border-blue-500/60 transition-all";

function Field({
  label,
  required,
  children,
}: {
  label: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label className="block text-[10px] font-extrabold uppercase tracking-widest text-muted-2 mb-2">
        {label}
        {required && <span className="text-red-500 ml-1">*</span>}
      </label>
      {children}
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
export default function SaleForm({ mode, saleId, initial }: SaleFormProps) {
  const router = useRouter();
  const queryClient = useQueryClient();

  const initialItems = initial?.sale?.items ?? [];
  const [pageLoading, setPageLoading] = useState(!initial);
  const [saving, setSaving] = useState(false);
  const [userRole, setUserRole] = useState<"admin" | "staff">(initial?.userRole ?? "staff");
  const [mechanicId, setMechanicId] = useState<number | null>(initial?.mechanicId ?? null);
  const [clients, setClients] = useState<{ id: number; name: string }[]>(initial?.clients ?? []);
  const [mechanics, setMechanics] = useState<{ id: number; name: string }[]>(
    initial?.mechanics ?? []
  );
  const [products, setProducts] = useState<Product[]>(initial?.products ?? []);
  const [selectedClient, setSelectedClient] = useState<number | "">(initial?.sale?.client_id ?? "");
  const [selectedMechanic, setSelectedMechanic] = useState<number | "">(
    initial?.sale?.mechanic_id ?? ""
  );
  const [paymentMode, setPaymentMode] = useState(initial?.sale?.payment_mode ?? "Cash");
  const [remarks, setRemarks] = useState(initial?.sale?.remarks ?? "");
  const [items, setItems] = useState<SaleItem[]>(initialItems);
  const [selectedProductId, setSelectedProductId] = useState<number | "">("");
  const [totalAmount, setTotalAmount] = useState(() =>
    initialItems.reduce((s, i) => s + i.qty * i.price, 0)
  );
  const [originalSaleData, setOriginalSaleData] = useState<DbRow | null>(
    initial?.sale?.row ?? null
  );
  const [formError, setFormError] = useState<string | null>(null);
  // I5 (oversell visibility): pehle submit par oversell confirm lena zaroori hai.
  // Items badalte hi confirm reset — purana ack stale nahi rehna chahiye.
  const [oversellAck, setOversellAck] = useState(false);

  // Keep a stable ref to products so fetchSaleData can read the latest value
  // BUG FIX 1: fetchSaleData used stale `products` state (always [] on first render)
  const productsRef = useRef<Product[]>(initial?.products ?? []);
  useEffect(() => {
    productsRef.current = products;
  }, [products]);

  const initForm = async () => {
    setPageLoading(true);
    try {
      // Run independent fetches in parallel
      await fetchUserRoleAndId();
      await Promise.all([
        fetchClients(),
        fetchMechanics(), // BUG FIX 3: originally only fetched if userRole==='admin' at mount
        // but userRole was always 'staff' initially → mechanics never loaded
        fetchProducts(),
      ]);
      // fetchSaleData must run AFTER fetchProducts so productsRef is populated
      if (mode === "edit" && saleId) {
        await fetchSaleData();
      }
    } finally {
      setPageLoading(false);
    }
  };

  // ── BUG FIX 2: Original useEffect had [mode, saleId, userRole] deps ───────
  // This caused an infinite re-render loop:
  //   mount → fetchUserRole → setUserRole("admin") → effect re-runs → fetchUserRole again → ...
  // Fix: run init once on mount; fetch mechanics separately when userRole is confirmed
  useEffect(() => {
    if (initial) return;
    initForm();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Returns [role, mechanicId] so initForm can use them synchronously
  const fetchUserRoleAndId = async (): Promise<["admin" | "staff", number | null]> => {
    const {
      data: { user },
    } = await getCachedUser();
    if (!user) return ["staff", null];
    const { data: profile } = await supabase
      .from("profiles")
      .select("role, mechanic_id")
      .eq("id", user.id)
      .single();
    if (!profile) return ["staff", null];
    setUserRole(profile.role);
    setMechanicId(profile.mechanic_id ?? null);
    return [profile.role, profile.mechanic_id ?? null];
  };

  const fetchClients = async () => {
    const { data } = await supabase
      .from("client_list")
      .select("id, firstname, middlename, lastname")
      .eq("delete_flag", 0)
      .order("firstname");
    setClients(
      (data || []).map((c) => ({
        id: c.id,
        name: [c.firstname, c.middlename, c.lastname].filter(Boolean).join(" "),
      }))
    );
  };

  const fetchMechanics = async () => {
    const { data } = await supabase
      .from("mechanic_list")
      .select("id, firstname, lastname")
      .eq("status", 1)
      .order("firstname");
    setMechanics((data || []).map((m) => ({ id: m.id, name: `${m.firstname} ${m.lastname}` })));
  };

  // BUG FIX 4: Original had N+1 queries — one Supabase call per product
  // With 50 products = 150+ queries. Now: 4 batched queries total.
  const fetchProducts = async () => {
    const { data: prods } = await supabase
      .from("product_list")
      .select("id, name, price")
      .eq("delete_flag", 0)
      .eq("status", 1);
    if (!prods?.length) {
      setProducts([]);
      return;
    }

    const ids = prods.map((p) => p.id);

    // Available stock from single-source RPC (I1). Also fetch the current
    // sale's own lines so edit-mode can exclude them (BUG FIX 5 parity).
    const [stockMap, currentSaleItemsRes] = await Promise.all([
      fetchStockByProducts(ids),
      mode === "edit" && saleId
        ? supabase
            .from("direct_sale_items")
            .select("product_id, qty, sale_id")
            .eq("sale_id", saleId)
            .in("product_id", ids)
        : Promise.resolve({ data: null }),
    ]);

    const ownQtyMap = new Map<number, number>();
    if (mode === "edit") {
      (currentSaleItemsRes?.data || []).forEach((r) =>
        ownQtyMap.set(r.product_id, (ownQtyMap.get(r.product_id) || 0) + r.qty)
      );
    }

    const result = prods.map((p) => {
      const sr = stockMap.get(p.id);
      const base = sr?.available ?? 0;
      // In edit mode the RPC already counts this sale's lines as sold; add them
      // back so the validator compares against pre-sale stock (matches old logic).
      const available_stock = mode === "edit" ? base + (ownQtyMap.get(p.id) || 0) : base;
      return {
        id: p.id,
        name: p.name,
        price: p.price,
        available_stock,
      };
    });
    setProducts(result);
    productsRef.current = result; // keep ref in sync immediately
  };

  const fetchSaleData = async () => {
    if (!saleId) return;
    // NOTE: `items:direct_sale_items(...)` embed KABHI use mat karo yahan.
    // `direct_sale_items` → `direct_sales` par koi FOREIGN KEY nahi hai
    // (schema me sirf columns hain, constraint nahi), to PostgREST embedded
    // resource resolve nahi kar paata aur POORI query error de deti thi
    // (PGRST200) → `.single()` ka `error` set → user ko bekaar "Sale not
    // found" dikhta tha, jabki sale exist karti thi. Isi liye view page alag
    // query karta hai; yahan wahi pattern use karo (2 queries).
    const { data: sale, error } = await supabase
      .from("direct_sales")
      .select("*")
      .eq("id", saleId)
      .single();
    if (error || !sale) {
      console.error("[direct-sale edit] sale load failed", error);
      // Asli reason dikhao — generic "Sale not found" bug ko chhupa deta tha.
      toast.error(
        error?.message?.includes("PGRST")
          ? "Sale load nahi hua (schema error PGRST) — console dekhein"
          : "Sale not found"
      );
      router.push("/direct-sales");
      return;
    }

    const { data: itemRows, error: itemErr } = await supabase
      .from("direct_sale_items")
      .select("product_id, product_name, qty, price")
      .eq("sale_id", saleId);
    if (itemErr) console.error("[direct-sale edit] items load failed", itemErr);
    const items_ = (itemRows || []) as SaleItemRow[];

    setOriginalSaleData(sale);
    setSelectedClient(sale.client_id || "");
    setSelectedMechanic(sale.mechanic_id || "");
    setPaymentMode(sale.payment_mode || "Cash");
    setRemarks(sale.remarks || "");

    const productIds = items_.map((i) => i.product_id);
    const pMap = new Map<number, string>();
    if (productIds.length) {
      const { data: pData } = await supabase
        .from("product_list")
        .select("id, name")
        .in("id", productIds);
      (pData || []).forEach((p) => pMap.set(p.id, p.name));
    }

    const loadedItems: SaleItem[] = items_.map((i) => ({
      product_id: i.product_id,
      product_name:
        (i as SaleItemRow & { product_name?: string | null }).product_name ||
        pMap.get(i.product_id) ||
        "Unknown Product",
      qty: i.qty,
      price: i.price,
      original_qty: i.qty, // store original so stock calc is correct
      // BUG FIX 1 applied: use productsRef.current (populated) not stale state []
      available_stock: productsRef.current.find((p) => p.id === i.product_id)?.available_stock ?? 0,
    }));
    setItems(loadedItems);
    setTotalAmount(loadedItems.reduce((s, i) => s + i.qty * i.price, 0));
  };

  // ── Helpers ───────────────────────────────────────────────────────────────
  const recalcTotal = (list: SaleItem[]) => list.reduce((s, i) => s + i.qty * i.price, 0);

  // I5: lines jo stock se zyada bik rahi hain (edit mode me apni purani qty wapas
  // judti hai — table row ke `totalAvailable` wahi formula). Oversell ALLOWED
  // rehta hai, sirf visibility + ek confirm.
  const oversoldLines = items.filter((i) => i.qty > i.available_stock + (i.original_qty ?? 0));

  useEffect(() => {
    setOversellAck(false);
  }, [items]);

  // ── Add product ───────────────────────────────────────────────────────────
  // NOTE: Out-of-stock products are ALLOWED (negative inventory / overselling).
  // Stock info stays visible as a warning, but it never blocks a sale.
  const addProduct = () => {
    setFormError(null);
    if (!selectedProductId) {
      setFormError("Please select a product first.");
      return;
    }
    const product = products.find((p) => p.id === selectedProductId);
    if (!product) return;
    if (items.some((i) => i.product_id === product.id)) {
      setFormError(`"${product.name}" is already in the list.`);
      return;
    }
    const newItems: SaleItem[] = [
      ...items,
      {
        product_id: product.id,
        product_name: product.name,
        qty: 1,
        price: product.price,
        original_qty: 0,
        available_stock: product.available_stock,
      },
    ];
    setItems(newItems);
    setTotalAmount(recalcTotal(newItems));
    setSelectedProductId("");
  };

  // ── Update qty ────────────────────────────────────────────────────────────
  const updateQty = (idx: number, raw: number) => {
    const qty = Math.max(1, isNaN(raw) ? 1 : raw);
    const newItems = items.map((it, i) => (i === idx ? { ...it, qty } : it));
    setItems(newItems);
    setTotalAmount(recalcTotal(newItems));
  };

  const updatePrice = (idx: number, raw: number) => {
    const price = Math.max(0, isNaN(raw) ? 0 : raw);
    const newItems = items.map((it, i) => (i === idx ? { ...it, price } : it));
    setItems(newItems);
    setTotalAmount(recalcTotal(newItems));
  };

  const removeItem = (idx: number) => {
    const newItems = items.filter((_, i) => i !== idx);
    setItems(newItems);
    setTotalAmount(recalcTotal(newItems));
    setFormError(null);
  };

  // ── Submit ────────────────────────────────────────────────────────────────
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (items.length === 0) {
      setFormError("Add at least one product.");
      return;
    }
    if (userRole === "admin" && mode === "new" && !selectedMechanic) {
      setFormError("Please select a staff member.");
      return;
    }

    // NOTE: No hard stock validation — overselling is allowed by design.
    // I5: pehle submit par amber warning + ek confirm (doosra click) — block nahi,
    // sirf "dekh lo" effect. Qty change karte hi confirm reset ho jata hai.
    if (oversoldLines.length > 0 && !oversellAck) {
      setOversellAck(true);
      return;
    }

    setSaving(true);
    try {
      // BUG FIX 7: sale_code generation was a race condition — two simultaneous
      // submissions read the same last code and generate the same SALE######
      // Mitigation: use count-based unique generation (not perfect but better)
      let saleCode = "";
      if (mode === "new") {
        const { data: last } = await supabase
          .from("direct_sales")
          .select("id, sale_code")
          .order("id", { ascending: false })
          .limit(1);
        const lastNum = last?.[0]?.sale_code
          ? parseInt(last[0].sale_code.replace(/\D/g, "")) || 0
          : 0;
        saleCode = `SALE${String(lastNum + 1).padStart(6, "0")}`;
      }

      const lastEditedBy = userRole === "staff" && mechanicId ? mechanicId : 0;

      // ── Atomic save via RPC (migration 20260928_direct_sale_fk_atomic_save) ──
      // Pehle 3 alag round-trip the: `update direct_sales` → `delete
      // direct_sale_items` → `insert direct_sale_items`. Koi transaction nahi
      // tha, to delete pass + insert fail = line items permanently gayab
      // (koi error nahi, koi rollback nahi). Ab ek call: ya poora save hota
      // hai ya kuch nahi hota. Total bhi server compute karta hai, isliye
      // client ka total chhupa nahi ja sakta.
      //
      // sale_code/date_created edit me bhejte hi nahi — RPC unhe DB se intact
      // rakhta hai (pehle bhi update payload me nahi jaate the).
      const { data: resultIdRaw, error: saveErr } = await supabase.rpc("save_direct_sale", {
        p_sale_id: mode === "edit" ? saleId! : null,
        p_sale_code: mode === "new" ? saleCode : null,
        p_client_id: selectedClient || null,
        p_mechanic_id:
          mode === "new"
            ? // BUG FIX 8 preserved: staff apna mechanic_id, admin explicitly
              // chuna hua — admin bhool jaye to null silently save na ho.
              userRole === "staff"
              ? mechanicId
              : Number(selectedMechanic) || null
            : (originalSaleData?.mechanic_id ?? null),
        p_payment_mode: paymentMode,
        p_remarks: remarks.trim() || null,
        p_last_edited_by: lastEditedBy,
        p_last_edited_by_name: null,
        p_items: items.map((i) => ({
          product_id: i.product_id,
          product_name: i.product_name,
          qty: i.qty,
          price: i.price,
        })),
      });
      if (saveErr) throw saveErr;

      const resultId = Number(resultIdRaw);
      if (!Number.isFinite(resultId) || resultId <= 0) {
        throw new Error("Sale save hui par id nahi mili");
      }

      if (mode === "new") {
        await logActivity(
          "Created Direct Sale",
          "Sales",
          resultId,
          `Sale: ${saleCode} | Total: ₹${totalAmount}`
        );
      } else {
        await logActivity(
          "Updated Direct Sale",
          "Sales",
          resultId,
          `Sale: ${originalSaleData?.sale_code} | Total: ₹${totalAmount}`
        );
      }

      // Edit ke baad view page purani cache se na khule — copy drop karo.
      queryClient.removeQueries({ queryKey: directSaleKey(resultId) });
      router.replace(`/direct-sales/${resultId}/view`);
    } catch (err) {
      setFormError("Save failed: " + (err instanceof Error ? err.message : "Unknown error"));
    } finally {
      setSaving(false);
    }
  };

  // ── Loading state ─────────────────────────────────────────────────────────
  if (pageLoading) {
    return (
      <div className="flex flex-col items-center justify-center py-20 gap-3">
        <div className="relative">
          <div className="w-12 h-12 rounded-xl bg-blue-500/10 border border-blue-500/20 flex items-center justify-center">
            <ShoppingCart size={20} className="text-blue-400/60" />
          </div>
          <div className="absolute inset-0 rounded-xl border border-blue-500/30 animate-ping" />
        </div>
        <p className="text-muted-2 text-[11px] font-extrabold uppercase tracking-[0.2em]">
          Loading form...
        </p>
      </div>
    );
  }

  // ══════════════════════════════════════════════════════════════════════════
  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {/* ── Error Banner ── */}
      {formError && (
        <div className="flex items-start gap-3 bg-red-500/8 border border-red-500/20 rounded-xl px-4 py-3">
          <AlertTriangle size={14} className="text-red-400 flex-shrink-0 mt-0.5" />
          <p className="text-red-400 text-sm font-semibold flex-1">{formError}</p>
          <button
            type="button"
            onClick={() => setFormError(null)}
            className="text-red-400/40 hover:text-red-400 text-base leading-none ml-1 flex-shrink-0"
          >
            ×
          </button>
        </div>
      )}

      {/* ── Oversell Warning (I5) ── */}
      {oversoldLines.length > 0 && (
        <div className="flex items-start gap-3 bg-amber-500/8 border border-amber-500/25 rounded-xl px-4 py-3">
          <AlertTriangle size={14} className="text-amber-400 flex-shrink-0 mt-0.5" />
          <div className="flex-1 text-amber-400 text-sm font-semibold">
            <p>
              ⚠ {oversoldLines.length} line{oversoldLines.length !== 1 ? "s" : ""} stock se zyada
              bik rahi hain — sale ke baad stock negative jayega (oversell allowed).
            </p>
            <p className="text-[11px] text-amber-500/90 font-bold mt-1 leading-relaxed">
              {oversoldLines
                .map(
                  (i) =>
                    `${i.product_name} (available: ${i.available_stock + (i.original_qty ?? 0)}, selling: ${i.qty})`
                )
                .join(" · ")}
            </p>
            <p className="text-[11px] text-amber-500/90 font-bold mt-1">
              {oversellAck
                ? "Confirm ho gaya — ab 'Confirm Oversell' dabakar save karein, ya qty adjust karein."
                : "Save dabate hi confirm option aayega."}
            </p>
          </div>
        </div>
      )}

      {/* ── Staff Assignment (admin + new only) ── */}
      {userRole === "admin" && mode === "new" && (
        <div className="bg-panel-2 border border-purple-500/20 rounded-xl p-4">
          <div className="flex items-center gap-2 mb-3">
            <UserCog size={12} className="text-purple-400" />
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-purple-400/70">
              Staff Assignment
            </span>
          </div>
          <Field label="Sold By" required>
            <SearchableSelect
              value={selectedMechanic}
              options={mechanics.map((m) => ({ id: m.id, label: m.name }))}
              onSelect={(v) => setSelectedMechanic(v ? Number(v) : "")}
              placeholder="— Select Staff Member —"
              clearLabel="— Select Staff Member —"
            />
          </Field>
        </div>
      )}

      {/* ── Client + Payment ── */}
      <div className="grid sm:grid-cols-2 gap-4">
        {/* Client */}
        <Field label="Client">
          <SearchableSelect
            value={selectedClient}
            options={clients.map((c) => ({ id: c.id, label: c.name }))}
            onSelect={(v) => setSelectedClient(v ? Number(v) : "")}
            placeholder="Walk-in Customer"
            clearLabel="Walk-in Customer"
          />
        </Field>

        {/* Payment mode as toggle buttons */}
        <Field label="Payment Mode" required>
          <div className="grid grid-cols-2 gap-2">
            {PAYMENT_MODES.map(({ value, icon: Icon, color, active }) => (
              <button
                key={value}
                type="button"
                onClick={() => setPaymentMode(value)}
                className={`flex items-center gap-2 px-3 py-2.5 rounded-xl border text-xs font-extrabold transition-all ${
                  paymentMode === value
                    ? `${color} ${active}`
                    : "text-muted-2 bg-panel-2 border-app hover:border-muted hover:text-muted"
                }`}
              >
                <Icon size={13} /> {value}
              </button>
            ))}
          </div>
        </Field>
      </div>

      {/* ── Product Search + Add ── */}
      <div className="bg-panel-2 border border-app rounded-xl p-4 space-y-3">
        <div className="flex items-center gap-2">
          <Package size={12} className="text-blue-400" />
          <span className="text-[10px] font-extrabold uppercase tracking-wider text-muted">
            Add Product
          </span>
        </div>

        {/* Dropdown + button — search dropdown ke andar hi hota hai */}
        <div className="flex gap-2">
          <div className="flex-1">
            <SearchableSelect
              value={selectedProductId}
              options={products.map((p) => ({
                id: p.id,
                label: p.name,
                sub: `₹${p.price.toLocaleString("en-IN")} · ${p.available_stock > 0 ? `Stock: ${p.available_stock}` : "Stock khatam"}`,
              }))}
              onSelect={(v) => setSelectedProductId(v ? Number(v) : "")}
              placeholder="— Search karke product select karo —"
              searchPlaceholder="Product ka naam type karo…"
              emptyText="Koi product nahi mila"
              clearLabel="— Select a product —"
            />
          </div>
          <button
            type="button"
            onClick={addProduct}
            className="flex items-center gap-1.5 px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-sm font-extrabold shadow-lg shadow-blue-500/20 transition-all active:scale-95 flex-shrink-0"
          >
            <Plus size={14} /> Add
          </button>
        </div>

        {/* Selected product stock hint */}
        {selectedProductId !== "" &&
          (() => {
            const p = products.find((pr) => pr.id === selectedProductId);
            if (!p) return null;
            return (
              <div
                className={`flex items-center gap-2 text-[10px] font-bold px-2 py-1.5 rounded-lg border ${
                  p.available_stock > 5
                    ? "text-emerald-400 bg-emerald-500/5 border-emerald-500/15"
                    : p.available_stock > 0
                      ? "text-amber-400 bg-amber-500/5 border-amber-500/15"
                      : "text-amber-400 bg-amber-500/10 border-amber-500/30"
                }`}
              >
                <Package size={10} />
                {p.available_stock > 0
                  ? `${p.name} · Available: ${p.available_stock} units · ₹${p.price.toLocaleString("en-IN")} each`
                  : `${p.name} · Stock khatam hai — phir bhi sale kar sakte ho (negative inventory)`}
              </div>
            );
          })()}
      </div>

      {/* ── Items Table ── */}
      <div className="bg-panel border border-app rounded-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center gap-2 px-5 py-3 bg-panel-2 border-b border-app">
          <ShoppingCart size={13} className="text-emerald-400" />
          <span className="text-[10px] font-extrabold uppercase tracking-wider text-muted">
            Sale Items
          </span>
          <span className="ml-auto text-[10px] text-app font-bold">
            {items.length} item{items.length !== 1 ? "s" : ""}
            {items.length > 0 && ` · ${items.reduce((s, i) => s + i.qty, 0)} units`}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm min-w-[520px]">
            <thead>
              <tr className="border-b border-app">
                {["Product", "Qty", "Unit Price", "Total", ""].map((h, i) => (
                  <th
                    key={i}
                    className={`px-4 py-3 text-[10px] font-extrabold uppercase tracking-wider text-muted-2 ${
                      i === 0 ? "text-left" : i === 4 ? "text-center w-12" : "text-right"
                    }`}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#21293d]">
              {items.map((item, idx) => {
                const totalAvailable = item.available_stock + (item.original_qty ?? 0);
                const overStock = item.qty > totalAvailable;
                const rowTotal = item.qty * item.price;
                return (
                  <tr
                    key={`${item.product_id}-${idx}`}
                    className="hover:bg-white/[0.02] transition-colors"
                  >
                    {/* Product */}
                    <td className="px-4 py-3.5">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 bg-blue-500/10 border border-blue-500/15 rounded-lg flex items-center justify-center flex-shrink-0">
                          <Package size={12} className="text-blue-400" />
                        </div>
                        <div>
                          <div className="text-app-2 font-semibold text-xs leading-tight">
                            {item.product_name}
                          </div>
                          <div
                            className={`text-[9px] mt-0.5 font-bold ${
                              overStock ? "text-amber-500/90" : "text-app"
                            }`}
                          >
                            {overStock
                              ? `Over stock · available: ${totalAvailable}`
                              : `Available: ${totalAvailable}`}
                          </div>
                        </div>
                      </div>
                    </td>

                    {/* Qty stepper */}
                    <td className="px-4 py-3.5 text-right">
                      <div className="flex items-center gap-1 justify-end">
                        <button
                          type="button"
                          onClick={() => updateQty(idx, item.qty - 1)}
                          disabled={item.qty <= 1}
                          className="w-6 h-6 flex items-center justify-center bg-panel-2 hover:bg-red-600/20 border border-app hover:border-red-500/30 rounded-lg text-muted-2 hover:text-red-400 transition-all disabled:opacity-25 disabled:cursor-not-allowed"
                        >
                          <Minus size={10} />
                        </button>
                        <input
                          type="number"
                          min={1}
                          value={item.qty}
                          onChange={(e) => updateQty(idx, parseInt(e.target.value))}
                          className={`w-12 text-center text-sm font-black rounded-lg py-1 outline-none transition-all bg-panel-2 border [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none ${
                            overStock
                              ? "border-amber-500/40 text-amber-400"
                              : "border-app text-white focus:border-blue-500/50"
                          }`}
                        />
                        <button
                          type="button"
                          onClick={() => updateQty(idx, item.qty + 1)}
                          className="w-6 h-6 flex items-center justify-center bg-panel-2 hover:bg-blue-600/20 border border-app hover:border-blue-500/30 rounded-lg text-muted-2 hover:text-blue-400 transition-all"
                        >
                          <Plus size={10} />
                        </button>
                      </div>
                    </td>

                    {/* Price */}
                    <td className="px-4 py-3.5 text-right">
                      <div className="inline-flex items-center gap-1 justify-end">
                        <span className="text-app text-xs">₹</span>
                        <input
                          type="number"
                          step="0.01"
                          min={0}
                          value={item.price}
                          onChange={(e) => updatePrice(idx, parseFloat(e.target.value))}
                          className="w-24 text-right text-xs font-bold text-app-2 bg-panel-2 border border-app rounded-lg px-2 py-1.5 outline-none focus:border-blue-500/50 transition-all [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
                        />
                      </div>
                    </td>

                    {/* Row total */}
                    <td className="px-4 py-3.5 text-right">
                      <span className="font-black text-white text-sm">
                        ₹{rowTotal.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                      </span>
                    </td>

                    {/* Remove */}
                    <td className="px-4 py-3.5 text-center">
                      <button
                        type="button"
                        onClick={() => removeItem(idx)}
                        className="w-7 h-7 flex items-center justify-center mx-auto bg-panel-2 hover:bg-red-600/20 border border-app hover:border-red-500/30 rounded-lg text-muted-2 hover:text-red-400 transition-all"
                      >
                        <Trash2 size={12} />
                      </button>
                    </td>
                  </tr>
                );
              })}

              {items.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-16 text-center">
                    <ShoppingCart size={30} className="mx-auto text-app mb-2" />
                    <p className="text-muted-2 text-sm font-bold">No products added yet</p>
                    <p className="text-app text-[11px] mt-0.5">
                      Use the panel above to add products
                    </p>
                  </td>
                </tr>
              )}
            </tbody>

            {/* Footer total */}
            {items.length > 0 && (
              <tfoot>
                <tr className="bg-panel-2 border-t border-app">
                  <td
                    colSpan={2}
                    className="px-4 py-3 text-[10px] text-app font-bold uppercase tracking-wider"
                  >
                    {items.length} product{items.length !== 1 ? "s" : ""} ·{" "}
                    {items.reduce((s, i) => s + i.qty, 0)} units
                  </td>
                  <td className="px-4 py-3 text-right text-[10px] text-muted-2 font-bold">
                    Grand Total
                  </td>
                  <td className="px-4 py-3 text-right font-black text-emerald-400 text-xl">
                    ₹{totalAmount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                  </td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>

      {/* ── Remarks ── */}
      <Field label="Remarks (Optional)">
        <div className="relative">
          <MessageSquare
            size={12}
            className="absolute left-3.5 top-3.5 text-muted-2 pointer-events-none"
          />
          <textarea
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            rows={3}
            placeholder="Any notes about this sale..."
            className={`${inputCls} pl-9 resize-none`}
          />
        </div>
      </Field>

      {/* ── Submit Row (flex-wrap: narrow pe total + buttons ek line me fit nahi
          hote the, card overflow-hidden se buttons kat ke frame se bahar chale
          jate the — amount aane ke baad ye zyada hota tha) ── */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-app">
        <div className="min-w-0">
          <div className="text-[9px] text-app font-extrabold uppercase tracking-widest mb-0.5">
            Grand Total
          </div>
          <div className="text-xl sm:text-2xl font-black text-white">
            ₹{totalAmount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}
          </div>
          {items.length > 0 && (
            <div className="text-[10px] text-app mt-0.5">
              {items.length} item{items.length !== 1 ? "s" : ""} ·{" "}
              {items.reduce((s, i) => s + i.qty, 0)} units
            </div>
          )}
        </div>

        <div className="flex flex-wrap gap-2.5 ml-auto">
          <button
            type="button"
            onClick={() => safeBack(router, "/direct-sales")}
            className="px-4 sm:px-5 py-2.5 whitespace-nowrap bg-panel-2 hover:bg-white/5 border border-app text-muted hover:text-white rounded-xl text-sm font-extrabold transition-all"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving || items.length === 0}
            className={`flex items-center gap-2 px-5 sm:px-7 py-2.5 whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed text-white rounded-xl text-sm font-extrabold shadow-lg transition-all active:scale-95 ${
              oversellAck && oversoldLines.length > 0
                ? "bg-amber-600 hover:bg-amber-700 shadow-amber-500/20"
                : "bg-emerald-600 hover:bg-emerald-700 shadow-emerald-500/20"
            }`}
          >
            {saving ? (
              <>
                <Loader2 size={14} className="animate-spin" /> Saving...
              </>
            ) : oversellAck && oversoldLines.length > 0 ? (
              <>
                <AlertTriangle size={14} /> Confirm Oversell
              </>
            ) : (
              <>
                <Save size={14} /> {mode === "new" ? "Create Sale" : "Update Sale"}
              </>
            )}
          </button>
        </div>
      </div>
    </form>
  );
}
