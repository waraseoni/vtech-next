import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Resolves a historical line-item name snapshot-first:
 * stored snapshot name -> live master name -> fallback.
 */
export function resolveSnapshotName(
  snapshotName: string | null | undefined,
  liveName: string | null | undefined,
  fallback = "Unknown"
): string {
  const snap = snapshotName?.trim();
  if (snap) return snap;
  const live = liveName?.trim();
  if (live) return live;
  return fallback;
}

/**
 * Fetches live `product_list.name` only for `product_id`s whose line items lack
 * a non-empty `product_name` snapshot. Avoids an extra query when all rows
 * already carry snapshots.
 */
export async function fetchMissingProductNameMap(
  supabase: SupabaseClient,
  items: ReadonlyArray<{ product_id: number; product_name?: string | null }>
): Promise<Map<number, string>> {
  const missingIds = [
    ...new Set(
      items
        .filter((i) => !i.product_name?.trim() && Number.isFinite(i.product_id) && i.product_id > 0)
        .map((i) => i.product_id)
    ),
  ];

  const pMap = new Map<number, string>();
  if (!missingIds.length) return pMap;

  const { data: prods } = await supabase
    .from("product_list")
    .select("id, name")
    .in("id", missingIds);

  (prods || []).forEach((p: { id: number | string; name: string | null }) => {
    if (p.name) pMap.set(Number(p.id), String(p.name));
  });
  return pMap;
}
