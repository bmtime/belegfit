import { describe, expect, it } from "vitest";
import { extractAd, findUrl, htmlToText } from "../src/lib/extract-ad";
import { isPrivateIp } from "../src/lib/safe-fetch";

const long = "We are looking for someone who owns the roadmap and works with engineering. ".repeat(4);

describe("extractAd", () => {
  it("prefers the JobPosting data", () => {
    const html = `<html><head><script type="application/ld+json">${JSON.stringify({
      "@context": "https://schema.org",
      "@graph": [{ "@type": "Organization", name: "X" }, {
        "@type": "JobPosting", title: "Product Owner", hiringOrganization: { name: "Alpenrand AG" },
        jobLocation: { address: { addressLocality: "Zürich", addressCountry: "CH" } },
        description: `<p>${long}</p><ul><li>Scrum &amp; Jira</li><li>German C1</li></ul>`,
      }],
    })}</script></head><body><nav>menu</nav><p>cookie banner</p></body></html>`;
    const r = extractAd(html)!;
    expect(r.source).toBe("jobposting");
    expect(r.text).toContain("Product Owner");
    expect(r.text).toContain("Alpenrand AG, Zürich, CH");
    expect(r.text).toContain("- Scrum & Jira");
    expect(r.text).not.toContain("cookie banner");
  });

  it("falls back to the page text without scripts and menus", () => {
    const r = extractAd(`<html><body><nav>Home Jobs</nav><script>var x=1</script><main><h1>Data PO</h1><p>${long}</p></main></body></html>`)!;
    expect(r.source).toBe("page");
    expect(r.text).toContain("Data PO");
    expect(r.text).not.toContain("var x");
    expect(r.text).not.toContain("Home Jobs");
  });

  it("gives up on pages with no real text", () => {
    expect(extractAd("<html><body><div id=app></div></body></html>")).toBeNull();
  });
});

describe("helpers", () => {
  it("decodes entities and keeps list items", () => {
    expect(htmlToText("<ul><li>Gr&uuml;n &amp; schnell</li><li>&#8364;5</li></ul>")).toBe("- Grün & schnell\n- €5");
  });
  it("finds a link inside shared text", () => {
    expect(findUrl("Look at this job https://jobs.example.ch/123?x=1. Good one")).toBe("https://jobs.example.ch/123?x=1");
    expect(findUrl("no link")).toBeNull();
  });
  it("treats private addresses as private", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.0.5", "172.20.0.1", "169.254.169.254", "::1", "fd00::1", "::ffff:10.0.0.1"]) {
      expect(isPrivateIp(ip)).toBe(true);
    }
    for (const ip of ["8.8.8.8", "2a00:1450::1"]) expect(isPrivateIp(ip)).toBe(false);
  });
});
