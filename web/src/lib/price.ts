import { useQuery } from "@tanstack/react-query";

/**
 * OKB in USD, for the USD valuation presets. Two independent sources must agree before a USD figure is used:
 * OKX's OKB-USDT spot market (the deepest, read as dollars) and CoinGecko's aggregate. If either is missing,
 * or they are more than MAX_DIVERGENCE apart, the presets are switched off and the creator enters the FDV in OKB.
 * Both are fetched by our own /api/okb-usd route (CoinGecko refuses browser requests, and one cached server read
 * spares its rate limit); the browser checks the two raw prices again here.
 * The contracts never see this price: the creator's wallet signs a start tick, shown in OKB, before sending.
 */
export const OKX_PRICE = "https://www.okx.com/api/v5/market/ticker?instId=OKB-USDT";
export const COINGECKO_PRICE = "https://api.coingecko.com/api/v3/simple/price?ids=okb&vs_currencies=usd";
export const MAX_DIVERGENCE = 0.02;

export type OkbUsd =
  | { ok: true; usd: number; sources: { okx: number; coingecko: number }; at: number }
  | { ok: false; reason: string; sources: { okx?: number; coingecko?: number } };

/** Pure check, unit-tested: both prices present, positive and within MAX_DIVERGENCE of each other. */
export function validateOkbUsd(okx: number | undefined, coingecko: number | undefined, at = Date.now()): OkbUsd {
  const sources = { okx, coingecko };
  const good = (n: number | undefined): n is number => typeof n === "number" && Number.isFinite(n) && n > 0;
  if (!good(okx)) return { ok: false, reason: "OKX's OKB price is unavailable.", sources };
  if (!good(coingecko)) return { ok: false, reason: "CoinGecko's OKB price is unavailable.", sources };
  const diff = Math.abs(okx - coingecko) / Math.min(okx, coingecko);
  if (diff > MAX_DIVERGENCE) {
    return { ok: false, reason: `OKB prices disagree by ${(diff * 100).toFixed(1)}% between sources.`, sources };
  }
  // OKX is the price used; CoinGecko only confirms it.
  return { ok: true, usd: okx, sources: { okx, coingecko }, at };
}

/** Server side (api/okb-usd): both raw prices. */
export async function fetchOkbSources(): Promise<{ okx?: number; coingecko?: number }> {
  const ox = fetch(OKX_PRICE, { cache: "no-store", signal: AbortSignal.timeout(5_000) })
    .then(async (r) => (r.ok ? Number(((await r.json()) as { data?: { last?: string }[] }).data?.[0]?.last) : undefined))
    .catch(() => undefined);
  const cg = fetch(COINGECKO_PRICE, { cache: "no-store", signal: AbortSignal.timeout(5_000) })
    .then(async (r) => (r.ok ? ((await r.json()) as { okb?: { usd?: number } }).okb?.usd : undefined))
    .catch(() => undefined);
  const [okx, coingecko] = await Promise.all([ox, cg]);
  return { okx, coingecko };
}

export function useOkbUsd() {
  return useQuery({
    queryKey: ["okb-usd"],
    staleTime: 30_000,
    refetchInterval: 60_000,
    retry: 1,
    queryFn: async (): Promise<OkbUsd> => {
      const r = await fetch("/api/okb-usd").catch(() => undefined);
      const j = r?.ok ? ((await r.json()) as { okx?: number; coingecko?: number }) : {};
      return validateOkbUsd(j.okx, j.coingecko);
    },
  });
}
