import type { ReactNode } from "react";
import type { ClientDetail } from "../../clientDetailQueries";
import { ClientDetailSeedClientProvider } from "../ClientActionSeed";
import { isPaymentAllocationUiEnabled } from "@/lib/payment-allocation-flag";
import { fetchClientAllocationData } from "@/lib/server-payment-allocations";
import { requireAdminOrDeveloper } from "@/lib/api-auth";

/**
 * STEP C server seed boundary.
 *
 * `clientDetailQueries.ts` client-shared hai (NavbarSearch bhi usse import
 * karta hai), isliye server-only `api-auth` / `server-payment-allocations`
 * wahan kabhi nahi aate. Ye Server Component layout se plain `ClientDetail`
 * seed leta hai, allocation bills/breakdown + server role flag add karta hai,
 * aur client context provider ko plain props deta hai.
 */
async function enrichWithAllocations(seed: ClientDetail): Promise<ClientDetail> {
  if (!isPaymentAllocationUiEnabled()) return seed;
  const clientId = Number(seed.client?.id);
  if (!Number.isFinite(clientId) || clientId <= 0) return seed;

  try {
    const [data, admin] = await Promise.all([
      fetchClientAllocationData(clientId),
      requireAdminOrDeveloper(),
    ]);
    const reads = data.payments;
    return {
      ...seed,
      // Loan payments ko allocation breakdown kabhi attach nahi karte.
      payments: seed.payments.map((p) => {
        const read = reads[p.id];
        if (!read || p.loan_id != null) return p;
        return { ...p, allocations: read.allocations, allocationUnallocated: read.unallocated };
      }),
      allocationBills: data.bills,
      // Browser role par depend nahi — server session se derived.
      canEditAllocations: !!admin,
    };
  } catch {
    // Allocation read fail ho to purana client-detail shape hi chalao.
    return seed;
  }
}

export default async function ClientDetailSeedProvider({
  seed,
  children,
}: {
  seed: ClientDetail | null;
  children: ReactNode;
}) {
  const enriched = seed ? await enrichWithAllocations(seed) : null;
  return (
    <ClientDetailSeedClientProvider seed={enriched}>{children}</ClientDetailSeedClientProvider>
  );
}
