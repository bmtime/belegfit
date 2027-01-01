import type { LlmCall } from "./llm";
import { structureCv } from "./cv-structure";
import { parseMaster, rulesFromText } from "./master";

/**
 * A fake model with no AI in it. It lets you click through the app and run
 * the tests and evals without keys. Its answers are deliberately naive, which
 * also makes it a useful baseline: a real model should beat it.
 */
export function mockRespond(call: LlmCall): string {
  switch (call.task) {
    case "extract":
      return JSON.stringify(mockExtract(between(call.user, "job_ad")));
    case "match":
      // The v4 match labels lines [E1], [E2], ... and asks for evidence lists.
      return JSON.stringify(
        /^\[E\d+[\] ]/m.test(between(call.user, "cv"))
          ? mockPoolMatch(between(call.user, "requirements"), between(call.user, "cv"))
          : mockMatch(between(call.user, "requirements"), between(call.user, "cv")),
      );
    case "verdict":
      return JSON.stringify(mockVerdict(between(call.user, "evidence")));
    case "draft":
      return JSON.stringify(mockDraft(between(call.user, "evidence")));
    case "interview":
      return JSON.stringify(mockInterview(between(call.user, "evidence")));
    case "tidy-cv":
      return JSON.stringify({ lines: between(call.user, "cv").split(/\n+/).map((l) => l.replace(/^[-•*]\s*/, "")) });
    case "master-rules":
      return JSON.stringify(rulesFromText(parseMaster(between(call.user, "notes"))));
    case "doc-roles":
      return JSON.stringify(mockRoles(between(call.user, "cv")));
    case "tailor": {
      const m = JSON.parse(between(call.user, "material") || "{}") as { base_cv?: string };
      const lines = (m.base_cv ?? "").split("\n").map((l) => l.match(/^\[(B\d+)\]\s?(.*)$/)).filter((x): x is RegExpMatchArray => !!x);
      return JSON.stringify({ name: "Tailored CV", lines: lines.map((x, i) => (i === 1 ? { text: "Target role | Tailored", sources: ["target"] } : { text: x[2], sources: [x[1]] })) });
    }
    case "adjust": {
      // Naive: every addition goes, as written, after the CV's last line.
      const m = JSON.parse(between(call.user, "material") || "{}") as { cv?: string; additions?: { id: string; line: string }[] };
      const last = (m.cv ?? "").split("\n").filter(Boolean).length;
      return JSON.stringify({ edits: (m.additions ?? []).map((a) => ({ id: a.id, action: "insert", line: Math.max(1, last), text: a.line })) });
    }
    case "factcheck":
      return JSON.stringify({ unsupported: [] });
    default:
      return "{}";
  }
}

function between(s: string, tag: string): string {
  const m = s.match(new RegExp(`<${tag}>\\n?([\\s\\S]*?)\\n?</${tag}>`));
  return m ? m[1] : "";
}

const STOP = new Set(
  "and or the a an of to in for with on at by as is are be you your we our will from this that have has experience years year strong good knowledge ability".split(
    " ",
  ),
);
const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .split(" ")
    .filter((w) => w.length > 2 && !STOP.has(w));

function mockExtract(ad: string) {
  const lines = ad
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^[-•*]/.test(l))
    .map((l) => l.replace(/^[-•*]\s*/, ""));
  const first = ad.split(/\r?\n/).find((l) => l.trim()) ?? "";
  return {
    title: first.trim().slice(0, 80),
    company: "",
    location: "",
    ad_language: "unknown",
    seniority: "",
    requirements: (lines.length ? lines : [first]).slice(0, 12).map((text, i) => ({
      id: `r${i + 1}`,
      text,
      type: /plus|nice|advantage|optional|von vorteil|un atout/i.test(text) ? "nice" : /^(own|manage|support|drive|lead|ensure|maintain|act as)\b/i.test(text) ? "duty" : /curiosity|self-starter|team player|communication skills|attitude/i.test(text) ? "quality" : "must",
      category: /german|french|english|italian|deutsch|français|\b[abc][12]\b/i.test(text) ? "language" : "skill",
      level: (text.match(/\b([ABC][12])\b/) ?? [null, null])[1],
      source: text,
    })),
  };
}

function mockPoolMatch(reqJson: string, pool: string) {
  const reqs = JSON.parse(reqJson || "[]") as { id: string; text: string }[];
  const lines = pool
    .split("\n")
    .map((l) => l.match(/^\[(E\d+)(?: · [A-Z,]+)?\]\s?(.*)$/))
    .filter((m): m is RegExpMatchArray => !!m)
    .map((m) => ({ id: m[1], text: m[2] }));
  return {
    matches: reqs.map((r) => {
      const rw = new Set(words(r.text));
      const scored = lines
        .map((l) => ({ ...l, score: words(l.text).filter((w) => rw.has(w)).length }))
        .filter((l) => l.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, 8);
      return {
        req_id: r.id,
        evidence: scored.map((l) => ({ line: l.id, quote: l.text.split(/\s+/).slice(0, 12).join(" "), strength: l.score >= 2 ? "matched" : "partial" })),
        note: scored.length ? `${scored[0].score} shared keyword(s).` : "No shared keywords.",
      };
    }),
  };
}

function mockMatch(reqJson: string, cv: string) {
  const reqs = JSON.parse(reqJson || "[]") as { id: string; text: string }[];
  const lines = cv
    .split("\n")
    .map((l) => l.match(/^\[(\d+)\]\s?(.*)$/))
    .filter((m): m is RegExpMatchArray => !!m)
    .map((m) => ({ n: Number(m[1]), text: m[2] }));
  return {
    matches: reqs.map((r) => {
      const rw = new Set(words(r.text));
      let best = { n: 0, text: "", score: 0 };
      for (const l of lines) {
        const score = words(l.text).filter((w) => rw.has(w)).length;
        if (score > best.score) best = { ...l, score };
      }
      if (best.score === 0) return { req_id: r.id, status: "missing", cv_lines: [], quote: "", note: "No shared keywords." };
      return {
        req_id: r.id,
        status: best.score >= 2 ? "matched" : "partial",
        cv_lines: [best.n],
        quote: best.text.split(/\s+/).slice(0, 12).join(" "),
        note: `${best.score} shared keyword(s).`,
      };
    }),
  };
}

function mockVerdict(evidence: string) {
  const e = JSON.parse(evidence || "{}") as { rule_verdict?: string; candidate_notes?: { req_id: string; status_candidate_says: string | null }[] };
  const v = e.rule_verdict === "apply" || e.rule_verdict === "skip" ? e.rule_verdict : "stretch";
  return {
    verdict: v,
    confidence: 0.5,
    summary: "Mock verdict based on keyword overlap only. Connect a real model for a proper judgement.",
    strengths: [],
    gaps: [],
    dont_claim: [],
    questions_to_ask: [],
    rows: (e.candidate_notes ?? []).map((n) => ({ req_id: n.req_id, status: n.status_candidate_says ?? "partial", reason: "Mock: took your note at face value." })),
  };
}

function mockDraft(evidence: string) {
  const e = JSON.parse(evidence || "{}") as {
    evidence?: { requirement: string; status: string; cv_lines: number[]; quote: string }[];
  };
  const hits = (e.evidence ?? []).filter((x) => x.status !== "missing").slice(0, 4);
  return {
    bullets: hits.map((h) => ({ text: h.quote, cv_lines: h.cv_lines, targets: h.requirement })),
    letter: "Mock letter. Connect a real model to generate one.",
  };
}

function mockInterview(evidence: string) {
  const e = JSON.parse(evidence || "{}") as {
    evidence?: { requirement: string; status: string; cv_lines: number[]; quote: string }[];
  };
  const ev = e.evidence ?? [];
  return {
    questions: ev.slice(0, 6).map((x) => ({
      question: `Tell us about your experience with: ${x.requirement}`,
      why: "Checks a stated requirement.",
      answer_outline: x.status === "missing" ? ["Nothing in the CV. Be honest and show how you would learn it."] : [x.quote],
      cv_lines: x.status === "missing" ? [] : x.cv_lines,
    })),
    weak_spots: ev
      .filter((x) => x.status === "missing")
      .slice(0, 3)
      .map((x) => ({ topic: x.requirement, how_to_answer: "Say plainly that it is new to you, and name a related strength." })),
    ask_them: ["What does success look like in the first six months?"],
  };
}

function mockRoles(cv: string) {
  const p = structureCv(cv);
  const roles = p.sections
    .filter((s) => /experience|employment|career|berufserfahrung/i.test(s.title))
    .flatMap((s) => s.entries)
    .filter((e) => e.title && e.dates)
    .map((e) => {
      const [start, end = ""] = (e.dates ?? "").split(/\s*[-–]\s*|\s+to\s+/);
      return { org: (e.subtitle?.text ?? "").split(/\s*[·,|]\s*/)[0], title: e.title!.text, start, end };
    });
  return { roles, schools: [] as string[] };
}
