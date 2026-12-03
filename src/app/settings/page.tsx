"use client";
import { useState, useEffect, useRef } from "react";
import { supabase, getCachedUser } from "@/lib/supabase";
import { openCamera } from "@/lib/nativeCamera";
import { useRouter } from "next/navigation";
import ZoomableImage from "@/components/ZoomableImage";
import Link from "next/link";
import { APP_VERSION_FULL } from "@/lib/app-version";
import { useQueryClient } from "@tanstack/react-query";
import { systemInfoKey } from "@/lib/queries/system-info";
import { AI_PROVIDER_CATALOG, providerLabel, type AiProviderId } from "@/lib/ai-provider-catalog";
import type { AiProviderPublic } from "@/lib/ai-settings";
import {
  Settings2,
  Settings,
  Save,
  Loader2,
  CheckCircle,
  AlertCircle,
  Building2,
  Phone,
  Mail,
  MapPin,
  Tag,
  ShieldCheck,
  Clock,
  Pen,
  Trash2,
  Upload,
  Eye,
  EyeOff,
  User,
  Image as ImageIcon,
  History,
  KeyRound,
  Bell,
  Camera,
  Timer,
  Globe,
} from "lucide-react";
import NotificationSettings from "@/components/NotificationSettings";
import PageLoader from "@/components/PageLoader";
import { toast } from "@/lib/toast";
import { useImageUpload } from "@/lib/useImageUpload";

const inputCls =
  "w-full px-3 py-2.5 bg-app border border-app rounded-xl text-sm text-white outline-none focus:border-blue-500/60 transition-all placeholder:text-app";
const labelCls = "block text-[10px] font-black uppercase tracking-wider text-muted mb-1.5";
const fieldsets = "bg-panel border border-app rounded-2xl overflow-hidden";
const fHdr = "flex items-center gap-2.5 px-5 py-3.5 bg-gradient-to-r border-b border-app";

type SysInfo = Record<string, string>;

/** AI card ka per-provider editable state (key input kabhi pre-filled nahi). */
type AiProviderDraft = { model: string; apiKey: string; showKey: boolean };

export default function SettingsPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { openCropper, cropperEl } = useImageUpload();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Basic info
  const [name, setName] = useState("");
  const [shortName, setShortName] = useState("");
  const [owner, setOwner] = useState("");
  const [email, setEmail] = useState("");
  const [contact, setContact] = useState("");
  const [address, setAddress] = useState("");
  const [gstin, setGstin] = useState("");
  const [upiId, setUpiId] = useState("");
  const [bizHours, setBizHours] = useState({ open: "09:00", close: "19:00", days: "Mon-Sat" });
  const [logRetention, setLogRetention] = useState("90");

  // Auto Logoff / Session (system_info me "auto_logout_minutes" / "auto_logout_warn_minutes")
  const [sessionMinutes, setSessionMinutes] = useState("30");
  const [sessionNever, setSessionNever] = useState(false);
  const [warnMinutes, setWarnMinutes] = useState("2");
  const [sessionSaving, setSessionSaving] = useState(false);

  // Attendance Geofencing
  const [gfEnabled, setGfEnabled] = useState(false);
  const [gfLat, setGfLat] = useState("");
  const [gfLng, setGfLng] = useState("");
  const [gfRadius, setGfRadius] = useState("200");
  const [gfLocating, setGfLocating] = useState(false);

  // Signature
  const [signature, setSignature] = useState("");
  const [sigFile, setSigFile] = useState<File | null>(null);
  const [sigFileName, setSigFileName] = useState("");
  const [sigSaving, setSigSaving] = useState(false);
  const [sigPopup, setSigPopup] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const fileCamRef = useRef<HTMLInputElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [drawing, setDrawing] = useState(false);
  const [showCanvas, setShowCanvas] = useState(false);

  // Logo
  const [logo, setLogo] = useState("");
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoFileName, setLogoFileName] = useState("");
  const [logoSaving, setLogoSaving] = useState(false);
  const [logoPopup, setLogoPopup] = useState(false);
  const logoRef = useRef<HTMLInputElement>(null);
  const logoCamRef = useRef<HTMLInputElement>(null);

  // Website Cover
  const [cover, setCover] = useState("");
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [coverFileName, setCoverFileName] = useState("");
  const [coverSaving, setCoverSaving] = useState(false);
  const [coverPopup, setCoverPopup] = useState(false);
  const coverRef = useRef<HTMLInputElement>(null);
  const coverCamRef = useRef<HTMLInputElement>(null);

  // AI — multi-provider: har provider ki apni key + model, ek active
  const [aiProviders, setAiProviders] = useState<AiProviderPublic[]>([]);
  const [aiDrafts, setAiDrafts] = useState<Record<string, AiProviderDraft>>({});
  const [aiBusy, setAiBusy] = useState<string | null>(null);
  const [aiTestResult, setAiTestResult] = useState<Record<string, string>>({});
  const [aiReady, setAiReady] = useState(true);

  // License
  const [license, setLicense] = useState<{
    activated: boolean;
    configured: boolean;
    plan?: string;
    shopName?: string;
    keyMasked?: string;
    activatedAt?: string;
    expiresAt?: string | null;
    error?: string;
  } | null>(null);
  const [licenseKey, setLicenseKey] = useState("");
  const [licenseBusy, setLicenseBusy] = useState(false);

  // ── Fetch ─────────────────────────────────────────────────────────────────
  useEffect(() => {
    (async () => {
      const {
        data: { user },
      } = await getCachedUser();
      if (!user) {
        router.push("/login");
        return;
      }
      const { data: p } = await supabase.from("profiles").select("role").eq("id", user.id).single();
      if (p?.role !== "admin") {
        router.push("/");
        return;
      }

      // PERF (audit, 1 Dec 2026): system_info, AI providers aur license status
      // independent hain — pehle teen serial rounds the. Ab requests turant
      // parallel start; system_info aate hi loading off.
      const aiPromise = fetch("/api/ai/providers", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null);
      const licensePromise = fetch("/api/license/status", { cache: "no-store" })
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null);

      const { data, error } = await supabase.from("system_info").select("meta_field, meta_value");

      if (error) {
        console.error("system_info fetch:", error.message);
        toast.error("Settings load nahi hui: " + error.message);
        setLoading(false);
        return;
      }

      const info: SysInfo = {};
      (data || []).forEach((r) => {
        info[r.meta_field] = r.meta_value;
      });

      setName(info.name || "");
      setShortName(info.short_name || "");
      setOwner(info.owner || "");
      setEmail(info.email || "");
      setContact(info.contact || "");
      setAddress(info.address || "");
      setGstin(info.gst_no || info.gstin || "");
      setUpiId(info.upi_id || "");
      setBizHours({
        open: info.biz_open || "09:00",
        close: info.biz_close || "19:00",
        days: info.biz_days || "Mon-Sat",
      });
      setLogRetention(info.log_retention || "90");

      // Auto Logoff
      setSessionNever(info.auto_logout_minutes === "0");
      setSessionMinutes(
        info.auto_logout_minutes && info.auto_logout_minutes !== "0"
          ? info.auto_logout_minutes
          : "30"
      );
      setWarnMinutes(info.auto_logout_warn_minutes || "2");

      // Attendance Geofencing
      setGfEnabled(info.geofence_enabled === "true");
      setGfLat(info.geofence_lat || "");
      setGfLng(info.geofence_lng || "");
      setGfRadius(info.geofence_radius_m || "200");

      // Signature (uploads/ wale purane relative paths next/image me nahi chalti)
      const sig = info.signature || "";
      setSignature(sig && /^https?:\/\//i.test(sig) ? sig : "");

      // Logo (relative uploads/ paths next/image me nahi chalti — absolute/data URL hi rakho)
      const lg = info.logo || "";
      setLogo(lg && (/^https?:\/\//i.test(lg) || lg.startsWith("data:")) ? lg : "");

      // Website Cover
      const c = info.cover || "";
      setCover(c.startsWith("uploads/") ? "" : c);

      setLoading(false);

      // AI providers — keys server par encrypted, browser ko sirf masked hint
      const aiJson = (await aiPromise) as {
        providers?: AiProviderPublic[];
        ready?: boolean;
      } | null;
      if (aiJson) {
        const list = aiJson.providers ?? [];
        setAiProviders(list);
        setAiReady(aiJson.ready !== false);
        setAiDrafts(
          Object.fromEntries(
            list.map((p) => [p.provider, { model: p.model, apiKey: "", showKey: false }])
          )
        );
      }

      // License status (silent — fail par ignore)
      const licJson = (await licensePromise) as typeof license;
      if (licJson) setLicense(licJson);
    })();
  }, [router]);

  const upsertField = async (field: string, value: string) => {
    const { data: existing } = await supabase
      .from("system_info")
      .select("id")
      .eq("meta_field", field)
      .maybeSingle();
    if (existing?.id) {
      const { error } = await supabase
        .from("system_info")
        .update({ meta_value: value })
        .eq("meta_field", field);
      if (error) throw new Error(`${field} update failed: ${error.message}`);
    } else {
      const { error } = await supabase
        .from("system_info")
        .insert({ meta_field: field, meta_value: value });
      if (error) throw new Error(`${field} insert failed: ${error.message}`);
    }

    // Firm info detail pages (jobs/direct-sale view) React Query cache se lete
    // hain — save ke baad stale mark karo, warna 5 min tak purana naam dikhta hai.
    // Har system_info write isi se guzarta hai (17 fields + logo/cover/AI/session)
    // — isliye 7 save handlers me alag se invalidate ki zaroorat nahi.
    queryClient.invalidateQueries({ queryKey: systemInfoKey });
  };

  // ── Save basic settings ───────────────────────────
  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      toast.error("System name zaroori hai!");
      return;
    }
    setSaving(true);
    try {
      await Promise.all([
        upsertField("name", name.trim()),
        upsertField("short_name", shortName.trim()),
        upsertField("owner", owner.trim()),
        upsertField("email", email.trim()),
        upsertField("contact", contact.trim()),
        upsertField("address", address.trim()),
        upsertField("gst_no", gstin.trim()),
        upsertField("gstin", gstin.trim()),
        upsertField("upi_id", upiId.trim()),
        upsertField("biz_open", bizHours.open),
        upsertField("biz_close", bizHours.close),
        upsertField("biz_days", bizHours.days),
        upsertField("log_retention", logRetention.trim() || "90"),
        upsertField("geofence_enabled", gfEnabled ? "true" : "false"),
        upsertField("geofence_lat", gfLat.trim()),
        upsertField("geofence_lng", gfLng.trim()),
        upsertField("geofence_radius_m", gfRadius.trim() || "200"),
      ]);
      toast.success("Settings save ho gayi! ✅");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Save failed!");
    } finally {
      setSaving(false);
    }
  };

  // ── Save Auto Logoff settings ──────────────────────────────
  const handleSaveSession = async () => {
    setSessionSaving(true);
    try {
      await Promise.all([
        upsertField("auto_logout_minutes", sessionNever ? "0" : sessionMinutes),
        upsertField("auto_logout_warn_minutes", warnMinutes.trim() || "2"),
      ]);
      toast.success("Auto Logoff settings save ho gayi! ✅");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Save failed!");
    } finally {
      setSessionSaving(false);
    }
  };

  // ── AI providers (multi-provider) ────────────────────
  const aiDraftFor = (provider: AiProviderPublic): AiProviderDraft =>
    aiDrafts[provider.provider] ?? { model: provider.model, apiKey: "", showKey: false };

  const patchAiDraft = (provider: string, patch: Partial<AiProviderDraft>) => {
    setAiDrafts((prev) => ({
      ...prev,
      [provider]: {
        model: prev[provider]?.model ?? "",
        apiKey: prev[provider]?.apiKey ?? "",
        showKey: prev[provider]?.showKey ?? false,
        ...patch,
      },
    }));
  };

  /** Server response se list refresh — key input ko clear karke (plaintext kabhi hold na karo). */
  const applyAiProviders = (providers: AiProviderPublic[] | undefined) => {
    if (!providers) return;
    setAiProviders(providers);
    setAiDrafts((prev) =>
      Object.fromEntries(
        providers.map((p) => [
          p.provider,
          { model: p.model, apiKey: "", showKey: prev[p.provider]?.showKey ?? false },
        ])
      )
    );
  };

  const saveAiProviderSettings = async (provider: AiProviderId, makeActive = false) => {
    const draft = aiDrafts[provider];
    setAiBusy(provider);
    try {
      const res = await fetch("/api/ai/providers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider,
          model: draft?.model || undefined,
          apiKey: draft?.apiKey.trim() || undefined,
          isActive: makeActive || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Save failed");
      applyAiProviders(json.providers);
      toast.success(
        makeActive
          ? `${providerLabel(provider)} ab active hai ✅`
          : `${providerLabel(provider)} settings save ✅`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "AI settings save failed");
    } finally {
      setAiBusy(null);
    }
  };

  const clearAiProviderKey = async (provider: AiProviderId) => {
    setAiBusy(provider);
    try {
      const res = await fetch("/api/ai/providers", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, clearKey: true }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Delete failed");
      applyAiProviders(json.providers);
      toast.success(`${providerLabel(provider)} ka API key hata diya`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Key delete failed");
    } finally {
      setAiBusy(null);
    }
  };

  const testAiProvider = async (provider: AiProviderId) => {
    const draft = aiDrafts[provider];
    setAiBusy(`test:${provider}`);
    setAiTestResult((prev) => ({ ...prev, [provider]: "Testing..." }));
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [{ role: "user", content: "Sirf 'OK' likho aur kuch mat likho" }],
          type: "chat",
          provider,
          // `test: true` → server failover band rakhta hai (asli failure dikhe)
          test: true,
          // Unsaved key test ho sake; khaali ho to saved/env key server par lega
          apiKey: draft?.apiKey.trim() || undefined,
          model: draft?.model || undefined,
        }),
      });
      const json = await res.json();
      const ok = typeof json.response === "string" && json.response.includes("OK");
      setAiTestResult((prev) => ({ ...prev, [provider]: ok ? "✅ Working" : "❌ Failed" }));
      if (ok) {
        toast.success(`${providerLabel(provider)} API working (${draft?.model})`);
      } else {
        toast.error(json.details || json.error || "API test failed");
      }
    } catch {
      setAiTestResult((prev) => ({ ...prev, [provider]: "❌ Connection error" }));
    } finally {
      setAiBusy(null);
    }
  };

  // ── Attendance Geofencing: fill current coordinates ─────────────
  const useMyLocation = () => {
    if (!("geolocation" in navigator)) {
      toast.error("Is browser me geolocation support nahi hai");
      return;
    }
    setGfLocating(true);
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setGfLat(p.coords.latitude.toFixed(6));
        setGfLng(p.coords.longitude.toFixed(6));
        setGfLocating(false);
        toast.success("Current location set ✅");
      },
      () => {
        setGfLocating(false);
        toast.error("Location fetch nahi hui. Permission/Internet/GPS check karein.");
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  // ── Signature upload ────────────────────────────────
  const handleSigFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) {
      setSigFile(f);
      setSigFileName(f.name);
    }
  };

  const uploadSignature = async () => {
    if (!sigFile) return;
    setSigSaving(true);
    const form = new FormData();
    form.append("file", sigFile);
    try {
      const res = await fetch("/api/settings/signature", { method: "POST", body: form });
      const json = await res.json();
      if (json.status === "success") {
        setSignature(json.url);
        toast.success("Signature uploaded ✅");
      } else throw new Error(json.msg);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setSigSaving(false);
    }
  };

  const removeSignature = async () => {
    setSigSaving(true);
    const form = new FormData();
    form.append("delete", "1");
    try {
      const res = await fetch("/api/settings/signature", { method: "POST", body: form });
      const json = await res.json();
      if (json.status === "success") {
        setSignature("");
        toast.success("Signature removed");
      } else throw new Error(json.msg);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setSigSaving(false);
    }
  };

  // ── Canvas signature ──────────────────────────────
  const initCanvas = () => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.strokeStyle = "#000";
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
  };

  const startDraw = (
    e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>
  ) => {
    setDrawing(true);
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.beginPath();
    const pos =
      "touches" in e
        ? {
            x: e.touches[0].clientX - c.getBoundingClientRect().left,
            y: e.touches[0].clientY - c.getBoundingClientRect().top,
          }
        : { x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY };
    ctx.moveTo(pos.x, pos.y);
  };
  const draw = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    if (!drawing) return;
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const pos =
      "touches" in e
        ? {
            x: e.touches[0].clientX - c.getBoundingClientRect().left,
            y: e.touches[0].clientY - c.getBoundingClientRect().top,
          }
        : { x: e.nativeEvent.offsetX, y: e.nativeEvent.offsetY };
    ctx.lineTo(pos.x, pos.y);
    ctx.stroke();
  };
  const endDraw = () => setDrawing(false);
  const clearCanvas = () => {
    const c = canvasRef.current;
    if (c) {
      const ctx = c.getContext("2d");
      if (ctx) ctx.clearRect(0, 0, c.width, c.height);
    }
  };

  const saveCanvasSig = async () => {
    const c = canvasRef.current;
    if (!c) return;
    const dataURL = c.toDataURL("image/png");
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const imageData = ctx.getImageData(0, 0, c.width, c.height);
    const blank = imageData.data.every((pixel) => pixel === 0);
    if (blank) {
      toast.error("Pehle signature draw karein!");
      return;
    }
    setSigSaving(true);
    const form = new FormData();
    form.append("canvasData", dataURL);
    try {
      const res = await fetch("/api/settings/signature", { method: "POST", body: form });
      const json = await res.json();
      if (json.status === "success") {
        setSignature(json.url);
        setShowCanvas(false);
        toast.success("Signature saved ✅");
      } else throw new Error(json.msg);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setSigSaving(false);
    }
  };

  // ── Logo upload ──────────────────────────────────────────
  const handleLogoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    // SVG crop canvas pe rasterize hoti hai — waise hi chhod do
    if (f.type === "image/svg+xml") {
      setLogoFile(f);
      setLogoFileName(f.name);
      return;
    }
    void openCropper(f, { title: "Logo", maxDim: 512 }).then((out) => {
      if (!out) return;
      setLogoFile(out);
      setLogoFileName(out.name);
    });
  };

  const saveLogo = async (file?: File) => {
    const f = file ?? logoFile;
    if (!f) return;
    setLogoSaving(true);
    try {
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          await upsertField("logo", reader.result as string);
          setLogo(reader.result as string);
          setLogoFile(null);
          setLogoFileName("");
          toast.success("Logo save ho gaya ✅");
        } catch (err: unknown) {
          toast.error(err instanceof Error ? err.message : "Save failed");
        } finally {
          setLogoSaving(false);
        }
      };
      reader.onerror = () => {
        toast.error("Logo file read nahi hui");
        setLogoSaving(false);
      };
      reader.readAsDataURL(f);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Save failed");
      setLogoSaving(false);
    }
  };

  const removeLogo = async () => {
    setLogoSaving(true);
    try {
      await upsertField("logo", "");
      setLogo("");
      setLogoFile(null);
      setLogoFileName("");
      toast.success("Logo remove ho gaya");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setLogoSaving(false);
    }
  };

  // ── Website Cover upload ─────────────────────────────────────
  const handleCoverFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    if (f.type === "image/svg+xml") {
      setCoverFile(f);
      setCoverFileName(f.name);
      return;
    }
    // Preview frame 260×112 → fixed aspect (cropper me Free toggle bhi hai)
    void openCropper(f, { title: "Cover", aspect: 260 / 112, maxDim: 1600 }).then((out) => {
      if (!out) return;
      setCoverFile(out);
      setCoverFileName(out.name);
    });
  };

  const saveCover = async (file?: File) => {
    const f = file ?? coverFile;
    if (!f) return;
    setCoverSaving(true);
    try {
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          await upsertField("cover", reader.result as string);
          setCover(reader.result as string);
          setCoverFile(null);
          setCoverFileName("");
          toast.success("Cover save ho gaya ✅");
        } catch (err: unknown) {
          toast.error(err instanceof Error ? err.message : "Save failed");
        } finally {
          setCoverSaving(false);
        }
      };
      reader.onerror = () => {
        toast.error("Cover file read nahi hui");
        setCoverSaving(false);
      };
      reader.readAsDataURL(f);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Save failed");
      setCoverSaving(false);
    }
  };

  const removeCover = async () => {
    setCoverSaving(true);
    try {
      await upsertField("cover", "");
      setCover("");
      setCoverFile(null);
      setCoverFileName("");
      toast.success("Cover remove ho gaya");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed");
    } finally {
      setCoverSaving(false);
    }
  };

  // ── Existing photo edit (lightbox → crop → seedha save) ─────────────
  const editLogoPhoto = async () => {
    if (!logo) return;
    if (logo.includes(".svg") || logo.startsWith("data:image/svg")) {
      toast.error("SVG crop nahi ho sakti — nayi image upload karein");
      return;
    }
    try {
      const res = await fetch(logo);
      if (!res.ok) throw new Error("Logo load fail");
      const blob = await res.blob();
      const file = new File([blob], "logo", { type: blob.type || "image/png" });
      const cropped = await openCropper(file, { title: "Edit Logo", maxDim: 512 });
      if (cropped) await saveLogo(cropped);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Logo edit fail");
    }
  };

  const editCoverPhoto = async () => {
    if (!cover) return;
    if (cover.includes(".svg") || cover.startsWith("data:image/svg")) {
      toast.error("SVG crop nahi ho sakti — nayi image upload karein");
      return;
    }
    try {
      const res = await fetch(cover);
      if (!res.ok) throw new Error("Cover load fail");
      const blob = await res.blob();
      const file = new File([blob], "cover", { type: blob.type || "image/jpeg" });
      const cropped = await openCropper(file, {
        title: "Edit Cover",
        aspect: 260 / 112,
        maxDim: 1600,
      });
      if (cropped) await saveCover(cropped);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Cover edit fail");
    }
  };

  // ── License activation ────────────────────────────────────
  const handleActivateLicense = async (e?: React.SyntheticEvent) => {
    e?.preventDefault();
    if (!licenseKey.trim()) {
      toast.error("License key daalein!");
      return;
    }
    setLicenseBusy(true);
    try {
      const res = await fetch("/api/license/activate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key: licenseKey.trim() }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Activation failed");
      toast.success("License activate ho gaya ✅");
      setLicenseKey("");
      setLicense({
        activated: true,
        configured: true,
        plan: json.plan,
        shopName: json.shopName,
        expiresAt: json.expiresAt,
        activatedAt: new Date().toISOString(),
      });
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Activation failed");
    } finally {
      setLicenseBusy(false);
    }
  };

  if (loading) return <PageLoader icon={Settings} label="loading settings..." tone="blue" />;

  return (
    <div className="min-h-screen bg-app font-sans pb-12">
      <form onSubmit={handleSave}>
        <div className="max-w-2xl mx-auto px-4 pt-6 space-y-4">
          {/* Header */}
          <div className="bg-panel border border-app rounded-2xl px-5 py-4 flex items-center justify-between flex-wrap gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-gradient-to-br from-slate-500 to-slate-700 rounded-xl flex items-center justify-center">
                <Settings2 size={18} className="text-white" />
              </div>
              <div>
                <h1 className="text-lg font-black text-white">System Information</h1>
                <p className="text-[10px] text-muted uppercase tracking-wider">
                  Admin Panel · Settings
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span
                title={APP_VERSION_FULL}
                className="px-2 py-1 rounded-lg bg-app border border-app text-[10px] font-bold text-muted"
              >
                ver {APP_VERSION_FULL}
              </span>
            </div>
            <button
              type="submit"
              disabled={saving}
              className="flex items-center gap-2 px-5 py-2 bg-blue-600 hover:bg-blue-500 text-white rounded-xl text-sm font-black transition-all disabled:opacity-50 shadow-lg shadow-blue-900/30"
            >
              {saving ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  Saving...
                </>
              ) : (
                <>
                  <Save size={14} /> Update
                </>
              )}
            </button>
          </div>

          {/* System Name */}
          <div className={fieldsets}>
            <div className={`${fHdr} from-blue-600/20 to-transparent`}>
              <Tag size={14} className="text-blue-400" />
              <h3 className="text-xs font-black uppercase tracking-wider text-muted">
                System Identity
              </h3>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label className={labelCls}>System Name *</label>
                <div className="relative">
                  <Building2
                    size={14}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-2 pointer-events-none"
                  />
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="V-Technologies Repair Shop"
                    required
                    className={`${inputCls} pl-9`}
                  />
                </div>
              </div>
              <div>
                <label className={labelCls}>Short Name</label>
                <input
                  type="text"
                  value={shortName}
                  onChange={(e) => setShortName(e.target.value)}
                  placeholder="V-Tech"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Firm Owner Name</label>
                <div className="relative">
                  <User
                    size={14}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-2 pointer-events-none"
                  />
                  <input
                    type="text"
                    value={owner}
                    onChange={(e) => setOwner(e.target.value)}
                    placeholder="Vikram Jain"
                    className={`${inputCls} pl-9`}
                  />
                </div>
                <p className="text-[10px] text-app mt-1">
                  WhatsApp messages ke {`{firm_owner}`} placeholder mein yeh naam use hoga.
                </p>
              </div>
              <div>
                <label className={labelCls}>System Logo</label>
                <div className="bg-app rounded-xl border border-app p-4">
                  <div className="flex items-center gap-4 flex-wrap">
                    {logo ? (
                      <ZoomableImage
                        src={logo}
                        alt="Logo"
                        width={200}
                        height={64}
                        className="max-h-16 max-w-[200px] object-contain bg-white rounded-lg p-1"
                        onEdit={editLogoPhoto}
                      />
                    ) : (
                      <div className="w-24 h-16 rounded-lg bg-white/5 border border-dashed border-app-2 flex items-center justify-center">
                        <ImageIcon size={20} className="text-muted-2" />
                      </div>
                    )}
                    <div className="flex-1 min-w-[180px]">
                      <p className="text-xs font-bold text-muted mb-2">
                        Bills &amp; invoices ke header mein yeh logo dikhega.
                      </p>
                      <input
                        ref={logoRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/svg+xml"
                        onChange={handleLogoFileChange}
                        className="hidden"
                      />
                      <input
                        ref={logoCamRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        capture="environment"
                        onChange={handleLogoFileChange}
                        className="hidden"
                      />
                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() => setLogoPopup(!logoPopup)}
                          className="text-xs bg-blue-600/20 text-blue-400 border border-blue-600/30 px-3 py-1.5 rounded-lg hover:bg-blue-600/30 transition-all"
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <Upload size={12} /> Choose Logo
                          </span>
                        </button>
                        {logoPopup && (
                          <div className="relative">
                            <div className="absolute top-full left-0 mt-1 z-50 bg-panel border border-app-2 rounded-xl shadow-2xl p-1.5 min-w-[120px]">
                              <button
                                type="button"
                                onClick={() => {
                                  setLogoPopup(false);
                                  void openCamera(
                                    (f) =>
                                      handleLogoFileChange({
                                        target: { files: [f], value: "" },
                                      } as unknown as React.ChangeEvent<HTMLInputElement>),
                                    logoCamRef
                                  );
                                }}
                                className="w-full flex items-center gap-2 px-3 py-2 text-xs text-white rounded-lg hover:bg-blue-600/20 transition-colors"
                              >
                                <Camera size={12} /> Camera
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setLogoPopup(false);
                                  logoRef.current?.click();
                                }}
                                className="w-full flex items-center gap-2 px-3 py-2 text-xs text-white rounded-lg hover:bg-blue-600/20 transition-colors"
                              >
                                <ImageIcon size={12} /> Gallery
                              </button>
                            </div>
                          </div>
                        )}
                        {logoFile && (
                          <button
                            type="button"
                            onClick={() => void saveLogo()}
                            disabled={logoSaving}
                            className="text-xs bg-blue-600 text-white px-3 py-1.5 rounded-lg disabled:opacity-50"
                          >
                            {logoSaving ? "Saving..." : "Save Logo"}
                          </button>
                        )}
                        {logo && (
                          <button
                            type="button"
                            onClick={removeLogo}
                            disabled={logoSaving}
                            className="text-xs text-red-400 hover:text-red-300 px-3 py-1.5 rounded-lg border border-red-500/30 hover:bg-red-500/10 transition-all"
                          >
                            <span className="inline-flex items-center gap-1.5">
                              <Trash2 size={12} /> Remove
                            </span>
                          </button>
                        )}
                      </div>
                      {logoFileName && (
                        <p className="text-[10px] text-muted-2 mt-1.5">{logoFileName}</p>
                      )}
                    </div>
                  </div>
                </div>
              </div>
              <div>
                <label className={labelCls}>Website Cover</label>
                <div className="bg-app rounded-xl border border-app p-4">
                  <div className="flex items-center gap-4 flex-wrap">
                    {cover ? (
                      <ZoomableImage
                        src={cover}
                        alt="Cover"
                        width={260}
                        height={112}
                        className="max-h-28 max-w-[260px] object-cover rounded-lg border border-app"
                        onEdit={editCoverPhoto}
                      />
                    ) : (
                      <div className="w-36 h-24 rounded-lg bg-white/5 border border-dashed border-app-2 flex items-center justify-center">
                        <ImageIcon size={20} className="text-muted-2" />
                      </div>
                    )}
                    <div className="flex-1 min-w-[180px]">
                      <p className="text-xs font-bold text-muted mb-2">
                        Public website ke home page par yeh cover dikhega.
                      </p>
                      <input
                        ref={coverRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/svg+xml"
                        onChange={handleCoverFileChange}
                        className="hidden"
                      />
                      <input
                        ref={coverCamRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        capture="environment"
                        onChange={handleCoverFileChange}
                        className="hidden"
                      />
                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() => setCoverPopup(!coverPopup)}
                          className="text-xs bg-blue-600/20 text-blue-400 border border-blue-600/30 px-3 py-1.5 rounded-lg hover:bg-blue-600/30 transition-all"
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <Upload size={12} /> Choose Cover
                          </span>
                        </button>
                        {coverPopup && (
                          <div className="relative">
                            <div className="absolute top-full left-0 mt-1 z-50 bg-panel border border-app-2 rounded-xl shadow-2xl p-1.5 min-w-[120px]">
                              <button
                                type="button"
                                onClick={() => {
                                  setCoverPopup(false);
                                  void openCamera(
                                    (f) =>
                                      handleCoverFileChange({
                                        target: { files: [f], value: "" },
                                      } as unknown as React.ChangeEvent<HTMLInputElement>),
                                    coverCamRef
                                  );
                                }}
                                className="w-full flex items-center gap-2 px-3 py-2 text-xs text-white rounded-lg hover:bg-blue-600/20 transition-colors"
                              >
                                <Camera size={12} /> Camera
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setCoverPopup(false);
                                  coverRef.current?.click();
                                }}
                                className="w-full flex items-center gap-2 px-3 py-2 text-xs text-white rounded-lg hover:bg-blue-600/20 transition-colors"
                              >
                                <ImageIcon size={12} /> Gallery
                              </button>
                            </div>
                          </div>
                        )}
                        {coverFile && (
                          <button
                            type="button"
                            onClick={() => void saveCover()}
                            disabled={coverSaving}
                            className="text-xs bg-blue-600 text-white px-3 py-1.5 rounded-lg disabled:opacity-50"
                          >
                            {coverSaving ? "Saving..." : "Save Cover"}
                          </button>
                        )}
                        {cover && (
                          <button
                            type="button"
                            onClick={removeCover}
                            disabled={coverSaving}
                            className="text-xs text-red-400 hover:text-red-300 px-3 py-1.5 rounded-lg border border-red-500/30 hover:bg-red-500/10 transition-all"
                          >
                            <span className="inline-flex items-center gap-1.5">
                              <Trash2 size={12} /> Remove
                            </span>
                          </button>
                        )}
                      </div>
                      {coverFileName && (
                        <p className="text-[10px] text-muted-2 mt-1.5">{coverFileName}</p>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Contact Info */}
          <div className={fieldsets}>
            <div className={`${fHdr} from-emerald-600/20 to-transparent`}>
              <Phone size={14} className="text-emerald-400" />
              <h3 className="text-xs font-black uppercase tracking-wider text-muted">
                Contact Information
              </h3>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label className={labelCls}>Email</label>
                <div className="relative">
                  <Mail
                    size={14}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-2 pointer-events-none"
                  />
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="vtech.jbp@gmail.com"
                    className={`${inputCls} pl-9`}
                  />
                </div>
              </div>
              <div>
                <label className={labelCls}>Contact No.</label>
                <div className="relative">
                  <Phone
                    size={14}
                    className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-2 pointer-events-none"
                  />
                  <input
                    type="text"
                    value={contact}
                    onChange={(e) => setContact(e.target.value)}
                    placeholder="9179105875"
                    className={`${inputCls} pl-9`}
                  />
                </div>
              </div>
              <div>
                <label className={labelCls}>Office Address</label>
                <div className="relative">
                  <MapPin
                    size={14}
                    className="absolute left-3 top-3.5 text-muted-2 pointer-events-none"
                  />
                  <textarea
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="F4, Hotel Plaza, Marhatal, Jabalpur - 482002"
                    rows={3}
                    className={`${inputCls} pl-9 resize-none`}
                  />
                </div>
              </div>
            </div>
          </div>

          {/* GST Info */}
          <div className={fieldsets}>
            <div className={`${fHdr} from-amber-600/20 to-transparent`}>
              <ShieldCheck size={14} className="text-amber-400" />
              <h3 className="text-xs font-black uppercase tracking-wider text-muted">
                GST Information
              </h3>
            </div>
            <div className="p-5">
              <div>
                <label className={labelCls}>GSTIN</label>
                <input
                  type="text"
                  value={gstin}
                  onChange={(e) => setGstin(e.target.value.toUpperCase())}
                  placeholder="22AAAAA0000A1Z5"
                  maxLength={15}
                  className={`${inputCls} font-mono tracking-widest`}
                />
                <p className="text-[10px] text-app mt-1">GST Invoice par yeh number dikhega.</p>
              </div>
            </div>
          </div>

          {/* UPI Payment */}
          <div className={fieldsets}>
            <div className={`${fHdr} from-purple-600/20 to-transparent`}>
              <svg
                className="w-3.5 h-3.5 text-purple-400"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M12 2v20M17 5H9.5a3.5 3.5 0 000 7h5a3.5 3.5 0 010 7H6" />
              </svg>
              <h3 className="text-xs font-black uppercase tracking-wider text-muted">
                UPI Payment
              </h3>
            </div>
            <div className="p-5">
              <div>
                <label className={labelCls}>UPI ID</label>
                <input
                  type="text"
                  value={upiId}
                  onChange={(e) => setUpiId(e.target.value)}
                  placeholder="9179105875@ybl"
                  className={`${inputCls} font-mono`}
                />
                <p className="text-[10px] text-app mt-1">
                  Invoice/Receipt par scan-to-pay QR code mein yeh UPI ID dikhegi.
                </p>
              </div>
            </div>
          </div>

          {/* Business Hours */}
          <div className={fieldsets}>
            <div className={`${fHdr} from-teal-600/20 to-transparent`}>
              <Clock size={14} className="text-teal-400" />
              <h3 className="text-xs font-black uppercase tracking-wider text-muted">
                Business Hours
              </h3>
            </div>
            <div className="p-5 grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className={labelCls}>Working Days</label>
                <input
                  type="text"
                  value={bizHours.days}
                  onChange={(e) => setBizHours((b) => ({ ...b, days: e.target.value }))}
                  placeholder="Mon-Sat"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Open Time</label>
                <input
                  type="time"
                  value={bizHours.open}
                  onChange={(e) => setBizHours((b) => ({ ...b, open: e.target.value }))}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Close Time</label>
                <input
                  type="time"
                  value={bizHours.close}
                  onChange={(e) => setBizHours((b) => ({ ...b, close: e.target.value }))}
                  className={inputCls}
                />
              </div>
            </div>
          </div>

          {/* Activity Log Retention */}
          <div className={fieldsets}>
            <div className={`${fHdr} from-slate-600/20 to-transparent`}>
              <History size={14} className="text-muted" />
              <h3 className="text-xs font-black uppercase tracking-wider text-muted">
                Activity Log Retention
              </h3>
            </div>
            <div className="p-5">
              <label className={labelCls}>Retention (Days)</label>
              <input
                type="number"
                min="1"
                value={logRetention}
                onChange={(e) => setLogRetention(e.target.value)}
                className={inputCls}
              />
              <p className="text-[10px] text-app mt-1">
                Clean old logs action sirf isse zyada din purane logs delete karega. Default: 90
                days.
              </p>
            </div>
          </div>

          {/* Auto Logoff / Session */}
          <div className={fieldsets}>
            <div className={`${fHdr} from-amber-600/20 to-transparent`}>
              <Timer size={14} className="text-amber-400" />
              <h3 className="text-xs font-black uppercase tracking-wider text-muted">
                Auto Logoff / Session
              </h3>
            </div>
            <div className="p-5 space-y-4">
              <div>
                <label className={labelCls}>Auto Logoff After (Inactivity)</label>
                <div className="flex flex-wrap gap-2">
                  {[5, 10, 15, 20, 30, 45, 60, 90, 120].map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => {
                        setSessionNever(false);
                        setSessionMinutes(String(m));
                      }}
                      className={`px-3 py-1.5 rounded-full text-[11px] font-bold border transition-all ${
                        !sessionNever && sessionMinutes === String(m)
                          ? "bg-amber-500/15 text-amber-300 border-amber-500/50"
                          : "bg-app text-muted border-app hover:text-white"
                      }`}
                    >
                      {m} min
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setSessionNever(true)}
                    className={`px-3 py-1.5 rounded-full text-[11px] font-bold border transition-all ${
                      sessionNever
                        ? "bg-red-500/15 text-red-300 border-red-500/50"
                        : "bg-app text-muted border-app hover:text-white"
                    }`}
                  >
                    Never
                  </button>
                </div>
                <p className="text-[10px] text-app mt-2">
                  Itne minute tak koi activity na hone par user ko auto-logout kar dega.
                  &quot;Never&quot; = hamesha active rahega (sirf manual logout). Default: 30 min.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Warning Before Logout (Minutes)</label>
                  <input
                    type="number"
                    min="1"
                    max="10"
                    value={warnMinutes}
                    onChange={(e) => setWarnMinutes(e.target.value)}
                    className={inputCls}
                  />
                  <p className="text-[10px] text-app mt-1">
                    Logout se itne minute pehle warning modal dikhana hai. Default: 2 min.
                  </p>
                </div>
                <div>
                  <label className={labelCls}>Current Setting</label>
                  <div className="px-3 py-2.5 bg-app border border-app rounded-xl text-sm font-bold text-app-2">
                    {sessionNever
                      ? "Never (off)"
                      : `Login ke baad ${sessionMinutes} min idle → logout`}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={handleSaveSession}
                disabled={sessionSaving}
                className="inline-flex items-center gap-2 text-xs bg-amber-600/20 text-amber-300 border border-amber-600/30 px-4 py-2 rounded-xl hover:bg-amber-600/30 transition-all disabled:opacity-50"
              >
                {sessionSaving ? (
                  <Loader2 size={14} className="animate-spin" />
                ) : (
                  <Save size={14} />
                )}
                Save Session Settings
              </button>
            </div>
          </div>

          {/* Attendance Geofencing */}
          <div className={fieldsets}>
            <div className={`${fHdr} from-blue-600/20 to-transparent`}>
              <MapPin size={14} className="text-blue-400" />
              <h3 className="text-xs font-black uppercase tracking-wider text-muted">
                Attendance Geofencing
              </h3>
            </div>
            <div className="p-5 space-y-4">
              <label className="flex items-center gap-2.5 text-xs font-bold text-muted cursor-pointer">
                <input
                  type="checkbox"
                  checked={gfEnabled}
                  onChange={(e) => setGfEnabled(e.target.checked)}
                  className="accent-blue-500 w-4 h-4"
                />
                Self check-in / check-out ke liye GPS location verify karein
              </label>
              <p className="text-[10px] text-app">
                Enable hone par staff office radius ke bahar se attendance mark nahi kar payenge.
                Check-in/out ki coordinates record par audit ke liye save hoti hain. (Admin ka
                manual time-editing geofence se exempt rehta hai.)
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className={labelCls}>Office Latitude</label>
                  <input
                    type="text"
                    value={gfLat}
                    onChange={(e) => setGfLat(e.target.value)}
                    placeholder="23.1545"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Office Longitude</label>
                  <input
                    type="text"
                    value={gfLng}
                    onChange={(e) => setGfLng(e.target.value)}
                    placeholder="79.9426"
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Radius (meters)</label>
                  <input
                    type="number"
                    min="50"
                    value={gfRadius}
                    onChange={(e) => setGfRadius(e.target.value)}
                    className={inputCls}
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={useMyLocation}
                disabled={gfLocating}
                className="text-xs bg-blue-600/20 text-blue-400 border border-blue-600/30 px-3 py-1.5 rounded-lg hover:bg-blue-600/30 transition-all inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {gfLocating ? "Locating..." : "Use My Current Location"}
              </button>
              {/* Outside-Work Permits (staff geofence view-only) — alag page */}
              <Link
                href="/settings/geofence-permits"
                className="text-xs bg-emerald-600/20 text-emerald-400 border border-emerald-600/30 px-3 py-1.5 rounded-lg hover:bg-emerald-600/30 transition-all inline-flex items-center gap-1.5"
              >
                <Timer size={13} /> Outside-Work Permits manage karo
              </Link>
              <Link
                href="/settings/website"
                className="text-xs bg-cyan-600/20 text-cyan-400 border border-cyan-600/30 px-3 py-1.5 rounded-lg hover:bg-cyan-600/30 transition-all inline-flex items-center gap-1.5"
              >
                <Globe size={13} /> Website content edit karo
              </Link>
            </div>
          </div>

          {/* Digital Signature */}
          <div className={fieldsets}>
            <div className={`${fHdr} from-violet-600/20 to-transparent`}>
              <Pen size={14} className="text-violet-400" />
              <h3 className="text-xs font-black uppercase tracking-wider text-muted">
                Digital Signature
              </h3>
            </div>
            <div className="p-5 space-y-4">
              {/* Current signature preview */}
              {signature && (
                <div className="flex items-center gap-4 p-4 bg-app rounded-xl border border-app">
                  <ZoomableImage
                    src={signature}
                    alt="Signature"
                    width={200}
                    height={64}
                    className="max-h-16 object-contain"
                  />
                  <button
                    type="button"
                    onClick={removeSignature}
                    disabled={sigSaving}
                    className="ml-auto text-red-400 hover:text-red-300 text-xs flex items-center gap-1"
                  >
                    <Trash2 size={14} /> Remove
                  </button>
                </div>
              )}

              {/* Upload */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="bg-app rounded-xl border border-app p-4 text-center">
                  <Upload size={24} className="mx-auto text-muted mb-2" />
                  <p className="text-xs font-bold text-muted mb-2">Upload Image</p>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleSigFileChange}
                    className="hidden"
                  />
                  <input
                    ref={fileCamRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    capture="environment"
                    onChange={handleSigFileChange}
                    className="hidden"
                  />
                  <div className="flex items-center gap-2 justify-center">
                    <button
                      type="button"
                      onClick={() => setSigPopup(!sigPopup)}
                      className="text-xs text-blue-400 hover:underline"
                    >
                      Choose File
                    </button>
                    {sigPopup && (
                      <div className="relative">
                        <div className="absolute top-full left-1/2 -translate-x-1/2 mt-1 z-50 bg-panel border border-app-2 rounded-xl shadow-2xl p-1.5 min-w-[120px]">
                          <button
                            type="button"
                            onClick={() => {
                              setSigPopup(false);
                              void openCamera(
                                (f) =>
                                  handleSigFileChange({
                                    target: { files: [f], value: "" },
                                  } as unknown as React.ChangeEvent<HTMLInputElement>),
                                fileCamRef
                              );
                            }}
                            className="w-full flex items-center gap-2 px-3 py-2 text-xs text-white rounded-lg hover:bg-blue-600/20 transition-colors"
                          >
                            <Camera size={12} /> Camera
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSigPopup(false);
                              fileRef.current?.click();
                            }}
                            className="w-full flex items-center gap-2 px-3 py-2 text-xs text-white rounded-lg hover:bg-blue-600/20 transition-colors"
                          >
                            <ImageIcon size={12} /> Gallery
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                  {sigFileName && <p className="text-[10px] text-muted-2 mt-1">{sigFileName}</p>}
                  {sigFile && (
                    <button
                      type="button"
                      onClick={uploadSignature}
                      disabled={sigSaving}
                      className="mt-2 text-xs bg-blue-600 text-white px-3 py-1 rounded-lg"
                    >
                      {sigSaving ? "Uploading..." : "Upload"}
                    </button>
                  )}
                </div>
                <div className="bg-app rounded-xl border border-app p-4 text-center">
                  <Pen size={24} className="mx-auto text-muted mb-2" />
                  <p className="text-xs font-bold text-muted mb-2">Draw Signature</p>
                  <button
                    type="button"
                    onClick={() => {
                      setShowCanvas(!showCanvas);
                      setTimeout(initCanvas, 100);
                    }}
                    className="text-xs text-violet-400 hover:underline"
                  >
                    {showCanvas ? "Close" : "Draw Now"}
                  </button>
                </div>
              </div>

              {/* Canvas */}
              {showCanvas && (
                <div className="bg-app rounded-xl border border-app p-4">
                  <p className="text-[10px] text-muted-2 mb-2 text-center">
                    Mouse ya finger se draw karein
                  </p>
                  <div className="flex justify-center">
                    <canvas
                      ref={canvasRef}
                      width={450}
                      height={150}
                      className="border-2 border-app rounded-lg bg-white cursor-crosshair touch-none"
                      onMouseDown={startDraw}
                      onMouseMove={draw}
                      onMouseUp={endDraw}
                      onMouseLeave={endDraw}
                      onTouchStart={startDraw}
                      onTouchMove={draw}
                      onTouchEnd={endDraw}
                    />
                  </div>
                  <div className="flex justify-center gap-3 mt-3">
                    <button
                      type="button"
                      onClick={clearCanvas}
                      className="text-xs bg-slate-700 text-app-2 px-3 py-1.5 rounded-lg"
                    >
                      Clear
                    </button>
                    <button
                      type="button"
                      onClick={saveCanvasSig}
                      disabled={sigSaving}
                      className="text-xs bg-violet-600 text-white px-3 py-1.5 rounded-lg"
                    >
                      {sigSaving ? "Saving..." : "Save Signature"}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* AI Settings */}
          <div className={fieldsets}>
            <div className={`${fHdr} from-fuchsia-600/20 to-transparent`}>
              <svg
                className="w-3.5 h-3.5 text-fuchsia-400"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M12 2a10 10 0 0110 10c0 5-4 8-10 10C6 20 2 17 2 12A10 10 0 0112 2z" />
                <circle cx="8" cy="12" r="1.5" />
                <circle cx="16" cy="12" r="1.5" />
                <path d="M10 16c.5.5 1.5 1 3 1s2.5-.5 3-1" />
              </svg>
              <h3 className="text-xs font-black uppercase tracking-wider text-muted">
                AI Settings
              </h3>
            </div>
            <div className="p-5 space-y-4">
              <div className="bg-blue-500/5 border border-blue-500/20 rounded-xl p-3 text-xs text-muted">
                <p>
                  Har provider ki API key alag save hoti hai, switch karne par purani key delete
                  nahi hoti. Jo provider <strong>Active</strong> hai wahi AI assistant use karta
                  hai.
                </p>
                <p className="mt-1">
                  🔹 Groq (recommended — free, no billing):{" "}
                  <a href="https://console.groq.com/keys" target="_blank" className="text-blue-400">
                    console.groq.com/keys
                  </a>
                </p>
                <p>
                  🔹 Gemini API key:{" "}
                  <a
                    href="https://aistudio.google.com/apikey"
                    target="_blank"
                    className="text-blue-400"
                  >
                    aistudio.google.com/apikey
                  </a>
                </p>
              </div>

              {!aiReady && (
                <div className="bg-amber-500/10 border border-amber-500/25 rounded-xl p-3 text-xs text-amber-300">
                  Multi-provider table abhi DB me nahi hai — nayi migration apply karein. Tab tak
                  purani single-key setting fallback par chal rahi hai.
                </div>
              )}

              {aiProviders.length === 0 && (
                <p className="text-xs text-muted">
                  AI providers load nahi ho paye — page refresh karein.
                </p>
              )}

              {aiProviders.map((provider) => {
                const draft = aiDraftFor(provider);
                const models = AI_PROVIDER_CATALOG[provider.provider]?.models ?? [draft.model];
                const busy = aiBusy === provider.provider;
                const testing = aiBusy === `test:${provider.provider}`;

                return (
                  <div
                    key={provider.provider}
                    className={`rounded-xl border p-4 space-y-3 ${
                      provider.isActive
                        ? "border-emerald-500/40 bg-emerald-500/5"
                        : "border-app bg-app"
                    }`}
                  >
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-white">{provider.label}</span>
                      {provider.isActive && (
                        <span className="text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                          Active
                        </span>
                      )}
                      <span
                        className={`text-[10px] ${provider.hasKey ? "text-emerald-400" : "text-amber-400"}`}
                      >
                        {provider.hasKey
                          ? `Key set ${provider.keyHint ?? ""} (${provider.keySource})`
                          : "Key nahi hai"}
                      </span>
                      {!provider.isActive && (
                        <button
                          type="button"
                          onClick={() => saveAiProviderSettings(provider.provider, true)}
                          disabled={busy}
                          className="ml-auto text-[10px] px-2 py-1 rounded-lg border border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/10 disabled:opacity-50"
                        >
                          {busy ? "..." : "Isse use karo"}
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className={labelCls}>Model</label>
                        <select
                          value={draft.model}
                          onChange={(e) =>
                            patchAiDraft(provider.provider, { model: e.target.value })
                          }
                          className={inputCls}
                        >
                          {models.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className={labelCls}>API Key</label>
                        <div className="relative">
                          <input
                            type={draft.showKey ? "text" : "password"}
                            value={draft.apiKey}
                            onChange={(e) =>
                              patchAiDraft(provider.provider, { apiKey: e.target.value })
                            }
                            className={`${inputCls} pr-9`}
                            placeholder={
                              provider.hasKey
                                ? "Key set hai — naya daalne ke liye type karein"
                                : "Enter API key"
                            }
                            autoComplete="off"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              patchAiDraft(provider.provider, { showKey: !draft.showKey })
                            }
                            className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-app-2"
                          >
                            {draft.showKey ? <EyeOff size={16} /> : <Eye size={16} />}
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => saveAiProviderSettings(provider.provider)}
                        disabled={busy}
                        className="text-xs bg-blue-600 text-white px-3 py-1.5 rounded-lg disabled:opacity-50"
                      >
                        {busy ? "Saving..." : "Save"}
                      </button>
                      <button
                        type="button"
                        onClick={() => testAiProvider(provider.provider)}
                        disabled={testing || busy}
                        className="text-xs bg-fuchsia-600/20 text-fuchsia-400 border border-fuchsia-600/30 px-3 py-1.5 rounded-lg hover:bg-fuchsia-600/30 disabled:opacity-50"
                      >
                        {testing ? "Testing..." : "Test API"}
                      </button>
                      {provider.hasKey && provider.keySource !== "env" && (
                        <button
                          type="button"
                          onClick={() => clearAiProviderKey(provider.provider)}
                          disabled={busy}
                          className="text-xs text-red-400 border border-red-500/30 px-3 py-1.5 rounded-lg hover:bg-red-500/10 disabled:opacity-50"
                        >
                          Key hatao
                        </button>
                      )}
                      {aiTestResult[provider.provider] && (
                        <span className="text-xs text-muted">
                          {aiTestResult[provider.provider]}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Push Notifications */}
          <div className={fieldsets}>
            <div className={`${fHdr} from-blue-600/20 to-transparent`}>
              <Bell size={14} className="text-blue-400" />
              <h3 className="text-xs font-black uppercase tracking-wider text-muted">
                Push Notifications
              </h3>
            </div>
            <NotificationSettings />
          </div>

          {/* License Activation */}
          <div className={fieldsets}>
            <div className={`${fHdr} from-emerald-600/20 to-transparent`}>
              <KeyRound size={14} className="text-emerald-400" />
              <h3 className="text-xs font-black uppercase tracking-wider text-muted">
                License Activation
              </h3>
            </div>
            <div className="p-5 space-y-4">
              <div
                className={`rounded-xl border p-4 flex items-start gap-3 ${
                  license?.activated
                    ? "border-emerald-500/25 bg-emerald-500/5"
                    : "border-amber-500/25 bg-amber-500/5"
                }`}
              >
                {license?.activated ? (
                  <CheckCircle size={18} className="text-emerald-400 mt-0.5 shrink-0" />
                ) : (
                  <AlertCircle size={18} className="text-amber-400 mt-0.5 shrink-0" />
                )}
                <div>
                  <p className="text-xs font-black text-app-2">
                    {license?.activated
                      ? "Active ✅"
                      : license === null
                        ? "Checking..."
                        : "Trial / Not activated"}
                  </p>
                  {license?.activated ? (
                    <p className="text-[11px] text-muted mt-1">
                      Plan:{" "}
                      <span className="text-emerald-400 font-bold uppercase">{license.plan}</span>
                      {license.shopName && <> · {license.shopName}</>}
                      {license.keyMasked && (
                        <span className="font-mono"> · {license.keyMasked}</span>
                      )}
                      {license.expiresAt && (
                        <> · Expires: {new Date(license.expiresAt).toLocaleDateString()}</>
                      )}
                    </p>
                  ) : (
                    <p className="text-[11px] text-muted mt-1">
                      License key daalein aur Activate dabaein. Key seller se milegi.
                    </p>
                  )}
                </div>
              </div>

              {!license?.activated && (
                <div className="space-y-3">
                  <div>
                    <label className={labelCls}>License Key</label>
                    <input
                      type="text"
                      value={licenseKey}
                      onChange={(e) => setLicenseKey(e.target.value.toUpperCase())}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleActivateLicense();
                        }
                      }}
                      placeholder="VTC-XXXX-XXXX-XXXX-XXXX"
                      className={`${inputCls} font-mono tracking-widest uppercase`}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleActivateLicense}
                    disabled={licenseBusy || license?.configured === false}
                    className="text-xs bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 rounded-lg disabled:opacity-50 inline-flex items-center gap-1.5 transition-all"
                  >
                    {licenseBusy ? (
                      <>
                        <Loader2 size={12} className="animate-spin" /> Activating...
                      </>
                    ) : (
                      <>
                        <KeyRound size={12} /> Activate License
                      </>
                    )}
                  </button>
                  {license && !license.configured && (
                    <p className="text-[10px] text-amber-400">
                      License service setup nahi hai — LICENSE_SERVICE_URL /
                      LICENSE_SERVICE_ANON_KEY env add karein.
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Preview card */}
          <div className="bg-app border border-blue-500/20 rounded-2xl p-5">
            <p className="text-[10px] font-black uppercase tracking-wider text-muted-2 mb-3">
              Preview — Bills & Reports mein aise dikhega
            </p>
            <div className="space-y-1">
              {logo && (
                <ZoomableImage
                  src={logo}
                  alt="Logo"
                  width={160}
                  height={48}
                  className="max-h-12 max-w-[160px] object-contain bg-white rounded-lg p-0.5"
                />
              )}
              <p className="text-white font-black text-base">{name || "System Name"}</p>
              {shortName && <p className="text-blue-400 text-xs font-bold">{shortName}</p>}
              <p className="text-muted text-xs">{address || "Address"}</p>
              <p className="text-muted text-xs">
                {contact && <span>📞 {contact}</span>}
                {contact && email && <span className="mx-2">|</span>}
                {email && <span>✉ {email}</span>}
              </p>
              {gstin && <p className="text-amber-400 text-xs font-mono">GSTIN: {gstin}</p>}
            </div>
          </div>

          {/* Bottom save */}
          <button
            type="submit"
            disabled={saving}
            className="w-full py-3 bg-blue-600 hover:bg-blue-500 text-white rounded-2xl font-black text-sm disabled:opacity-50 flex items-center justify-center gap-2 transition-all shadow-lg shadow-blue-900/30"
          >
            {saving ? (
              <>
                <Loader2 size={16} className="animate-spin" />
                Saving...
              </>
            ) : (
              <>
                <Save size={16} /> Update Settings
              </>
            )}
          </button>
        </div>
      </form>
      {cropperEl}
    </div>
  );
}
