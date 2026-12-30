import type { Log } from "viem";

/** Blocks per eth_getLogs request. Dedicated RPCs answer 10,000; a read that fails goes on with half, so it settles under
 *  the endpoint's own limit (100 on X Layer's public RPCs, docs/RPC.md) and stops at MIN_RANGE. */
const RANGE = 10_000n;
const MIN_RANGE = 64n;
/** On an endpoint that narrow, a longer history (about a day) is refused instead of read for minutes. */
const NARROW = 1_000n;
const NARROW_MAX = 90_000n;
const LOG_PARALLEL = 8;
/** Blocks this close to the head are read again next time, in case they were reorganized. */
const SETTLED = 64n;
const scanned = new Map<string, { from: bigint; to: bigint; logs: Log[] }>();

/** getLogs over any span, in windows of up to RANGE blocks. Settled logs are kept under `key`, so a refresh reads only the
 *  new blocks: X Layer makes 86,400 a day. */
export async function logsIn<T extends Log>(key: string, get: (from: bigint, to: bigint) => Promise<T[]>, from: bigint, to: bigint): Promise<T[]> {
  const hit = scanned.get(key);
  const known = hit && hit.from === from ? hit : { from, to: from - 1n, logs: [] };
  const parts: { at: bigint; logs: T[] }[] = [];
  let next = known.to + 1n;
  let range = RANGE;
  const worker = async () => {
    while (next <= to) {
      const start = next;
      const end = start + range - 1n < to ? start + range - 1n : to;
      next = end + 1n;
      for (let a = start; a <= end; ) {
        if (range < NARROW && to - known.to > NARROW_MAX) throw new Error("This history is too long for the X Layer RPC in use.");
        const b = a + range - 1n < end ? a + range - 1n : end;
        try {
          parts.push({ at: a, logs: await get(a, b) });
          a = b + 1n;
        } catch (e) {
          // Any error may be a range refusal: a fallback transport reports only its last endpoint's.
          const size = b - a + 1n;
          if (size < MIN_RANGE) throw e;
          if (range > size / 2n) range = size / 2n;
        }
      }
    }
  };
  await Promise.all(Array.from({ length: LOG_PARALLEL }, worker));
  parts.sort((x, y) => (x.at < y.at ? -1 : 1));
  const logs = [...(known.logs as T[]), ...parts.flatMap((p) => p.logs)];
  const settled = to - SETTLED;
  if (settled > known.to) scanned.set(key, { from, to: settled, logs: logs.filter((l) => l.blockNumber! <= settled) });
  return logs;
}
