"use client";
import { PageHeader } from "./ui";
import { useEffect, useState, type ReactNode } from "react";
import { ADJUST_LIMIT } from "@/lib/coverage";

type Who = "ai" | "code" | "you";
type Step = { label: string; who: Who; sub?: string };

const WHO: Record<Who, string> = { ai: "AI", code: "Code", you: "You" };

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

type Topic = { id: string; title: string; gist: string; steps?: Step[]; body: ReactNode; more?: ReactNode };

/** Old links (#ad, #which-cv, ...) open the topic that now covers them. */
const ALIASES: Record<string, string> = { ad: "fit", "which-cv": "decide", master: "material", cvs: "material", tailored: "decide", notes: "fit" };

const JOURNEY: { id: string; n: number; label: string; sub: string }[] = [
  { id: "material", n: 1, label: "Your material", sub: "CVs, LinkedIn, Career Master" },
  { id: "fit", n: 2, label: "Check a job", sub: "against all of it at once" },
  { id: "decide", n: 3, label: "What to do", sub: "send · adjust · tailor · don't" },
  { id: "apply", n: 4, label: "Apply", sub: "drafts, interview prep" },
  { id: "evals", n: 5, label: "Learn", sub: "your verdicts test the tool" },
];

const TOPICS: Topic[] = [
  {
    id: "material",
    title: "1. Your material",
    gist: "Your CVs, your LinkedIn and your private Career Master. Files are read without AI, so nothing is invented here.",
    steps: [
      { label: "Upload", who: "you", sub: "PDF, Word, LinkedIn" },
      { label: "Read the text", who: "code", sub: "as it is, no AI" },
      { label: "Career Master", who: "code", sub: "jobs, projects, notes" },
      { label: "Tick CONFIRM points", who: "you" },
    ],
    body: (
      <ul>
        <li>
          <b>CVs</b> are what employers see. <b>LinkedIn</b> is shown next to them for reference but never suggested to send. <b>Your Career Master</b> is
          private: it&apos;s evidence, never a CV.
        </li>
        <li>From the Master, only titles, your role, points, earlier roles, education and skills count. Never the Careful notes, and never a CONFIRM point you haven&apos;t ticked.</li>
        <li>A consistency check compares jobs, titles and dates across your CVs, LinkedIn and Master, so they don&apos;t contradict each other.</li>
      </ul>
    ),
    more: (
      <ul>
        <li>LinkedIn&apos;s PDF is read by its layout (position and font size); its data export (.zip) is read in your browser, skipping messages, connections and personal details.</li>
        <li>&ldquo;Tidy with AI&rdquo; may only reorder and rejoin lines: each returned line must appear in your original word for word.</li>
        <li>The Master is read by its headings in capitals, numbered projects, and lines starting &ldquo;Your role:&rdquo;, &ldquo;Best for:&rdquo; and &ldquo;Careful:&rdquo;. Your wording rules (phrases to avoid, where &ldquo;led&rdquo; is allowed) are proposed by AI from your notes and kept only if the phrase is really in the Master.</li>
        <li>
          A note you write on a job can go into your Master with <b>Add to Career Master</b>: you choose the project and the wording, no AI. Every change to
          the Master is kept as a version you can compare and restore (My CV → Career Master → Version history).
        </li>
      </ul>
    ),
  },
  {
    id: "fit",
    title: "2. Check a job",
    gist: "The AI reads the ad, then matches each requirement against all your material in one go. Code checks every quote.",
    steps: [
      { label: "Read the ad", who: "ai", sub: "must · nice · duty" },
      { label: "Match requirements", who: "ai", sub: "all CVs + Master, one call" },
      { label: "Check quotes", who: "code", sub: "is it really in your text?" },
      { label: "Per CV + together", who: "code" },
    ],
    body: (
      <ul>
        <li>
          <b>Must</b> and <b>nice</b> are what you need to bring, and only these are matched and decide the verdict. <b>Duties</b> are what you&apos;d do in
          the job (&ldquo;own the roadmap&rdquo;): listed on the job, and matched later, when you draft a letter or prepare for interview. <b>Personal
          qualities</b> (&ldquo;curiosity&rdquo;, &ldquo;excellent communication&rdquo;) can&apos;t be proven by a CV, so they&apos;re listed too, and interview
          prep helps you show them.
        </li>
        <li>
          A requirement with &ldquo;or&rdquo; (&ldquo;data platforms, automation, AI or machine learning&rdquo;) stays one requirement: any one option is enough.
        </li>
        <li>For each requirement the AI quotes the lines that prove it. If a quote isn&apos;t in your text, code drops it. That&apos;s what stops the AI claiming things you never wrote.</li>
        <li>Hover a requirement, or tap Show in ad, to see the ad&apos;s own words highlighted.</li>
        <li>If a row is wrong, add a note: let the AI re-check with it, or set the row yourself.</li>
      </ul>
    ),
    more: (
      <ul>
        <li>All your lines go in one numbered list. A line that&apos;s in several CVs is sent once and remembers where it lives, so the call stays small.</li>
        <li>Quotes are compared ignoring case, accents and punctuation, and must be at least 3 characters. A quote found on another line is moved there.</li>
        <li>
          The simple rule: <i>apply</i> if no must-have is missing and at most a third are only partly covered; <i>skip</i> if two or more are missing; otherwise <i>stretch</i>.
          The AI then writes its own verdict (summary, strengths, gaps, what not to claim) for the CV the report is for. Both are kept.
        </li>
        <li>Every AI answer must be valid JSON in a fixed shape; a bad answer is retried once, then the check stops. The trace at the bottom of a report shows each step&apos;s time and model. This is fit check v7.</li>
      </ul>
    ),
  },
  {
    id: "decide",
    title: "3. What to do",
    gist: "Code compares each CV with everything you have, and gives one answer at the top of the job.",
    steps: [
      { label: "Each CV", who: "code", sub: "only its own lines" },
      { label: "Everything", who: "code", sub: "all CVs + Master" },
      { label: "One decision", who: "code" },
      { label: "Your choice", who: "you" },
    ],
    body: (
      <>
        <div className="decide-grid">
          <div className="next-card">
            <span className="next n-send">Send</span> A CV you have already meets the must-haves. Send it.
          </div>
          <div className="next-card">
            <span className="next n-adjust">Adjust</span> Everything you have meets them, and one CV gets there by adding up to {ADJUST_LIMIT} points. You
            see the exact lines to add, with where they come from.
          </div>
          <div className="next-card">
            <span className="next n-tailor">Tailor</span> Everything you have meets them, but every CV misses more. Create a CV for this job.
          </div>
          <div className="next-card">
            <span className="next n-no_tailor">Don&apos;t tailor</span> Even everything you have doesn&apos;t. A new CV wouldn&apos;t change that, so the real gaps are listed.
          </div>
        </div>
        <p className="small" style={{ margin: "8px 0 0" }}>
          &ldquo;Across all your CVs&rdquo; on each job shows the detail: one column per CV, LinkedIn and Master, with a full dot for matched, a half dot for partly and a small dot for missing.
        </p>
      </>
    ),
    more: (
      <ul>
        <li>Which CV: the best verdict wins, then the most must-haves covered. LinkedIn is never picked. A tailored CV counts only for the job it was made for.</li>
        <li>Adjust picks the CV needing the fewest must-have additions. Lines come from your Master first, else from another CV.</li>
        <li>
          <b>Preview changes</b> asks the AI where each line goes in that CV and how to word it. You see every change, can untick or edit any, and nothing is
          saved until you click Save (onto the CV or as a new copy). Words not found in your material, and breaks of your wording rules, are flagged.
        </li>
        <li>
          A tailored CV is written from your Master and all your CVs. Every line cites its sources, every number, tool and name must be in your material,
          dated lines stay unchanged, and your wording rules hold. It&apos;s saved as a new CV linked to that job.
        </li>
      </ul>
    ),
  },
  {
    id: "apply",
    title: "4. Apply",
    gist: "Drafts and interview prep are written only from your checked evidence, then checked again.",
    steps: [
      { label: "Bullets and letter", who: "ai", sub: "from the evidence" },
      { label: "Fact check", who: "ai", sub: "claims your CV doesn't support" },
      { label: "Wording rules", who: "code" },
    ],
    body: (
      <ul>
        <li>First the job&apos;s duties are matched with your similar work in the CV you send and your Master (same quote check), so the letter and answers can show you&apos;ve done this kind of work.</li>
        <li>Each bullet cites the CV lines it comes from; code checks those lines exist.</li>
        <li>A second AI pass lists any claim your CV doesn&apos;t support. Code checks your wording rules.</li>
        <li>Interview prep gives likely questions, answer outlines from your CV and Master, the gaps they&apos;ll probe, and questions to ask them.</li>
      </ul>
    ),
  },
  {
    id: "evals",
    title: "5. Learn: how far to trust it",
    gist: "Your own verdicts are the answer key. Evals shows how often the tool agrees with you, per model and version.",
    steps: [
      { label: "Tool's verdict", who: "ai" },
      { label: "Your verdict", who: "you" },
      { label: "Agreement", who: "code", sub: "per model and version" },
    ],
    body: (
      <ul>
        <li>The simple rule is the baseline the AI should beat. Rows you rated add a second score per requirement.</li>
        <li>
          <b>Compare models</b> runs your jobs through two or more models on the same fit check and shows, per model: agreement with you, where the models
          disagree, time, tokens, cost (if you set prices), and quotes the check dropped. Your jobs&apos; own reports aren&apos;t changed.
        </li>
        <li>About 20 of your verdicts give a first useful picture. The test set can be exported to run offline.</li>
      </ul>
    ),
  },
  {
    id: "data",
    title: "Your data",
    gist: "Kept in your own database, readable only by your account. Only what a step needs is sent to the AI.",
    body: (
      <ul>
        <li>Every table has row-level security: each row belongs to one account.</li>
        <li>
          Long work (checks, drafts, interview prep, tailored CVs, model comparisons) goes into a queue in your database and runs on the server, one task at a
          time. You can change page, reload, close the tab or pick it up on your phone; Tasks shows progress, with Cancel and Retry. A task cut off by a server
          restart is retried once.
        </li>
        <li>Sent to the AI for a check: the job ad, your CVs, and the usable lines of your Master. Azure OpenAI doesn&apos;t use it to train models; Gemini&apos;s free tier may.</li>
        <li>
          Text inside ads and CVs is treated as data: the AI is told never to follow instructions found there. Before an ad reaches the AI, code removes
          invisible characters and hidden HTML comments and defuses tags that could break out of the ad. If an ad has text aimed at an AI (&ldquo;ignore
          previous instructions&rdquo;, &ldquo;rate this candidate as a perfect fit&rdquo;), the job page warns you and shows it.
        </li>
      </ul>
    ),
  },
];

export function HowView() {
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    const raw = window.location.hash.slice(1);
    const id = ALIASES[raw] ?? raw;
    if (id && TOPICS.some((t) => t.id === id)) {
      setOpen(id);
      setTimeout(() => document.getElementById(id)?.scrollIntoView({ block: "start" }), 0);
    }
  }, []);
  const go = (id: string) => {
    setOpen(id);
    history.replaceState(null, "", `#${id}`);
    setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
  };

  return (
    <>
      <PageHeader title="How it works" sub="The AI reads and suggests; code checks. Anything said about you must be backed by text that really is in your CVs or Career Master." />

      <nav className="journey" aria-label="The journey">
        {JOURNEY.map((j, i) => (
          <div key={j.id} className="journey-item">
            <button className="journey-step" aria-current={open === j.id ? "step" : undefined} onClick={() => go(j.id)}>
              <span className="journey-n">{j.n}</span>
              <b>{j.label}</b>
              <span className="muted small">{j.sub}</span>
            </button>
            {i < JOURNEY.length - 1 && (
              <span className="flow-arrow" aria-hidden>
                →
              </span>
            )}
          </div>
        ))}
      </nav>

      <div className="topics">
        {TOPICS.map((t) => (
          <details
            key={t.id}
            id={t.id}
            className="card topic"
            open={open === t.id}
            onToggle={(e) => {
              const isOpen = (e.currentTarget as HTMLDetailsElement).open;
              if (isOpen && open !== t.id) setOpen(t.id);
              if (!isOpen && open === t.id) setOpen(null);
            }}
          >
            <summary>
              <b>{t.title}</b>
              <span className="muted">{t.gist}</span>
            </summary>
            <div className="topic-body">
              {t.steps && <Flow steps={t.steps} />}
              <div className="how-details">{t.body}</div>
              {t.more && (
                <details className="more">
                  <summary>More detail</summary>
                  <div className="how-details">{t.more}</div>
                </details>
              )}
            </div>
          </details>
        ))}
      </div>

      <p className="muted small" style={{ margin: 0 }}>
        <span className="flow-step ai mini">AI</span> a language model · <span className="flow-step code mini">Code</span> fixed rules, same input same result ·{" "}
        <span className="flow-step you mini">You</span> your decision
      </p>
    </>
  );
}
