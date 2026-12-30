import { expect, test, type Page } from "@playwright/test";
import { createWalletClient, getAddress, zeroAddress, type Address } from "viem";
import { fairLaunchFactoryAbi } from "../src/lib/abi";
import { TRADER, anvil, forkTransport, rpc } from "./chain";
import { injectWallet } from "./wallet";

/**
 * Step 02 market: V1 pairs every launch with OKB (WOKB in the pool). The row is compact and read-only, the other
 * quote assets are not offered, old drafts naming another asset still launch against WOKB, and the factory's
 * allow-list is still respected.
 */
const FACTORY = getAddress(process.env.E2E_FACTORY ?? "0x0000000000000000000000000000000000000000");
const WOKB: Address = "0xe538905cf8410324e03A5A23C1c177a474D59b2b";
const OTHER: Address = "0x000000000022D473030F116dDEE9F6B43aC78BA3"; // Permit2: any address the factory never enabled
// DeployLocal's owner (anvil #1, unlocked), or E2E_OWNER for a rehearsal deployment owned by a Safe (impersonated).
const OWNER = getAddress(process.env.E2E_OWNER ?? "0x70997970C51812dc3A010C7d01b50e0d17dc79C8");
// With MOPSY pairs configured, step 02 offers OKB | MOPSY as a radio group instead of the read-only row.
const market = (p: Page) => p.getByRole(process.env.E2E_FACTORY_V3 ? "radiogroup" : "group", { name: "Paired with" });

async function toPool(p: Page) {
  await p.goto("/create");
  await expect(p.getByRole("heading", { name: "The token", level: 2 })).toBeVisible();
  await p.getByLabel("Name").fill("Market Check");
  await p.getByLabel("Symbol").fill("MKT");
  await p.getByRole("button", { name: "Continue" }).click();
  await expect(p.getByRole("heading", { name: "The launch", level: 2 })).toBeVisible();
}

async function setOkbAllowed(allowed: boolean) {
  const isContract = ((await rpc.getCode({ address: OWNER })) ?? "0x") !== "0x";
  if (isContract) {
    await anvil.impersonateAccount({ address: OWNER });
    await anvil.setBalance({ address: OWNER, value: 10n ** 18n });
  }
  const owner = createWalletClient({ account: OWNER, transport: forkTransport() });
  const hash = await owner.writeContract({ chain: null, address: FACTORY, abi: fairLaunchFactoryAbi, functionName: "setQuoteAsset", args: [WOKB, allowed] });
  await rpc.waitForTransactionReceipt({ hash });
  if (isContract) await anvil.stopImpersonatingAccount({ address: OWNER });
}

test.describe.serial("market (paired with)", () => {
  test("one compact, read-only OKB row; no other quote assets offered", async ({ browser }) => {
    // With MOPSY pairs configured, step 02 offers OKB | MOPSY instead (v3.spec.ts covers that build).
    test.skip(!!process.env.E2E_FACTORY_V3, "OKB-only build");
    for (const [w, h] of [
      [1440, 900],
      [375, 812],
    ]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: w < 768 });
      const p = await ctx.newPage();
      await toPool(p);
      await expect(market(p)).toContainText("OKB");
      await expect(market(p)).toContainText("X Layer gas coin");
      await expect(p.getByText("The only market at launch.")).toBeVisible();
      // Nothing to open or pick: no button, combobox or listbox for the market.
      await expect(market(p).locator("button, select, [role=combobox], [role=listbox]")).toHaveCount(0);
      await expect(p.getByRole("button", { name: /Quote asset|Paired with/ })).toHaveCount(0);
      const body = await p.locator("main").innerText();
      for (const gone of ["OTHER", "USDC"]) expect(body).not.toContain(gone);
      // Single row, same height as the other fields.
      expect((await market(p).boundingBox())!.height).toBeLessThanOrEqual(48);
      await p.getByLabel(/Opening fully diluted value, in OKB/).fill("10");
      await expect(p.locator('section[aria-labelledby="economics-title"]').getByText("Opening price", { exact: true })).toBeVisible();
      expect(await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      await ctx.close();
    }
  });

  test("an old draft naming another quote still launches against WOKB, end to end", async ({ browser }) => {
    const ctx = await browser.newContext();
    await injectWallet(ctx, TRADER);
    const p = await ctx.newPage();
    await p.goto("/create");
    // The page saves its own draft once hydrated: only then can the old one be planted without being overwritten.
    await expect.poll(() => p.evaluate(() => sessionStorage.getItem("mopsy:create-draft:v1"))).not.toBeNull();
    await p.evaluate((k) => sessionStorage.setItem("mopsy:create-draft:v1", JSON.stringify({ name: "Old Quote", symbol: "OLDQ", quote: k, fdv: "10" })), OTHER);
    await p.reload();
    await p.getByRole("button", { name: "Connect wallet" }).first().click();
    await expect(p.getByLabel("Name")).toHaveValue("Old Quote");
    await p.getByRole("button", { name: "Continue" }).click();
    await expect(market(p)).toContainText("OKB");
    for (let i = 0; i < 3; i++) await p.getByRole("button", { name: "Continue" }).click();
    await expect(p.locator('section[aria-labelledby="step-title"]').getByText("OKB (as WOKB)")).toBeVisible();
    await p.getByRole("button", { name: "Launch on X Layer" }).click();
    await p.waitForURL(/\/token\/0x[0-9a-fA-F]{40}$/);
    const token = getAddress(p.url().split("/token/")[1]);
    const n = await rpc.readContract({ address: FACTORY, abi: fairLaunchFactoryAbi, functionName: "launchCount" });
    const l = await rpc.readContract({ address: FACTORY, abi: fairLaunchFactoryAbi, functionName: "getLaunch", args: [n - 1n] });
    expect(l.token).toBe(token);
    expect(getAddress(l.quote)).toBe(WOKB);
    await ctx.close();
  });

  test("landing shows OKB as the one market", async ({ page }) => {
    await page.goto("/");
    const label = page.getByText("Market", { exact: true });
    await label.scrollIntoViewIfNeeded();
    const section = label.locator("xpath=..");
    await expect(section).toContainText("OKB");
    await expect(section).toContainText("X Layer gas coin");
    const body = await page.locator("main").innerText();
    for (const gone of ["OTHER", "USDC"]) expect(body).not.toContain(gone);
  });

  test("the V1 factory enables WOKB only and refuses any other quote on chain", async () => {
    const allowed = async (a: Address) => rpc.readContract({ address: FACTORY, abi: fairLaunchFactoryAbi, functionName: "isQuoteAsset", args: [a] });
    expect(await allowed(WOKB)).toBe(true);
    expect(await allowed(OTHER)).toBe(false);
    const base = { name: "Direct", symbol: "DIR", totalSupply: 10n ** 27n, startTick: -184200, buyFeeBps: 100, sellFeeBps: 100, rewardBps: 0, feeRecipient: TRADER, shareRecipient: zeroAddress, shareBps: 0, shareKind: 0, shareSocialId: 0n, lockBps: 0, lockDuration: 0, minTokensOut: 0n };
    await expect(rpc.simulateContract({ account: TRADER, address: FACTORY, abi: fairLaunchFactoryAbi, functionName: "launch", args: [{ ...base, quote: OTHER }] })).rejects.toThrow(/QuoteNotAllowed/);
    await rpc.simulateContract({ account: TRADER, address: FACTORY, abi: fairLaunchFactoryAbi, functionName: "launch", args: [{ ...base, quote: WOKB }] }); // same terms in OKB: fine
  });

  test("if the factory stops accepting WOKB, step 02 says so and blocks the launch", async ({ browser }) => {
    await setOkbAllowed(false);
    try {
      const ctx = await browser.newContext();
      const p = await ctx.newPage();
      await toPool(p);
      await p.getByLabel(/Opening fully diluted value/).fill("10");
      await p.getByRole("button", { name: "Continue" }).click();
      await expect(p.getByText("OKB isn't enabled on the factory yet")).toBeVisible();
      await expect(p.getByRole("heading", { name: "The launch", level: 2 })).toBeVisible();
      await ctx.close();
    } finally {
      await setOkbAllowed(true);
    }
    expect(await rpc.readContract({ address: FACTORY, abi: fairLaunchFactoryAbi, functionName: "isQuoteAsset", args: [WOKB] })).toBe(true);
  });
});
