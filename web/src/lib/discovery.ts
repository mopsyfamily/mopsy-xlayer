import type { Address } from "viem";

/** Launches kept out of public discovery (Explore, its search and count, the landing's latest launches), matched by exact
 * chain id and token address: QA launches, for example. None on X Layer. Their token pages, holdings, trading and claims
 * still work, and every other launch, including all future ones, is listed as usual. */
const HIDDEN_FROM_DISCOVERY: Readonly<Record<number, readonly Address[]>> = {};

export function hiddenFromDiscovery(chainId: number): readonly Address[] {
  return HIDDEN_FROM_DISCOVERY[chainId] ?? [];
}

export function isHiddenFromDiscovery(chainId: number, token: Address): boolean {
  const t = token.toLowerCase();
  return hiddenFromDiscovery(chainId).some((a) => a.toLowerCase() === t);
}

/** MOPSY's own token (NEXT_PUBLIC_MOPSY), tagged "Official" wherever launches are listed. Matched by exact chain id and
 * token address, so a copycat with the same name or symbol never gets the tag. */
export function isOfficial(chainId: number, token: Address): boolean {
  const official = process.env.NEXT_PUBLIC_MOPSY?.trim().toLowerCase();
  return chainId === 196 && !!official && token.toLowerCase() === official;
}
