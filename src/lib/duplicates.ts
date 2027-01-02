/**
 * Jobs you saved twice: the same ad under another link (/en-US/, ?source=LinkedIn), or the same
 * title on the same site, or the same title at the same company under a longer name.
 */
import { normalize } from "./grounding";
import { adUrlKey, titleKey } from "./job-search";

export type DupJob = {
  id: string;
  url: string | null;
  company: string | null;
  title: string | null;
  created_at: string;
  status: string;
  my_verdict?: string | null;
  draft_result?: unknown;
  interview_result?: unknown;
  feedback?: { rows?: Record<string, unknown>; distinct_from?: string[] } | null;
};

const titleWords = (t: string | null | undefined) =>
  normalize(t ?? "")
    .split(" ")
    .filter((w) => w.length > 1 && !/^\d+$/.test(w) && !/^[fmwd]$/.test(w))
    .join(" ");
const companyWord = (c: string | null | undefined) => normalize(c ?? "").split(" ")[0] ?? "";

/** First word of the company and the words of the title: "hamilton|product lead smart service platform". */
export const looseJobKey = (company: string | null | undefined, title: string | null | undefined) => `${companyWord(company)}|${titleWords(title)}`;

function keys(j: DupJob): string[] {
  const k: string[] = [];
  if (j.url) {
    k.push(`u:${adUrlKey(j.url)}`);
    if (titleWords(j.title)) k.push(`t:${titleKey(j.url, j.title)}`);
  }
  if (companyWord(j.company) && titleWords(j.title)) k.push(`c:${looseJobKey(j.company, j.title)}`);
  return k;
}

/** Groups of two or more jobs that look like the same job, oldest first in each group. */
export function findDuplicates<T extends DupJob>(jobs: T[]): T[][] {
  const parent = new Map<string, string>(jobs.map((j) => [j.id, j.id]));
  const find = (x: string): string => {
    while (parent.get(x) !== x) x = parent.get(x)!;
    return x;
  };
  const distinct = (a: T, b: T) => !!a.feedback?.distinct_from?.includes(b.id) || !!b.feedback?.distinct_from?.includes(a.id);
  const byKey = new Map<string, T>();
  for (const j of jobs)
    for (const k of keys(j)) {
      const other = byKey.get(k);
      if (!other) byKey.set(k, j);
      else if (!distinct(j, other)) parent.set(find(j.id), find(other.id));
    }
  const groups = new Map<string, T[]>();
  for (const j of jobs) groups.set(find(j.id), [...(groups.get(find(j.id)) ?? []), j]);
  return [...groups.values()].filter((g) => g.length > 1).map((g) => [...g].sort((a, b) => a.created_at.localeCompare(b.created_at)));
}

/** What you've put into a job: the copy with more of it is the one to keep. */
export function workOn(j: DupJob): string[] {
  const w: string[] = [];
  if (j.status !== "saved") w.push(j.status);
  if (j.my_verdict) w.push("your verdict");
  const notes = Object.keys(j.feedback?.rows ?? {}).length;
  if (notes) w.push(`${notes} note${notes === 1 ? "" : "s"}`);
  if (j.draft_result) w.push("drafts");
  if (j.interview_result) w.push("interview prep");
  return w;
}

/** The copy to keep: the one with the most of your work, else the oldest. */
export function keeper<T extends DupJob>(group: T[]): T {
  return [...group].sort((a, b) => workOn(b).length - workOn(a).length || a.created_at.localeCompare(b.created_at))[0];
}

/** A job you already have with this ad link, if any. */
export function sameAd<T extends DupJob>(jobs: T[], url: string): T | undefined {
  if (!url.trim()) return undefined;
  const k = adUrlKey(url);
  return jobs.find((j) => j.url && adUrlKey(j.url) === k);
}
