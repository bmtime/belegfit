/**
 * Accepts the Supabase project URL in the forms people tend to paste
 * (with a trailing slash, /rest/v1, or no https://) and returns just the origin.
 */
export function supabaseUrl(raw: string | undefined): string {
  const s = (raw ?? "").trim();
  if (!s) throw new Error("NEXT_PUBLIC_SUPABASE_URL is not set.");
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    throw new Error(`NEXT_PUBLIC_SUPABASE_URL is not a valid address: "${s}"`);
  }
  if (u.hostname.endsWith("supabase.com")) {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL points at the Supabase dashboard. Use the Project URL instead, like https://abcd.supabase.co",
    );
  }
  return u.origin;
}
