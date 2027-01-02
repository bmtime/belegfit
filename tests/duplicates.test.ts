import { describe, expect, it } from "vitest";
import { findDuplicates, keeper, sameAd, workOn, type DupJob } from "@/lib/duplicates";

const j = (o: Partial<DupJob> & { id: string }): DupJob => ({ url: null, company: null, title: null, created_at: "2027-01-01T00:00:00Z", status: "saved", ...o });

const hamOld = j({ id: "h1", company: "Hamilton Medical AG", title: "Product Lead Smart Service Platform", url: "https://wd3.myworkdaysite.com/en-US/recruiting/hamilton/c/job/Z/PL_JR-6097?source=LinkedIn", feedback: { rows: { a: {} } } });
const hamNew = j({ id: "h2", company: "Hamilton Medical", title: "Product Lead Smart Service Platform 80 - 100 % (w/m/d)", url: "https://wd3.myworkdaysite.com/recruiting/hamilton/c/job/Z/PL_JR-6097", created_at: "2027-01-02T08:00:00Z" });
const jbOld = j({ id: "b1", company: "Julius Baer Bank (BJB Bank Julius Baer & Co. Ltd.)", title: "Platform Owner 100% (f/m/d)" });
const jbNew = j({ id: "b2", company: "Julius Baer", title: "Platform Owner 100% (f/m/d)", created_at: "2027-01-02T08:00:00Z" });
const other = j({ id: "o", company: "Hilti", title: "Platform Owner", url: "https://jobs.hilti.com/1" });

describe("findDuplicates", () => {
  it("finds this morning's two duplicates and nothing else", () => {
    const g = findDuplicates([hamNew, jbNew, other, hamOld, jbOld]);
    expect(g.map((x) => x.map((y) => y.id))).toEqual([
      ["h1", "h2"],
      ["b1", "b2"],
    ]);
  });
  it("respects 'not the same job'", () => {
    expect(findDuplicates([jbOld, { ...jbNew, feedback: { distinct_from: ["b1"] } }])).toEqual([]);
  });
  it("suggests keeping the copy with your work, else the oldest", () => {
    expect(keeper([hamNew, hamOld]).id).toBe("h1");
    expect(keeper([jbNew, jbOld]).id).toBe("b1");
    expect(workOn(hamOld)).toEqual(["1 note"]);
  });
  it("spots an ad you already checked from its link", () => {
    expect(sameAd([hamOld, other], "https://wd3.myworkdaysite.com/recruiting/hamilton/c/job/Z/PL_JR-6097")?.id).toBe("h1");
    expect(sameAd([hamOld], "")).toBeUndefined();
  });
});
