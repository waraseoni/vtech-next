import { NextRequest, NextResponse } from "next/server";
import { requireStaffWithRole } from "@/lib/api-auth";
import { fetchClientAllocationData } from "@/lib/server-payment-allocations";
import { isSettledBill } from "@/lib/payment-allocation";

/** Staff UI ke liye bill + received/remaining options (read-only). */
export async function GET(req: NextRequest) {
  const session = await requireStaffWithRole();
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const raw = req.nextUrl.searchParams.get("clientId");
  const clientId = Number(raw);
  if (!Number.isInteger(clientId) || clientId <= 0) {
    return NextResponse.json({ error: "Valid clientId chahiye" }, { status: 400 });
  }

  const includeSettled = req.nextUrl.searchParams.get("includeSettled") === "1";

  try {
    const { bills } = await fetchClientAllocationData(clientId);
    const filtered = includeSettled ? bills : bills.filter((b) => !isSettledBill(b));
    return NextResponse.json({ bills: filtered, settledCount: bills.length - filtered.length });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Bills load fail" },
      { status: 500 }
    );
  }
}
