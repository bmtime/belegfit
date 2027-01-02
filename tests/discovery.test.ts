import { describe, expect, it } from "vitest";
import { jobLinkInfo, markLinks, titleSimilarity, unwrap } from "@/lib/alert-import";
import { boardFromUrl, boardsFromIndexPage, discoverStep, freshState, needsWork } from "@/lib/discovery";
import { detectSource, isSwiss, parsePersonioXml, probeBoard, readSource, type Fetcher } from "@/lib/job-sources";
import { mergeRuns, swissOnly, type RunSummary } from "@/lib/search-run";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("isSwiss", () => {
  it("knows Swiss places in any language and the country code", () => {
    for (const l of ["Zürich", "Zurich, Switzerland", "Genève", "Remote - Schweiz", "Basel, CH", "Lausanne (Hybrid)", "St. Gallen"]) expect(isSwiss(l), l).toBe(true);
    expect(isSwiss("", "CH")).toBe(true);
    for (const l of ["Berlin", "Baden-Baden", "Bernau", "London", "Chicago", "Zugspitze"]) expect(isSwiss(l), l).toBe(false);
  });
  it("searching only Swiss places", () => {
    expect(swissOnly(["Zurich", "Switzerland", "Remote"])).toBe(true);
    expect(swissOnly(["Zurich", "Berlin"])).toBe(false);
    expect(swissOnly([])).toBe(false);
  });
});

describe("boards from Common Crawl links", () => {
  it("takes the board name and skips other pages", () => {
    expect(boardFromUrl("greenhouse", "https://boards.greenhouse.io/Stripe/jobs/123")).toBe("stripe");
    expect(boardFromUrl("greenhouse", "https://boards.greenhouse.io/embed/job_board?for=acme")).toBe("acme");
    expect(boardFromUrl("greenhouse", "https://boards.greenhouse.io/robots.txt")).toBeNull();
    expect(boardFromUrl("lever", "https://jobs.lever.co/Palantir/abc")).toBe("Palantir");
    expect(boardFromUrl("smartrecruiters", "https://jobs.smartrecruiters.com/NestleSA/7430")).toBe("NestleSA");
    expect(boardFromUrl("workable", "https://apply.workable.com/j/ABC123")).toBeNull();
    expect(boardFromUrl("personio", "https://acme.jobs.personio.de/job/1")).toBe("acme.jobs.personio.de");
    expect(boardFromUrl("recruitee", "https://www.recruitee.com/pricing")).toBeNull();
    expect(boardFromUrl("recruitee", "https://acme.recruitee.com/o/x")).toBe("acme");
  });
  it("reads an index page, one board per company", () => {
    const body = ['{"url": "https://jobs.ashbyhq.com/deepjudge/1"}', '{"url": "https://jobs.ashbyhq.com/deepjudge/2"}', '{"url": "https://jobs.ashbyhq.com/enzian"}', "not json"].join("\n");
    expect(boardsFromIndexPage("ashby", body)).toEqual(["deepjudge", "enzian"]);
  });
  it("a round is due at first, then a month after it ends", () => {
    const s = freshState("CC-MAIN-2026-51", new Date("2027-01-01"));
    expect(needsWork(null)).toBe(true);
    expect(needsWork(s)).toBe(true);
    expect(needsWork({ ...s, done_at: "2027-01-02T00:00:00Z" }, new Date("2027-01-10").getTime())).toBe(false);
    expect(needsWork({ ...s, done_at: "2027-01-02T00:00:00Z" }, new Date("2027-02-10").getTime())).toBe(true);
  });
});

describe("new job boards", () => {
  it("detects their links", () => {
    expect(detectSource("https://jobs.smartrecruiters.com/NestleSA/743999?trid=1")).toMatchObject({ kind: "smartrecruiters", board: "NestleSA" });
    expect(detectSource("https://apply.workable.com/acme/j/ABC/")).toMatchObject({ kind: "workable", board: "acme" });
    expect(detectSource("https://acme.jobs.personio.de/job/12")).toMatchObject({ kind: "personio", board: "acme.jobs.personio.de" });
    expect(detectSource("https://acme.recruitee.com/o/product-owner")).toMatchObject({ kind: "recruitee", board: "acme" });
  });
  it("parses Personio's XML feed", () => {
    const xml = `<workzag-jobs><position><id>12</id><office>Zürich</office><additionalOffices><office>Berlin</office></additionalOffices><name>Product Owner &amp; Lead</name>
      <jobDescriptions><jobDescription><name>Your tasks</name><value><![CDATA[<p>Own the <b>backlog</b></p>]]></value></jobDescription></jobDescriptions><createdAt>2026-12-20T10:00:00+00:00</createdAt></position></workzag-jobs>`;
    expect(parsePersonioXml(xml)).toEqual([{ id: "12", name: "Product Owner & Lead", offices: ["Zürich", "Berlin"], createdAt: "2026-12-20T10:00:00+00:00", text: "Your tasks\nOwn the backlog" }]);
  });
  it("SmartRecruiters filters by country and pages", async () => {
    const urls: string[] = [];
    const f: Fetcher = async (url) => {
      urls.push(url);
      return json({ totalFound: 1, content: [{ id: "9", name: "AI Engineer", company: { name: "Nestlé" }, location: { city: "Vevey", country: "ch" } }] });
    };
    const [a] = await readSource(f, { kind: "smartrecruiters", board: "Nestle", company: "" }, [], { country: "ch" });
    expect(urls[0]).toContain("country=ch");
    expect(a).toMatchObject({ company: "Nestlé", location: "Vevey, Switzerland", url: "https://jobs.smartrecruiters.com/Nestle/9", text: "" });
  });
  it("probes a board for Swiss jobs", async () => {
    const f: Fetcher = async (url) => {
      if (url.endsWith("/boards/acme")) return json({ name: "Acme AG" });
      return json({ jobs: [{ id: 1, title: "A", location: { name: "Zurich" } }, { id: 2, title: "B", location: { name: "New York" } }] });
    };
    expect(await probeBoard(f, "greenhouse", "acme")).toEqual({ total: 2, swiss: 1, company: "Acme AG" });
  });
});

describe("alert emails", () => {
  it("finds job links and unwraps mail redirects", () => {
    expect(jobLinkInfo("https://www.linkedin.com/comm/jobs/view/4123456789/?trackingId=x")).toMatchObject({ source: "linkedin", id: "4123456789", url: "https://www.linkedin.com/jobs/view/4123456789/" });
    expect(jobLinkInfo("https://ch.indeed.com/rc/clk/dl?jk=0123456789abcdef&from=ja")).toMatchObject({ source: "indeed", id: "0123456789abcdef" });
    expect(unwrap("https://eur01.safelinks.protection.outlook.com/?url=https%3A%2F%2Fwww.linkedin.com%2Fjobs%2Fview%2F4000000001%2F&data=x")).toBe("https://www.linkedin.com/jobs/view/4000000001/");
    expect(jobLinkInfo("https://www.linkedin.com/comm/notifications/settings")).toBeNull();
    expect(jobLinkInfo("https://jobs.ashbyhq.com/deepjudge/5a1970b3")).toMatchObject({ source: "board" });
  });
  it("marks links in the email, one number per job", () => {
    const html = `<a href="https://www.linkedin.com/comm/jobs/view/4123456789/?a=1"><img></a><a href="https://www.linkedin.com/comm/jobs/view/4123456789/?a=2">Senior Product Owner</a><p>Acme · Zürich</p><a href="https://www.linkedin.com/comm/jobs/view/4123456789/">View job</a><a href="https://linkedin.com/unsub">Unsubscribe</a>`;
    const { text, links } = markLinks({ html });
    expect(links).toHaveLength(1);
    expect(links[0].text).toBe("Senior Product Owner");
    expect(text).toContain("Senior Product Owner [L1]");
    expect(text).not.toContain("[L2]");
  });
  it("matches titles across sites", () => {
    expect(titleSimilarity("Senior Product Owner (m/w/d)", "Senior Product Owner")).toBe(1);
    expect(titleSimilarity("Product Owner AI", "Data Engineer")).toBe(0);
  });
});

describe("search in parts", () => {
  const part = (p: Partial<RunSummary>): RunSummary => ({ at: "t", sources: [], new: 0, seen: 0, in_jobs: 0, checks: 0, budget_left: 0, ...p });
  it("adds later parts of the same run", () => {
    const a = part({ new: 3, directory: { boards: 900, read: 600, found: 40, kept: 5, errors: 1 }, next_offset: 600 });
    const b = part({ new: 2, checks: 4, budget_left: 1, directory: { boards: 900, read: 300, found: 20, kept: 2, errors: 0 }, next_offset: null });
    expect(mergeRuns(a, b)).toMatchObject({ new: 5, checks: 4, budget_left: 1, next_offset: null, directory: { read: 900, found: 60, kept: 7, errors: 1 } });
    expect(mergeRuns(part({ at: "older", new: 9 }), b).new).toBe(2);
  });
});

describe("discoverStep", () => {
  it("lists boards from the index, then checks them", async () => {
    const boards = new Map<string, { id: string; kind: string; board: string; status: string; patch?: Record<string, unknown> }>();
    const q = (table: string) => {
      const state: { filters: [string, unknown][]; op?: string; patch?: Record<string, unknown>; rows?: { kind: string; board: string }[]; head?: boolean } = { filters: [] };
      const api: Record<string, unknown> = {};
      const result = () => {
        if (table !== "company_boards") return { data: null, error: null };
        if (state.op === "upsert") {
          for (const r of state.rows!) if (!boards.has(`${r.kind}|${r.board}`)) boards.set(`${r.kind}|${r.board}`, { id: `${r.kind}|${r.board}`, kind: r.kind, board: r.board, status: "new" });
          return { error: null };
        }
        let rows = [...boards.values()];
        for (const [k, v] of state.filters) rows = rows.filter((r) => (Array.isArray(v) ? v.includes((r as Record<string, unknown>)[k]) : (r as Record<string, unknown>)[k] === v));
        if (state.op === "update") {
          for (const r of rows) Object.assign(r, state.patch);
          return { error: null };
        }
        return state.head ? { count: rows.length, error: null } : { data: rows, error: null };
      };
      Object.assign(api, {
        select: (_: string, o?: { head?: boolean }) => ((state.head = !!o?.head), api),
        upsert: (rows: { kind: string; board: string }[]) => ((state.op = "upsert"), (state.rows = rows), api),
        update: (patch: Record<string, unknown>) => ((state.op = "update"), (state.patch = patch), api),
        eq: (k: string, v: unknown) => (state.filters.push([k, v]), api),
        in: (k: string, v: unknown[]) => (state.filters.push([k, v]), api),
        order: () => api,
        limit: () => api,
        then: (res: (x: unknown) => void) => res(result()),
      });
      return api;
    };
    const db = { from: q } as never;
    const f: Fetcher = async (url) => {
      if (url.endsWith("collinfo.json")) return json([{ id: "CC-MAIN-2026-47" }, { id: "CC-MAIN-2026-51" }]);
      if (url.includes("index.commoncrawl.org")) {
        const u = new URL(url);
        if (u.searchParams.get("url") !== "jobs.ashbyhq.com/") return json({ pages: 0 });
        if (u.searchParams.get("showNumPages")) return json({ pages: 1 });
        return new Response('{"url":"https://jobs.ashbyhq.com/deepjudge/1"}\n{"url":"https://jobs.ashbyhq.com/acme"}\n');
      }
      if (url.includes("/job-board/deepjudge")) return json({ jobs: [{ id: "1", title: "A", location: "Zurich", jobUrl: "u" }] });
      return json({ jobs: [{ id: "2", title: "B", location: "Paris", jobUrl: "u" }] });
    };
    const r = await discoverStep(db, "me", f, null, 200_000);
    expect(r.state.crawl).toBe("CC-MAIN-2026-51");
    expect(r.listed).toBe(2);
    expect(r.checked).toBe(2);
    expect(r.swissNew).toBe(1);
    expect(r.more).toBe(false);
    expect(r.state.done_at).toBeTruthy();
    expect(boards.get("ashby|deepjudge")).toMatchObject({ status: "swiss", swiss_jobs: 1 });
    expect(boards.get("ashby|acme")).toMatchObject({ status: "none" });
  });
});

describe("Gmail script", () => {
  it("carries the URL and key, and stores only a hash", async () => {
    const { gmailScript } = await import("@/components/InboxView");
    const { hashKey, newInboundKey } = await import("@/lib/inbound");
    const key = newInboundKey();
    const s = gmailScript("https://belegfit.example", key);
    expect(s).toContain('const BELEGFIT_URL = "https://belegfit.example/api/inbound";');
    expect(s).toContain(`const KEY = "${key}";`);
    expect(s).toContain("from:jobalerts-noreply@linkedin.com");
    expect(s).toContain('const EVERY = "day";');
    expect(gmailScript("https://x", key, "week")).toContain('const EVERY = "week";');
    expect(hashKey(key)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashKey(key)).not.toContain(key);
  });
});
