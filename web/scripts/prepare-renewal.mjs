// Prepares one bonding reference renewal (owner Safe -> factory.setRefStartMcap). Read-only: it fetches the OKB/USD
// price from two sources, reads the chain, computes the value and simulates the call from the Safe. It never signs or
// sends: paste the printed `to` and `data` into Safe{Wallet}'s Transaction Builder (app.safe.global, X Layer).
//   node scripts/prepare-renewal.mjs      RPC_URL overrides the public X Layer RPC, MOPSY_RECORD the deployment record.
import { readFileSync } from "node:fs";
import { createPublicClient, encodeFunctionData, formatEther, http, keccak256 } from "viem";
import { fairLaunchFactoryAbi as abi } from "../src/lib/abi.ts";
import { START_MCAP_USD, startMcapQuote } from "../src/lib/bonding.ts"; // the website's own $ -> WOKB wei conversion
import { fetchOkbSources, validateOkbUsd } from "../src/lib/price.ts";

const fail = (msg) => {
  throw new Error("REFUSED: " + msg);
};
const record = JSON.parse(readFileSync(process.env.MOPSY_RECORD ?? new URL("../../deployments/196.json", import.meta.url), "utf8"));
const { factory, owner, factoryCodehash } = record;
const client = createPublicClient({ transport: http(process.env.RPC_URL ?? "https://rpc.xlayer.tech") });
const read = (functionName) => client.readContract({ address: factory, abi, functionName });

if ((await client.getChainId()) !== 196) fail("not X Layer (196)");
if (keccak256((await client.getCode({ address: factory })) ?? "0x") !== factoryCodehash) fail("the factory's code differs from the deployment record");
if ((await read("owner")) !== owner) fail("the factory owner is not the recorded owner Safe");
const [old, updatedAt, block] = await Promise.all([read("refStartMcap"), read("refUpdatedAt"), client.getBlock()]);

const { okx, coingecko } = await fetchOkbSources();
const v = validateOkbUsd(okx, coingecko);
if (!v.ok) fail(v.reason);
const value = startMcapQuote(v.usd, START_MCAP_USD);
if (!value) fail("no value for this price");
const data = encodeFunctionData({ abi, functionName: "setRefStartMcap", args: [value] });
// The factory enforces its own bounds, 24 h cooldown and 2x step: simulate the call as the Safe.
await client.call({ account: owner, to: factory, data }).catch((e) => fail(`setRefStartMcap would revert: ${e.shortMessage ?? e.message}`));

console.log(`Renewal prepared at block ${block.number} (nothing signed or sent)
  price     OKX $${okx}, CoinGecko $${coingecko}
  value     $${START_MCAP_USD} = ${formatEther(value)} OKB (${value} wei); now ${formatEther(old)}, set ${updatedAt ? new Date(Number(updatedAt) * 1000).toISOString() : "never"}
  Safe      ${owner}
  to        ${factory}
  value     0
  data      ${data}`);
