import { Banknote } from "lucide-react";
import PageLoader from "@/components/PageLoader";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { ServerSeedProvider } from "@/app/components/ServerSeed";
import { startOfMonthIST, todayIST } from "@/lib/dateUtils";
import type { SupabaseClient } from "@supabase/supabase-js";

export const dynamic = "force-dynamic";

type MechanicRow = {
  id: number;
  firstname: string;
  middlename: string | null;
  lastname: string;
  daily_salary?: number;
  contact?: string | null;
};
type AdvanceSeedRow = {
  id: number;
  mechanic_id: number;
  name: string;
  amount: number;
  date_paid: string;
  reason: string | null;
};
type AdvanceSeed = {
  from: string;
  to: string;
  mechanics: MechanicRow[];
  rows: AdvanceSeedRow[];
};

async function fetchAdvanceSeed(supabase: SupabaseClient): Promise<AdvanceSeed> {
  const from = startOfMonthIST();
  const to = todayIST();

  const [{ data: mechData }, { data }] = await Promise.all([
    supabase
      .from("mechanic_list")
      .select("id, firstname, middlename, lastname, daily_salary, contact")
      .eq("status", 1)
      .eq("delete_flag", 0),
    supabase
      .from("advance_payments")
      .select("id, mechanic_id, amount, date_paid, reason")
      .gte("date_paid", from)
      .lte("date_paid", to)
      .order("date_paid", { ascending: false }),
  ]);

  const mechanics = (mechData || []) as MechanicRow[];
  const rows = (data || []).map((r) => {
    const mech = mechanics.find((m) => m.id === r.mechanic_id);
    return {
      ...r,
      name: mech
        ? [mech.firstname, mech.middlename, mech.lastname].filter(Boolean).join(" ")
        : "Unknown",
    } as AdvanceSeedRow;
  });

  return { from, to, mechanics, rows };
}

// NAV PERF (audit, 29 Nov 2026): auth gate bahar, seed Suspense ke andar.
export default async function AdvanceLayout({ children }: { children: React.ReactNode }) {
  const seedPromise = fetchStaffSeedData("Advance ledger", fetchAdvanceSeed);
  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<PageLoader icon={Banknote} label="Loading advance ledger..." tone="emerald" />}
    >
      {(seed) => (
        <ServerSeedProvider seedKey="advance" data={seed}>
          {children}
        </ServerSeedProvider>
      )}
    </SeedStream>
  );
}
