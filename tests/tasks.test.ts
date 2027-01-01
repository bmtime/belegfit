import { describe, expect, it } from "vitest";

describe("task tracker", async () => {
  const { track, clearFinished } = await import("../src/components/tasks");
  it("records running, done and failed tasks, and passes results and errors through", async () => {
    let resolve!: (v: { job: { id: string } }) => void;
    const p = track("Fit check", new Promise<{ job: { id: string } }>((r) => (resolve = r)), { jobOf: (r) => r.job.id });
    const failing = track("Drafts", Promise.reject(new Error("rate limit")), { jobId: "j2" }).catch((e: Error) => e.message);
    resolve({ job: { id: "j1" } });
    expect((await p).job.id).toBe("j1");
    expect(await failing).toBe("rate limit");
    clearFinished();
  });
});

describe("server tasks in the list", async () => {
  const { fromRow } = await import("../src/components/tasks");
  it("map queue rows to what Tasks shows", () => {
    const t = fromRow({
      id: "a", kind: "tailor", label: "Tailored CV", detail: "PO", payload: { jobId: "j1" }, model: null, status: "failed", job_id: null,
      result: null, error: "Azure rate limit", attempts: 1, created_at: "2027-01-02T00:00:00Z", started_at: "2027-01-02T00:00:05Z", finished_at: "2027-01-02T00:00:35Z",
    });
    expect(t).toMatchObject({ status: "error", jobId: "j1", server: true, error: "Azure rate limit" });
    expect(t.ended! - t.started).toBe(30_000);
  });
});
