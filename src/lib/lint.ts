import { lintText, type WordingRules } from "./master";
import type { DraftResult, InterviewResult, Lint } from "./schemas";

export function lintDraft(d: DraftResult, rules: WordingRules): Lint[] {
  return [
    ...d.draft.bullets.flatMap((b, i) => lintText(b.text, rules).map((x) => ({ ...x, where: `CV bullet ${i + 1}` }))),
    ...lintText(d.draft.letter, rules).map((x) => ({ ...x, where: "Cover letter" })),
  ];
}

export function lintInterview(r: InterviewResult, rules: WordingRules): Lint[] {
  return r.interview.questions.flatMap((q, i) =>
    lintText(q.answer_outline.join("\n"), rules).map((x) => ({ ...x, where: `Answer to question ${i + 1}` })),
  );
}
