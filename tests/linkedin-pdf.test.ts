import { describe, expect, it } from "vitest";
import { linkedInPdfToText, type PdfItem } from "../src/lib/linkedin-pdf";
import { structureCv } from "../src/lib/cv-structure";

// Made-up profile laid out like LinkedIn's "Save to PDF": sidebar at x=22, main column at x=224.
const S = (str: string, y: number, size = 10.5): PdfItem => ({ str, x: 22, y, size });
const M = (str: string, y: number, size: number): PdfItem => ({ str, x: 224, y, size });

const page1: PdfItem[] = [
  S("Contact", 738, 13), S("alex.example@gmail.co", 718), S("m", 706), S("www.linkedin.com/in/alex-", 681, 11), S("example-123", 667, 11), S(" (LinkedIn)", 667, 11),
  S("Top Skills", 632, 13), S("User Stories", 612), S("Scrum", 594),
  S("Publications", 453, 13), S("A long paper title that", 433), S("wraps onto two lines", 421),
  M("Alex Example", 726, 26), M("AI Engineer → Product Owner | Research to", 705, 12), M("product", 691, 12), M("Zurich, Switzerland", 675, 12),
  M("Summary", 638, 15.75), M("I build digital products end-", 612, 12), M("to-end for research teams.", 594, 12),
  M("Experience", 361, 15.75),
  M("Acme Research", 330, 12), M("10 years 3 months", 314, 10.5),
  M("Senior Engineer", 292, 11.5), M("May 2025 - Present (1 year 8 months)", 278, 10.5), M("Lausanne, Switzerland", 263, 10.5),
  M("Prototyping Specialist", 228, 11.5), M("January 2023 - April 2025 (2 years 4 months)", 214, 10.5), M("Lausanne, Switzerland", 199, 10.5),
  M("Worked on 3 products in Scrum teams, owning", 178, 10.5), M("delivery from research to launch.", 160, 10.5),
  M("Built a GenAI research assistant.", 124, 10.5),
  M("Page 1 of 2", 14, 9),
];
const page2: PdfItem[] = [
  M("Consultant", 739, 11.5), M("October 2016 - December 2022 (6 years 3 months)", 724, 10.5), M("Zurich", 709, 10.5),
  M("Embedded at Acme Research.", 688, 10.5),
  M("Globex", 650, 12), M("Developer", 634, 11.5), M("March 2006 - May 2006 (3 months)", 619, 10.5),
  M("• Built billing systems", 600, 10.5), M("• Ran Linux hosting and", 582, 10.5), M("monitoring", 564, 10.5),
  M("Education", 483, 15.75),
  M("Example University", 457, 12), M("Master's Degree, Informatics · (2010 - 2012)", 439, 10.5),
  M("Other School", 406, 12), M("Bachelor's Degree, Engineering", 388, 10.5),
  M("Page 2 of 2", 14, 9),
];

describe("LinkedIn PDF by layout", () => {
  const text = linkedInPdfToText([page1, page2])!;

  it("puts the header first and rejoins wrapped lines", () => {
    expect(text.split("\n").slice(0, 5)).toEqual([
      "Alex Example",
      "AI Engineer → Product Owner | Research to product",
      "Zurich, Switzerland",
      "alex.example@gmail.com",
      "www.linkedin.com/in/alex-example-123",
    ]);
    expect(text).toContain("Summary\nI build digital products end-to-end for research teams.");
    expect(text).not.toMatch(/Page \d of|10 years 3 months|\(1 year/);
  });

  it("gives every role its company, place and dates, across page breaks", () => {
    expect(text).toContain("Senior Engineer\nAcme Research · Lausanne, Switzerland · May 2025 - Present\nPrototyping Specialist");
    expect(text).toContain(
      "Prototyping Specialist\nAcme Research · Lausanne, Switzerland · January 2023 - April 2025\n- Worked on 3 products in Scrum teams, owning delivery from research to launch.\n- Built a GenAI research assistant.",
    );
    expect(text).toContain("Consultant\nAcme Research · Zurich · October 2016 - December 2022\n- Embedded at Acme Research.");
    expect(text).toContain("Developer\nGlobex · March 2006 - May 2006\n- Built billing systems\n- Ran Linux hosting and monitoring");
  });

  it("reads education, with and without dates, and moves the sidebar to the end", () => {
    expect(text).toContain("Education\nMaster's Degree, Informatics\nExample University · 2010 - 2012\nBachelor's Degree, Engineering · Other School");
    expect(text).toMatch(/Skills\nUser Stories\nScrum\n\nPublications\nA long paper title that wraps onto two lines$/);
  });

  it("shows as a profile with dated entries", () => {
    const p = structureCv(text);
    expect(p.name?.text).toBe("Alex Example");
    const exp = p.sections.find((s) => s.title === "Experience")!;
    expect(exp.entries.map((e) => e.title?.text)).toEqual(["Senior Engineer", "Prototyping Specialist", "Consultant", "Developer"]);
  });

  it("leaves other PDFs to the normal reader", () => {
    expect(linkedInPdfToText([[M("Jane Doe", 700, 12), M("Some CV text", 680, 10)]])).toBeNull();
  });
});
