import { describe, expect, it } from "vitest";
import { adForCheck, detectLanguage, jobKey, languageOk, passesFilters, pickForChecks, quickScore } from "@/lib/job-search";
import { adDetails, detectSource, htmlToText, readSource, workdayBase, workdayDetails, type Fetcher } from "@/lib/job-sources";

const S = { keywords: ["product owner", "AI engineer"], exclude: ["intern"], places: ["Zurich", "Switzerland"], remote_ok: true, languages: ["en"] };

describe("detectSource", () => {
  it("reads the board from ad links", () => {
    expect(detectSource("https://jobs.ashbyhq.com/deepjudge/5a1970b3?utm_source=x")).toEqual({ kind: "ashby", board: "deepjudge", company: "Deepjudge" });
    expect(detectSource("https://job-boards.greenhouse.io/digitalassetcorp/jobs/4312890009?gh_src=1", "Digital Asset")).toEqual({ kind: "greenhouse", board: "digitalassetcorp", company: "Digital Asset" });
    expect(detectSource("https://boards.greenhouse.io/embed/job_board?for=acme")?.board).toBe("acme");
    expect(detectSource("https://jobs.lever.co/spotify/abc")).toMatchObject({ kind: "lever", board: "spotify" });
    expect(detectSource("https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite/job/Switzerland-Remote/X_JR1?source=li")).toMatchObject({
      kind: "workday",
      board: "nvidia.wd5.myworkdayjobs.com/nvidia/NVIDIAExternalCareerSite",
    });
    expect(detectSource("https://juliusbaer.wd3.myworkdayjobs.com/en-US/External/job/Zurich/Platform-Owner_r-1")?.board).toBe("juliusbaer.wd3.myworkdayjobs.com/juliusbaer/External");
    expect(detectSource("https://wd3.myworkdaysite.com/en-US/recruiting/hamilton/hamilton_careers_medical/job/Zrich/X_JR-6097")?.board).toBe(
      "wd3.myworkdaysite.com/hamilton/hamilton_careers_medical",
    );
  });
  it("says no to other sites", () => {
    expect(detectSource("https://www.linkedin.com/jobs/view/123")).toBeNull();
    expect(detectSource("not a url")).toBeNull();
  });
});

describe("workdayBase", () => {
  it("builds the JSON and page addresses", () => {
    expect(workdayBase("nvidia.wd5.myworkdayjobs.com/nvidia/NVIDIAExternalCareerSite")).toEqual({
      api: "https://nvidia.wd5.myworkdayjobs.com/wday/cxs/nvidia/NVIDIAExternalCareerSite",
      page: "https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite",
      host: "nvidia.wd5.myworkdayjobs.com",
    });
    expect(workdayBase("wd3.myworkdaysite.com/hamilton/hamilton_careers_medical").page).toBe("https://wd3.myworkdaysite.com/recruiting/hamilton/hamilton_careers_medical");
    expect(() => workdayBase("evil.example.com/a/b")).toThrow();
  });
});

describe("htmlToText", () => {
  it("handles escaped HTML from Greenhouse", () => {
    expect(htmlToText("&lt;p&gt;Hello &amp;amp; welcome&lt;/p&gt;&lt;ul&gt;&lt;li&gt;Python&lt;/li&gt;&lt;li&gt;SQL&lt;/li&gt;&lt;/ul&gt;")).toBe("Hello & welcome\n\n- Python\n- SQL");
  });
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("readers", () => {
  it("Greenhouse lists without text, then reads one ad's text", async () => {
    const f: Fetcher = async (url) => {
      if (url === "https://boards-api.greenhouse.io/v1/boards/acme/jobs") return json({ jobs: [{ id: 7, title: "AI Engineer", absolute_url: "https://x/7", location: { name: "Zurich, Switzerland" }, first_published: "2027-01-01T00:00:00Z" }] });
      expect(url).toBe("https://boards-api.greenhouse.io/v1/boards/acme/jobs/7");
      return json({ id: 7, content: "&lt;p&gt;Build LLM apps&lt;/p&gt;" });
    };
    const src = { kind: "greenhouse" as const, board: "acme", company: "Acme" };
    const [a] = await readSource(f, src, []);
    expect(a).toMatchObject({ source: "greenhouse", source_id: "acme:7", title: "AI Engineer", location: "Zurich, Switzerland", text: "", remote: false });
    expect((await adDetails(f, src, a)).text).toBe("Build LLM apps");
  });

  it("Lever falls back to the EU region", async () => {
    const calls: string[] = [];
    const f: Fetcher = async (url) => {
      calls.push(url);
      if (url.startsWith("https://api.lever.co")) return json({ ok: false }, 404);
      return json([{ id: "a1", text: "Product Owner", hostedUrl: "https://jobs.eu.lever.co/x/a1", workplaceType: "remote", categories: { location: "Berlin" }, descriptionPlain: "Own the backlog." }]);
    };
    const [a] = await readSource(f, { kind: "lever", board: "x", company: "X" }, []);
    expect(calls[1]).toContain("api.eu.lever.co");
    expect(a).toMatchObject({ title: "Product Owner", remote: true, text: "Own the backlog." });
  });

  it("Ashby skips unlisted jobs", async () => {
    const f: Fetcher = async () => json({ jobs: [{ id: "1", title: "A", jobUrl: "u1", descriptionPlain: "t", isListed: true }, { id: "2", title: "B", jobUrl: "u2", isListed: false }] });
    const ads = await readSource(f, { kind: "ashby", board: "b", company: "B" }, []);
    expect(ads.map((a) => a.title)).toEqual(["A"]);
  });

  it("Workday searches per keyword, dedupes, then reads one ad's text", async () => {
    const posts: string[] = [];
    const board = "acme.wd3.myworkdayjobs.com/acme/External";
    const f: Fetcher = async (url, init) => {
      if (init?.method === "POST") {
        posts.push(JSON.parse(String(init.body)).searchText);
        return json({ total: 1, jobPostings: [{ title: "Senior Product Owner", externalPath: "/job/Zurich/PO_R1", locationsText: "Zurich" }] });
      }
      expect(url).toBe("https://acme.wd3.myworkdayjobs.com/wday/cxs/acme/External/job/Zurich/PO_R1");
      return json({ jobPostingInfo: { title: "Senior Product Owner", jobDescription: "<p>Own the roadmap</p>", location: "Zurich", startDate: "2027-01-02", externalUrl: "https://acme.wd3.myworkdayjobs.com/External/job/Zurich/PO_R1" } });
    };
    const ads = await readSource(f, { kind: "workday", board, company: "Acme" }, ["product owner", "ai engineer"]);
    expect(posts).toEqual(["product owner", "ai engineer"]);
    expect(ads).toHaveLength(1);
    expect(ads[0].url).toBe("https://acme.wd3.myworkdayjobs.com/External/job/Zurich/PO_R1");
    const full = await workdayDetails(f, board, ads[0]);
    expect(full.text).toBe("Own the roadmap");
  });

  it("reports a missing board clearly", async () => {
    await expect(readSource(async () => json({}, 404), { kind: "ashby", board: "nope", company: "N" }, [])).rejects.toThrow(/not found/);
  });
});

describe("filters", () => {
  it("keeps matching titles in the right place, or remote", () => {
    expect(passesFilters({ title: "Senior Product Owner (f/m/d)", location: "Zürich", remote: false }, S).keep).toBe(true);
    expect(passesFilters({ title: "Product Owner Intern", location: "Zurich", remote: false }, S).why).toBe("excluded");
    expect(passesFilters({ title: "Data Analyst", location: "Zurich", remote: false }, S).why).toBe("title");
    expect(passesFilters({ title: "AI Engineer", location: "Berlin", remote: false }, S).why).toBe("place");
    expect(passesFilters({ title: "AI Engineer", location: "Berlin", remote: true }, S).keep).toBe(true);
    expect(passesFilters({ title: "AI Engineer", location: "Berlin", remote: true }, { ...S, remote_ok: false }).keep).toBe(false);
  });
  it("matches whole words only", () => {
    expect(passesFilters({ title: "Maintainer", location: "Zurich", remote: false }, { ...S, keywords: ["ai"] }).keep).toBe(false);
  });
});

describe("language", () => {
  const en = "You will work with the team and our partners. You are the owner of the product and will lead the roadmap with the team and the stakeholders for the platform. ".repeat(3);
  const de = "Sie arbeiten mit dem Team und die Partner. Wir suchen eine Person mit Erfahrung und Sie sind für die Plattform und das Produkt verantwortlich bei uns. ".repeat(3);
  it("tells English from German", () => {
    expect(detectLanguage(en)).toBe("en");
    expect(detectLanguage(de)).toBe("de");
    expect(detectLanguage("too short")).toBeNull();
  });
  it("keeps ads of unknown language", () => {
    expect(languageOk(null, S)).toBe(true);
    expect(languageOk("de", S)).toBe(false);
    expect(languageOk("de", { ...S, languages: [] })).toBe(true);
  });
});

describe("quickScore and picks", () => {
  it("scores the share of specific terms your material mentions", () => {
    const q = quickScore("We use Python, Azure and Kubernetes. Experience with LLM and RAG.", "I built RAG apps with Python on Azure.");
    expect(q.matched).toEqual(expect.arrayContaining(["Python", "Azure", "RAG"]));
    expect(q.missing).toEqual(expect.arrayContaining(["Kubernetes", "LLM"]));
    expect(q.score).toBeGreaterThan(0.4);
    expect(q.score).toBeLessThan(0.8);
  });
  it("picks the best ads with enough text, within budget", () => {
    const long = "x".repeat(500);
    const ads = [
      { id: "a", score: 0.3, text: long },
      { id: "b", score: 0.9, text: long },
      { id: "c", score: 0.95, text: "short" },
      { id: "d", score: 0.1, text: long },
      { id: "e", score: 0.5, text: long },
    ];
    expect(pickForChecks(ads, 2).map((a) => a.id)).toEqual(["b", "e"]);
    expect(pickForChecks(ads, 0)).toEqual([]);
  });
  it("keys a job by company and title", () => {
    expect(jobKey("Hilti Corporation", "Solution Owner AI & Analytics")).toBe(jobKey("hilti corporation", "Solution Owner  AI  Analytics"));
  });
  it("puts the board's title and company first for the fit check", () => {
    expect(adForCheck({ title: "PO", company: "Acme", location: "Zurich", ad: "Text" })).toBe("PO\nAcme · Zurich\n\nText");
  });
});

import { adUrlKey, titleKey } from "@/lib/job-search";
describe("finding jobs you already have", () => {
  it("the same ad with a language segment and a tracking query is one ad", () => {
    expect(adUrlKey("https://wd3.myworkdaysite.com/en-US/recruiting/hamilton/hamilton_careers_medical/job/Zrich---Technopark/Product-Lead_JR-6097?source=LinkedIn")).toBe(
      adUrlKey("https://wd3.myworkdaysite.com/recruiting/hamilton/hamilton_careers_medical/job/Zrich---Technopark/Product-Lead_JR-6097"),
    );
    expect(adUrlKey("https://jobs.ashbyhq.com/deepjudge/5a19?utm_source=x")).toBe("jobs.ashbyhq.com/deepjudge/5a19");
    expect(adUrlKey("https://jobs.ashbyhq.com/deepjudge/5a19")).not.toBe(adUrlKey("https://jobs.ashbyhq.com/deepjudge/2b88"));
  });
  it("same site and title match even when the titles carry different extras", () => {
    expect(titleKey("https://wd3.myworkdaysite.com/a", "Product Lead Smart Service Platform 80 - 100 % (w/m/d)")).toBe(
      titleKey("https://wd3.myworkdaysite.com/b", "Product Lead Smart Service Platform"),
    );
    expect(titleKey("https://juliusbaer.wd3.myworkdayjobs.com/x", "Platform Owner 100% (f/m/d)")).not.toBe(titleKey("https://other.com/x", "Platform Owner 100% (f/m/d)"));
  });
});

import { suggestRoles } from "@/lib/job-search";
describe("suggestRoles", () => {
  it("turns your CV names, Best for lines and good jobs into clean role titles", () => {
    expect(
      suggestRoles(
        ["AI Engineer", "Technical Product Owner", "LinkedIn", "Scientific AI Platform Expert (tailored)"],
        ["AI engineer", "Product owner"],
        ["Senior Product Manager (Healthcare)", "Platform Owner 100% (f/m/d)", "Applied AI Engineer – Zurich"],
        ["product owner"],
      ),
    ).toEqual(["ai engineer", "technical product owner", "product manager", "platform owner", "applied ai engineer"]);
  });
});

describe("Adzuna", () => {
  it("searches once per role, marks ads as excerpts, and asks for a key when there is none", async () => {
    const urls: string[] = [];
    const f: Fetcher = async (url) => {
      urls.push(url);
      return json({ results: [{ id: 42, title: "<strong>Product Owner</strong> AI", description: "Own the backlog&hellip;", redirect_url: "https://www.adzuna.ch/land/ad/42", created: "2027-01-01T00:00:00Z", company: { display_name: "Acme AG" }, location: { display_name: "Zürich" } }] });
    };
    const ads = await readSource(f, { kind: "adzuna", board: "ch", company: "All companies (Adzuna)" }, ["product owner", "ai engineer"], { adzuna: { id: "i", key: "k" } });
    expect(urls).toHaveLength(2);
    expect(urls[0]).toContain("/jobs/ch/search/1?");
    expect(urls[0]).toContain("what_phrase=product+owner");
    expect(ads).toEqual([expect.objectContaining({ source: "adzuna", source_id: "ch:42", title: "Product Owner AI", company: "Acme AG", location: "Zürich", text: "Own the backlog…", partial: true })]);
    await expect(readSource(f, { kind: "adzuna", board: "ch", company: "x" }, ["a"])).rejects.toThrow(/Adzuna key/);
  });
});
