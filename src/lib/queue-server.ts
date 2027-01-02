import { after } from "next/server";
import { POST as check } from "@/app/api/check/route";
import { POST as compareModels } from "@/app/api/compare-models/route";
import { POST as draft } from "@/app/api/draft/route";
import { POST as interview } from "@/app/api/interview/route";
import { POST as reassess } from "@/app/api/reassess/route";
import { POST as tailor } from "@/app/api/tailor/route";
import { POST as search } from "@/app/api/search/route";
import { POST as adjust } from "@/app/api/adjust/route";
import { POST as discover } from "@/app/api/discover/route";
import type { SupabaseClient } from "@supabase/supabase-js";
import { drain, type TaskKind } from "./queue";

const handlers: Record<TaskKind, (req: Request) => Promise<Response>> = {
  check,
  draft,
  interview,
  reassess,
  tailor,
  "compare-models": compareModels,
  search,
  adjust,
  discover,
};

/** After the response: work through this person's queue, as them. */
export function drainAfter(req: Request, db: SupabaseClient, token: string) {
  const origin = new URL(req.url).origin;
  after(async () => {
    try {
      await drain({
        db,
        token,
        origin,
        handlers,
        handOver: async () => {
          // A fresh request carries on with what's left; it answers at once and works after.
          await fetch(`${origin}/api/tasks/drain`, { method: "POST", headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000) }).catch(() => {});
        },
      });
    } catch (e) {
      console.error("[queue] drain failed", e);
    }
  });
}

export function bearer(req: Request): string {
  return req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
}
