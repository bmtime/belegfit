"use client";
import { useState } from "react";
import type { Job } from "@/lib/types";
import { callApi } from "./api";

export function CheckView({ onDone }: { onDone: (job: Job) => void }) {
  const [ad, setAd] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function check() {
    setBusy(true);
    setError("");
    try {
      const { job } = await callApi("/api/check", { ad, url: url || undefined });
      setAd("");
      setUrl("");
      onDone(job);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div>
        <h1>Check a job</h1>
        <p className="muted" style={{ margin: "6px 0 0", maxWidth: 720 }}>
          Paste the full ad text, in any language. Copy it from the page rather than the link, since many job sites block
          automatic reading.
        </p>
      </div>
      <div className="card">
        <label>
          Job ad
          <textarea id="ad" value={ad} onChange={(e) => setAd(e.target.value)} style={{ minHeight: 360 }} placeholder="Paste the job ad here" />
        </label>
        <label>
          Link to the ad (optional, for your records)
          <input id="url" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" />
        </label>
        <div className="btns" style={{ alignItems: "center" }}>
          <button className="btn primary" onClick={check} disabled={busy || ad.trim().length < 20}>
            {busy ? "Checking… about 10 to 30 seconds" : "Check fit"}
          </button>
        </div>
        {error && <div className="error">{error}</div>}
      </div>
    </>
  );
}
