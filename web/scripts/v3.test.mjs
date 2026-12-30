// node --test scripts/v3.test.mjs   (Node 24 loads the .ts modules directly)
// MOPSY V3 (TOKEN/MOPSY pairs): the pure parts the app signs or shows. Fork behaviour is covered by e2e/v3.spec.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeAbiParameters, getAddress } from "viem";

// The app reads these at build time; here they are set before the module loads. Above WOKB, so MOPSY is currency1.
const HOOK2 = "0x0000000000000000000000000000000000002ccc";
process.env.NEXT_PUBLIC_MOPSY = "0xf000000000000000000000000000000000000001";
process.env.NEXT_PUBLIC_HOOK = HOOK2;
const { MOPSY, MOPSY_OKB_POOL, WOKB } = await import("../src/lib/chain.ts");
const { MOPSY_MCAP_PRESETS, routeCostBps, totalCostBps } = await import("../src/lib/economics.ts");
const { buyPath, fdvAtTick, nativeBuyRoute, nativeSellRoute, poolIdOf, poolKey, sellPath, startTickFor } = await import("../src/lib/mopsy.ts");
const { buy, init } = await import("../src/lib/bonding.ts");

const E18 = 10n ** 18n;
const TOKEN = getAddress("0x00000000000000000000000000000000000000aa"); // below MOPSY: token is currency0
const HOOK3 = getAddress("0x0000000000000000000000000000000000002ccc");

test("the MOPSY/WOKB pool key is in address order and hashes to the pool id cast computes", () => {
  assert.equal(MOPSY_OKB_POOL.currency0, WOKB);
  assert.equal(MOPSY_OKB_POOL.currency1, MOPSY);
  assert.equal(poolIdOf(MOPSY_OKB_POOL), "0xdcb73392ab75a937d111931950d799505ebcd0cb077a65f28a9971bd68352d17");
});

test("MOPSY presets sign a tick in MOPSY: each opens within one tick spacing (2%) of its market cap", () => {
  for (const m of MOPSY_MCAP_PRESETS) {
    const tick = startTickFor(m, 1e9, 18);
    assert.ok(tick !== undefined && tick % 200 === 0);
    const open = fdvAtTick(tick, 1e9, 18);
    assert.ok(Math.abs(open / m - 1) < 0.0101, `${m} opens at ${open}`);
  }
});

test("bonding in MOPSY: 10M start, graduation at 50/3 of it, about 32.8M MOPSY raised before fees", () => {
  const supply = 1_000_000_000n * E18;
  const c = init(supply, 10_000_000n * E18);
  const { out, used } = buy(c, c.q0, c.t0, 10n ** 40n);
  assert.equal(c.t0 - out, c.tGrad, "a huge buy stops exactly at graduation");
  const q = c.q0 + used;
  const gradMcap = (Number(q) / Number(c.tGrad)) * Number(supply);
  assert.ok(Math.abs(gradMcap / 1e18 / ((10_000_000 * 50) / 3) - 1) < 1e-6, `graduates at ${gradMcap / 1e18}`);
  assert.ok(Math.abs(Number(used) / 1e18 - 32_792_371) < 1, `raises ${Number(used) / 1e18}`);
});

test("OKB route fees stack: both pools' tiers plus 1% LP each (≈4% buy at 1%/1%, ≈5% sell at 2%/1%)", () => {
  assert.ok(Math.abs(routeCostBps(100, 100) - 394.0399) < 1e-9);
  assert.ok(Math.abs(routeCostBps(200, 100) - (10_000 - ((10_000 - totalCostBps(200)) * (10_000 - totalCostBps(100))) / 10_000)) < 1e-9);
  assert.ok(routeCostBps(200, 100) > 490 && routeCostBps(200, 100) < 492);
  assert.equal(routeCostBps(0, 0), 10_000 - 9_900 * 0.99);
});

const pathType = [
  {
    type: "tuple",
    components: [
      { name: "currency", type: "address" },
      { name: "path", type: "tuple[]", components: [{ name: "c", type: "address" }, { name: "fee", type: "uint24" }, { name: "ts", type: "int24" }, { name: "hooks", type: "address" }, { name: "data", type: "bytes" }] },
      { name: "minHop", type: "uint256[]" },
      { name: "amountIn", type: "uint128" },
      { name: "minOut", type: "uint128" },
    ],
  },
];
const v4 = (input) => decodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], input);

test("OKB buy route: wraps exactly amountIn, WOKB → MOPSY → TOKEN, settles exactly amountIn, takes at least minOut", () => {
  const launchKey = poolKey({ token: TOKEN, quote: MOPSY }, HOOK3);
  const path = buyPath(MOPSY_OKB_POOL, MOPSY, launchKey, TOKEN);
  const r = nativeBuyRoute(WOKB, path, 5n * E18, 123n);
  assert.equal(r.commands, "0x0b10"); // WRAP_ETH, V4_SWAP
  assert.deepEqual(decodeAbiParameters([{ type: "address" }, { type: "uint256" }], r.inputs[0]), ["0x0000000000000000000000000000000000000002", 5n * E18]);
  const [actions, params] = v4(r.inputs[1]);
  assert.equal(actions, "0x070b0f"); // SWAP_EXACT_IN, SETTLE, TAKE_ALL
  const [p] = decodeAbiParameters(pathType, params[0]);
  assert.equal(p.currency, WOKB);
  assert.deepEqual(p.path.map((h) => [h.c, h.fee, h.ts, h.hooks]), [
    [MOPSY, 10_000, 200, getAddress(MOPSY_OKB_POOL.hooks)],
    [TOKEN, 10_000, 200, HOOK3],
  ]);
  assert.equal(p.amountIn, 5n * E18);
  assert.equal(p.minOut, 123n);
  assert.deepEqual(decodeAbiParameters([{ type: "address" }, { type: "uint256" }, { type: "bool" }], params[1]), [WOKB, 5n * E18, false]);
  assert.deepEqual(decodeAbiParameters([{ type: "address" }, { type: "uint256" }], params[2]), [TOKEN, 123n]);
});

test("OKB sell route: exact-out, pays exactly okbOut and nothing else the router holds", () => {
  const launchKey = poolKey({ token: TOKEN, quote: MOPSY }, HOOK3);
  const path = sellPath(MOPSY_OKB_POOL, MOPSY, launchKey, WOKB);
  const r = nativeSellRoute(TOKEN, path, 99n, 7n * E18);
  assert.equal(r.commands, "0x100c05"); // V4_SWAP, UNWRAP_WETH, TRANSFER: no whole-balance payout to the seller
  const [actions, params] = v4(r.inputs[0]);
  assert.equal(actions, "0x090c0e"); // SWAP_EXACT_OUT, SETTLE_ALL, TAKE
  const [p] = decodeAbiParameters(pathType, params[0]);
  assert.equal(p.currency, WOKB, "exact-out names the output currency");
  assert.deepEqual(p.path.map((h) => h.c), [TOKEN, MOPSY], "each hop names its input, read from the output end");
  assert.equal(p.path[0].hooks, HOOK3, "TOKEN enters through the launch pool");
  assert.equal(p.path[1].hooks, MOPSY_OKB_POOL.hooks, "MOPSY enters through the MOPSY/WOKB pool");
  assert.equal(p.amountIn, 99n, "amountOut: exactly okbOut");
  assert.equal(p.minOut, 7n * E18, "amountInMaximum: the tokens entered");
  assert.deepEqual(decodeAbiParameters([{ type: "address" }, { type: "uint256" }], params[1]), [TOKEN, 7n * E18]);
  const THIS = "0x0000000000000000000000000000000000000002";
  assert.deepEqual(decodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint256" }], params[2]), [WOKB, THIS, 99n], "WOKB out to the router");
  assert.deepEqual(decodeAbiParameters([{ type: "address" }, { type: "uint256" }], r.inputs[1]), [THIS, 99n], "unwrapped into the router, not to the seller");
  assert.deepEqual(
    decodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "uint256" }], r.inputs[2]),
    ["0x0000000000000000000000000000000000000000", "0x0000000000000000000000000000000000000001", 99n],
    "exactly okbOut native OKB to the seller",
  );
});
