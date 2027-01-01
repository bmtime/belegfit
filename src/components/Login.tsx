"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase-client";

export function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"password" | "link">("password");
  const [linkSent, setLinkSent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // A sign-in link that failed comes back with the reason in the address.
  useEffect(() => {
    const h = new URLSearchParams(window.location.hash.slice(1));
    const desc = h.get("error_description");
    if (desc) {
      setMode("link");
      setError(
        h.get("error_code") === "otp_expired"
          ? "That sign-in link has expired or was already used. Each link works once, and only the newest one counts."
          : desc,
      );
      history.replaceState(null, "", window.location.pathname);
    }
  }, []);

  async function signInWithGoogle() {
    setBusy(true);
    setError("");
    const { error } = await supabase().auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.origin },
    });
    // On success the browser leaves for Google, so only errors land here.
    if (error) {
      setBusy(false);
      setError(
        /provider is not enabled/i.test(error.message)
          ? "Google sign-in isn't switched on yet. In Supabase: Authentication → Sign In / Providers → Google."
          : error.message,
      );
    }
  }

  async function signInWithPassword(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const { error } = await supabase().auth.signInWithPassword({ email: email.trim(), password });
    setBusy(false);
    if (error) {
      setError(
        /invalid login/i.test(error.message)
          ? "Wrong email or password. Create your user in Supabase first: Authentication → Users → Add user."
          : error.message,
      );
    }
  }

  async function sendLink(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const { error } = await supabase().auth.signInWithOtp({
      email: email.trim(),
      options: { emailRedirectTo: window.location.origin, shouldCreateUser: false },
    });
    setBusy(false);
    if (error) {
      setError(
        /rate limit/i.test(error.message)
          ? "Supabase's free email sender allows only 2 emails per hour. Use your password, or try again later."
          : error.message,
      );
    } else setLinkSent(true);
  }

  return (
    <div className="center">
      <div className="card" style={{ width: "100%", maxWidth: 420 }}>
        <div className="brand">Belegfit</div>

        <button type="button" className="btn primary" onClick={signInWithGoogle} disabled={busy} style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 10 }}>
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 48 48">
            <path fill="#fff" d="M44.5 20H24v8.5h11.8C34.7 33.9 30.1 37 24 37c-7.2 0-13-5.8-13-13s5.8-13 13-13c3.1 0 5.9 1.1 8.1 2.9l6.4-6.4C34.6 4.1 29.6 2 24 2 11.8 2 2 11.8 2 24s9.8 22 22 22c11 0 21-8 21-22 0-1.3-.2-2.7-.5-4z" />
          </svg>
          Continue with Google
        </button>
        <div className="muted small" style={{ textAlign: "center" }}>or</div>

        {mode === "password" ? (
          <form onSubmit={signInWithPassword} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <label>
              Email
              <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <label>
              Password
              <input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                style={{ width: "100%", border: "1px solid var(--field-line)", borderRadius: 10, padding: "10px 12px", fontSize: 16, background: "var(--card)" }}
              />
            </label>
            <button className="btn" disabled={busy || !email || !password}>
              {busy ? "Signing in…" : "Sign in"}
            </button>
            <button type="button" className="btn" onClick={() => { setMode("link"); setError(""); }}>
              Email me a sign-in link instead
            </button>
          </form>
        ) : (
          <form onSubmit={sendLink} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {linkSent ? (
              <p style={{ margin: 0 }}>Check your inbox and click the newest link. You can close this tab.</p>
            ) : (
              <>
                <label>
                  Email
                  <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
                </label>
                <button className="btn primary" disabled={busy || !email}>
                  {busy ? "Sending…" : "Send sign-in link"}
                </button>
              </>
            )}
            <button type="button" className="btn" onClick={() => { setMode("password"); setError(""); setLinkSent(false); }}>
              Use my password instead
            </button>
          </form>
        )}

        {error && <div className="error">{error}</div>}
      </div>
    </div>
  );
}
