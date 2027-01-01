import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { buildCvFromExport, importLinkedInZip, parseCsv } from "../src/lib/linkedin-export";
import { structureCv } from "../src/lib/cv-structure";

const FILES = {
  "Profile.csv": `First Name,Last Name,Maiden Name,Address,Birth Date,Headline,Summary,Industry,Zip Code,Geo Location,Twitter Handles,Websites,Instant Messengers
Alex,Example,,Secret Street 1,"Jan 1, 1990",Fullstack and AI Engineer,"I build AI products.
I bridge science and business.",Research,8800,"Thalwil, Switzerland",,,`,
  "Positions.csv": `Company Name,Title,Description,Location,Started On,Finished On
Acme R&D,Digital Prototyping Specialist,"Led 4 product launches with scientists, marketing and IT.
• Built an LLM report generator
• Ran sprint planning in Jira","Lausanne, Switzerland",Jan 2023,
Acme R&D,External Consultant,"Built web apps for research teams.",Lausanne,Mar 2016,Dec 2022`,
  "Education.csv": `School Name,Start Date,End Date,Notes,Degree Name,Activities
Università della Svizzera italiana,2010,2012,"Major in Intelligent Systems: machine learning, data mining",Master's Degree in Informatics,`,
  "Skills.csv": `Name
Python
React
Machine Learning
Product Management`,
  "Languages.csv": `Name,Proficiency
English,Full professional proficiency
German,Elementary proficiency`,
  "Connections.csv": `Notes:
"When exporting your connection data..."

First Name,Last Name,URL,Email Address,Company,Position,Connected On
Pat,Friend,https://x,pat@example.com,Co,CEO,01 Jan 2020`,
  "messages.csv": `FROM,TO,CONTENT\nA,B,private`,
};

const zip = (files: Record<string, string>) => zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [`Basic_LinkedInDataExport/${k}`, strToU8(v)])));

describe("LinkedIn data export", () => {
  it("parses quoted CSV with commas, quotes and line breaks", () => {
    expect(parseCsv('a,b\n"x, y","he said ""hi""\nbye"')).toEqual([["a", "b"], ["x, y", 'he said "hi"\nbye']]);
  });

  it("builds CV text from the profile files and skips everything else", () => {
    const r = importLinkedInZip(zip(FILES));
    expect(r.name).toBe("Alex Example");
    expect(r.missing).toEqual([]);
    expect(r.found.positions).toBe(2);
    // Personal fields and non-profile files are never used.
    expect(r.text).not.toMatch(/Secret Street|1990|8800|Pat|private/);
    expect(r.text).toContain("Digital Prototyping Specialist\nAcme R&D · Lausanne, Switzerland · Jan 2023 – Present\n- Led 4 product launches");
    expect(r.text).toContain("- Built an LLM report generator\n- Ran sprint planning in Jira");
    expect(r.text).toContain("Master's Degree in Informatics\nUniversità della Svizzera italiana · 2010 – 2012\n- Major in Intelligent Systems");
    expect(r.text).toContain("Skills\nPython, React, Machine Learning, Product Management");
    expect(r.text).toContain("German (Elementary proficiency)");
  });

  it("reads into the profile view as entries with dates", () => {
    const p = structureCv(importLinkedInZip(zip(FILES)).text);
    expect(p.name?.text).toBe("Alex Example");
    expect(p.headline?.text).toBe("Fullstack and AI Engineer");
    const exp = p.sections.find((s) => s.title === "Experience")!;
    expect(exp.kind).toBe("entries");
    expect(exp.entries.map((e) => [e.title?.text, e.dates])).toEqual([
      ["Digital Prototyping Specialist", "Jan 2023 – Present"],
      ["External Consultant", "Mar 2016 – Dec 2022"],
    ]);
    expect(exp.entries[0].subtitle?.text).toBe("Acme R&D · Lausanne, Switzerland");
    expect(p.sections.find((s) => s.title === "Skills")?.kind).toBe("chips");
  });

  it("explains what's wrong with the wrong file", () => {
    expect(() => importLinkedInZip(strToU8("not a zip"))).toThrow(/zip/);
    expect(() => buildCvFromExport({})).toThrow(/Positions.csv/);
    expect(() => buildCvFromExport({ profile: FILES["Profile.csv"] })).toThrow(/larger data archive/);
  });
});
