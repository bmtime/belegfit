/**
 * Runs the fit check on every ad in a golden set and compares the agent's
 * verdict with yours. Use it to compare models and prompt versions.
 *
 *   npm run eval                                  # LLM_PROVIDER from .env.local
 *   npm run eval -- --provider ollama
 *   npm run eval -- --provider gemini --delay 13000   # stay under free-tier limits
 *   npm run eval -- --provider mock --golden evals/golden.example.jsonl --cv data/cv.example.md
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { getLlm } from "../src/lib/llm";
import { runCheck } from "../src/lib/pipeline";
import { median, type GoldenLine } from "../src/lib/evals";
import { PROMPT_VERSION } from "../src/lib/prompts";

loadEnvFile(".env.local");

const args = parseArgs(process.argv.slice(2));
const provider = args.provider ?? process.env.LLM_PROVIDER ?? "gemini";
const goldenPath = args.golden ?? (existsSync("evals/golden.jsonl") ? "evals/golden.jsonl" : "evals/golden.example.jsonl");
const cvPath = args.cv ?? (existsSync("data/cv.md") ? "data/cv.md" : "data/cv.example.md");
const delay = Number(args.delay ?? (provider === "gemini" ? 13000 : 0));
const limit = args.limit ? Number(args.limit) : Infinity;

async function main() {
  const llm = getLlm(provider);
  const cv = readFileSync(cvPath, "utf8");
  const golden = readFileSync(goldenPath, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l) as GoldenLine)
    .slice(0, limit);

  console.log(`Model ${llm.name} · prompts ${PROMPT_VERSION} · ${golden.length} ads from ${goldenPath} · CV ${cvPath}\n`);

  const rows = [];
  for (const [i, g] of golden.entries()) {
    if (i > 0 && delay) await new Promise((r) => setTimeout(r, delay));
    const t0 = Date.now();
    try {
      const r = await runCheck(llm, cv, g.ad);
      const row = {
        id: g.id,
        title: r.extract.title || g.title,
        mine: g.my_verdict,
        agent: r.verdict.verdict,
        rule: r.rule_verdict,
        requirements: r.extract.requirements.length,
        downgraded: r.counts.downgraded,
        claims: r.counts.matched + r.counts.partial + r.counts.downgraded,
        retries: r.trace.filter((t) => t.retried).length,
        sec: (Date.now() - t0) / 1000,
        error: null as string | null,
      };
      rows.push(row);
      const mark = row.agent === row.mine ? "ok  " : "MISS";
      console.log(`${mark} ${String(i + 1).padStart(2)}. ${(row.title ?? "").slice(0, 50).padEnd(50)} you ${row.mine.padEnd(7)} agent ${row.agent.padEnd(7)} rule ${row.rule.padEnd(7)} ${row.sec.toFixed(1)}s`);
    } catch (e) {
      rows.push({ id: g.id, title: g.title, mine: g.my_verdict, agent: null, rule: null, requirements: 0, downgraded: 0, claims: 0, retries: 0, sec: (Date.now() - t0) / 1000, error: (e as Error).message });
      console.log(`ERR  ${String(i + 1).padStart(2)}. ${(g.title ?? "").slice(0, 50)}: ${(e as Error).message}`);
    }
  }

  const ok = rows.filter((r) => !r.error);
  const summary = {
    model: llm.name,
    prompt_version: PROMPT_VERSION,
    at: new Date().toISOString(),
    ads: rows.length,
    errors: rows.length - ok.length,
    agreement: ok.filter((r) => r.agent === r.mine).length,
    rule_agreement: ok.filter((r) => r.rule === r.mine).length,
    downgraded: ok.reduce((s, r) => s + r.downgraded, 0),
    claims: ok.reduce((s, r) => s + r.claims, 0),
    retries: ok.reduce((s, r) => s + r.retries, 0),
    median_sec: median(ok.map((r) => r.sec)),
  };

  console.log(`
Agreement with you:      ${summary.agreement} / ${ok.length}
Simple rule agreement:   ${summary.rule_agreement} / ${ok.length}
Made-up evidence caught: ${summary.downgraded} of ${summary.claims} claimed matches
JSON retries:            ${summary.retries}
Median time per ad:      ${summary.median_sec.toFixed(1)} s
Errors:                  ${summary.errors}`);

  mkdirSync("evals/results", { recursive: true });
  const file = `evals/results/${summary.at.replace(/[:.]/g, "-")}-${provider}.json`;
  writeFileSync(file, JSON.stringify({ summary, rows }, null, 2));
  console.log(`\nSaved ${file}`);
}

function parseArgs(argv: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) out[argv[i].slice(2)] = argv[i + 1] ?? "";
  }
  return out;
}

function loadEnvFile(path: string) {
  if (!existsSync(path)) return;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
