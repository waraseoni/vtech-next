import AttendanceClient from "./client";
import { SeedStream } from "@/components/SeedStream";
import { fetchStaffSeedData, requireStaffSeedAuth } from "@/lib/server-seed";
import { fetchAttendanceSeed } from "./attendanceSeed";

export const metadata = {
  title: "Attendance Hub — V-TECH",
};

export const dynamic = "force-dynamic";

export default async function AttendancePage() {
  // Profile (role + mechanic_id) server par seed hota hai — header/tabs ka
  // first paint turant; tab data (daily/monthly) apna fetch client me karta hai.
  // NAV PERF: auth gate bahar, seed promise Suspense ke andar.
  const seedPromise = fetchStaffSeedData("Attendance", (supabase) => fetchAttendanceSeed(supabase));

  await requireStaffSeedAuth();

  return (
    <SeedStream
      promise={seedPromise}
      fallback={<div className="p-8 text-center">Loading...</div>}
    >
      {(initial) => <AttendanceClient initial={initial} />}
    </SeedStream>
  );
}
