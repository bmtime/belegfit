"use client";
import { useCallback, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase-client";
import type { Job, Run } from "@/lib/types";
import { loadJobs, loadRuns } from "@/components/api";
import { CheckView, type Incoming } from "@/components/CheckView";
import { CvView } from "@/components/CvView";
import { EvalsView } from "@/components/EvalsView";
import { HomeView } from "@/components/HomeView";
import { JobsView } from "@/components/JobsView";
import { JobView } from "@/components/JobView";
import { Login } from "@/components/Login";

type View = "home" | "check" | "jobs" | "evals" | "cv" | "job";
const TABS: [View, string][] = [
  ["home", "Home"],
  ["check", "Check a job"],
  ["jobs", "Jobs"],
  ["evals", "Evals"],
  ["cv", "My CV"],
];

export default function Home() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [view, setView] = useState<View>("home");
  const [jobs, setJobs] = useState<Job[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [migrated, setMigrated] = useState(true);
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [incoming, setIncoming] = useState<Incoming | null>(null);

  // Ads arriving from the phone's share menu (?url=&text=) or the bookmark button (postMessage).
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("url") || q.get("text")) {
      setIncoming({ url: q.get("url") ?? undefined, text: [q.get("title"), q.get("text")].filter(Boolean).join("\n"), from: "share" });
      setView("check");
      history.replaceState(null, "", window.location.pathname);
    }
    const onMessage = (e: MessageEvent) => {
      const d = e.data as { type?: string; text?: unknown; url?: unknown } | null;
      if (!d || d.type !== "belegfit-ad" || typeof d.text !== "string") return;
      (e.source as Window | null)?.postMessage("belegfit-ack", e.origin);
      setIncoming({
        text: d.text.slice(0, 40_000),
        url: typeof d.url === "string" && /^https?:\/\//.test(d.url) ? d.url : undefined,
        from: "bookmark",
      });
      setView("check");
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  useEffect(() => {
    let sb;
    try {
      sb = supabase();
    } catch (e) {
      setError((e as Error).message);
      setSession(null);
      return;
    }
    sb.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = sb.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  const refreshRuns = useCallback(async () => {
    try {
      const r = await loadRuns();
      setRuns(r.runs);
      setMigrated(r.migrated);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      setJobs(await loadJobs());
    } catch (e) {
      setError((e as Error).message);
    }
    refreshRuns();
  }, [refreshRuns]);

  useEffect(() => {
    if (session) refresh();
  }, [session, refresh]);

  const open = (id: string) => {
    setOpenId(id);
    setView("job");
    window.scrollTo(0, 0);
  };
  const upsertJob = (j: Job) => {
    setJobs((js) => (js.some((x) => x.id === j.id) ? js.map((x) => (x.id === j.id ? j : x)) : [j, ...js]));
    refreshRuns();
  };

  if (session === undefined) return <div className="center muted">Loading…</div>;
  if (error && !session) return <div className="center"><div className="error">{error}</div></div>;
  if (!session) return <Login />;

  const job = jobs.find((j) => j.id === openId);

  return (
    <>
      <header className="top">
        <button className="brand" onClick={() => setView("home")} style={{ all: "unset", cursor: "pointer", fontFamily: "'Space Grotesk', Inter, sans-serif", fontWeight: 700, fontSize: 20 }}>
          Belegfit
        </button>
        <nav className="tabs" aria-label="Sections">
          {TABS.map(([v, label]) => (
            <button key={v} className="tab" aria-current={view === v ? "page" : undefined} onClick={() => setView(v)}>
              {label}
            </button>
          ))}
          <button className="tab" onClick={() => supabase().auth.signOut()}>
            Sign out
          </button>
        </nav>
      </header>
      <main className="wrap">
        {error && <div className="error">{error}</div>}
        {view === "home" && <HomeView jobs={jobs} onOpen={open} go={(v) => { setView(v); window.scrollTo(0, 0); }} />}
        {view === "check" && (
          <CheckView
            incoming={incoming}
            onDone={(j) => {
              upsertJob(j);
              open(j.id);
            }}
          />
        )}
        {view === "jobs" && <JobsView jobs={jobs} onOpen={open} />}
        {view === "evals" && <EvalsView jobs={jobs} runs={runs} migrated={migrated} onOpen={open} />}
        {view === "cv" && <CvView onSaved={() => undefined} />}
        {view === "job" &&
          (job ? (
            <JobView
              key={job.id}
              job={job}
              runs={runs.filter((r) => r.job_id === job.id)}
              onChange={upsertJob}
              onDeleted={() => {
                setJobs((js) => js.filter((x) => x.id !== job.id));
                setView("jobs");
              }}
            />
          ) : (
            <div className="card muted">Job not found.</div>
          ))}
      </main>
    </>
  );
}
