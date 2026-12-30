"use client";
import { useState } from "react";
import { supabase } from "@/lib/supabase-client";

export function Login() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const { error } = await supabase().auth.signInWithOtp({
      email,
      options: { emailRedirectTo: window.location.origin },
    });
    setBusy(false);
    if (error) setError(error.message);
    else setSent(true);
  }

  return (
    <div className="center">
      <form className="card" style={{ width: "100%", maxWidth: 420 }} onSubmit={submit}>
        <div className="brand">Fit check</div>
        <p style={{ margin: 0 }}>Sign in with your email. You get a link, no password.</p>
        {sent ? (
          <p style={{ margin: 0 }}>Check your inbox for the sign-in link. You can close this tab.</p>
        ) : (
          <>
            <label>
              Email
              <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <button className="btn primary" disabled={busy}>
              {busy ? "Sending…" : "Send sign-in link"}
            </button>
          </>
        )}
        {error && <div className="error">{error}</div>}
      </form>
    </div>
  );
}
