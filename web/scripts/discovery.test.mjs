// node --test scripts/discovery.test.mjs   (Node 24 loads the .ts module directly)
import { test } from "node:test";
import assert from "node:assert/strict";
import { hiddenFromDiscovery, isHiddenFromDiscovery, isOfficial } from "../src/lib/discovery.ts";

const MOPSY = "0x6666666666666666666666666666666666666666"; // any address: the real one comes from NEXT_PUBLIC_MOPSY

test("nothing is hidden on X Layer until a launch is listed", () => {
  assert.deepEqual(hiddenFromDiscovery(196), []);
  assert.equal(isHiddenFromDiscovery(196, MOPSY), false);
});

test("only MOPSY's own token is official: exact address, exact chain, none while unset", () => {
  delete process.env.NEXT_PUBLIC_MOPSY;
  assert.equal(isOfficial(196, MOPSY), false);
  process.env.NEXT_PUBLIC_MOPSY = MOPSY;
  assert.equal(isOfficial(196, MOPSY), true);
  assert.equal(isOfficial(196, MOPSY.toLowerCase()), true);
  assert.equal(isOfficial(196, "0x6666666666666666666666666666666666666667"), false); // one digit off
  assert.equal(isOfficial(1, MOPSY), false); // another chain
});
