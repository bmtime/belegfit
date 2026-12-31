"use client";
import { useMemo } from "react";
import { chipsOf, structureCv, type Entry, type Item } from "@/lib/cv-structure";

/** A profile-style view of a CV. Every word on it is a line from the CV itself. */
export function CvPreview({ text, cvName, showLines }: { text: string; cvName: string; showLines: boolean }) {
  const p = useMemo(() => structureCv(text), [text]);
  const name = p.name?.text ?? cvName;
  const initials = name
    .split(/\s+/)
    .filter((w) => /\p{L}/u.test(w[0] ?? ""))
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
  const L = ({ item }: { item: Item | null }) => (showLines && item ? <span className="ln" aria-label={`line ${item.n}`}>{item.n}</span> : null);

  return (
    <div className="cvp">
      <div className="cvp-card cvp-head">
        <div className="cvp-band" />
        <div className="cvp-avatar" aria-hidden="true">{initials || "CV"}</div>
        <div className="cvp-headtext">
          <h2 style={{ fontSize: 26, lineHeight: "32px" }}>
            {name}
            <L item={p.name} />
          </h2>
          {p.headline && (
            <div style={{ fontSize: 16, color: "var(--ink2)" }}>
              {p.headline.text}
              <L item={p.headline} />
            </div>
          )}
          {p.contact.length > 0 && (
            <div className="muted small" style={{ display: "flex", flexWrap: "wrap", gap: "2px 14px", marginTop: 4 }}>
              {p.contact.map((c) => (
                <span key={c.n} style={{ overflowWrap: "anywhere" }}>
                  {c.text}
                  <L item={c} />
                </span>
              ))}
            </div>
          )}
          {p.summary.map((s) => (
            <p key={s.n} style={{ margin: "6px 0 0" }}>
              {s.text}
              <L item={s} />
            </p>
          ))}
        </div>
      </div>

      {p.sections.map((s) => (
        <section key={`${s.n}-${s.title}`} className="cvp-card">
          <h3 className="cvp-title">
            {s.title}
            {showLines && s.n > 0 && <span className="ln">{s.n}</span>}
          </h3>
          {s.kind === "entries" && (
            <div className="cvp-entries">
              {s.items.length > 0 && <Lines items={s.items} L={L} />}
              {s.entries.map((e, i) => (
                <EntryView key={i} e={e} L={L} />
              ))}
            </div>
          )}
          {s.kind === "chips" && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {s.items.flatMap((it) =>
                chipsOf(it.text).map((c, j) => (
                  <span key={`${it.n}-${j}`} className="chip neutral" style={{ fontWeight: 500, whiteSpace: "normal" }}>
                    {c}
                    {j === 0 && <L item={it} />}
                  </span>
                )),
              )}
            </div>
          )}
          {s.kind === "text" && <Lines items={s.items} L={L} />}
        </section>
      ))}
    </div>
  );
}

function EntryView({ e, L }: { e: Entry; L: (p: { item: Item | null }) => React.ReactNode }) {
  const org = e.subtitle?.text ?? e.title?.text ?? "";
  const letter = org.replace(/[^\p{L}]/gu, "").charAt(0).toUpperCase();
  return (
    <div className="cvp-entry">
      <div className="cvp-logo" aria-hidden="true">{letter || "•"}</div>
      <div style={{ flex: 1, minWidth: 0 }}>
        {e.title && (
          <div style={{ fontWeight: 600 }}>
            {e.title.text}
            <L item={e.title} />
          </div>
        )}
        {e.subtitle && (
          <div>
            {e.subtitle.text}
            <L item={e.subtitle} />
          </div>
        )}
        {e.dates && <div className="muted small">{e.dates}</div>}
        {e.bullets.length > 0 && (
          <ul className="tight" style={{ marginTop: 6 }}>
            {e.bullets.map((b) => (
              <li key={b.n}>
                {b.text}
                <L item={b} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function Lines({ items, L }: { items: Item[]; L: (p: { item: Item | null }) => React.ReactNode }) {
  const short = items.every((i) => i.text.length < 140);
  return short && items.length > 1 ? (
    <ul className="tight">
      {items.map((it) => (
        <li key={it.n}>
          {it.text}
          <L item={it} />
        </li>
      ))}
    </ul>
  ) : (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {items.map((it) => (
        <p key={it.n} style={{ margin: 0 }}>
          {it.text}
          <L item={it} />
        </p>
      ))}
    </div>
  );
}
