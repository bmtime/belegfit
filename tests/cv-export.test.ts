import { describe, expect, it } from "vitest";
import { fileBase, toDoc, toDocx, toHtml } from "../src/lib/cv-export";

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
    expect(exp.entries.map((e) => e.dates)).toEqual(["May 2025 – Present", "Jan 2023 – Apr 2025"]);
    expect(exp.entries[1].bullets[0]).toMatch(/^Led the dairy/);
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
