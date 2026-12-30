import { defineChain, fallback, getAddress, http, isAddress, zeroAddress, type Address } from "viem";
import { createConfig } from "wagmi";
import { injected } from "wagmi/connectors";
import { rpcHttp } from "./transport.ts";

// X Layer mainnet (web3.okx.com/xlayer/docs). Chain id verified with eth_chainId; Uniswap v4 is listed on mainnet only.
export const PUBLIC_RPC = "https://rpc.xlayer.tech";
// Keyless fallbacks, in order (measured limits: docs/RPC.md). Both are thin: production needs a dedicated endpoint first.
// Keep in sync with next.config.ts (CSP connect-src).
export const PUBLIC_RPCS = [PUBLIC_RPC, "https://xlayer.drpc.org"];
const configured = (process.env.NEXT_PUBLIC_RPC_URL || PUBLIC_RPC)
  .split(",")
  .map((u) => u.trim())
  .filter(Boolean);
// Failover order: the configured endpoints, then the keyless public RPCs as a last resort. Only for https (mainnet)
// configurations: a local fork must never silently fall back to mainnet state.
export const RPCS = configured.every((u) => u.startsWith("https://")) ? [...new Set([...configured, ...PUBLIC_RPCS])] : configured;
const rpcs = RPCS;

export const chain = defineChain({
  id: 196,
  name: "X Layer",
  nativeCurrency: { name: "OKB", symbol: "OKB", decimals: 18 },
  rpcUrls: { default: { http: rpcs } },
  blockExplorers: { default: { name: "X Layer explorer", url: "https://www.oklink.com/xlayer" } },
  contracts: { multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" } },
});

// Each endpoint: 10 s timeout (only the last one waits out rate limits: the others hand over at once), one retry with backoff, and only for failures viem deems safe to repeat (network
// errors, timeouts, 429/5xx on reads). Then the next endpoint. Transactions never go through here: the wallet
// sends them, so nothing here can submit one twice.
const transports = {
  [chain.id]: fallback(
    rpcs.map((u, i) => (i === rpcs.length - 1 ? rpcHttp : http)(u, { timeout: 10_000, retryCount: 1, retryDelay: 400 })),
    { retryCount: 1 },
  ),
} as Record<typeof chain.id, ReturnType<typeof fallback>>;

// X Layer makes a block every second: poll for receipts and block updates every second, not wagmi's default 4 s.
const POLLING_MS = 1_000;
// viem packs only 1 KB of calldata per multicall by default, so a list of a thousand launches becomes 100+ RPC
// requests. 16 KB keeps each eth_call to a few million gas while cutting requests ~16x.
const BATCH = { multicall: { batchSize: 16_384 } } as const;

/** Browser wallets only: window.ethereum plus every wallet that announces itself (EIP-6963). No accounts, no third-party SDK. */
export const wagmiConfig = createConfig({ chains: [chain], connectors: [injected()], transports, ssr: true, pollingInterval: POLLING_MS, batch: BATCH });

declare module "wagmi" {
  interface Register {
    config: typeof wagmiConfig;
  }
}

// Uniswap v4 on X Layer (Uniswap's deployment list; each checked on chain: poolManager() matches).
export const V4 = {
  poolManager: "0x360E68faCcca8cA495c1B759Fd9EEe466db9FB32",
  positionManager: "0xcF1EAFC6928dC385A342E7C6491d371d2871458b",
  universalRouter: "0x1cd182C94fcF42277B80DBB9060F88024809E61E", // UR 2.1.2, fork-tested; the oldest listed router takes another swap layout
  quoter: "0x8928074CA1b241D8Ec02815881c1Af11E8bC5219",
  stateView: "0x76Fd297e2D437cd7f76d50F01AfE6160f86e9990",
  permit2: "0x000000000022D473030F116dDEE9F6B43aC78BA3",
} as const satisfies Record<string, Address>;

export const WOKB: Address = "0xe538905cf8410324e03A5A23C1c177a474D59b2b";

/** The market a new launch pairs with. V1 offers OKB only; Uniswap v4 pools hold it as WOKB (wrapped 1:1). */
export const OKB_MARKET = { quote: WOKB, symbol: "OKB", name: "X Layer gas coin", decimals: 18 } as const;

/** Quote assets the app asks the factory about (isQuoteAsset() is the source of truth). V1: WOKB only. */
export const QUOTE_CANDIDATES: Address[] = [WOKB];

const factoryEnv = process.env.NEXT_PUBLIC_FACTORY?.trim() ?? "";
/** Undefined until MOPSY is deployed and NEXT_PUBLIC_FACTORY is set. Pages say so instead of showing anything made up. */
export const FACTORY: Address | undefined = isAddress(factoryEnv) ? getAddress(factoryEnv) : undefined;

const env = (v: string | undefined): Address | undefined => (isAddress(v?.trim() ?? "") ? getAddress(v!.trim()) : undefined);
const mopsyEnv = env(process.env.NEXT_PUBLIC_MOPSY);
const hookEnv = env(process.env.NEXT_PUBLIC_HOOK); // the V2 hook, part of the MOPSY/WOKB pool's key
/** MOPSY V3, launches paired with MOPSY (TOKEN/MOPSY pools). Undefined until its factory, the MOPSY token and the V2 hook
 *  are all set: every V3 surface is then hidden or says MOPSY pairs are not live yet, never anything made up. */
export const FACTORY_V3: Address | undefined = mopsyEnv && hookEnv ? env(process.env.NEXT_PUBLIC_FACTORY_V3) : undefined;

/** Which factory a launch came from: "v2" pairs with OKB (WOKB), "v3" with MOPSY. Launch ids are per factory. */
export type Market = "v2" | "v3";
export const FACTORIES: Record<Market, Address | undefined> = { v2: FACTORY, v3: FACTORY_V3 };
/** The quote a market's prices and fees are shown in. */
export const PAIR: Record<Market, string> = { v2: "OKB", v3: "MOPSY" };

/** The official MOPSY token on X Layer (a V2 launch, 18 decimals): the quote of every V3 launch. The zero address until it is
 *  launched; only read where FACTORY_V3 is set. */
export const MOPSY: Address = mopsyEnv ?? zeroAddress;
export const MOPSY_MARKET = { quote: MOPSY, symbol: "MOPSY", name: "MOPSY", decimals: 18 } as const;
export const MOPSY_IS_0 = MOPSY.toLowerCase() < WOKB.toLowerCase();
/** The MOPSY/WOKB pool (V2 hook): the only bridge between OKB and every V3 pool. */
export const MOPSY_OKB_POOL = {
  currency0: MOPSY_IS_0 ? MOPSY : WOKB,
  currency1: MOPSY_IS_0 ? WOKB : MOPSY,
  fee: 10_000,
  tickSpacing: 200,
  hooks: hookEnv ?? zeroAddress,
} as const satisfies { currency0: Address; currency1: Address; fee: number; tickSpacing: number; hooks: Address };

/** No MOPSY contract on X Layer is older than this block: where a search through the Locker's history starts. */
export const START_BLOCK = BigInt(process.env.NEXT_PUBLIC_START_BLOCK?.trim() || 0);

const lockerEnv = process.env.NEXT_PUBLIC_LOCKER?.trim() ?? "";
/** The standalone TokenLocker. Undefined until it is deployed and NEXT_PUBLIC_LOCKER is set: the Locker page and
 *  lock lists then say it isn't live, instead of showing anything made up. */
export const TOKEN_LOCKER: Address | undefined = isAddress(lockerEnv) ? getAddress(lockerEnv) : undefined;

export const explorer = (kind: "address" | "tx" | "token", v: string) => `${chain.blockExplorers.default.url}/${kind}/${v}`;
