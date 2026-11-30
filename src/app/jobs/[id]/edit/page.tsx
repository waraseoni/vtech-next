"use client";
import { useState, useEffect, use, useRef, useCallback, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase, getCachedUser } from "@/lib/supabase";
import { safeBack } from "@/lib/utils";
import { useRouter, useSearchParams } from "next/navigation";
import { jobViewKey } from "@/lib/queries/job-view";
import {
  Save,
  ArrowLeft,
  Loader2,
  Wrench,
  Package,
  Hash,
  User,
  AlertCircle,
  CheckCircle2,
  Trash2,
  IndianRupee,
  MapPin,
  MessageSquare,
  UserCog,
  Smartphone,
  X,
  Briefcase,
  Plus,
} from "lucide-react";
import PageLoader from "@/components/PageLoader";
import SearchableSelect from "@/components/SearchableSelect";
import JobSpotPicker from "@/components/JobSpotPicker";
import DeviceFieldPicker from "@/components/DeviceFieldPicker";
import {
  clampJobItemLabel,
  composeJobItemLabel,
  labelShrinks,
  normalizeIdentifier,
} from "@/lib/deviceIdentity";
import { claimBrandJobNo, getNextJobId, bumpJobCounter } from "@/lib/jobIdCounter";
import { fetchClientDue, dueLabel } from "@/lib/client-due";
import { buildAvailableStock, type JobFormServiceType } from "@/app/jobs/jobFormQueries";
import { expectsFault, faultFieldLabel, faultHint, serviceTypeOptions } from "@/lib/serviceType";
import { useJobFormSeed } from "@/app/jobs/JobFormSeedProvider";
import { logger } from "@/lib/logger";
import { toast } from "@/lib/toast";

// ─────────────────────────────────────────────────────────────────────────────
// STYLES
// ─────────────────────────────────────────────────────────────────────────────
const inputCls =
  "w-full px-3 py-2.5 bg-panel-2 border border-app rounded-xl text-white text-sm font-medium " +
  "placeholder:text-app outline-none focus:border-blue-500/60 focus:ring-1 focus:ring-blue-500/20 " +
  "transition-all [color-scheme:dark]";

const labelCls =
  "flex items-center gap-1.5 text-[10px] font-black uppercase tracking-[0.18em] text-muted mb-1.5";

const inr = (n: number) => "₹" + (n || 0).toLocaleString("en-IN", { minimumFractionDigits: 2 });

// ─────────────────────────────────────────────────────────────────────────────
// TYPES
// ─────────────────────────────────────────────────────────────────────────────
type Client = {
  id: number;
  firstname: string;
  middlename: string;
  lastname: string;
  contact: string;
  fullname: string;
};
type Mechanic = { id: number; fullname: string; commission_percent: number };
type Service = { id: number; name: string; price: number };
type Product = { id: number; name: string; price: number; available_stock: number };

type ServiceRow = { tempId: number; service_id: number; service_name: string; price: number };
type ProductRow = {
  tempId: number;
  product_id: number | null; // null = custom spare (inventory se alag)
  product_name: string;
  qty: number;
  price: number;
};

// ─────────────────────────────────────────────────────────────────────────────
// COMPONENT
// ─────────────────────────────────────────────────────────────────────────────
export default function ManageJobPage({ params }: { params: Promise<{ id?: string }> }) {
  const resolvedParams = use(params);
  const router = useRouter();
  const queryClient = useQueryClient();
  const searchParams = useSearchParams();
  // Server layout (src/app/jobs/[id]/edit/layout.tsx) ka master-data seed.
  const formSeed = useJobFormSeed();

  // jobId present → edit mode; else → new mode
  const jobId = resolvedParams.id ? parseInt(resolvedParams.id) : null;
  const isEdit = !!jobId && !isNaN(jobId);

  // ?client_id=123 → auto-select client (from view client page)
  const presetClientId = searchParams.get("client_id")
    ? parseInt(searchParams.get("client_id")!)
    : null;

  // ── STATE ─────────────────────────────────────────────────────────────
  const [fetchLoading, setFetchLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  // Re-entrancy guard — double click / Enter double submit par duplicate row
  // nahi banegaa (handleSave in-flight ho to doosra call ignore hota hai).
  const savingRef = useRef(false);
  const [currentUserId, setCurrentUserId] = useState<number>(formSeed?.currentUserId ?? 0);

  // Master data — seed mile to pehla render hi bhara hua (waterfall khatam).
  const [clients, setClients] = useState<Client[]>(formSeed?.clients ?? []);
  const [mechanics, setMechanics] = useState<Mechanic[]>(formSeed?.mechanics ?? []);
  const [services, setServices] = useState<Service[]>(formSeed?.services ?? []);
  const [products, setProducts] = useState<Product[]>(formSeed?.products ?? []);

  // Form fields
  const [selectedClient, setSelectedClient] = useState<Client | null>(null);
  const [clientBalance, setClientBalance] = useState<{
    amount: number;
    label: string;
    type: "due" | "advance" | "settled";
  } | null>(null);
  const [selectedMechanic, setSelectedMechanic] = useState<string>("");
  const [userRole, setUserRole] = useState<string>(formSeed?.userRole ?? "staff");
  const [jobCode, setJobCode] = useState<string>(""); // job_id column
  const [txnCode, setTxnCode] = useState<string>(""); // code column (YYYYMMDD+seq)
  const [item, setItem] = useState("");
  /** Naya structured field — kya cheez repair ho rahi hai. */
  const [itemName, setItemName] = useState("");
  /** DB se aaya asli purana item — compose preview isi se compare hota hai. */
  const [legacyItem, setLegacyItem] = useState("");
  const [brandId, setBrandId] = useState<number | null>(null);
  const [brandJobNo, setBrandJobNo] = useState<string | null>(null);
  const [brandName, setBrandName] = useState("");
  const [modelValue, setModelValue] = useState("");
  const [serialValue, setSerialValue] = useState("");
  const [customItemMode, setCustomItemMode] = useState(false);
  const [serviceTypeId, setServiceTypeId] = useState<number | null>(null);
  const [fault, setFault] = useState("");
  const [uniqId, setUniqId] = useState(""); // legacy free-text (bina location_id wale rows ka fallback)
  const [locId, setLocId] = useState<number | null>(null); // locations.id (kind='job')
  const [locName, setLocName] = useState(""); // selected spot ka naam (dual-write → uniq_id)
  const [remark, setRemark] = useState("");
  const [serviceRows, setServiceRows] = useState<ServiceRow[]>([]);
  const [productRows, setProductRows] = useState<ProductRow[]>([]);
  const [commissionAmt, setCommissionAmt] = useState<string>("0");
  const tempIdRef = useRef(0);

  const brandOptions = (formSeed?.brands ?? []).map((b) => ({
    id: b.id,
    label: b.name,
    sub: b.code ?? undefined,
  }));
  const modelOptions = (formSeed?.deviceModels ?? [])
    .filter((m) => !brandId || m.brand_id === brandId)
    .map((m) => ({
      id: m.id,
      label: m.name,
      sub: (formSeed?.brands ?? []).find((b) => b.id === m.brand_id)?.name,
    }));

  // Service Type — seed me inactive type bhi hai (deactivated wale purane job
  // ka edit value preserve karne ke liye). NULL = legacy → fault required.
  const serviceTypeSeed: JobFormServiceType[] = useMemo(
    () => formSeed?.serviceTypes ?? [],
    [formSeed]
  );
  const serviceTypeOpts = useMemo(
    () => serviceTypeOptions(serviceTypeSeed, serviceTypeId),
    [serviceTypeSeed, serviceTypeId]
  );
  const faultRequired = expectsFault(serviceTypeSeed.find((t) => t.id === serviceTypeId));

  const composedItem = composeJobItemLabel({
    item: itemName,
    brand: brandName,
    model: modelValue,
    identifier: serialValue,
  });
  const finalItem = clampJobItemLabel(customItemMode ? item : composedItem || legacyItem || item);
  const showShrinkWarning =
    !customItemMode &&
    labelShrinks({
      item: itemName,
      brand: brandName,
      model: modelValue,
      identifier: serialValue,
      legacyItem,
    });

  // Custom (non-inventory) spare
  const [showCustom, setShowCustom] = useState(false);
  const [customName, setCustomName] = useState("");
  const [customPrice, setCustomPrice] = useState("");

  // Custom (non-catalog) service
  const [showCustomService, setShowCustomService] = useState(false);
  const [customServiceName, setCustomServiceName] = useState("");
  const [customServicePrice, setCustomServicePrice] = useState("");

  // Quick Add Master Modals
  const [showAddServiceModal, setShowAddServiceModal] = useState(false);
  const [newServiceForm, setNewServiceForm] = useState({
    name: "",
    description: "",
    price: "",
    hsn: "",
  });
  const [savingService, setSavingService] = useState(false);

  const [showAddProductModal, setShowAddProductModal] = useState(false);
  const [newProductForm, setNewProductForm] = useState({
    name: "",
    description: "",
    price: "",
    cost_price: "",
    hsn: "",
    alert_quantity: "5",
  });
  const [savingProduct, setSavingProduct] = useState(false);

  // Add New Client Modal
  const [showAddClientModal, setShowAddClientModal] = useState(false);
  const [newClientForm, setNewClientForm] = useState({
    firstname: "",
    middlename: "",
    lastname: "",
    contact: "",
    email: "",
    address: "",
  });
  const [savingClient, setSavingClient] = useState(false);

  // ── CLIENT BALANCE ────────────────────────────────────────────────────
  const fetchClientBalance = useCallback(async (cid: number) => {
    const d = await fetchClientDue(supabase, cid);
    setClientBalance(dueLabel(d.netBalance));
  }, []);

  // ── FETCH MASTER DATA (fallback — seed mile to mount par kuch nahi) ───
  useEffect(() => {
    // Server seed: lists already state me hain; sirf ?client_id auto-select.
    if (formSeed) {
      if (presetClientId && !isEdit) {
        const found = formSeed.clients.find((c) => c.id === presetClientId);
        if (found) {
          setSelectedClient(found);
          fetchClientBalance(found.id);
        }
      }
      return;
    }

    const loadMaster = async () => {
      try {
        const {
          data: { user },
        } = await getCachedUser();

        // Saare masters + stock inputs EK wave me (pehle 7 sequential RTT the).
        const [
          profileRes,
          { data: cData },
          { data: mData },
          { data: sData },
          { data: pData },
          { data: invData },
          { data: tpData },
          { data: dsiData },
          { data: cancelledJobs },
        ] = await Promise.all([
          user
            ? supabase.from("profiles").select("mechanic_id, role").eq("id", user.id).single()
            : Promise.resolve({ data: null }),
          supabase
            .from("client_list")
            .select("id, firstname, middlename, lastname, contact")
            .eq("delete_flag", 0)
            .order("firstname"),
          supabase
            .from("mechanic_list")
            .select("id, firstname, middlename, lastname, commission_percent")
            .eq("delete_flag", 0)
            .eq("status", 1)
            .order("firstname"),
          supabase
            .from("service_list")
            .select("id, name, price")
            .eq("delete_flag", 0)
            .eq("status", 1)
            .order("name"),
          supabase
            .from("product_list")
            .select("id, name, price")
            .eq("delete_flag", 0)
            .eq("status", 1)
            .order("name"),
          supabase.from("inventory_list").select("product_id, quantity"),
          supabase.from("transaction_products").select("product_id, qty, transaction_id"),
          supabase.from("direct_sale_items").select("product_id, qty"),
          supabase.from("transaction_list").select("id").eq("status", 4),
        ]);

        if (user) {
          // profiles.mechanic_id is the numeric id used in transaction_list.user_id
          const profile = profileRes.data as { mechanic_id?: number; role?: string } | null;
          setCurrentUserId(profile?.mechanic_id ?? 0);
          setUserRole(profile?.role ?? "staff");
        }

        const mapped: Client[] = (cData || []).map((c) => ({
          ...c,
          fullname: [c.firstname, c.middlename, c.lastname].filter(Boolean).join(" "),
        }));
        setClients(mapped);

        // Auto-select client from ?client_id param
        if (presetClientId && !isEdit) {
          const found = mapped.find((c) => c.id === presetClientId);
          if (found) {
            setSelectedClient(found);
            fetchClientBalance(found.id);
          }
        }

        setMechanics(
          (mData || []).map((m) => ({
            id: m.id,
            fullname: [m.firstname, m.middlename, m.lastname].filter(Boolean).join(" "),
            commission_percent: m.commission_percent || 0,
          }))
        );
        setServices(sData || []);
        setProducts(
          buildAvailableStock(
            pData || [],
            invData || [],
            tpData || [],
            dsiData || [],
            new Set((cancelledJobs || []).map((j) => j.id))
          )
        );
      } catch (err) {
        // user_id 0 reh jayega — save par DB hi reject karega (purana behaviour)
        logger.warn("job form master load failed:", err);
      }
    };
    loadMaster();
  }, [presetClientId, isEdit, fetchClientBalance, formSeed]);

  // ── FETCH JOB (edit mode) ─────────────────────────────────────────────
  useEffect(() => {
    if (!isEdit || !jobId) return;
    const loadJob = async () => {
      try {
        const { data, error } = await supabase
          .from("transaction_list")
          .select("*")
          .eq("id", jobId)
          .single();
        if (error) throw error;

        setJobCode(data.job_id ?? "");
        setTxnCode(data.code ?? "");
        setItem(data.item ?? "");
        setItemName(data.item_name ?? "");
        setLegacyItem(data.item ?? "");
        setBrandId(data.brand_id ?? null);
        setBrandJobNo(data.brand_job_no ?? null);
        setBrandName((formSeed?.brands ?? []).find((b) => b.id === data.brand_id)?.name ?? "");
        setModelValue(data.model ?? "");
        setSerialValue(data.serial_no ?? "");
        setServiceTypeId(data.service_type_id ?? null);
        setFault(data.fault ?? "");
        setUniqId(data.uniq_id ?? "");
        setLocId(data.location_id ?? null);
        setLocName(data.location_id ? (data.uniq_id ?? "") : ""); // dual-write: naam = uniq_id
        setRemark(data.remark ?? "");
        setCommissionAmt(String(data.mechanic_commission_amount ?? 0));
        setSelectedMechanic(data.mechanic_id != null ? String(data.mechanic_id) : "");

        // Load client
        if (data.client_name) {
          const { data: cData } = await supabase
            .from("client_list")
            .select("id, firstname, middlename, lastname, contact")
            .eq("id", parseInt(data.client_name))
            .single();
          if (cData) {
            const cl: Client = {
              ...cData,
              fullname: [cData.firstname, cData.middlename, cData.lastname]
                .filter(Boolean)
                .join(" "),
            };
            setSelectedClient(cl);
            fetchClientBalance(cl.id);
          }
        }

        // Load services
        const { data: svcs } = await supabase
          .from("transaction_services")
          .select("service_id, service_name, price")
          .eq("transaction_id", jobId);
        setServiceRows(
          (svcs || []).map((s) => ({
            tempId: ++tempIdRef.current,
            service_id: s.service_id ?? 0,
            service_name: s.service_name ?? "",
            price: s.price ?? 0,
          }))
        );

        // Load products
        const { data: prods } = await supabase
          .from("transaction_products")
          .select("product_id, product_name, qty, price")
          .eq("transaction_id", jobId);
        setProductRows(
          (prods || []).map((p) => ({
            tempId: ++tempIdRef.current,
            product_id: p.product_id ?? 0,
            product_name: p.product_name ?? "",
            qty: p.qty ?? 1,
            price: p.price ?? 0,
          }))
        );
      } catch (e) {
        logger.error("load job:", e instanceof Error ? e.message : JSON.stringify(e));
        toast.error("Job load karne mein galti!");
        router.push("/jobs");
      } finally {
        setFetchLoading(false);
      }
    };
    loadJob();
  }, [jobId, isEdit, fetchClientBalance, router, formSeed]);

  // ── ADD NEW CLIENT ─────────────────────────────────────────────────────
  const handleSaveNewClient = async () => {
    const { firstname, lastname, contact, address } = newClientForm;
    if (!firstname.trim()) {
      toast.error("First name zaroori hai!");
      return;
    }
    if (!lastname.trim()) {
      toast.error("Last name zaroori hai!");
      return;
    }
    if (!contact.trim()) {
      toast.error("Contact number zaroori hai!");
      return;
    }

    setSavingClient(true);
    try {
      const { data, error } = await supabase
        .from("client_list")
        .insert({
          firstname: firstname.trim(),
          middlename: newClientForm.middlename.trim() || null,
          lastname: lastname.trim(),
          contact: contact.trim(),
          email: newClientForm.email.trim() || null,
          address: address.trim() || "",
          opening_balance: 0,
          delete_flag: 0,
        })
        .select("id, firstname, middlename, lastname, contact")
        .single();

      if (error) throw error;

      const newClient: Client = {
        ...data,
        fullname: [data.firstname, data.middlename, data.lastname].filter(Boolean).join(" "),
      };

      setClients((prev) => [...prev, newClient]);
      setSelectedClient(newClient);
      fetchClientBalance(newClient.id);
      setShowAddClientModal(false);
      setNewClientForm({
        firstname: "",
        middlename: "",
        lastname: "",
        contact: "",
        email: "",
        address: "",
      });
      toast.success("Naya client add ho gaya! ✅");
    } catch (e) {
      logger.error("save client error:", e instanceof Error ? e.message : e);
      toast.error("Client save nahi hua: " + (e instanceof Error ? e.message : "Unknown error"));
    } finally {
      setSavingClient(false);
    }
  };

  // ── QUICK ADD MASTER SERVICE ───────────────────────────────────────────
  const handleSaveNewService = async () => {
    const nm = newServiceForm.name.trim();
    if (!nm) {
      toast.error("Service ka naam zaroori hai!");
      return;
    }
    const price = parseFloat(newServiceForm.price) || 0;
    setSavingService(true);
    try {
      const { data, error } = await supabase
        .from("service_list")
        .insert({
          name: nm,
          description: newServiceForm.description.trim(),
          price,
          hsn: newServiceForm.hsn.trim(),
          status: 1,
        })
        .select("id, name, price")
        .single();
      if (error) throw error;
      if (data) {
        const created: Service = { id: data.id, name: data.name, price: Number(data.price) || 0 };
        setServices((prev) => [...prev, created]);
        // Also auto-add to current job
        addService(created.id);
        setShowAddServiceModal(false);
        setNewServiceForm({ name: "", description: "", price: "", hsn: "" });
        toast.success("Nayi service master list me save ho gayi! ✅");
      }
    } catch (e) {
      logger.error("save service error:", e instanceof Error ? e.message : e);
      toast.error("Service save nahi hui: " + (e instanceof Error ? e.message : "Unknown error"));
    } finally {
      setSavingService(false);
    }
  };

  // ── QUICK ADD MASTER PRODUCT ───────────────────────────────────────────
  const handleSaveNewProduct = async () => {
    const nm = newProductForm.name.trim();
    if (!nm) {
      toast.error("Product ka naam zaroori hai!");
      return;
    }
    const price = parseFloat(newProductForm.price) || 0;
    const costPrice = parseFloat(newProductForm.cost_price) || 0;
    const alertQty = parseInt(newProductForm.alert_quantity, 10) || 5;
    setSavingProduct(true);
    try {
      const { data, error } = await supabase
        .from("product_list")
        .insert({
          name: nm,
          description: newProductForm.description.trim(),
          price,
          cost_price: costPrice,
          hsn: newProductForm.hsn.trim(),
          alert_quantity: alertQty,
          status: 1,
        })
        .select("id, name, price")
        .single();
      if (error) throw error;
      if (data) {
        const created: Product = {
          id: data.id,
          name: data.name,
          price: Number(data.price) || 0,
          available_stock: 0,
        };
        setProducts((prev) => [...prev, created]);
        // Also auto-add to current job
        addProduct(created.id);
        setShowAddProductModal(false);
        setNewProductForm({
          name: "",
          description: "",
          price: "",
          cost_price: "",
          hsn: "",
          alert_quantity: "5",
        });
        toast.success("Naya product master list me save ho gaya! ✅");
      }
    } catch (e) {
      logger.error("save product error:", e instanceof Error ? e.message : e);
      toast.error("Product save nahi hua: " + (e instanceof Error ? e.message : "Unknown error"));
    } finally {
      setSavingProduct(false);
    }
  };

  // ── AUTO JOB CODE (new mode) ──────────────────────────────────────────
  // PHP format: code = YYYYMMDD + 2-digit daily sequence (e.g. "2025102401")
  //             job_id = sequential number across all jobs (e.g. "27270")
  useEffect(() => {
    if (isEdit) return;
    const genCode = async () => {
      // IST today string
      const istParts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kolkata",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(new Date());
      const p: Record<string, string> = {};
      istParts.forEach((x) => {
        p[x.type] = x.value;
      });
      const todayIST = `${p.year}-${p.month}-${p.day}`;
      const datePrefix = todayIST.replace(/-/g, ""); // "20251024"

      // Count today's jobs for daily sequence
      const { count: todayCount } = await supabase
        .from("transaction_list")
        .select("id", { count: "exact", head: true })
        .gte("date_created", `${todayIST}T00:00:00+05:30`)
        .lte("date_created", `${todayIST}T23:59:59+05:30`);
      const dailySeq = String((todayCount || 0) + 1).padStart(2, "0");
      setTxnCode(`${datePrefix}${dailySeq}`); // e.g. "2025102401"

      // job_id = job_id_counter table se last_job_id + 1
      const nextJobId = await getNextJobId();
      setJobCode(String(nextJobId));
    };
    genCode();
  }, [isEdit]);

  // ── ADD SERVICE ROW ───────────────────────────────────────────────────
  const addService = (svcId: number) => {
    const svc = services.find((s) => s.id === svcId);
    if (!svc) return;
    if (serviceRows.some((r) => r.service_id === svc.id)) {
      toast.error("Yeh service already add hai!");
      return;
    }
    setServiceRows((prev) => [
      ...prev,
      {
        tempId: ++tempIdRef.current,
        service_id: svc.id,
        service_name: svc.name,
        price: svc.price,
      },
    ]);
  };

  // Custom service (labor charge — service_list me nahi, direct ad-hoc)
  const addServiceCustom = () => {
    const nm = customServiceName.trim();
    if (!nm) {
      toast.error("Service ka naam do!");
      return;
    }
    const price = parseFloat(customServicePrice) || 0;
    // Generate negative synthetic service_id (-1, -2, etc.) for PK uniqueness
    const minExistingId = serviceRows.reduce((min, r) => Math.min(min, r.service_id), 0);
    const syntheticId = minExistingId <= 0 ? minExistingId - 1 : -1;

    setServiceRows((prev) => [
      ...prev,
      {
        tempId: ++tempIdRef.current,
        service_id: syntheticId,
        service_name: nm,
        price,
      },
    ]);
    setCustomServiceName("");
    setCustomServicePrice("");
    setShowCustomService(false);
  };

  const removeService = (tempId: number) =>
    setServiceRows((prev) => prev.filter((r) => r.tempId !== tempId));

  const updateServicePrice = (tempId: number, val: string) =>
    setServiceRows((prev) =>
      prev.map((r) => (r.tempId === tempId ? { ...r, price: parseFloat(val) || 0 } : r))
    );

  const updateServiceName = (tempId: number, val: string) =>
    setServiceRows((prev) =>
      prev.map((r) => (r.tempId === tempId ? { ...r, service_name: val } : r))
    );

  // ── ADD PRODUCT ROW ───────────────────────────────────────────────────
  const addProduct = (prdId: number) => {
    const prd = products.find((p) => p.id === prdId);
    if (!prd) return;
    if (productRows.some((r) => r.product_id === prd.id)) {
      toast.error("Yeh product already add hai!");
      return;
    }
    setProductRows((prev) => [
      ...prev,
      {
        tempId: ++tempIdRef.current,
        product_id: prd.id,
        product_name: prd.name,
        qty: 1,
        price: prd.price,
      },
    ]);
  };

  // Custom spare (inventory me nahi hai) — product_id NULL, name/price free text.
  // Stock math product_id se key karti hai → NULL row khud-ba-khud kabhi subtract nahi hota.
  const addProductCustom = () => {
    const nm = customName.trim();
    if (!nm) {
      toast.error("Spare ka naam do!");
      return;
    }
    const price = parseFloat(customPrice) || 0;
    setProductRows((prev) => [
      ...prev,
      {
        tempId: ++tempIdRef.current,
        product_id: null, // NOT NULL column → migration 20260905 se nullable
        product_name: nm,
        qty: 1,
        price,
      },
    ]);
    setCustomName("");
    setCustomPrice("");
    setShowCustom(false);
  };

  const removeProduct = (tempId: number) =>
    setProductRows((prev) => prev.filter((r) => r.tempId !== tempId));

  const updateProductQty = (tempId: number, val: string) => {
    // No stock cap — overselling allowed by design (negative inventory)
    const newQty = Math.max(1, parseInt(val) || 1);
    setProductRows((prev) => prev.map((r) => (r.tempId === tempId ? { ...r, qty: newQty } : r)));
  };

  const updateProductPrice = (tempId: number, val: string) =>
    setProductRows((prev) =>
      prev.map((r) => (r.tempId === tempId ? { ...r, price: parseFloat(val) || 0 } : r))
    );

  // ── TOTALS ─────────────────────────────────────────────────────────────
  const serviceTotal = serviceRows.reduce((s, r) => s + r.price, 0);
  const productTotal = productRows.reduce((s, r) => s + r.qty * r.price, 0);
  const grandTotal = serviceTotal + productTotal;

  // Auto-calculate mechanic commission when mechanic changes
  // Rule: commission = services total ONLY (spare parts excluded) × DB rate
  useEffect(() => {
    if (!selectedMechanic) return;
    const mech = mechanics.find((m) => m.id === parseInt(selectedMechanic));
    if (mech && mech.commission_percent > 0) {
      setCommissionAmt(((serviceTotal * mech.commission_percent) / 100).toFixed(2));
    }
  }, [selectedMechanic, serviceTotal, mechanics]);

  // ── SUBMIT ─────────────────────────────────────────────────────────────
  const handleSave = async () => {
    if (savingRef.current) return;
    if (!selectedClient) {
      toast.error("Client select karo!");
      return;
    }
    if (!finalItem.trim()) {
      toast.error("Item/Model zaroori hai!");
      return;
    }
    // Faultless service type (New Installation / PDI) par fault optional —
    // DB column NOT NULL hai, khali text "" bhejte hain.
    if (faultRequired && !fault.trim()) {
      toast.error("Fault description zaroori hai!");
      return;
    }
    if (!selectedMechanic) {
      toast.error("Mechanic select karo!");
      return;
    }

    // NOTE: No hard stock validation — out-of-stock products can still be sold.
    // Shortfall is shown as an amber warning in the product rows.

    savingRef.current = true;
    setSaving(true);
    try {
      // Auto-calculate commission for staff (they can't see/edit the input).
      // Rule: services total ONLY × DB commission rate.
      let finalCommission = parseFloat(commissionAmt) || 0;
      if (userRole !== "admin" && userRole !== "developer" && selectedMechanic) {
        const svcTotal = serviceRows.reduce((s, r) => s + r.price, 0);
        const mech = mechanics.find((m) => m.id === parseInt(selectedMechanic));
        if (mech && mech.commission_percent > 0) {
          finalCommission = Math.round((svcTotal * mech.commission_percent) / 100);
        }
      }

      // K8/B1: naye job par hi brand number claim; edit me creation-time value
      // preserved rehta hai (occupancy/duplicate avoid).
      const finalBrandJobNo = isEdit ? brandJobNo : await claimBrandJobNo(brandId);

      const payload = {
        // user_id = logged-in user's numeric id (profiles.mechanic_id → old PHP users.id)
        user_id: currentUserId,
        client_name: String(selectedClient.id),
        mechanic_id: parseInt(selectedMechanic),
        code: txnCode, // YYYYMMDD+seq e.g. "2025102401"
        job_id: jobCode, // global seq e.g. "27270
        item: finalItem,
        item_name: itemName.trim() || null,
        brand_id: brandId,
        model: modelValue.trim() || null,
        serial_no: serialValue.trim() || null,
        service_type_id: serviceTypeId,
        fault: fault.trim(),
        uniq_id: (locId ? locName : uniqId).trim() || "", // dual-write: location ho to spot naam, warna legacy text
        location_id: locId,
        remark: remark.trim() || "", // NOT NULL in DB — empty string safe
        amount: grandTotal,
        mechanic_commission_amount: finalCommission,
        date_updated:
          new Intl.DateTimeFormat("en-CA", {
            timeZone: "Asia/Kolkata",
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hour12: false,
          })
            .formatToParts(new Date())
            .reduce((o, p) => ({ ...o, [p.type]: p.value }), {} as Record<string, string>) &&
          (() => {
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
          })(),
      };

      let txnId = jobId;

      if (isEdit) {
        // Edit me status kabhi touch mat karo — existing status waisa hi rahe
        const { error } = await supabase.from("transaction_list").update(payload).eq("id", jobId);
        if (error) throw error;

        // Delete existing services & products, re-insert
        await Promise.all([
          supabase.from("transaction_services").delete().eq("transaction_id", jobId),
          supabase.from("transaction_products").delete().eq("transaction_id", jobId),
        ]);
      } else {
        const { data, error } = await supabase
          .from("transaction_list")
          .insert([
            {
              ...payload,
              ...(finalBrandJobNo ? { brand_job_no: finalBrandJobNo } : {}),
              status: 0, // Pending — sirf naye job par
              del_status: 0,
              date_created: (() => {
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
              })(),
            },
          ])
          .select("id")
          .single();
        if (error) throw error;
        txnId = data.id;
      }

      // Insert services
      if (serviceRows.length > 0) {
        const { error } = await supabase.from("transaction_services").insert(
          serviceRows.map((r) => ({
            transaction_id: txnId,
            service_id: r.service_id,
            service_name: r.service_name,
            price: r.price,
          }))
        );
        if (error) throw error;
      }

      // Insert products
      if (productRows.length > 0) {
        const { error } = await supabase.from("transaction_products").insert(
          productRows.map((r) => ({
            transaction_id: txnId,
            product_id: r.product_id,
            product_name: r.product_name,
            qty: r.qty,
            price: r.price,
          }))
        );
        if (error) throw error;
      }

      // Increment job_id_counter after successful save (new job only)
      if (!isEdit) {
        await bumpJobCounter(parseInt(jobCode));
      }

      toast.success(isEdit ? "Job update ho gaya! ✅" : "Naya job create ho gaya! ✅");
      // Global staleTime 30s hai — bina invalidation ke view page mount par
      // purana cache serve karta tha (total amount 0, refresh par hi theek).
      // refetchType "all": view abhi unmounted hai, sirf mark karne se fetch
      // mount par hota aur tab tak stale flash dikhta. Isliye pehle fetch.
      // txnId edit me jobId (guaranteed), create me data.id — dono non-null,
      // par let ka declared type number | null hai, isliye guard.
      if (txnId !== null) {
        void queryClient.invalidateQueries({ queryKey: jobViewKey(txnId) });
      }
      // Jobs list bhi stale ho gayi — par ye navigation target nahi hai, awaited
      // mat karo (warna save ke baad extra round-trip lagti).
      void queryClient.invalidateQueries({ queryKey: ["jobs-stale"] });
      router.replace(`/jobs/${txnId}/view`);
    } catch (e) {
      logger.error("save error:", e instanceof Error ? e.message : JSON.stringify(e));
      toast.error(e instanceof Error ? e.message : "Save karne mein galti!");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  // ─────────────────────────────────────────────────────────────────────────
  // LOADING STATE
  // ─────────────────────────────────────────────────────────────────────────
  if (fetchLoading) return <PageLoader icon={Briefcase} label="loading job..." tone="blue" />;

  // ─────────────────────────────────────────────────────────────────────────
  // RENDER
  // ─────────────────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-app text-white font-sans">
      {/* Add New Client Modal */}
      {showAddClientModal && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="flex max-h-[calc(100vh-2rem)] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-app bg-panel shadow-2xl">
            {/* Modal Header */}
            <div className="flex shrink-0 items-center justify-between p-5 border-b border-app">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-gradient-to-br from-blue-500 to-blue-700 rounded-xl flex items-center justify-center">
                  <User size={18} className="text-white" />
                </div>
                <div>
                  <h3 className="font-bold text-white">Add New Client</h3>
                  <p className="text-xs text-muted">Create a new client for this job</p>
                </div>
              </div>
              <button
                onClick={() => setShowAddClientModal(false)}
                className="w-8 h-8 flex items-center justify-center bg-panel-2 hover:bg-panel-2 rounded-lg text-muted hover:text-white transition-all"
              >
                <X size={16} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>
                    First Name <span className="text-red-400">*</span>
                  </label>
                  <input
                    type="text"
                    value={newClientForm.firstname}
                    onChange={(e) => setNewClientForm((p) => ({ ...p, firstname: e.target.value }))}
                    placeholder="Vikram"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Middle Name</label>
                  <input
                    type="text"
                    value={newClientForm.middlename}
                    onChange={(e) =>
                      setNewClientForm((p) => ({ ...p, middlename: e.target.value }))
                    }
                    placeholder="Jain"
                    className={inputCls}
                  />
                </div>
              </div>
              <div>
                <label className={labelCls}>
                  Last Name <span className="text-red-400">*</span>
                </label>
                <input
                  type="text"
                  value={newClientForm.lastname}
                  onChange={(e) => setNewClientForm((p) => ({ ...p, lastname: e.target.value }))}
                  placeholder="Jain"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>
                  Contact Number <span className="text-red-400">*</span>
                </label>
                <input
                  type="tel"
                  value={newClientForm.contact}
                  onChange={(e) => setNewClientForm((p) => ({ ...p, contact: e.target.value }))}
                  placeholder="9876543210"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Email</label>
                <input
                  type="email"
                  value={newClientForm.email}
                  onChange={(e) => setNewClientForm((p) => ({ ...p, email: e.target.value }))}
                  placeholder="client@email.com"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Address</label>
                <textarea
                  value={newClientForm.address}
                  onChange={(e) => setNewClientForm((p) => ({ ...p, address: e.target.value }))}
                  placeholder="Customer address..."
                  rows={2}
                  className={`${inputCls} resize-none`}
                />
              </div>
            </div>

            {/* Modal Footer */}
            <div className="flex shrink-0 items-center gap-3 border-t border-app p-5">
              <button
                onClick={handleSaveNewClient}
                disabled={savingClient}
                className="flex-1 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:bg-blue-800 disabled:opacity-50 text-white rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-all"
              >
                {savingClient ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    Saving…
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={16} />
                    Save Client
                  </>
                )}
              </button>
              <button
                onClick={() => setShowAddClientModal(false)}
                className="px-6 py-2.5 bg-panel-2 hover:bg-panel-2 border border-app text-muted hover:text-white rounded-xl font-bold text-sm transition-all"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Add Master Service Modal */}
      {showAddServiceModal && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="flex max-h-[calc(100vh-2rem)] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-app bg-panel shadow-2xl">
            {/* Modal Header */}
            <div className="flex shrink-0 items-center justify-between p-5 border-b border-app">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-gradient-to-br from-blue-500 to-blue-700 rounded-xl flex items-center justify-center">
                  <Wrench size={18} className="text-white" />
                </div>
                <div>
                  <h3 className="font-bold text-white">Nayi Service Master me banayein</h3>
                  <p className="text-xs text-muted">
                    Aage ke sabhi jobs ke liye catalog me save ho jayegi
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowAddServiceModal(false)}
                className="w-8 h-8 flex items-center justify-center bg-panel-2 hover:bg-panel-2 rounded-lg text-muted hover:text-white transition-all"
              >
                <X size={16} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
              <div>
                <label className={labelCls}>
                  Service Name <span className="text-red-400">*</span>
                </label>
                <input
                  type="text"
                  value={newServiceForm.name}
                  onChange={(e) => setNewServiceForm((p) => ({ ...p, name: e.target.value }))}
                  placeholder="e.g. Battery Balancing & Cell Revival"
                  className={inputCls}
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Labor Price (₹) *</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={newServiceForm.price}
                    onChange={(e) => setNewServiceForm((p) => ({ ...p, price: e.target.value }))}
                    placeholder="500"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>HSN / SAC Code</label>
                  <input
                    type="text"
                    value={newServiceForm.hsn}
                    onChange={(e) => setNewServiceForm((p) => ({ ...p, hsn: e.target.value }))}
                    placeholder="9987"
                    className={inputCls}
                  />
                </div>
              </div>

              <div>
                <label className={labelCls}>Description (Optional)</label>
                <textarea
                  value={newServiceForm.description}
                  onChange={(e) =>
                    setNewServiceForm((p) => ({ ...p, description: e.target.value }))
                  }
                  placeholder="Service details ya scope..."
                  rows={2}
                  className={`${inputCls} resize-none`}
                />
              </div>
            </div>

            {/* Modal Footer */}
            <div className="flex shrink-0 items-center gap-3 border-t border-app p-5">
              <button
                type="button"
                onClick={handleSaveNewService}
                disabled={savingService}
                className="flex-1 py-2.5 bg-gradient-to-r from-blue-600 to-blue-700 hover:from-blue-500 hover:to-blue-600 text-white rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-all disabled:opacity-50"
              >
                {savingService ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    Saving…
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={16} />
                    Save & Add to Job
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setShowAddServiceModal(false)}
                className="px-6 py-2.5 bg-panel-2 hover:bg-panel-2 border border-app text-muted hover:text-white rounded-xl font-bold text-sm transition-all"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Add Master Product Modal */}
      {showAddProductModal && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="flex max-h-[calc(100vh-2rem)] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-app bg-panel shadow-2xl">
            {/* Modal Header */}
            <div className="flex shrink-0 items-center justify-between p-5 border-b border-app">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-gradient-to-br from-emerald-500 to-emerald-700 rounded-xl flex items-center justify-center">
                  <Package size={18} className="text-white" />
                </div>
                <div>
                  <h3 className="font-bold text-white">Naya Product Master me banayein</h3>
                  <p className="text-xs text-muted">
                    Aage ke sabhi jobs aur inventory ke liye catalog me save ho jayega
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowAddProductModal(false)}
                className="w-8 h-8 flex items-center justify-center bg-panel-2 hover:bg-panel-2 rounded-lg text-muted hover:text-white transition-all"
              >
                <X size={16} />
              </button>
            </div>

            {/* Modal Body */}
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
              <div>
                <label className={labelCls}>
                  Product Name <span className="text-red-400">*</span>
                </label>
                <input
                  type="text"
                  value={newProductForm.name}
                  onChange={(e) => setNewProductForm((p) => ({ ...p, name: e.target.value }))}
                  placeholder="e.g. 48V DC Motor Controller"
                  className={inputCls}
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Selling Price (₹) *</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={newProductForm.price}
                    onChange={(e) => setNewProductForm((p) => ({ ...p, price: e.target.value }))}
                    placeholder="1200"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Cost Price (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={newProductForm.cost_price}
                    onChange={(e) =>
                      setNewProductForm((p) => ({ ...p, cost_price: e.target.value }))
                    }
                    placeholder="850"
                    className={inputCls}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>HSN Code</label>
                  <input
                    type="text"
                    value={newProductForm.hsn}
                    onChange={(e) => setNewProductForm((p) => ({ ...p, hsn: e.target.value }))}
                    placeholder="8504"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Alert Quantity</label>
                  <input
                    type="number"
                    min="0"
                    value={newProductForm.alert_quantity}
                    onChange={(e) =>
                      setNewProductForm((p) => ({ ...p, alert_quantity: e.target.value }))
                    }
                    placeholder="5"
                    className={inputCls}
                  />
                </div>
              </div>

              <div>
                <label className={labelCls}>Description (Optional)</label>
                <textarea
                  value={newProductForm.description}
                  onChange={(e) =>
                    setNewProductForm((p) => ({ ...p, description: e.target.value }))
                  }
                  placeholder="Specifications, model compatibility..."
                  rows={2}
                  className={`${inputCls} resize-none`}
                />
              </div>
            </div>

            {/* Modal Footer */}
            <div className="flex shrink-0 items-center gap-3 border-t border-app p-5">
              <button
                type="button"
                onClick={handleSaveNewProduct}
                disabled={savingProduct}
                className="flex-1 py-2.5 bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-500 hover:to-emerald-600 text-white rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-all disabled:opacity-50"
              >
                {savingProduct ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    Saving…
                  </>
                ) : (
                  <>
                    <CheckCircle2 size={16} />
                    Save & Add to Job
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setShowAddProductModal(false)}
                className="px-6 py-2.5 bg-panel-2 hover:bg-panel-2 border border-app text-muted hover:text-white rounded-xl font-bold text-sm transition-all"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="max-w-5xl mx-auto p-4 md:p-6 space-y-4">
        {/* ── PAGE HEADER ─────────────────────────────────────────────── */}
        <div className="relative overflow-hidden bg-panel rounded-3xl border border-app p-5">
          <div
            className="absolute inset-0 opacity-[0.025]"
            style={{
              backgroundImage: "radial-gradient(circle,#fff 1px,transparent 1px)",
              backgroundSize: "24px 24px",
            }}
          />
          <div className="absolute -top-12 -right-12 w-48 h-48 bg-blue-600/8 rounded-full blur-3xl pointer-events-none" />
          <div className="relative flex items-center gap-4">
            <button
              onClick={() => safeBack(router, "/jobs")}
              className="w-10 h-10 flex items-center justify-center bg-panel-2 border border-app hover:border-muted rounded-xl text-muted hover:text-white transition-all flex-shrink-0"
            >
              <ArrowLeft size={17} />
            </button>
            <div className="flex items-center gap-3 flex-1 min-w-0">
              <div
                className={`w-11 h-11 rounded-xl flex items-center justify-center shadow-lg flex-shrink-0 ${
                  isEdit
                    ? "bg-gradient-to-br from-amber-500 to-amber-700 shadow-amber-900/40"
                    : "bg-gradient-to-br from-blue-500 to-blue-700 shadow-blue-900/40"
                }`}
              >
                <Wrench className="text-white" size={20} />
              </div>
              <div className="min-w-0">
                <h1 className="text-lg font-black tracking-tight text-white leading-none">
                  {isEdit ? `Edit Job — ${jobCode}` : "New Job"}
                </h1>
                <p className="text-[10px] text-muted font-black uppercase tracking-[0.2em] mt-1">
                  {isEdit ? "Update existing job details" : "Create a new repair job"}
                </p>
              </div>
            </div>
            {/* Job Code badge */}
            {jobCode && (
              <div className="hidden sm:block text-right flex-shrink-0">
                <p className="text-[9px] text-muted-2 uppercase tracking-wider">Job No.</p>
                <p className="text-sm font-black text-blue-400 font-mono">{jobCode}</p>
              </div>
            )}
          </div>
        </div>

        {/* ── SECTION 1: CLIENT + JOB NO + MECHANIC ─────────────────── */}
        <div className="bg-panel rounded-2xl border border-app p-5">
          <p className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-2 mb-4">
            1. Client & Assignment
          </p>
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
            {/* Client dropdown — col 6 */}
            <div className="md:col-span-6">
              <div className="flex items-center gap-2 mb-1.5">
                <label className={labelCls}>
                  <User size={13} className="text-blue-400" />
                  Client <span className="text-red-400">*</span>
                </label>
                <button
                  type="button"
                  onClick={() => setShowAddClientModal(true)}
                  className="text-[10px] font-bold text-blue-400 hover:text-blue-300 underline underline-offset-2 transition-colors"
                >
                  + Add New Client
                </button>
              </div>
              <SearchableSelect
                value={selectedClient?.id ?? null}
                options={clients.map((c) => ({ id: c.id, label: c.fullname, sub: c.contact }))}
                onSelect={(id) => {
                  const c = clients.find((x) => String(x.id) === id);
                  if (c) {
                    setSelectedClient(c);
                    fetchClientBalance(c.id);
                  }
                }}
                placeholder="Search client (name/contact)…"
                searchPlaceholder="Name ya contact se search karo…"
                emptyText="Koi client nahi mila"
                renderSelected={(opt) => (
                  <div>
                    <div className="font-bold text-white text-sm">{opt.label}</div>
                    <div className="text-blue-400 text-xs">{opt.sub}</div>
                  </div>
                )}
              />

              {/* Client balance chip */}
              {clientBalance && (
                <div
                  className={`mt-1.5 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-black border ${
                    clientBalance.type === "due"
                      ? "bg-red-500/10 border-red-500/20 text-red-400"
                      : clientBalance.type === "advance"
                        ? "bg-emerald-500/10 border-emerald-500/20 text-emerald-400"
                        : "bg-muted/10 border-muted/20 text-muted"
                  }`}
                >
                  <IndianRupee size={10} />
                  {clientBalance.label}: {inr(clientBalance.amount)}
                </div>
              )}
            </div>

            {/* Job Code — col 2 */}
            <div className="md:col-span-2">
              <label className={labelCls}>
                <Hash size={13} className="text-muted-2" />
                Job No.
              </label>
              <input
                value={jobCode}
                readOnly
                className={`${inputCls} opacity-60 cursor-not-allowed font-mono text-xs`}
              />
            </div>

            {/* Mechanic — col 4 */}
            <div className="md:col-span-4">
              <label className={labelCls}>
                <UserCog size={13} className="text-purple-400" />
                Mechanic <span className="text-red-400">*</span>
              </label>
              <SearchableSelect
                value={selectedMechanic || null}
                options={mechanics.map((m) => ({
                  id: m.id,
                  label: m.fullname,
                  sub:
                    (userRole === "admin" || userRole === "developer") && m.commission_percent > 0
                      ? `${m.commission_percent}% commission`
                      : undefined,
                }))}
                onSelect={(id) => setSelectedMechanic(id)}
                placeholder="— Select Mechanic —"
                searchPlaceholder="Mechanic ka naam type karo…"
                emptyText="Koi mechanic nahi mila"
              />
            </div>
          </div>
        </div>

        {/* ── SECTION 2: DEVICE INFO ────────────────────────────────── */}
        <div className="bg-panel rounded-2xl border border-app p-5">
          <p className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-2 mb-4">
            2. Device Information
          </p>
          {/* ── Device Identity: Item → Brand → Model → Identifier ───────── */}
          <div className="rounded-xl border border-app bg-panel-2/40 p-4 mb-5">
            <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
              <p className="text-[10px] font-black uppercase tracking-[0.18em] text-blue-300 flex items-center gap-1.5">
                <Smartphone size={13} /> Device Identity
              </p>
              <span className="text-[10px] text-muted-2">
                Item → Brand → Model → Identifier · list me na ho to &quot;+&quot; se add karo
              </span>
            </div>

            {/* 1) ITEM — baaki fields aur preview neeche, same kram sab jagah. */}
            <div className="mb-4">
              <label className={labelCls}>
                <Smartphone size={13} className="text-blue-400" /> Item *
              </label>
              <input
                value={itemName}
                onChange={(e) => setItemName(e.target.value)}
                placeholder="Kya cheez hai? e.g. Ceiling Fan / Mobile / Charger"
                className={`${inputCls} mt-1.5`}
              />
            </div>

            {/* 2) BRAND → 3) MODEL → 4) IDENTIFIER (free text, optional) */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-3 border-t border-app">
              <div>
                <label className={labelCls}>Brand</label>
                <DeviceFieldPicker
                  kind="brand"
                  value={brandId}
                  options={brandOptions}
                  onSelect={(id, label) => {
                    const nextId = typeof id === "number" ? id : null;
                    if (brandId && nextId !== brandId && modelValue) {
                      setModelValue("");
                      toast.info("Brand badla — model clear kar diya.");
                    }
                    setBrandId(nextId);
                    setBrandName(label);
                  }}
                />
              </div>
              <div>
                <label className={labelCls}>Model</label>
                <DeviceFieldPicker
                  kind="model"
                  value={modelValue}
                  brandId={brandId}
                  options={modelOptions}
                  onSelect={(_v, label) => setModelValue(label)}
                />
              </div>
              <div>
                <label className={labelCls}>Identifier (Serial / IMEI) — optional</label>
                <input
                  type="text"
                  value={serialValue}
                  onChange={(e) => setSerialValue(e.target.value)}
                  onBlur={(e) => setSerialValue(normalizeIdentifier(e.target.value))}
                  placeholder="Type karein (har item ka unique)"
                  maxLength={120}
                  className={inputCls}
                />
              </div>
            </div>

            {/* Preview + advanced override — 4 fields ke baad. */}
            <div className="mt-3 rounded-lg border border-app bg-app px-2.5 py-1.5">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <p className="text-[9px] font-bold uppercase tracking-wider text-muted-2">
                  Final label (bill · WhatsApp · reports)
                </p>
                <button
                  type="button"
                  onClick={() => setCustomItemMode(!customItemMode)}
                  className="text-[11px] font-bold text-blue-400 hover:text-blue-300 underline underline-offset-2"
                >
                  {customItemMode ? "Wapas auto banayein" : "Advanced: khud ka label"}
                </button>
              </div>
              {customItemMode && (
                <div className="mt-2">
                  <input
                    value={item}
                    onChange={(e) => setItem(e.target.value)}
                    placeholder="Advanced: poora label likhein (identifier isme nahi aayega)"
                    className={inputCls}
                  />
                  <p className="text-[10px] text-amber-400 mt-1">
                    Advanced override: bill/WhatsApp par yahi text dikhega. Identifier DB aur Device
                    Identity card me rahega, par label se chhoot jayega.
                  </p>
                </div>
              )}
              <p className="mt-1 text-xs font-semibold text-white break-words" title={finalItem}>
                {finalItem || "—"}
              </p>
              {!customItemMode && (
                <p className="text-[10px] text-muted-2 mt-1">
                  Item → Brand → Model → Identifier — sab ek hi label me.
                </p>
              )}
              {showShrinkWarning && (
                <p className="text-[11px] text-amber-400 mt-1 flex items-start gap-1.5">
                  <AlertCircle size={12} className="mt-0.5 shrink-0" />
                  Purana item text chhota ho jayega — zaroori dikhe to &quot;Advanced: khud ka
                  label&quot; dabayein.
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className={labelCls}>
                <Briefcase size={13} className="text-blue-400" />
                Service Type <span className="text-red-400">*</span>
              </label>
              <SearchableSelect
                value={serviceTypeId ?? null}
                options={serviceTypeOpts}
                onSelect={(id) => setServiceTypeId(id ? parseInt(id, 10) : null)}
                placeholder="Select service type…"
                emptyText="Koi service type nahi mila"
              />
              <p className="text-[10px] text-muted-2 mt-1">
                Type ke hisaab se Fault / Work Description field badalta hai.
              </p>
            </div>
            <div>
              <label className={labelCls}>
                <AlertCircle size={13} className={faultRequired ? "text-red-400" : "text-muted"} />
                {faultFieldLabel(faultRequired)}
              </label>
              <input
                value={fault}
                onChange={(e) => setFault(e.target.value)}
                placeholder={
                  faultRequired ? "e.g. Screen broken, Not charging" : "Kaam ka scope (optional)"
                }
                className={inputCls}
              />
              {faultHint(faultRequired) && (
                <p className="text-[10px] text-muted-2 mt-1">{faultHint(faultRequired)}</p>
              )}
            </div>
            <div>
              <label className={labelCls}>
                <MapPin size={13} className="text-amber-400" />
                Location / Spot
              </label>
              <JobSpotPicker
                value={locId}
                onSelect={(id, spot) => {
                  setLocId(id);
                  setLocName(spot?.name || "");
                }}
              />
            </div>
            <div>
              <label className={labelCls}>
                <MessageSquare size={13} className="text-muted-2" />
                Remarks
              </label>
              <input
                value={remark}
                onChange={(e) => setRemark(e.target.value)}
                placeholder="Any additional notes…"
                className={inputCls}
              />
            </div>
          </div>
        </div>

        {/* ── SECTION 3: SERVICES + PRODUCTS ───────────────────────── */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* SERVICES */}
          <div className="bg-panel rounded-2xl border border-app p-5">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Wrench size={15} className="text-blue-400" />
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-muted">
                  Services
                </p>
              </div>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowAddServiceModal(true)}
                  className="text-[10px] font-bold text-blue-400 hover:text-blue-300 underline underline-offset-2 transition-colors flex items-center gap-1"
                >
                  <Plus size={11} /> Master me banayein
                </button>
                <span className="text-[10px] font-black text-blue-400 bg-blue-500/10 px-2 py-0.5 rounded-lg border border-blue-500/20">
                  Total: {inr(serviceTotal)}
                </span>
              </div>
            </div>

            {/* Add service */}
            <div className="mb-3">
              <SearchableSelect
                value={null}
                options={services.map((s) => ({ id: s.id, label: s.name, sub: inr(s.price) }))}
                onSelect={(id) => addService(parseInt(id))}
                placeholder="— Service search karke select karo —"
                searchPlaceholder="Service ka naam type karo…"
                emptyText="Koi service nahi mili"
              />
            </div>

            {/* Custom service — catalog me nahi, ad-hoc add */}
            {!showCustomService ? (
              <button
                type="button"
                onClick={() => setShowCustomService(true)}
                className="w-full mb-3 text-xs bg-blue-600/10 text-blue-300 border border-dashed border-blue-500/40 px-3 py-2 rounded-xl hover:bg-blue-600/20 transition-all inline-flex items-center justify-center gap-1.5"
              >
                <Plus size={13} /> Custom service add karo (ad-hoc / non-catalog)
              </button>
            ) : (
              <div className="mb-3 border border-app rounded-xl bg-panel-2 p-3 grid grid-cols-1 sm:grid-cols-[1fr_100px_auto] gap-2 items-end">
                <div>
                  <label className={labelCls}>Service ka naam *</label>
                  <input
                    value={customServiceName}
                    onChange={(e) => setCustomServiceName(e.target.value)}
                    placeholder="e.g. Panel Dent Repair, Custom Wiring..."
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Charge (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={customServicePrice}
                    onChange={(e) => setCustomServicePrice(e.target.value)}
                    placeholder="0"
                    className={inputCls}
                  />
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={addServiceCustom}
                    className="bg-blue-600/20 text-blue-300 border border-blue-600/40 px-3 py-2 rounded-xl hover:bg-blue-600/30 transition-all text-xs font-bold inline-flex items-center gap-1"
                  >
                    <Plus size={12} /> Add
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowCustomService(false);
                      setCustomServiceName("");
                      setCustomServicePrice("");
                    }}
                    className="px-2.5 py-2 text-muted hover:text-white transition-colors"
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>
            )}

            {/* Service table */}
            <div className="space-y-0 border border-app rounded-xl overflow-hidden">
              <div className="grid grid-cols-[1fr_90px_36px] bg-panel-2 px-3 py-2">
                <span className="text-[9px] font-black uppercase tracking-wider text-muted-2">
                  Service
                </span>
                <span className="text-[9px] font-black uppercase tracking-wider text-muted-2 text-right">
                  Amount
                </span>
                <span />
              </div>
              {serviceRows.length === 0 ? (
                <div className="px-3 py-6 text-center text-app text-xs">
                  Koi service add nahi ki
                </div>
              ) : (
                serviceRows.map((r) => (
                  <div
                    key={r.tempId}
                    className="grid grid-cols-[1fr_90px_36px] items-center px-3 py-2 border-t border-app hover:bg-white/[0.02]"
                  >
                    <input
                      value={r.service_name ?? ""}
                      onChange={(e) => updateServiceName(r.tempId, e.target.value)}
                      className="bg-transparent text-white text-sm font-medium outline-none focus:text-blue-300 transition-colors w-full"
                    />
                    <input
                      type="number"
                      value={r.price ?? 0}
                      onChange={(e) => updateServicePrice(r.tempId, e.target.value)}
                      className="bg-transparent text-emerald-400 text-sm font-black text-right outline-none focus:text-emerald-300 transition-colors w-full"
                    />
                    <button
                      onClick={() => removeService(r.tempId)}
                      className="flex justify-end text-app hover:text-red-400 transition-colors"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* PRODUCTS */}
          <div className="bg-panel rounded-2xl border border-app p-5">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Package size={15} className="text-emerald-400" />
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-muted">
                  Products
                </p>
              </div>
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowAddProductModal(true)}
                  className="text-[10px] font-bold text-emerald-400 hover:text-emerald-300 underline underline-offset-2 transition-colors flex items-center gap-1"
                >
                  <Plus size={11} /> Master me banayein
                </button>
                <span className="text-[10px] font-black text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded-lg border border-emerald-500/20">
                  Total: {inr(productTotal)}
                </span>
              </div>
            </div>

            {/* Add product */}
            <div className="mb-3">
              <SearchableSelect
                value={null}
                options={products.map((p) => ({
                  id: p.id,
                  label: p.name,
                  sub: `${inr(p.price)} — ${p.available_stock > 0 ? `Stock: ${p.available_stock}` : "Stock khatam"}`,
                }))}
                onSelect={(id) => addProduct(parseInt(id))}
                placeholder="— Product search karke select karo —"
                searchPlaceholder="Product ka naam type karo…"
                emptyText="Koi product nahi mila"
              />
            </div>

            {/* Custom spare — inventory me nahi, alag se add */}
            {!showCustom ? (
              <button
                type="button"
                onClick={() => setShowCustom(true)}
                className="w-full mb-3 text-xs bg-slate-600/10 text-muted border border-dashed border-muted/40 px-3 py-2 rounded-xl hover:text-emerald-300 hover:border-emerald-500/40 transition-all inline-flex items-center justify-center gap-1.5"
              >
                <Plus size={13} /> Custom spare add karo (inventory se alag)
              </button>
            ) : (
              <div className="mb-3 border border-app rounded-xl bg-panel-2 p-3 grid grid-cols-1 sm:grid-cols-[1fr_90px_120px_auto] gap-2 items-end">
                <div>
                  <label className={labelCls}>Spare naam *</label>
                  <input
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                    placeholder="e.g. SMPS Board, Belt..."
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Price</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={customPrice}
                    onChange={(e) => setCustomPrice(e.target.value)}
                    placeholder="0"
                    className={inputCls}
                  />
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={addProductCustom}
                    className="bg-emerald-600/20 text-emerald-300 border border-emerald-600/40 px-3 py-2 rounded-xl hover:bg-emerald-600/30 transition-all text-xs font-bold inline-flex items-center gap-1"
                  >
                    <Plus size={12} /> Add
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowCustom(false);
                      setCustomName("");
                      setCustomPrice("");
                    }}
                    className="text-muted hover:text-red-400 text-xs px-2 py-2"
                  >
                    <X size={14} />
                  </button>
                </div>
              </div>
            )}

            {/* Product table */}
            <div className="space-y-0 border border-app rounded-xl overflow-hidden">
              <div className="grid grid-cols-[1fr_50px_80px_80px_36px] bg-panel-2 px-3 py-2">
                {["Product", "Qty", "Price", "Total", ""].map((h) => (
                  <span
                    key={h}
                    className="text-[9px] font-black uppercase tracking-wider text-muted-2 last:col-span-1"
                  >
                    {h}
                  </span>
                ))}
              </div>
              {productRows.length === 0 ? (
                <div className="px-3 py-6 text-center text-app text-xs">
                  Koi product add nahi kiya
                </div>
              ) : (
                productRows.map((r) => {
                  const stock = products.find((p) => p.id === r.product_id)?.available_stock ?? 0;
                  const overStock = !isEdit && r.product_id != null && r.qty > stock;
                  return (
                    <div
                      key={r.tempId}
                      className={`grid grid-cols-[1fr_50px_80px_80px_36px] items-center px-3 py-2 border-t border-app hover:bg-white/[0.02] ${overStock ? "bg-amber-500/5" : ""}`}
                    >
                      <span
                        className="text-white text-xs font-medium truncate"
                        title={r.product_name}
                      >
                        {r.product_name}
                      </span>
                      <input
                        type="number"
                        min={1}
                        value={r.qty ?? 1}
                        onChange={(e) => updateProductQty(r.tempId, e.target.value)}
                        className={`bg-transparent text-center text-sm font-black outline-none w-full transition-colors ${overStock ? "text-amber-400" : "text-white"}`}
                      />
                      <input
                        type="number"
                        step="0.01"
                        value={r.price ?? 0}
                        onChange={(e) => updateProductPrice(r.tempId, e.target.value)}
                        className="bg-transparent text-right text-sm font-medium text-app-2 outline-none w-full"
                      />
                      <span className="text-emerald-400 text-xs font-black text-right pr-1">
                        {inr(r.qty * r.price)}
                      </span>
                      <button
                        onClick={() => removeProduct(r.tempId)}
                        className="flex justify-end text-app hover:text-red-400 transition-colors"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* ── SECTION 4: TOTALS + COMMISSION ────────────────────────── */}
        <div className="bg-panel rounded-2xl border border-app p-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-center">
            {/* Grand Total */}
            <div className="bg-gradient-to-br from-blue-600/15 to-blue-800/10 border border-blue-500/20 rounded-2xl px-6 py-4 flex items-center justify-between">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-muted">
                  Total Payable
                </p>
                <div className="flex items-baseline gap-1 mt-1">
                  <span className="text-muted text-sm">₹</span>
                  <span className="text-3xl font-black text-white">
                    {grandTotal.toLocaleString("en-IN")}
                  </span>
                </div>
                <div className="flex gap-3 mt-1">
                  <span className="text-[10px] text-blue-400">Services: {inr(serviceTotal)}</span>
                  <span className="text-[10px] text-emerald-400">
                    Products: {inr(productTotal)}
                  </span>
                </div>
              </div>
              <IndianRupee className="text-blue-500/30" size={48} strokeWidth={1.5} />
            </div>

            {/* Mechanic Commission — admin/developer only */}
            {(userRole === "admin" || userRole === "developer") && (
              <div>
                <label className={labelCls}>Mechanic Commission (₹)</label>
                <div className="relative">
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={commissionAmt ?? "0"}
                    onChange={(e) => setCommissionAmt(e.target.value)}
                    className={inputCls}
                    placeholder="0.00"
                  />
                  {(() => {
                    const mech = mechanics.find((m) => m.id === parseInt(selectedMechanic));
                    return selectedMechanic && mech && mech.commission_percent > 0 ? (
                      <p className="text-[9px] text-muted-2 mt-1">
                        Auto: {mech.commission_percent}% of services total
                      </p>
                    ) : null;
                  })()}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ── SAVE BUTTON ───────────────────────────────────────────── */}
        <div className="flex items-center gap-3 pb-4">
          <button
            onClick={handleSave}
            disabled={saving}
            className={`flex-1 md:flex-none md:px-16 py-3.5 text-white rounded-2xl font-black flex items-center justify-center gap-2 transition-all shadow-lg text-sm uppercase tracking-wide active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed ${
              isEdit
                ? "bg-amber-600 hover:bg-amber-500 shadow-amber-600/20"
                : "bg-blue-600 hover:bg-blue-500 shadow-blue-600/20"
            }`}
          >
            {saving ? (
              <>
                <Loader2 size={17} className="animate-spin" />
                Saving…
              </>
            ) : (
              <>
                <Save size={17} strokeWidth={2.5} />
                {isEdit ? "Update Job" : "Create Job"}
              </>
            )}
          </button>
          <button
            onClick={() => safeBack(router, "/jobs")}
            className="px-6 py-3.5 bg-panel-2 border border-app hover:border-muted text-muted hover:text-white rounded-2xl font-bold text-sm transition-all"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
