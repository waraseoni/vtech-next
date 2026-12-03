import { redirect } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getServerSupabase, requireStaffWithRole } from "@/lib/api-auth";
import { logger } from "@/lib/logger";

/** Auth gate only (server-side redirect — Suspense boundary ke bahar call karein). */
export async function requireStaffSeedAuth(): Promise<void> {
  const session = await requireStaffWithRole();
  if (!session) redirect("/login");
}

/**
 * Staff route seed data loader: cookie/RLS server client, failure par `null` —
 * page apna purana client fetch chalata hai. Service-role yahan kabhi nahi
 * (page reads RLS ke through).
 *
 * NAV PERF (audit, 29 Nov 2026): page/layout me seed ko `await` karne se RSC
 * headers DB ke baad flush hote the. Ab promise `SeedStream` ke andar resolve
 * hoti hai → skeleton turant stream hota hai.
 *
 * Start order: seed promise pehle banao, phir `await requireStaffSeedAuth()`
 * — auth (profiles RTT) aur seed queries parallel chalte hain.
 */
export async function fetchStaffSeedData<T>(
  label: string,
  loader: (supabase: SupabaseClient) => Promise<T>
): Promise<T | null> {
  try {
    const supabase = await getServerSupabase();
    return await loader(supabase);
  } catch (e) {
    logger.warn(`${label} seed fetch failed — client fetch karega:`, e);
    return null;
  }
}
