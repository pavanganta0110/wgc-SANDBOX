import { loadDonorPricing, loadPublicGivingPageData, type PublicGivingPageData } from "@/lib/givingLinks/loadPublicGivingPageData";

/**
 * Short-lived cache for the hosted giving page, so a link shared with a large
 * crowd does not repeat every lookup for every view.
 *
 * - Display only. The donate route reads the link, organization, approval,
 *   fund, amount rules and fee rates itself; it must never use this.
 * - Prices are re-read on every view, so a donor never sees an old fee.
 * - Everything else (page text, colors, status, payment methods) can be up to
 *   TTL_MS old.
 * - Only successful loads are kept. Per server instance, in memory.
 */
const TTL_MS = 30_000;
const MAX_ENTRIES = 500;

const entries = new Map<string, { expiresAt: number; load: Promise<PublicGivingPageData> }>();

export async function loadPublicGivingPageDataCached(slug: string): Promise<PublicGivingPageData> {
  const hit = entries.get(slug);
  if (hit && hit.expiresAt > Date.now()) {
    const data = await hit.load;
    return data.ok ? { ...data, pricing: await loadDonorPricing(data.church.id) } : data;
  }

  // Stored before it resolves, so simultaneous first views share one load.
  const load = loadPublicGivingPageData(slug);
  const entry = { expiresAt: Date.now() + TTL_MS, load };
  if (entries.size >= MAX_ENTRIES) entries.delete(entries.keys().next().value!);
  entries.set(slug, entry);
  const forget = () => {
    if (entries.get(slug) === entry) entries.delete(slug);
  };
  try {
    const data = await load;
    if (!data.ok) forget();
    return data;
  } catch (err) {
    forget();
    throw err;
  }
}

export function clearPublicGivingPageCache() {
  entries.clear();
}
