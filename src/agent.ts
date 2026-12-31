// vAPI x402 research agent.
//
// Given a CoinGecko coin id, the agent discovers paid APIs on vAPI Call, reads
// their request contracts, checks each price against a per-run budget, pays
// each call in USDC on Base over x402 from a local wallet, and writes a
// briefing with every source and every onchain payment receipt.
//
// Usage: node src/agent.ts <coin-id> [--budget 0.05] [--news 5] [--dry-run]

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createVapiClient } from "vapi-network";
import {
  Budget,
  assertCoinId,
  basescanTx,
  money,
  parseNews,
  parsePrice,
  parseUsd,
  pct,
  round,
  settlementTx,
  type NewsItem,
  type PriceQuote,
} from "./lib.ts";

type Vapi = Awaited<ReturnType<typeof createVapiClient>>;

/** One paid capability the agent needs, and how to find a provider for it on vAPI Call. */
type Step = {
  name: string;
  query: string;
  preferred: string;
  // Calls go through the vAPI listing id, so for GET the body object becomes URL query parameters.
  request: (coin: string) => { method: string; body?: unknown };
};

const STEPS: Step[] = [
  {
    name: "market data",
    query: "coingecko token price",
    preferred: "coingecko-x402",
    request: (coin) => ({
      method: "GET",
      body: {
        ids: coin,
        vs_currencies: "usd",
        include_market_cap: "true",
        include_24hr_vol: "true",
        include_24hr_change: "true",
        include_last_updated_at: "true",
      },
    }),
  },
  {
    name: "news",
    query: "exa search",
    preferred: "exa",
    request: (coin) => ({
      method: "POST",
      body: { type: "auto", query: `${coin.replace(/-/g, " ")} crypto news this week`, numResults: 8 },
    }),
  },
];

type Receipt = {
  step: string;
  ref: string;
  amountUsd: number;
  network: string | null;
  tx: string | null;
  explorer: string | null;
};

type Provider = { ref: string; title: string; price: number };

const log = (line: string) => process.stderr.write(`${line}\n`);

/** Picks a live, healthy, vAPI-verified provider, preferring the named ref. */
async function discover(vapi: Vapi, step: Step): Promise<Provider> {
  const hits = (await vapi.call.search(step.query)) as Array<Record<string, any>>;
  const usable = hits.filter(
    (h) =>
      h.kind === "api" &&
      h.provenance === "partner" &&
      h.health?.state === "healthy" &&
      (h.card?.badges ?? []).some((b: { code?: string }) => b.code === "live_x402"),
  );
  usable.sort((a, b) => Number(b.ref === step.preferred) - Number(a.ref === step.preferred));
  for (const hit of usable) {
    try {
      const contract = (await vapi.call.inspect(hit.ref)) as Record<string, any>;
      const price = parseUsd(contract.price);
      if (price == null) continue;
      return { ref: hit.ref, title: hit.card?.title ?? hit.ref, price };
    } catch (error) {
      log(`  skip ${hit.ref}: ${(error as Error).message}`);
    }
  }
  throw new Error(`No live, healthy, verified provider found on vAPI Call for "${step.query}".`);
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      budget: { type: "string", default: process.env.AGENT_BUDGET_USD ?? "0.05" },
      news: { type: "string", default: "5" },
      "dry-run": { type: "boolean", default: false },
    },
  });
  const coin = assertCoinId(positionals[0] ?? process.env.AGENT_COIN ?? "aerodrome-finance");
  const budget = new Budget(Number(values.budget));
  const dryRun = values["dry-run"];
  const account = process.env.VAPI_ACCOUNT || undefined;

  const vapi = await createVapiClient(account ? { account } : undefined);
  const wallet = await vapi.wallet.status();
  log(`agent wallet ${wallet.name} ${wallet.address} | budget $${budget.limit} | ${dryRun ? "DRY RUN, no payments" : "live"}`);

  // 1. Plan: discover a provider for every step and price the whole run before paying anything.
  const plan: Array<{ step: Step; provider: Provider }> = [];
  for (const step of STEPS) {
    const provider = await discover(vapi, step);
    log(`plan  ${step.name.padEnd(12)} -> ${provider.ref} (${provider.title}) at $${provider.price}`);
    plan.push({ step, provider });
  }
  const total = round(plan.reduce((sum, p) => sum + p.provider.price, 0));
  if (!budget.canAfford(total)) {
    throw new Error(`This run costs $${total}, over the $${budget.limit} budget. Raise --budget or AGENT_BUDGET_USD.`);
  }
  log(`plan  total $${total} of $${budget.limit}`);
  if (dryRun) return;

  // 2. Execute: pay each call over x402. The wallet's own spend caps apply before anything is signed.
  const receipts: Receipt[] = [];
  const bodies = new Map<string, unknown>();
  for (const { step, provider } of plan) {
    if (!budget.canAfford(provider.price)) throw new Error(`Budget exhausted before ${step.name}.`);
    const req = step.request(coin);
    log(`pay   ${step.name.padEnd(12)} ${provider.ref} ...`);
    const result = (await vapi.call.pay({
      id: provider.ref,
      ...req,
      maxPriceUsd: provider.price,
    })) as Record<string, any>;
    const paid = parseUsd(result.payment?.amountUsd) ?? 0;
    budget.record(paid);
    const tx = settlementTx(result.payment?.settlement);
    receipts.push({
      step: step.name,
      ref: provider.ref,
      amountUsd: paid,
      network: result.payment?.network ?? null,
      tx,
      explorer: tx ? basescanTx(tx) : null,
    });
    bodies.set(step.name, result.body);
    log(`paid  ${step.name.padEnd(12)} $${paid}${tx ? `  ${basescanTx(tx)}` : "  (no settlement hash returned)"}`);
    for (const warning of result.warnings ?? []) log(`warn  ${warning.message}`);
  }

  // 3. Report: a briefing for people and a JSON record for other agents.
  const price: PriceQuote = parsePrice(coin, bodies.get("market data"));
  const news: NewsItem[] = parseNews(bodies.get("news"), Number(values.news));
  const checkedAt = new Date().toISOString();
  const record = { coin, checkedAt, wallet: wallet.address, spentUsd: budget.spent, budgetUsd: budget.limit, price, news, receipts };

  mkdirSync("runs", { recursive: true });
  const file = join("runs", `${checkedAt.replace(/[:.]/g, "-")}-${coin}.json`);
  writeFileSync(file, JSON.stringify(record, null, 2) + "\n");

  const lines = [
    `# ${coin} briefing`,
    "",
    `Checked ${checkedAt} with paid data from vAPI Call. Spent $${budget.spent} of a $${budget.limit} budget.`,
    "",
    "## Market",
    "",
    `| Price | 24h change | Market cap | 24h volume | Source updated |`,
    `| --- | --- | --- | --- | --- |`,
    `| ${money(price.usd, 6)} | ${pct(price.change24h)} | ${money(price.marketCap)} | ${money(price.volume24h)} | ${price.updatedAt ?? "n/a"} |`,
    "",
    "## News",
    "",
    ...(news.length ? news.map((n) => `- ${n.publishedDate ?? "undated"}: [${n.title}](${n.url})`) : ["- No articles returned."]),
    "",
    "## Payments (USDC on Base, x402)",
    "",
    "| Step | Provider | Paid | Transaction |",
    "| --- | --- | --- | --- |",
    ...receipts.map((r) => `| ${r.step} | ${r.ref} | $${r.amountUsd} | ${r.explorer ?? "not returned"} |`),
    "",
    `Full record: ${file}`,
  ];
  process.stdout.write(lines.join("\n") + "\n");
}

main().catch((error) => {
  const code = (error as { code?: string }).code;
  const hint =
    code === "insufficient_usdc"
      ? " Fund the agent wallet with a little USDC on Base (vapi fund, or send Base USDC to `vapi status`'s address)."
      : code === "spend_cap_exceeded"
        ? " A wallet spend cap stopped the call before signing. Check `vapi accounts`."
        : "";
  log(`error${code ? ` [${code}]` : ""}: ${(error as Error).message}${hint}`);
  process.exit(1);
});
