"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase-client";

export function Login() {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // A sign-in link that failed comes back with the reason in the address.
  useEffect(() => {
    const h = new URLSearchParams(window.location.hash.slice(1));
    const desc = h.get("error_description");
    if (desc) {
      setError(
        h.get("error_code") === "otp_expired"
          ? "That sign-in link has expired or was already used. Each link works once, and only the newest one counts. Send a new one, or use the code from the email."
          : desc,
      );
      history.replaceState(null, "", window.location.pathname);
    }
  }, []);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const { error } = await supabase().auth.signInWithOtp({
      email: email.trim(),
      options: { emailRedirectTo: window.location.origin },
    });
    setBusy(false);
    if (error) {
      setError(
        /rate limit/i.test(error.message)
          ? "Supabase only sends a few sign-in emails per hour. If you already got one, use its code below, or wait and try again later."
          : error.message,
      );
      if (/rate limit/i.test(error.message)) setSent(true);
    } else setSent(true);
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const { error } = await supabase().auth.verifyOtp({ email: email.trim(), token: code.trim(), type: "email" });
    setBusy(false);
    if (error) setError(/expired|invalid/i.test(error.message) ? "That code is wrong or has expired. Use the code from the newest email." : error.message);
  }

  return (
    <div className="center">
      <div className="card" style={{ width: "100%", maxWidth: 420 }}>
        <div className="brand">Belegfit</div>
        <form onSubmit={send} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <p style={{ margin: 0 }}>Sign in with your email. You get a link and a code, no password.</p>
          <label>
            Email
            <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <button className={`btn${sent ? "" : " primary"}`} disabled={busy || !email}>
            {busy && !sent ? "Sending…" : sent ? "Send a new email" : "Send sign-in email"}
          </button>
        </form>

        {sent && (
          <form onSubmit={verify} style={{ display: "flex", flexDirection: "column", gap: 12, borderTop: "1px solid var(--line2)", paddingTop: 12 }}>
            <p style={{ margin: 0 }}>Click the link in the email, or type the code from it here.</p>
            <label>
              Code from the email
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={10}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              />
            </label>
            <button className="btn primary" disabled={busy || code.length < 6}>
              {busy ? "Checking…" : "Sign in with code"}
            </button>
          </form>
        )}

        {error && <div className="error">{error}</div>}
      </div>
    </div>
  );
}
