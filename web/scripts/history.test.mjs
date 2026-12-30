// node --test scripts/history.test.mjs : the windows logsIn reads, against a mock that refuses ranges like X Layer's RPCs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createPublicClient } from "viem";
import { logsIn } from "../src/lib/logs.ts";
import { rpcHttp } from "../src/lib/transport.ts";

const events = [5n, 9_999n, 10_000n, 25_000n, 25_001n, 61_999n].map((blockNumber) => ({ blockNumber }));
function mock(max) {
  const calls = [];
  const get = async (from, to) => {
    calls.push([from, to]);
    if (to - from >= max) throw new Error("block range greater than 100 max");
    return events.filter((e) => e.blockNumber >= from && e.blockNumber <= to);
  };
  return { get, calls };
}
const blocks = (l) => l.map((e) => e.blockNumber);

test("reads every block once, in order, in windows of at most 10,000", async () => {
  const { get, calls } = mock(10_000n);
  assert.deepEqual(blocks(await logsIn("a", get, 0n, 62_000n)), blocks(events));
  assert.equal(calls.length, 7);
  assert.ok(calls.every(([f, t]) => t - f < 10_000n));
});

test("a refresh reads only new blocks and a short margin, without duplicates", async () => {
  await logsIn("b", mock(10_000n).get, 0n, 62_000n);
  events.push({ blockNumber: 62_050n });
  const { get, calls } = mock(10_000n);
  assert.deepEqual(blocks(await logsIn("b", get, 0n, 62_100n)), blocks(events));
  assert.deepEqual(calls, [[61_937n, 62_100n]]);
});

test("an empty range reads nothing", async () => {
  const { get, calls } = mock(10_000n);
  assert.deepEqual(await logsIn("e", get, 10n, 9n), []);
  assert.equal(calls.length, 0);
});

test("a refused window is halved; a failing endpoint is an error, never an empty history", async () => {
  let tries = 0;
  await assert.rejects(logsIn("d", async () => { tries++; throw new Error("down"); }, 0n, 5_000n), /down/);
  assert.ok(tries < 10, `${tries} requests`);
  assert.deepEqual(blocks(await logsIn("c", mock(1_500n).get, 0n, 62_100n)), blocks(events));
});

test("on a 100-block endpoint a day of history is read and a longer one is refused, not hammered", async () => {
  assert.deepEqual(blocks(await logsIn("e2", mock(100n).get, 0n, 62_100n)), blocks(events));
  const { get, calls } = mock(100n);
  await assert.rejects(logsIn("f", get, 0n, 5_000_000n), /too long/);
  assert.ok(calls.length < 60, `${calls.length} requests`);
});

test("one failed refresh does not slow or refuse later reads", async () => {
  await logsIn("g", mock(10_000n).get, 0n, 62_000n);
  let failed = false;
  const blip = mock(10_000n);
  await logsIn("g", async (f, t) => { if (!failed) { failed = true; throw new Error("block range extends beyond current head block"); } return blip.get(f, t); }, 0n, 62_100n);
  const { get, calls } = mock(10_000n);
  await logsIn("h", get, 0n, 999_999n);
  assert.equal(calls.length, 100);
});

test("a rate-limit refusal sent with HTTP 200 is waited out; other errors are not repeated", async () => {
  let hits = 0;
  const s = createServer((q, r) => {
    hits++;
    r.setHeader("content-type", "application/json");
    r.end(JSON.stringify(q.url === "/bad" ? { jsonrpc: "2.0", id: 1, error: { code: -32602, message: "bad params" } } : hits < 3 ? { jsonrpc: "2.0", id: 1, error: { code: -32016, message: "over rate limit" } } : { jsonrpc: "2.0", id: 1, result: "0xc4" }));
  }).listen(0, "127.0.0.1");
  await new Promise((r) => s.once("listening", r));
  const url = `http://127.0.0.1:${s.address().port}`;
  try {
    assert.equal(await createPublicClient({ transport: rpcHttp(url) }).getChainId(), 196);
    assert.equal(hits, 3);
    await assert.rejects(createPublicClient({ transport: rpcHttp(`${url}/bad`) }).getChainId());
    assert.equal(hits, 4);
  } finally {
    s.close();
  }
});
