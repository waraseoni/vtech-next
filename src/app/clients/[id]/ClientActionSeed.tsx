"use client";

import { createContext, useContext, type ReactNode } from "react";
import type {
  ClientBalanceSeed,
  ClientEditSeed,
  ClientEmiSeed,
  ClientPaymentSeed,
} from "../clientActionQueries";
import type { ClientDetail } from "../clientDetailQueries";

type SeedDataMap = {
  pay: ClientPaymentSeed;
  balance: ClientBalanceSeed;
  emi: ClientEmiSeed;
  edit: ClientEditSeed;
};

type ClientActionSeed = {
  [K in keyof SeedDataMap]: { kind: K; data: SeedDataMap[K] };
}[keyof SeedDataMap];

const ClientActionSeedContext = createContext<ClientActionSeed | null>(null);

export function ClientActionSeedProvider({
  seed,
  children,
}: {
  seed: ClientActionSeed | null;
  children: ReactNode;
}) {
  return (
    <ClientActionSeedContext.Provider value={seed}>{children}</ClientActionSeedContext.Provider>
  );
}

export function useClientActionSeed<K extends keyof SeedDataMap>(
  kind: K
): SeedDataMap[K] | undefined {
  const seed = useContext(ClientActionSeedContext);
  if (!seed || seed.kind !== kind) return undefined;
  return (seed as { kind: K; data: SeedDataMap[K] }).data;
}

// ── Client detail seed (STEP C) ────────────────────────────────────────────
// Server seed provider `[id]/view/ClientDetailSeedProvider.tsx` yahan plain
// data props ke sath aata hai. Context client-side hai — server-only imports
// is file me kabhi nahi (Turbopack build guard).
const ClientDetailSeedContext = createContext<ClientDetail | null>(null);

export function ClientDetailSeedClientProvider({
  seed,
  children,
}: {
  seed: ClientDetail | null;
  children: ReactNode;
}) {
  return (
    <ClientDetailSeedContext.Provider value={seed}>
      {children}
    </ClientDetailSeedContext.Provider>
  );
}

export function useClientDetailSeed(): ClientDetail | null {
  return useContext(ClientDetailSeedContext);
}
