import { describe, expect, it } from "vitest";
import { claimNext, drain, keepResult, recoverStale, STALE_MS, TIME_BUDGET_MS, type TaskRow } from "../src/lib/queue";

/** A tiny in-memory stand-in for the Supabase table API, just the calls the queue uses. */
function fakeDb(rows: Partial<TaskRow>[]) {
  const table = rows.map((r, i) => ({ id: `t${i}`, attempts: 0, status: "queued", created_at: `2027-01-02T00:00:0${i}Z`, started_at: null, payload: {}, model: null, kind: "check", label: "x", ...r })) as TaskRow[];
  function q(op: "select" | "update", patch?: Record<string, unknown>, opts?: { count?: string; head?: boolean }) {
    const filters: ((r: TaskRow) => boolean)[] = [];
    let order = false;
    let lim = Infinity;
    const run = () => {
      let hit = table.filter((r) => filters.every((f) => f(r)));
      if (order) hit = [...hit].sort((a, b) => a.created_at.localeCompare(b.created_at));
      hit = hit.slice(0, lim);
      if (op === "update") hit.forEach((r) => Object.assign(r, patch));
      return hit;
    };
    const b = {
      eq: (k: keyof TaskRow, v: unknown) => (filters.push((r) => r[k] === v), b),
      lt: (k: keyof TaskRow, v: string) => (filters.push((r) => (r[k] as string) < v), b),
      order: () => ((order = true), b),
      limit: (n: number) => ((lim = n), b),
      select: () => b,
      maybeSingle: async () => ({ data: run()[0] ?? null }),
      then: (res: (v: unknown) => void) => {
        const hit = run();
        res(opts?.head ? { count: hit.length, data: null } : { data: hit, count: hit.length });
      },
    };
    return b;
  }
  return {
    table,
    from: () => ({ select: (_c?: string, o?: { count?: string; head?: boolean }) => q("select", undefined, o), update: (p: Record<string, unknown>) => q("update", p) }),
  };
}

const ok = (body: unknown) => async () => new Response(JSON.stringify(body), { status: 200 });

describe("the task queue", () => {
  it("runs one task at a time, oldest first", async () => {
    const db = fakeDb([{ status: "running" }, {}]);
    expect(await claimNext(db as never)).toBeNull();
    db.table[0].status = "done";
    const t = await claimNext(db as never);
    expect(t?.id).toBe("t1");
    expect(db.table[1]).toMatchObject({ status: "running", attempts: 1 });
  });

  it("works through the queue and keeps only what's needed from each answer", async () => {
    const db = fakeDb([{}, {}]);
    const handlers = { check: ok({ job: { id: "00000000-0000-0000-0000-000000000001", title: "PO", agent_verdict: "apply", check_result: { big: true } } }) } as never;
    const n = await drain({ db: db as never, token: "tok", origin: "https://x", handlers, handOver: async () => {} });
    expect(n).toBe(2);
    expect(db.table.map((r) => r.status)).toEqual(["done", "done"]);
    expect(db.table[0].result).toEqual({ job_id: "00000000-0000-0000-0000-000000000001", title: "PO", verdict: "apply" });
  });

  it("records a failure with the endpoint's message, and goes on with the next", async () => {
    const db = fakeDb([{}, { kind: "draft" }]);
    const handlers = { check: async () => new Response(JSON.stringify({ error: "Azure rate limit reached" }), { status: 429 }), draft: ok({ job: { id: "j" } }) } as never;
    await drain({ db: db as never, token: "t", origin: "https://x", handlers, handOver: async () => {} });
    expect(db.table[0]).toMatchObject({ status: "failed", error: "Azure rate limit reached" });
    expect(db.table[1].status).toBe("done");
  });

  it("hands over to a new request when the time budget is used", async () => {
    const db = fakeDb([{}, {}, {}]);
    let clock = 0;
    let handed = 0;
    const handlers = { check: async () => ((clock += TIME_BUDGET_MS), new Response("{}")) } as never;
    await drain({ db: db as never, token: "t", origin: "https://x", handlers, handOver: async () => void handed++, now: () => clock });
    expect(db.table.filter((r) => r.status === "queued")).toHaveLength(2);
    expect(handed).toBe(1);
  });

  it("retries a task whose server stopped, once", async () => {
    const old = new Date(Date.now() - STALE_MS - 1000).toISOString();
    const db = fakeDb([{ status: "running", started_at: old, attempts: 1 }, { status: "running", started_at: old, attempts: 2 }]);
    await recoverStale(db as never);
    expect(db.table[0].status).toBe("queued");
    expect(db.table[1].status).toBe("failed");
  });

  it("leaves a task you cancelled while it ran as cancelled", async () => {
    const db = fakeDb([{}]);
    const handlers = { check: async () => ((db.table[0].status = "cancelled"), new Response(JSON.stringify({ job: { id: "j" } }))) } as never;
    await drain({ db: db as never, token: "t", origin: "https://x", handlers, handOver: async () => {} });
    expect(db.table[0].status).toBe("cancelled");
  });

  it("keeps a tailored CV's result, and a comparison's summary", () => {
    expect(keepResult("tailor", { cv: { id: "c" }, result: { issues: [] } })).toEqual({ result: { cv: { id: "c" }, result: { issues: [] } }, jobId: null });
    expect(keepResult("compare-models", { verdict: "apply" }).result).toEqual({ verdict: "apply" });
  });
});
