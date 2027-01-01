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
