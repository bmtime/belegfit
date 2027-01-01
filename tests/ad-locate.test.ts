import { describe, expect, it } from "vitest";
import { excerpt, layoutSpans, locateInAd } from "../src/lib/ad-locate";
import { cleanAdText } from "../src/lib/extract-ad";

const AD = `Product Owner (80–100%)

Ihr Profil:
- Mehrjährige Erfahrung als Product Owner
- Abgeschlossenes Masterstudium in Informatik, idealerweise mit Schwerpunkt Machine Learning
- Sehr gute Deutschkenntnisse (C1) und fliessend Englisch
- Erfahrung mit Jira ist von Vorteil`;

describe("locateInAd", () => {
  it("finds the ad's own words exactly, ignoring case, accents and spacing", () => {
    const s = locateInAd(AD, "abgeschlossenes  Masterstudium in informatik", "Master's degree in computer science");
    expect(s?.how).toBe("exact");
    expect(AD.slice(s!.start, s!.end)).toBe("Abgeschlossenes Masterstudium in Informatik");
  });

  it("falls back to the closest line when the quote isn't in the ad", () => {
    const s = locateInAd(AD, "Mastersdegree in computing", "Master's degree Informatik machine learning");
    expect(s?.how).toBe("closest");
    expect(AD.slice(s!.start, s!.end)).toContain("Masterstudium");
  });

  it("works for old checks with no source, using the requirement text", () => {
    const s = locateInAd(AD, undefined, "Jira experience is a plus");
    expect(AD.slice(s!.start, s!.end)).toContain("Jira");
  });

  it("returns null when nothing in the ad matches", () => {
    expect(locateInAd(AD, null, "Pilot licence for helicopters")).toBeNull();
  });

  it("keeps non-overlapping spans only and builds an excerpt around the hit", () => {
    const a = locateInAd(AD, "Product Owner", "x")!;
    const b = locateInAd(AD, "Mehrjährige Erfahrung als Product Owner", "x")!;
    const placed = layoutSpans([{ id: "a", span: a }, { id: "b", span: b }]);
    expect(placed.length).toBeGreaterThanOrEqual(1);
    const x = excerpt(AD, b, 20);
    expect(x.hit).toBe("Mehrjährige Erfahrung als Product Owner");
    expect(x.before.length).toBeGreaterThan(0);
  });
});

describe("ads that still hold HTML", () => {
  const RAW = `AI Solutions Engineer\n\nZurich, Switzerland\n\n&lt;p&gt;Job Title: Systems Engineer&lt;/p&gt;&lt;p&gt;&lt;b&gt;Meet the Team&lt;/b&gt;&lt;br /&gt;As an AI specialist.&lt;/p&gt;&lt;p&gt;&lt;b&gt;Minimum Qualifications&lt;/b&gt;&lt;/p&gt;&lt;p&gt;• Bachelor’s degree in Computer Science, or equivalent practical experience.&lt;/p&gt;&lt;p&gt;• Minimum of 5 years of experience in systems engineering.&lt;/p&gt;`;
  const RAW_TAGS = RAW.replace(/&lt;/g, "<").replace(/&gt;/g, ">");

  it("removes encoded and plain tags and keeps bullets on their own lines", () => {
    for (const raw of [RAW, RAW_TAGS]) {
      const t = cleanAdText(raw);
      expect(t).not.toMatch(/<|&lt;/);
      expect(t).toContain("Meet the Team\nAs an AI specialist.");
      expect(t).toContain("\n- Bachelor’s degree in Computer Science, or equivalent practical experience.\n- Minimum of 5 years");
    }
  });

  it("leaves plain text alone and then finds the exact quote", () => {
    expect(cleanAdText(AD)).toBe(AD);
    const t = cleanAdText(RAW);
    const s = locateInAd(t, "Minimum of 5 years of experience in systems engineering", "5+ years systems engineering");
    expect(s?.how).toBe("exact");
  });
});
