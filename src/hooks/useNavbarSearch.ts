// ─── Sprint 4 #16: navbar search hook ───────────────────────────────────────
// RootClient/NavbarSearch se nikala hua search logic. Behavior 1:1 same hai —
// debounce, Ctrl+K, outside-click, 7-table parallel search समेत.
import { useState, useEffect, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { logger } from "@/lib/logger";
import { locPath } from "@/lib/locations";
import { getQueryClient } from "@/lib/queryClient";
import { jobViewOptions } from "@/lib/queries/job-view";
import { directSaleOptions } from "@/lib/queries/direct-sale";
import { clientDetailOptions } from "@/lib/queries/client-detail";

export type SearchResult = {
  id: number | string;
  title: string;
  subtitle: string;
  tag: string;
  tagColor: string;
  href: string;
  icon: "client" | "job" | "product" | "mechanic" | "sale" | "location" | "spot";
};

// RSC payload prefetch akela kaafi nahi — detail pages client components hain,
// unki Supabase queries React Query cache me jaati hain. Hover par data bhi
// warm kar do: click par 4-stage waterfall cache-se chalega, aur in-flight
// query dedupe hoti hai (hover + click = ek hi network call).
function prefetchDetailData(href: string) {
  const job = /^\/jobs\/(\d+)\/view$/.exec(href);
  if (job) {
    void getQueryClient()
      .prefetchQuery(jobViewOptions(Number(job[1])))
      .catch(() => {});
    return;
  }
  const sale = /^\/direct-sales\/(\d+)\/view$/.exec(href);
  if (sale) {
    void getQueryClient()
      .prefetchQuery(directSaleOptions(Number(sale[1])))
      .catch(() => {});
    return;
  }
  const client = /^\/clients\/(\d+)\/view$/.exec(href);
  if (client) {
    void getQueryClient()
      .prefetchQuery(clientDetailOptions(Number(client[1])))
      .catch(() => {});
  }
}

export function useNavbarSearch() {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Close dropdown on outside click
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);

  // Ctrl+K to open search
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "k") {
        e.preventDefault();
        const input = document.querySelector("[data-search-input]") as HTMLInputElement;
        if (input) input.focus();
        setOpen(true);
      }
      if (e.key === "Escape") {
        setOpen(false);
        setQuery("");
      }
    };
    document.addEventListener("keydown", h);
    return () => document.removeEventListener("keydown", h);
  }, []);

  const runSearch = useCallback(async (q: string) => {
    if (!q.trim()) {
      setResults([]);
      setOpen(false);
      return;
    }
    setLoading(true);
    setOpen(true);
    const like = `%${q}%`;
    const num = parseInt(q);

    try {
      const [clientRes, jobRes, prodRes, mechRes, saleRes, locRes, spotRes, brandRes] =
        await Promise.all([
          // Clients — name, contact, address
          supabase
            .from("client_list")
            .select("id, firstname, middlename, lastname, contact, address")
            .eq("delete_flag", 0)
            .or(
              `firstname.ilike.${like},middlename.ilike.${like},lastname.ilike.${like},contact.ilike.${like},address.ilike.${like}`
            )
            .limit(25),

          // Jobs — Item (item + item_name), Model, Identifier (serial_no), fault, ...
          // K8/B1: brand_job_no bhi job_id ki tarah seedha searchable hai.
          // Brand alag FK hai — neeche brands query se IDs resolve karke extra
          // job rows add kiye jaate hain (custom-label rows bhi match hon).
          supabase
            .from("transaction_list")
            .select(
              "id, job_id, brand_job_no, item, item_name, model, serial_no, fault, status, date_created"
            )
            .eq("del_status", 0)
            .or(
              `item.ilike.${like},item_name.ilike.${like},model.ilike.${like},serial_no.ilike.${like},fault.ilike.${like},job_id.ilike.${like},brand_job_no.ilike.${like},code.ilike.${like},uniq_id.ilike.${like}${!isNaN(num) ? `,job_id.eq.${q}` : ""}`
            )
            .limit(25),

          // Products
          supabase
            .from("product_list")
            .select("id, name, price")
            .eq("delete_flag", 0)
            .ilike("name", like)
            .limit(25),

          // Mechanics
          supabase
            .from("mechanic_list")
            .select("id, firstname, lastname, designation, contact")
            .eq("status", 1)
            .or(`firstname.ilike.${like},lastname.ilike.${like},contact.ilike.${like}`)
            .limit(25),

          // Direct Sales — sale_code, remarks
          supabase
            .from("direct_sales")
            .select("id, sale_code, total_amount, remarks, date_created")
            .or(`sale_code.ilike.${like},remarks.ilike.${like}`)
            .limit(25),

          // Inventory Locations — zone, rack, bin, box, label, code
          supabase
            .from("locations")
            .select("id, zone, rack, bin, box, label, code, kind")
            .eq("kind", "inventory")
            .eq("status", 1)
            .eq("delete_flag", 0)
            .or(
              `zone.ilike.${like},rack.ilike.${like},bin.ilike.${like},box.ilike.${like},label.ilike.${like},code.ilike.${like}`
            )
            .limit(25),

          // Job Spots — rack (spot name)
          supabase
            .from("locations")
            .select("id, rack, kind")
            .eq("kind", "job")
            .eq("status", 1)
            .eq("delete_flag", 0)
            .ilike("rack", like)
            .limit(25),

          // Brands — brand naam/code se jobs dhoondhne ke liye IDs (field-aware search)
          supabase
            .from("brands")
            .select("id, name, code")
            .or(`name.ilike.${like},code.ilike.${like}`)
            .limit(25),
        ]);

      // Brand FK match → un brand_id wale jobs bhi results me (dedupe + cap 25).
      // Pehli job query already item/model/serial par match karti hai; ye sirf
      // un rows ko add karta hai jinka custom label me brand naam na ho.
      let jobRows = jobRes.data || [];
      const brandIds = (brandRes.data || []).map((b: { id: number }) => b.id);
      if (brandIds.length) {
        const { data: brandJobs } = await supabase
          .from("transaction_list")
          .select(
            "id, job_id, brand_job_no, item, item_name, model, serial_no, fault, status, date_created"
          )
          .eq("del_status", 0)
          .in("brand_id", brandIds)
          .limit(25);
        const seen = new Set(jobRows.map((r) => r.id));
        jobRows = [...jobRows, ...(brandJobs || []).filter((r) => !seen.has(r.id))].slice(0, 25);
      }

      const STATUS_LABELS: Record<number, string> = {
        0: "Pending",
        1: "In Progress",
        2: "Done",
        3: "Paid",
        4: "Cancelled",
        5: "Delivered",
      };
      const STATUS_COLORS: Record<number, string> = {
        0: "bg-muted/20 text-muted",
        1: "bg-blue-500/20 text-blue-400",
        2: "bg-teal-500/20 text-teal-400",
        3: "bg-emerald-500/20 text-emerald-400",
        4: "bg-red-500/20 text-red-400",
        5: "bg-purple-500/20 text-purple-400",
      };

      const out: SearchResult[] = [];

      (clientRes.data || []).forEach((r) => {
        const name = [r.firstname, r.middlename, r.lastname].filter(Boolean).join(" ");
        out.push({
          id: r.id,
          title: name,
          subtitle: r.contact || r.address || "—",
          tag: "Client",
          tagColor: "bg-blue-500/20 text-blue-400",
          href: `/clients/${r.id}/view`,
          icon: "client",
        });
      });

      jobRows.forEach((r) => {
        // `item` derived label hai (Item · Brand · Model · Identifier). Subtitle
        // me sirf additional hint — duplicate na ho isliye model/serial hi.
        const deviceHint = [r.model, r.serial_no && `S/N ${r.serial_no}`]
          .filter(Boolean)
          .join(" · ");
        out.push({
          id: r.id,
          title: r.brand_job_no
            ? `Job ${r.brand_job_no} · #${r.job_id} — ${r.item}`
            : `Job #${r.job_id} — ${r.item}`,
          subtitle: [r.fault, deviceHint].filter(Boolean).join(" · ") || "—",
          tag: STATUS_LABELS[r.status] || "Job",
          tagColor: STATUS_COLORS[r.status] || "bg-muted/20 text-muted",
          href: `/jobs/${r.id}/view`,
          icon: "job",
        });
      });

      (prodRes.data || []).forEach((r) => {
        out.push({
          id: r.id,
          title: r.name,
          subtitle: `Rs.${r.price?.toFixed(2) || "0.00"}`,
          tag: "Product",
          tagColor: "bg-amber-500/20 text-amber-400",
          href: `/inventory/${r.id}`,
          icon: "product",
        });
      });

      (mechRes.data || []).forEach((r) => {
        const name = [r.firstname, r.lastname].filter(Boolean).join(" ");
        out.push({
          id: r.id,
          title: name,
          subtitle: `${r.designation || ""} ${r.contact ? "· " + r.contact : ""}`.trim(),
          tag: "Mechanic",
          tagColor: "bg-purple-500/20 text-purple-400",
          href: `/mechanics`,
          icon: "mechanic",
        });
      });

      (saleRes.data || []).forEach((r) => {
        out.push({
          id: r.id,
          title: `Sale ${r.sale_code}`,
          subtitle: r.remarks || `Rs.${r.total_amount?.toFixed(2)}`,
          tag: "Direct Sale",
          tagColor: "bg-pink-500/20 text-pink-400",
          href: `/direct-sales/${r.id}/view`,
          icon: "sale",
        });
      });

      (locRes.data || []).forEach((r) => {
        const path = locPath({ zone: r.zone, rack: r.rack, bin: r.bin, box: r.box });
        out.push({
          id: `loc-${r.id}`,
          title: path,
          subtitle: [r.code, r.label].filter(Boolean).join(" · ") || "—",
          tag: "Location",
          tagColor: "bg-green-500/20 text-green-400",
          href: `/inventory/locate?loc=${encodeURIComponent(path)}`,
          icon: "location",
        });
      });

      (spotRes.data || []).forEach((r) => {
        out.push({
          id: `spot-${r.id}`,
          title: r.rack,
          subtitle: "Job Spot",
          tag: "Spot",
          tagColor: "bg-orange-500/20 text-orange-400",
          href: `/jobs?spot=${r.id}`,
          icon: "spot",
        });
      });

      setResults(out);
    } catch (e) {
      logger.error("Search error:", e);
    } finally {
      setLoading(false);
    }
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setQuery(val);
    if (timerRef.current) clearTimeout(timerRef.current);
    if (!val.trim()) {
      setResults([]);
      setOpen(false);
      return;
    }
    timerRef.current = setTimeout(() => runSearch(val), 300);
  };

  const handleSelect = (href: string) => {
    setQuery("");
    setResults([]);
    setOpen(false);
    // Mobile par result select karte hi keyboard band ho jaye (RootClient mount rehta hai).
    if (typeof document !== "undefined" && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    router.push(href);
  };

  const clearSearch = () => {
    setQuery("");
    setResults([]);
    setOpen(false);
  };

  // Result hover/focus par route prefetch. Search results `<button>` hain (Link
  // nahi) — isliye App Router ka built-in link-prefetch apply nahi hota tha:
  // click par chunk download + RSC render shuru hota, aur thandi Supabase par
  // 3-5 sequential query waves = "result page khula hi nahi". Hover par ek
  // prefetch (sirf hovered result ka — 175 results ka mass prefetch nahi)
  // navigation ko warm kar deta hai. Client-component pages ka DATA alag se
  // prefetchDetailData() me jaata hai — click par woh cache-hit ho jata hai.
  const prefetch = useCallback(
    (href: string) => {
      router.prefetch(href);
      prefetchDetailData(href);
    },
    [router]
  );

  return {
    query,
    results,
    loading,
    open,
    setOpen,
    wrapRef,
    handleChange,
    handleSelect,
    clearSearch,
    prefetch,
  };
}
