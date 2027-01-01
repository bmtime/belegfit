import { describe, expect, it } from "vitest";
import { fileBase, groupRoles, toDoc, toDocx, toHtml } from "../src/lib/cv-export";

const CV = `Alex Example

Product Owner | AI & Full Stack

Zurich, Switzerland  |  alex@example.com  |  github.com/alex

PROFILE

Builds digital products from research to production.

CORE COMPETENCIES

Product & Delivery

Backlog management, user stories, Scrum, Jira

Technical Skills

Python, React, FastAPI

PROFESSIONAL EXPERIENCE

Acme Research  |  Switzerland

Senior Engineer  May 2025 – Present

Prototyping Specialist  Jan 2023 – Apr 2025

Led the dairy optimization platform for the Brazil market, from discovery through deployment, with a farm trial underway.

EDUCATION

MSc Informatics - Example University, 2012–2015

LANGUAGES

English (fluent)  |  Thai (native)`;

describe("CV export", () => {
  const doc = toDoc(CV);
  it("keeps every part of the CV, with competency groups and dated roles", () => {
    expect(doc.name).toBe("Alex Example");
    expect(doc.contact[0]).toContain("alex@example.com");
    const comp = doc.sections.find((s) => s.title === "Core competencies")!;
    expect(comp.groups).toEqual([
      { label: "Product & Delivery", text: "Backlog management, user stories, Scrum, Jira" },
      { label: "Technical Skills", text: "Python, React, FastAPI" },
    ]);
    const exp = doc.sections.find((s) => s.title === "Professional experience")!;
    expect(exp.entries[0].dates).toBe("Jan 2023 – Present");
    expect(exp.entries[0].roles?.map((r) => r.dates)).toEqual(["May 2025 – Present", "Jan 2023 – Apr 2025"]);
    expect(exp.entries[0].bullets[0]).toMatch(/^Led the dairy/);
    expect(fileBase(doc, "Technical Product Owner")).toBe("Alex_Example_CV_Technical_Product_Owner");
  });
  it("makes a Word file and a print page for each template", async () => {
    for (const t of ["modern", "classic", "compact", "two-column"] as const) {
      const blob = await toDocx(doc, t);
      expect(blob.size).toBeGreaterThan(5000);
      const html = toHtml(doc, t, "x");
      expect(html).toContain("Backlog management, user stories, Scrum, Jira");
      expect(html).not.toMatch(/<script/);
    }
  });
});


describe("several titles at one employer", () => {
  const base = [
    { title: "Acme  |  Zurich", subtitle: "Senior Engineer", dates: "May 2025 – Present", bullets: [] as string[] },
    { title: "Engineer", subtitle: "", dates: "Jan 2023 – Apr 2025", bullets: [] as string[] },
    { title: "Consultant", subtitle: "", dates: "Oct 2016 – Dec 2022", bullets: ["Built things"] },
    { title: "Other Co", subtitle: "Developer", dates: "2015 – 2016", bullets: ["Did stuff"] },
  ];
  it("puts one shared list under the employer, with the full span", () => {
    const g = groupRoles(base);
    expect(g).toHaveLength(2);
    expect(g[0].title).toBe("Acme | Zurich");
    expect(g[0].dates).toBe("Oct 2016 – Present");
    expect(g[0].roles?.map((r) => r.title)).toEqual(["Senior Engineer", "Engineer", "Consultant"]);
    expect(g[0].bullets).toEqual(["Built things"]);
    expect(g[0].roles?.every((r) => !r.bullets.length)).toBe(true);
    expect(g[1].roles).toBeUndefined();
  });
  it("keeps bullets with their own title when they are split", () => {
    const split = base.map((e, i) => (i === 0 ? { ...e, bullets: ["AI work"] } : e));
    const g = groupRoles(split);
    expect(g[0].bullets).toEqual([]);
    expect(g[0].roles?.[0].bullets).toEqual(["AI work"]);
    expect(g[0].roles?.[2].bullets).toEqual(["Built things"]);
  });
});

describe("a short heading after a job's points", () => {
  it("starts its own block", () => {
    const doc = toDoc(`Alex Example\n\nPROFESSIONAL EXPERIENCE\n\nOther Co\n\nDeveloper  2015 – 2016\n\nBuilt a new core backend agent and delivered features for users.\n\nEarlier Career\n\nSoftware engineering and support roles at two companies in Thailand.\n\nEDUCATION\n\nMSc Informatics, 2012–2015`);
    const exp = doc.sections.find((s) => /experience/i.test(s.title))!;
    expect(exp.entries.map((e) => e.title)).toEqual(["Other Co", "Earlier Career"]);
    expect(exp.entries[0].bullets).toHaveLength(1);
    expect(exp.entries[1].bullets[0]).toMatch(/^Software engineering/);
  });
});
