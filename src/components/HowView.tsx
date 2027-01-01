"use client";
import { useEffect, type ReactNode } from "react";

type Who = "ai" | "code" | "you";
type Step = { label: string; who: Who; sub?: string };

const WHO: Record<Who, string> = { ai: "AI", code: "Code, no AI", you: "You" };

function Flow({ steps }: { steps: Step[] }) {
  return (
    <div className="flow" role="list">
      {steps.map((s, i) => (
        <div key={i} className="flow-item" role="listitem">
          <div className={`flow-step ${s.who}`}>
            <span className="flow-who">{WHO[s.who]}</span>
            <b>{s.label}</b>
            {s.sub && <span className="flow-sub">{s.sub}</span>}
          </div>
          {i < steps.length - 1 && (
            <span className="flow-arrow" aria-hidden>
              →
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

function Section({ id, title, intro, steps, children }: { id: string; title: string; intro: ReactNode; steps: Step[]; children: ReactNode }) {
  return (
    <section id={id} className="card how">
      <h2 style={{ margin: 0 }}>{title}</h2>
      <p style={{ margin: 0 }}>{intro}</p>
      <Flow steps={steps} />
      <details>
        <summary>The details</summary>
        <div className="how-details">{children}</div>
      </details>
    </section>
  );
}

const TOC: [string, string][] = [
  ["fit", "Checking a job"],
  ["ad", "Where a requirement comes from"],
  ["notes", "Your notes and the re-check"],
  ["drafts", "Drafts and interview prep"],
  ["cvs", "Reading your CVs"],
  ["master", "Career Master"],
  ["which-cv", "Which CV to use"],
  ["tailored", "A tailored CV"],
  ["evals", "Evals: how far to trust it"],
  ["data", "Your data"],
];

export function HowView() {
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView({ block: "start" });
  }, []);

  return (
    <>
      <div>
        <h1>How Belegfit works</h1>
        <p className="muted" style={{ margin: "6px 0 0", maxWidth: 760 }}>
          One idea runs through everything: the AI suggests, and code checks. Anything the AI says about you has to be backed by text
          that really is in your CV, your Career Master or the job ad, and code, not the AI, checks that.
        </p>
      </div>

      <div className="card">
        <div className="legend">
          <span className="flow-step ai mini">AI</span> a language model (Azure, Gemini, or Ollama on your computer)
          <span className="flow-step code mini">Code, no AI</span> fixed rules: same input, same result
          <span className="flow-step you mini">You</span> your decision
        </div>
        <nav className="toc" aria-label="On this page">
          {TOC.map(([id, label]) => (
            <a key={id} href={`#${id}`}>
              {label}
            </a>
          ))}
        </nav>
      </div>

      <Section
        id="fit"
        title="Checking a job"
        intro="An ad and one of your CVs become a verdict in a few steps. The AI reads, matches and judges; code throws out any evidence it can't find in your CV, and gives its own simple verdict to compare with."
        steps={[
          { label: "Read the ad", who: "ai", sub: "list each item: must, nice or duty" },
          { label: "Match with your CV", who: "ai", sub: "quote the CV line for each" },
          { label: "Grounding check", who: "code", sub: "is the quote really in the CV?" },
          { label: "Rule verdict", who: "code", sub: "from the must-haves" },
          { label: "AI verdict", who: "ai", sub: "apply · stretch · skip" },
          { label: "Career Master", who: "ai", sub: "gaps only; also grounded" },
          { label: "Your verdict", who: "you", sub: "becomes the test set" },
        ]}
      >
        <ol>
          <li>
            <b>Read the ad.</b> The AI lists every distinct requirement, in English, marks it <i>must</i>, <i>nice</i> (only when the ad says
            &ldquo;a plus&rdquo;, &ldquo;advantage&rdquo; and so on) or <i>duty</i> (a task of the job, like &ldquo;own the roadmap&rdquo;; duties are
            shown and matched, but don&apos;t count in the fit bar or the verdict), gives language requirements a CEFR level (fluent ≈ C1), and copies the
            ad&apos;s own words for each one.
          </li>
          <li>
            <b>Match.</b> Your CV is numbered line by line. For each requirement the AI says <i>matched</i>, <i>partial</i> or <i>missing</i>, and
            must quote the CV line it relies on.
          </li>
          <li>
            <b>Grounding check (code).</b> The quote is compared with your CV, ignoring case, accents and punctuation. If it&apos;s on another line,
            the line number is corrected. If it isn&apos;t in the CV at all, or is under 3 characters, the row is downgraded to <i>missing</i> and
            flagged &ldquo;rejected&rdquo;. This is what stops the AI claiming things your CV doesn&apos;t say.
          </li>

          <li>
            <b>Verdict.</b> First a simple rule in code: <i>apply</i> if no must-have is missing and at most one is partial; <i>skip</i> if two or more
            must-haves are missing; otherwise <i>stretch</i>. Then the AI gives its own verdict, with confidence, strengths, gaps, what not to claim
            and questions for the recruiter, seeing the evidence and the rule&apos;s answer. Both are kept, so you can see when they disagree.
          </li>
          <li>
            <b>Career Master (if you have one).</b> Only for requirements the CV doesn&apos;t fully cover: the same matching, against the usable lines
            of your Master, with the same grounding check. It&apos;s shown only when the Master does better than the CV, as a green box. It doesn&apos;t change the verdict: the verdict is about the CV you send.
          </li>
        </ol>
        <p>
          Every AI answer must be valid JSON in a fixed shape. If it isn&apos;t, the AI is asked once more, told exactly what was wrong; a second failure
          stops the check with an error rather than guessing. Each step&apos;s time, model and retries are in the trace at the bottom of the report.
          Prompts have a version (now v2), so Evals can compare versions fairly.
        </p>
      </Section>

      <Section
        id="ad"
        title="Where a requirement comes from"
        intro="Hover a requirement, or tap Show in ad, to see the ad's own wording highlighted, so you can check the AI read it right."
        steps={[
          { label: "AI copies the ad's words", who: "ai" },
          { label: "Find them in the ad", who: "code", sub: "exact, else closest line" },
          { label: "Highlight", who: "code" },
        ]}
      >
        <ul>
          <li>
            <b>Solid yellow: the ad&apos;s own words.</b> The copied passage was found in the ad, ignoring case, accents and spacing.
          </li>
          <li>
            <b>Dotted underline: closest passage.</b> The words weren&apos;t found exactly (reworded, translated, or a check from before this feature),
            so code picks the ad line or sentence sharing the most words with the requirement, preferring short, focused lines. Below a minimum overlap
            it says &ldquo;Not found in the ad text&rdquo;: the AI may have inferred that requirement, so read the ad yourself.
          </li>
          <li>HTML from job sites, including encoded tags, is cleaned out when an ad is saved, and again when an older ad is shown.</li>
        </ul>
      </Section>

      <Section
        id="notes"
        title="Your notes and the re-check"
        intro="If a row is wrong, say why. Either let the AI re-check the verdict with your notes, or set the row yourself."
        steps={[
          { label: "Your note", who: "you", sub: "e.g. what your degree covered" },
          { label: "Let AI re-check", who: "ai", sub: "with your Master; or: Set it myself" },
          { label: "Second verdict", who: "ai", sub: "first verdict kept" },
          { label: "Worth adding to your CV", who: "code" },
        ]}
      >
        <ul>
          <li>
            <b>Let AI re-check</b> sends all your notes on this job with the evidence. If you have a Career Master, it first looks there for the rows
            you noted (same matching and grounding check as the CV), so experience your CV leaves out counts too. The AI then re-decides those rows
            and gives a new overall verdict. <b>Set it myself</b> uses your status as it is, without AI.
          </li>
          <li>
            The agent&apos;s first verdict is never overwritten, so Evals still measures the agent, not you. Re-checks are saved as their own runs
            (prompt version &ldquo;v2+notes&rdquo;).
          </li>
          <li>
            Employers only see your CV, not your notes. So notes on rows the CV didn&apos;t fully cover are listed as lines worth adding to the CV.
          </li>
        </ul>
      </Section>

      <Section
        id="drafts"
        title="Drafts and interview prep"
        intro="Drafts are written only from the grounded evidence, then checked twice: by a second AI pass against your CV, and by code against your wording rules."
        steps={[
          { label: "Write bullets and letter", who: "ai", sub: "from the evidence" },
          { label: "Fact check", who: "ai", sub: "claims your CV doesn't support" },
          { label: "Line references", who: "code", sub: "do the cited lines exist?" },
          { label: "Wording rules", who: "code", sub: "from your Career Master" },
        ]}
      >
        <ul>
          <li>Each CV bullet cites the CV lines it comes from. Code counts references to lines that don&apos;t exist.</li>
          <li>A separate AI call reads the draft and your CV and lists any claim the CV doesn&apos;t support.</li>
          <li>
            If you have a Career Master, code checks the bullets, the letter and interview answers against its rules: phrases not to write (whole words
            only), and &ldquo;led&rdquo; only in sentences mentioning the projects you allowed.
          </li>
          <li>Drafts and interview prep also get your Career Master&apos;s usable lines. A bullet built from Master facts is marked, so you add that point to the CV you send; the fact check accepts the Master as support.</li>
          <li>Interview prep builds questions, answer outlines from your CV and Master lines, the gaps they&apos;ll probe, and questions to ask them.</li>
        </ul>
      </Section>

      <Section
        id="cvs"
        title="Reading your CVs"
        intro="Files are read without AI, so nothing can be invented at this step. AI is only used if you press Tidy with AI, and every line it returns is checked."
        steps={[
          { label: "PDF, Word or LinkedIn", who: "code", sub: "text comes out as it is" },
          { label: "Tidy with AI (optional)", who: "ai", sub: "one point per line" },
          { label: "Line check", who: "code", sub: "each line must be in the original" },
          { label: "Profile view", who: "code", sub: "headings, entries, chips" },
        ]}
      >
        <ul>
          <li>
            <b>LinkedIn&apos;s PDF</b> is recognised by its layout (a sidebar, and your name in the largest text) and read by position and font size:
            companies, job titles, dates and places each have their own size, wrapped lines are rejoined, page footers dropped.
          </li>
          <li>
            <b>LinkedIn&apos;s data export (.zip)</b> is read in your browser. Only the profile files (positions, education, skills, languages,
            certifications...) are used; messages, connections, address and birth date are skipped and never uploaded.
          </li>
          <li>
            <b>Tidy with AI</b> may reorder and rejoin lines, but each returned line must appear in your original word for word (spacing ignored).
            Lines that don&apos;t are left out and listed for you.
          </li>
          <li>The profile view only rearranges your own lines by rules (headings, date ranges, bullets), keeping the line numbers reports cite.</li>
        </ul>
      </Section>

      <Section
        id="master"
        title="Career Master"
        intro="Your private inventory of everything you've done, never used as a CV. It feeds the fit check, the wording rules and the consistency check."
        steps={[
          { label: "Read the document", who: "code", sub: "jobs, projects, notes" },
          { label: "CONFIRM points", who: "you", sub: "held back until ticked" },
          { label: "Wording rules", who: "ai", sub: "phrases must be in your notes" },
          { label: "Consistency", who: "ai", sub: "list roles per CV; code compares" },
        ]}
      >
        <ul>
          <li>
            <b>Reading</b> follows your layout: headings in capitals, numbered projects, and lines starting &ldquo;Your role:&rdquo;, &ldquo;Best
            for:&rdquo; and &ldquo;Careful:&rdquo;. No AI.
          </li>
          <li>
            <b>What the AI may quote</b> from your Master: job and project titles, your role, points, earlier roles, education and skills. Never the
            Careful and Best-for notes, the wording rules, or a CONFIRM point you haven&apos;t ticked (and the CONFIRM note itself is always cut).
          </li>
          <li>
            <b>Wording rules:</b> the AI proposes phrases to avoid from your Careful notes and rules; code keeps only phrases that really appear in your
            Master. A simple reader without AI adds anything the AI missed. You can add or remove rules.
          </li>
          <li>
            <b>Consistency:</b> for each CV, the AI lists jobs (employer, title, start, end) and schools, and each value must appear in that CV. Code
            then compares them with the Master: same month and year (a year alone agrees with any month), same title ignoring brackets, similar
            school names. Differences are listed; you decide which side to fix.
          </li>
        </ul>
      </Section>

      <Section
        id="which-cv"
        title="Which CV to use"
        intro="A free quick estimate on every job, and a real AI comparison when it matters."
        steps={[
          { label: "Quick estimate", who: "code", sub: "keywords, every job" },
          { label: "Compare my CVs", who: "ai", sub: "full match per CV" },
          { label: "Re-run with one", who: "you" },
        ]}
      >
        <ul>
          <li>
            <b>Quick estimate (no AI):</b> for each requirement, the share of its words (3+ letters, common words left out, similar word endings
            allowed) found in the CV. A requirement counts as covered at half. Must-haves weigh double. A CV is suggested only if it scores clearly
            higher (by 0.08) than the one used, or if the CV used was deleted. It favours longer CVs and can&apos;t judge meaning, so treat it as a hint.
          </li>
          <li>
            <b>Compare my CVs:</b> runs the real matching and grounding with each CV on the same requirements (two AI calls per CV), then ranks by
            verdict and matches.
          </li>
          <li>A good habit: pick the CV built for that kind of role, and compare when it disagrees with the estimate.</li>
        </ul>
      </Section>

      <Section
        id="tailored"
        title="A tailored CV"
        intro="When none of your CVs tells a job's story, Belegfit builds one for that job from your Career Master and the best lines of all your CVs, then checks every claim against where it came from."
        steps={[
          { label: "Closest CV's layout", who: "code", sub: "or the one you pick" },
          { label: "Write the CV", who: "ai", sub: "every line cites its sources" },
          { label: "Source check", who: "code", sub: "terms must be in your material" },
          { label: "Wording rules", who: "code" },
          { label: "Review and use", who: "you", sub: "saved as a new CV" },
        ]}
      >
        <ul>
          <li>
            <b>When it&apos;s suggested:</b> after Compare my CVs, if your Master covers requirements none of your CVs does, or if no CV reaches
            &ldquo;apply&rdquo;. The report also shows &ldquo;With your Career Master&rdquo; when counting the Master would change the simple rule&apos;s verdict.
          </li>
          <li>
            <b>What the AI may do:</b> copy your name, contact line, headings, employers, job titles with dates and education exactly; write a headline
            that targets the job title (a label, like your &ldquo;Technical Product Owner&rdquo; header); write the profile and points from your own
            facts. Every line must cite the lines it comes from: base CV, another CV, or the Master (only usable lines: no Careful notes, no unconfirmed
            CONFIRM points).
          </li>
          <li>
            <b>What code checks:</b> cited lines exist; every number, tool, name and acronym appears as a whole word in your Master or CVs; no dated line
            from your CV is missing or changed; your wording rules hold. Anything that fails is listed, and the same source check shows on the CV in
            My CV.
          </li>
          <li>It&apos;s saved as a new CV (not your default) so you can edit it, then re-run the job with it.</li>
        </ul>
      </Section>

      <Section
        id="evals"
        title="Evals: how far to trust it"
        intro="Your own verdicts are the answer key. Evals shows how often the agent, and the simple rule, agree with you."
        steps={[
          { label: "Agent verdict", who: "ai" },
          { label: "Your verdict", who: "you" },
          { label: "Agreement", who: "code", sub: "per model and prompt version" },
        ]}
      >
        <ul>
          <li>Agreement is counted over jobs where you saved a verdict, grouped by model and prompt version, with the rule-based verdict as a baseline the AI should beat.</li>
          <li>Rows you rated (with a note or Set it myself) add a second score: how often the agent rated single requirements the way you did, with the disagreements listed. These are good examples for improving prompts.</li>
          <li>About 20 of your verdicts give a first useful picture. The test set can be exported to run offline.</li>
        </ul>
      </Section>

      <Section
        id="data"
        title="Your data"
        intro="Stored in your own Supabase database, readable only by your account. Only what a step needs is sent to the AI."
        steps={[
          { label: "Your browser", who: "you" },
          { label: "Belegfit server", who: "code", sub: "Vercel" },
          { label: "AI model", who: "ai", sub: "Azure, Gemini or Ollama" },
          { label: "Database", who: "code", sub: "Supabase, row-level security" },
        ]}
      >
        <ul>
          <li>Every table has row-level security: each row belongs to one account and can only be read or changed by it.</li>
          <li>Sent to the AI: the job ad, the CV you chose, your notes on that job, and the usable lines of your Career Master. Check your AI provider&apos;s terms: Gemini&apos;s free tier may use what you send to improve its products; Azure OpenAI doesn&apos;t use it to train models.</li>
          <li>Job links are fetched by the server with checks that block private network addresses. Text inside ads and CVs is treated as data: prompts tell the AI never to follow instructions found there.</li>
        </ul>
      </Section>
    </>
  );
}
