import { describe, expect, it } from "vitest";
import { chipsOf, structureCv } from "../src/lib/cv-structure";

const cv = `Alex Example
Digital Product Lead · AI and research products
alex@example.com · linkedin.com/in/alex-example
Experience
Product Lead
Example Research AG, Lausanne · Jan 2020 – Present
- Owned the roadmap for a nutrition app used in 3 countries
- Ran sprint planning in Jira for a team of 6
Full-stack Developer 2016 – 2019
Studio Example, Zürich
• Built React and FastAPI apps
EDUCATION
Master's in Informatics
University of Lugano · 2014 – 2016
Skills
Python, TypeScript, React · FastAPI | Docker
Languages
English C2, German B1`;

describe("structureCv", () => {
  const p = structureCv(cv);

  it("reads the header", () => {
    expect(p.name?.text).toBe("Alex Example");
    expect(p.headline?.text).toContain("Digital Product Lead");
    expect(p.contact.map((c) => c.text)).toEqual(["alex@example.com · linkedin.com/in/alex-example"]);
  });

  it("groups roles with their dates and points", () => {
    const exp = p.sections.find((s) => s.title === "Experience")!;
    expect(exp.kind).toBe("entries");
    expect(exp.entries).toHaveLength(2);
    expect(exp.entries[0]).toMatchObject({ title: { text: "Product Lead" }, subtitle: { text: "Example Research AG, Lausanne" }, dates: "Jan 2020 – Present" });
    expect(exp.entries[0].bullets.map((b) => b.n)).toEqual([7, 8]);
    expect(exp.entries[1]).toMatchObject({ title: { text: "Full-stack Developer" }, subtitle: { text: "Studio Example, Zürich" }, dates: "2016 – 2019" });
    expect(exp.entries[1].bullets[0].text).toBe("Built React and FastAPI apps");
  });

  it("recognises capitalised headings and chip sections", () => {
    expect(p.sections.map((s) => s.title)).toEqual(["Experience", "EDUCATION", "Skills", "Languages"]);
    expect(p.sections[1].entries[0].dates).toBe("2014 – 2016");
    expect(p.sections[2].kind).toBe("chips");
    expect(chipsOf(p.sections[2].items[0].text)).toEqual(["Python", "TypeScript", "React", "FastAPI", "Docker"]);
  });

  it("keeps every line exactly once, with its number", () => {
    const ns = [
      p.name, p.headline, ...p.contact, ...p.summary,
      ...p.sections.flatMap((s) => [...s.items, ...s.entries.flatMap((e) => [e.title, e.subtitle, ...e.bullets])]),
    ].filter(Boolean).map((x) => x!.n);
    const headingNs = p.sections.map((s) => s.n);
    const all = [...new Set([...ns, ...headingNs])].sort((a, b) => a - b);
    expect(all).toEqual(Array.from({ length: 18 }, (_, i) => i + 1));
  });

  it("handles German CVs", () => {
    const de = structureCv("Max Muster\nBERUFSERFAHRUNG\nProduktmanager\nBeispiel AG · 03/2019 – heute\n- Roadmap verantwortet\nSprachkenntnisse\nDeutsch C2, Englisch C1");
    expect(de.sections[0].entries[0].dates).toBe("03/2019 – heute");
    expect(de.sections[1].kind).toBe("chips");
  });

  it("still shows text with no headings", () => {
    const plain = structureCv("Name\nLine one about me\nLine two about me\nAnother point");
    expect(plain.name?.text).toBe("Name");
    expect(plain.sections[0].items.map((i) => i.text)).toEqual(["Another point"]);
  });
});
