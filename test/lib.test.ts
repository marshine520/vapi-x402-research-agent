import assert from "node:assert/strict";
import { test } from "node:test";
import { Budget, assertCoinId, parseNews, parsePrice, parseUsd, settlementTx } from "../src/lib.ts";

const TX = "0x" + "ab".repeat(32);

test("budget refuses a call it cannot afford and tracks spend", () => {
  const budget = new Budget(0.02);
  assert.equal(budget.canAfford(0.012), true);
  budget.record(0.012);
  assert.equal(budget.remaining, 0.008);
  assert.equal(budget.canAfford(0.01), false);
  assert.throws(() => new Budget(0));
});

test("parseUsd reads listing prices", () => {
  assert.equal(parseUsd("$0.005"), 0.005);
  assert.equal(parseUsd("0.25"), 0.25);
  assert.equal(parseUsd(0.007), 0.007);
  assert.equal(parseUsd("free"), null);
});

test("settlementTx finds the hash in common shapes", () => {
  assert.equal(settlementTx({ transaction: TX, success: true }), TX);
  assert.equal(settlementTx({ receipt: { txHash: TX } }), TX);
  assert.equal(settlementTx(TX), TX);
  assert.equal(settlementTx({ success: true }), null);
  assert.equal(settlementTx(null), null);
});

test("parsePrice normalises a CoinGecko body", () => {
  const quote = parsePrice("ethereum", {
    ethereum: { usd: 1642.1, usd_24h_change: 6.65, usd_market_cap: 2e11, usd_24h_vol: 9e9, last_updated_at: 1798689600 },
  });
  assert.equal(quote.usd, 1642.1);
  assert.equal(quote.change24h, 6.65);
  assert.equal(quote.updatedAt, new Date(1798689600 * 1000).toISOString());
  assert.equal(parsePrice("missing", {}).usd, null);
});

test("parseNews keeps https results only and respects the limit", () => {
  const items = parseNews(
    {
      results: [
        { title: "A", url: "https://a.example/1", publishedDate: "2026-12-30T10:00:00Z" },
        { title: "B", url: "http://insecure.example" },
        { url: "https://c.example/3" },
      ],
    },
    5,
  );
  assert.deepEqual(items, [
    { title: "A", url: "https://a.example/1", publishedDate: "2026-12-30" },
    { title: "https://c.example/3", url: "https://c.example/3", publishedDate: null },
  ]);
  assert.deepEqual(parseNews(null), []);
});

test("assertCoinId rejects anything that is not a slug", () => {
  assert.equal(assertCoinId("aerodrome-finance"), "aerodrome-finance");
  assert.throws(() => assertCoinId("ETH; rm -rf /"));
  assert.throws(() => assertCoinId(""));
});
