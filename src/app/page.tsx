"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase-client";
import type { Job, Run } from "@/lib/types";
import { loadJobs, loadRuns } from "@/components/api";
import { CheckView, type Incoming } from "@/components/CheckView";
import { CvView } from "@/components/CvView";
import { EvalsView } from "@/components/EvalsView";
import { HomeView } from "@/components/HomeView";
import { JobsView } from "@/components/JobsView";
import { InboxView, maybeAutoSearch } from "@/components/InboxView";
import { HowView } from "@/components/HowView";
import { ModelPicker } from "@/components/ModelPicker";
import { Shell, type NavItem } from "@/components/Shell";
import { onTaskDone, startTaskPolling } from "@/components/tasks";
import { NotificationCenter } from "@/components/NotificationCenter";
import { JobView } from "@/components/JobView";
import { Login } from "@/components/Login";

type View = "home" | "check" | "inbox" | "jobs" | "evals" | "cv" | "how" | "job";
const TABS: [View, string][] = [
  ["home", "Home"],
  ["check", "Check a job"],
  ["inbox", "Job inbox"],
  ["jobs", "Jobs"],
  ["evals", "Evals"],
  ["cv", "My CV"],
  ["how", "How it works"],
];

const NAV: NavItem[] = [
  { id: "home", label: "Home", icon: "home" },
  { id: "check", label: "Check a job", icon: "check" },
  { id: "inbox", label: "Job inbox", icon: "inbox" },
  { id: "jobs", label: "Jobs", icon: "jobs" },
  { id: "cv", label: "My CV", icon: "cv" },
  { id: "evals", label: "Evals", icon: "evals" },
  { id: "how", label: "How it works", icon: "how" },
];

const TAB_VIEWS: View[] = ["home", "check", "inbox", "jobs", "evals", "cv", "how"];
const TITLES: Record<View, string> = { home: "Home", check: "Check a job", inbox: "Job inbox", jobs: "Jobs", evals: "Evals", cv: "My CV", how: "How it works", job: "Job" };

/** The view lives in the URL (?tab=jobs, ?job=<id>), so a refresh or a shared link opens the same page. */
function fromUrl(): { view: View; id: string | null } {
  const q = new URLSearchParams(window.location.search);
  const id = q.get("job");
  if (id) return { view: "job", id };
  const tab = q.get("tab") as View | null;
  return { view: tab && TAB_VIEWS.includes(tab) ? tab : "home", id: null };
}

function urlFor(view: View, id: string | null): string {
  const path = window.location.pathname;
  if (view === "job" && id) return `${path}?job=${encodeURIComponent(id)}`;
  return view === "home" ? path : `${path}?tab=${view}`;
}

export default function Home() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [view, setView] = useState<View>("home");
  const [jobs, setJobs] = useState<Job[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [migrated, setMigrated] = useState(true);
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [incoming, setIncoming] = useState<Incoming | null>(null);
  const [jobsLoaded, setJobsLoaded] = useState(false);
  const viewRef = useRef<View>("home");
  viewRef.current = view;

  const go = useCallback((v: View, id: string | null = null, opts: { replace?: boolean } = {}) => {
    setView(v);
    setOpenId(id);
    const url = urlFor(v, id);
    if (url !== window.location.pathname + window.location.search) {
      if (opts.replace) history.replaceState(null, "", url);
      else history.pushState(null, "", url);
    }
    window.scrollTo(0, 0);
  }, []);

  // Open the page the URL names, and follow the browser's Back and Forward buttons.
  useEffect(() => {
    const apply = () => {
      const r = fromUrl();
      setView(r.view);
      setOpenId(r.id);
    };
    apply();
    window.addEventListener("popstate", apply);
    return () => window.removeEventListener("popstate", apply);
  }, []);

  // Ads arriving from the phone's share menu (?url=&text=) or the bookmark button (postMessage).
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("url") || q.get("text")) {
      setIncoming({ url: q.get("url") ?? undefined, text: [q.get("title"), q.get("text")].filter(Boolean).join("\n"), from: "share" });
      go("check", null, { replace: true });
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
      go("check");
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [go]);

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
      setJobsLoaded(true);
    } catch (e) {
      setError((e as Error).message);
    }
    refreshRuns();
  }, [refreshRuns]);

  useEffect(() => {
    if (session) {
      refresh();
      // Queued work runs on the server; read its progress, and reload the jobs when something finishes.
      startTaskPolling();
      // Once a day: run your saved job search in the background.
      maybeAutoSearch();
    }
  }, [session, refresh]);
  useEffect(() => onTaskDone(() => refresh()), [refresh]);

  const open = (id: string) => go("job", id);
  const upsertJob = (j: Job) => {
    setJobs((js) => (js.some((x) => x.id === j.id) ? js.map((x) => (x.id === j.id ? j : x)) : [j, ...js]));
    refreshRuns();
  };

  if (session === undefined) return <div className="center muted">Loading…</div>;
  if (error && !session) return <div className="center"><div className="error">{error}</div></div>;
  if (!session) return <Login />;

  const job = jobs.find((j) => j.id === openId);
  if (typeof document !== "undefined") {
    const t = view === "job" && job?.title ? job.title : TITLES[view];
    document.title = `${t} · Belegfit`;
  }

  const here = view === "job" ? "jobs" : view;
  const crumbs: { label: string; onClick?: () => void }[] = [{ label: "Belegfit", onClick: () => go("home") }];
  if (view === "job") {
    crumbs.push({ label: "Jobs", onClick: () => go("jobs") });
    crumbs.push({ label: job?.title || "Job" });
  } else if (view !== "home") crumbs.push({ label: TITLES[view] });
  else crumbs.push({ label: "Home" });

  return (
    <Shell
      items={NAV}
      current={here}
      onGo={(id) => go(id as View)}
      crumbs={crumbs}
      onSignOut={() => supabase().auth.signOut()}
      right={
        <>
          <NotificationCenter onOpenJob={(id) => open(id)} />
          <ModelPicker />
        </>
      }
    >
      <main className="wrap">
        {error && <div className="error">{error}</div>}
        {view === "home" && <HomeView jobs={jobs} onOpen={open} go={(v) => go(v)} />}
        {view === "check" && (
          <CheckView
            incoming={incoming}
            jobs={jobs}
            onOpen={open}
            onDone={(j) => {
              upsertJob(j);
              // Only jump to the report if you're still waiting on this page.
              if (viewRef.current === "check") open(j.id);
            }}
          />
        )}
        {view === "inbox" && <InboxView jobs={jobs} onOpen={open} />}
        {view === "jobs" && <JobsView jobs={jobs} onOpen={open} onRefresh={refresh} onNew={() => go("check")} />}
        {view === "evals" && <EvalsView jobs={jobs} runs={runs} migrated={migrated} onOpen={open} onRefresh={refreshRuns} />}
        {view === "cv" && <CvView onSaved={() => undefined} />}
        {view === "how" && <HowView />}
        {view === "job" &&
          (job ? (
            <JobView
              key={job.id}
              job={job}
              runs={runs.filter((r) => r.job_id === job.id)}
              onChange={upsertJob}
              allJobs={jobs}
              onOpenJob={open}
              onRefresh={refresh}
              onDeleted={() => {
                setJobs((js) => js.filter((x) => x.id !== job.id));
                go("jobs", null, { replace: true });
              }}
            />
          ) : (
            <div className="card muted">{jobsLoaded ? "This job wasn't found. It may have been deleted." : "Loading…"}</div>
          ))}
      </main>
    </Shell>
  );
}
