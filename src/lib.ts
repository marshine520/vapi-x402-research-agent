// Pure helpers for the agent. No network, no wallet: everything here is unit-tested.

export type Usd = number;

/** A per-run spending plan. The agent never starts a call the plan cannot afford. */
export class Budget {
  readonly limit: Usd;
  #spent: Usd = 0;

  constructor(limit: Usd) {
    if (!Number.isFinite(limit) || limit <= 0) throw new Error(`Budget must be a positive number of USD, got ${limit}`);
    this.limit = limit;
  }

  get spent(): Usd {
    return this.#spent;
  }

  get remaining(): Usd {
    return Math.max(0, round(this.limit - this.#spent));
  }

  canAfford(price: Usd): boolean {
    return price <= this.remaining + 1e-9;
  }

  record(amount: Usd): void {
    this.#spent = round(this.#spent + amount);
  }
}

export function round(value: number, digits = 6): number {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

/** Parses "$0.005", "0.005" or 0.005 into a number of USD. Returns null when it cannot. */
export function parseUsd(value: unknown): Usd | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const match = value.replace(/,/g, "").match(/-?\d+(\.\d+)?/);
  return match ? Number(match[0]) : null;
}

const TX_RE = /0x[0-9a-fA-F]{64}/;

/**
 * Finds the onchain transaction hash in an x402 settlement record. Facilitators
 * use different shapes (`transaction`, `txHash`, nested receipts), so this looks
 * for the named fields first and then for any 32-byte hex value.
 */
export function settlementTx(settlement: unknown): string | null {
  if (settlement == null) return null;
  if (typeof settlement === "string") return settlement.match(TX_RE)?.[0] ?? null;
  if (typeof settlement === "object") {
    const record = settlement as Record<string, unknown>;
    for (const key of ["transaction", "txHash", "transactionHash", "hash"]) {
      const value = record[key];
      if (typeof value === "string" && TX_RE.test(value)) return value.match(TX_RE)![0];
    }
  }
  return JSON.stringify(settlement).match(TX_RE)?.[0] ?? null;
}

export function basescanTx(tx: string): string {
  return `https://basescan.org/tx/${tx}`;
}

export type PriceQuote = {
  id: string;
  usd: number | null;
  change24h: number | null;
  marketCap: number | null;
  volume24h: number | null;
  updatedAt: string | null;
};

/** Normalises a CoinGecko `simple/price` body for one coin id. */
export function parsePrice(id: string, body: unknown): PriceQuote {
  const row = (body as Record<string, Record<string, number>> | null)?.[id] ?? {};
  const num = (key: string) => (typeof row[key] === "number" ? row[key] : null);
  const updated = num("last_updated_at");
  return {
    id,
    usd: num("usd"),
    change24h: num("usd_24h_change"),
    marketCap: num("usd_market_cap"),
    volume24h: num("usd_24h_vol"),
    updatedAt: updated ? new Date(updated * 1000).toISOString() : null,
  };
}

export type NewsItem = { title: string; url: string; publishedDate: string | null };

/** Normalises an Exa `search` body. Drops entries without an https URL. */
export function parseNews(body: unknown, limit = 5): NewsItem[] {
  const results = (body as { results?: unknown[] } | null)?.results;
  if (!Array.isArray(results)) return [];
  const items: NewsItem[] = [];
  for (const raw of results) {
    const r = raw as Record<string, unknown>;
    const url = typeof r.url === "string" ? r.url : "";
    if (!url.startsWith("https://")) continue;
    items.push({
      title: typeof r.title === "string" && r.title.trim() ? r.title.trim() : url,
      url,
      publishedDate: typeof r.publishedDate === "string" ? r.publishedDate.slice(0, 10) : null,
    });
    if (items.length >= limit) break;
  }
  return items;
}

/** Coin ids are lowercase slugs such as "ethereum" or "aerodrome-finance". */
export function assertCoinId(id: string): string {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id)) throw new Error(`Not a CoinGecko coin id: ${JSON.stringify(id)}`);
  return id;
}

export function money(value: number | null, digits = 2): string {
  if (value == null) return "n/a";
  if (Math.abs(value) >= 1e9) return `$${(value / 1e9).toFixed(2)}B`;
  if (Math.abs(value) >= 1e6) return `$${(value / 1e6).toFixed(2)}M`;
  return `$${value.toLocaleString("en-US", { maximumFractionDigits: digits > 2 ? digits : value < 1 ? 6 : 2 })}`;
}

export function pct(value: number | null): string {
  return value == null ? "n/a" : `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
}
