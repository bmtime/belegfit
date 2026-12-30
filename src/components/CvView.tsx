"use client";
import { useEffect, useState } from "react";
import { numberCv } from "@/lib/grounding";
import { supabase } from "@/lib/supabase-client";

export function CvView({ onSaved }: { onSaved: () => void }) {
  const [text, setText] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState("");

  useEffect(() => {
    supabase()
      .from("cv")
      .select("text, updated_at")
      .maybeSingle()
      .then(({ data, error }) => {
        if (error) setStatus(error.message);
        if (data) {
          setText(data.text);
          setStatus(`Last saved ${new Date(data.updated_at).toLocaleString("en-GB")}`);
        }
        setLoaded(true);
      });
  }, []);

  async function save() {
    setStatus("Saving…");
    const { data: u } = await supabase().auth.getUser();
    const { error } = await supabase()
      .from("cv")
      .upsert({ user_id: u.user?.id, text, updated_at: new Date().toISOString() });
    if (error) setStatus(error.message);
    else {
      setStatus("Saved.");
      onSaved();
    }
  }

  const lines = numberCv(text).length;

  return (
    <>
      <div>
        <h1>Your CV</h1>
        <p className="muted" style={{ margin: "6px 0 0", maxWidth: 720 }}>
          Paste it as plain text, one point per line. Each line gets a number, and every match in a fit report points to one.
          Fit reports don&apos;t change when you edit this. Re-run a job to use the new version.
        </p>
      </div>
      <div className="card">
        <label>
          CV text
          <textarea
            id="cv"
            value={text}
            disabled={!loaded}
            onChange={(e) => setText(e.target.value)}
            style={{ minHeight: 420 }}
            placeholder="Paste your CV here"
          />
        </label>
        <div className="btns" style={{ alignItems: "center" }}>
          <button className="btn primary" onClick={save} disabled={!loaded}>
            Save CV
          </button>
          <span className="muted small">
            {lines} lines · {status}
          </span>
        </div>
      </div>
    </>
  );
}
