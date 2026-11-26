import type { WardInventoryPayload } from '../types/parking';

const wardInventoryCache = new Map<string, WardInventoryPayload>();
const wardInFlightRequests = new Map<string, Promise<WardInventoryPayload>>();

export function getCachedWardInventory(wardName: string): WardInventoryPayload | null {
  if (!wardName) return null;
  return wardInventoryCache.get(wardName.trim().toLowerCase()) || null;
}

export async function fetchWardInventoryCached(wardName: string): Promise<WardInventoryPayload> {
  const key = wardName.trim().toLowerCase();
  const cached = wardInventoryCache.get(key);
  if (cached) return cached;

  const existing = wardInFlightRequests.get(key);
  if (existing) return existing;

  const promise = (async () => {
    const res = await fetch(`/api/ward/${encodeURIComponent(wardName)}/inventory`);
    if (!res.ok) {
      throw new Error(`Could not compile Ward inventory (${res.status}).`);
    }
    const data = (await res.json()) as WardInventoryPayload;
    wardInventoryCache.set(key, data);
    return data;
  })();

  wardInFlightRequests.set(key, promise);
  try {
    return await promise;
  } finally {
    wardInFlightRequests.delete(key);
  }
}
