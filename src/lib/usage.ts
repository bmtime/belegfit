import type { Run } from "./types";

export type UsageRow = { key: string; runs: number; input: number; output: number; cost: number | null };
type Price = { input: number; output: number } | null | undefined;

/** Tokens (and cost, where a price is known) per day or per model, from the runs that recorded them. */
export function usageBy(runs: Run[], by: "day" | "model", priceOf: (model: string) => Price, days = 14, now = Date.now()): UsageRow[] {
  const since = new Date(now - days * 86400_000).toISOString();
  const rows = new Map<string, UsageRow & { priced: boolean }>();
  for (const r of runs) {
    if (!r.usage || r.created_at < since) continue;
    const key = by === "day" ? r.created_at.slice(0, 10) : (r.model ?? "unknown");
    const row = rows.get(key) ?? { key, runs: 0, input: 0, output: 0, cost: 0, priced: true };
    row.runs++;
    row.input += r.usage.input;
    row.output += r.usage.output;
    const p = priceOf(r.model ?? "");
    if (p) row.cost = (row.cost ?? 0) + (r.usage.input * p.input + r.usage.output * p.output) / 1e6;
    else row.priced = false;
    rows.set(key, row);
  }
  return [...rows.values()]
    .map(({ priced, ...r }) => ({ ...r, cost: priced ? r.cost : null }))
    .sort((a, b) => (by === "day" ? b.key.localeCompare(a.key) : b.input + b.output - (a.input + a.output)));
}

export const kTokens = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
