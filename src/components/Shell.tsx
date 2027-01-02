"use client";
import { useEffect, useState, type ReactNode } from "react";

/** Simple line icons (24×24, stroke), so the sidebar needs no icon library. */
const PATHS: Record<string, string> = {
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  check: "M9 11l3 3 8-8M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9",
  jobs: "M4 7h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1zM9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18",
  inbox: "M3 13h5l2 3h4l2-3h5M5.5 5h13l2.5 8v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6z",
  cv: "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M12 13a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 18c.6-2 2.1-3 4-3s3.4 1 4 3",
  evals: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  how: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01",
  sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4",
  moon: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z",
  system: "M3 4h18v12H3zM8 20h8M12 16v4",
  out: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9",
  panel: "M3 4h18v16H3zM9 4v16",
  menu: "M3 6h18M3 12h18M3 18h18",
};

export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={PATHS[name]} />
    </svg>
  );
}

type Theme = "light" | "dark" | "system";
const THEME_KEY = "belegfit-theme";

export function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, setTheme] = useState<Theme>("system");
  useEffect(() => {
    try {
      setTheme((localStorage.getItem(THEME_KEY) as Theme) || "system");
    } catch {
      /* no storage: follow the system */
    }
  }, []);
  const set = (t: Theme) => {
    setTheme(t);
    try {
      localStorage.setItem(THEME_KEY, t);
    } catch {
      /* the choice lasts for this page only */
    }
    if (t === "system") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = t;
  };
  return [theme, set];
}

/** Sets the saved theme before the page paints, so dark mode doesn't flash white. */
export const THEME_SCRIPT = `try{var t=localStorage.getItem("${THEME_KEY}");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}`;

export type NavItem = { id: string; label: string; icon: string };

export function Shell({
  items,
  current,
  onGo,
  crumbs,
  right,
  onSignOut,
  children,
}: {
  items: NavItem[];
  current: string;
  onGo: (id: string) => void;
  crumbs: { label: string; onClick?: () => void }[];
  right: ReactNode;
  onSignOut: () => void;
  children: ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [theme, setTheme] = useTheme();

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem("belegfit-side") === "small");
    } catch {
      /* ignore */
    }
  }, []);
  const toggle = () => {
    setCollapsed((c) => {
      try {
        localStorage.setItem("belegfit-side", c ? "wide" : "small");
      } catch {
        /* ignore */
      }
      return !c;
    });
  };
  const go = (id: string) => {
    setDrawer(false);
    onGo(id);
  };

  return (
    <div className={`shell${collapsed ? " collapsed" : ""}${drawer ? " drawer-open" : ""}`}>
      <aside className="sidebar" aria-label="Main menu">
        <button className="side-brand" onClick={() => go("home")} title="Belegfit">
          <span className="logo" aria-hidden>
            B
          </span>
          <span className="side-label">Belegfit</span>
        </button>
        <nav className="side-nav">
          {items.map((it) => (
            <button key={it.id} className="side-item" aria-current={current === it.id ? "page" : undefined} onClick={() => go(it.id)} title={collapsed ? it.label : undefined}>
              <Icon name={it.icon} />
              <span className="side-label">{it.label}</span>
            </button>
          ))}
        </nav>
        <div className="side-foot">
          <div className="theme-pick" role="radiogroup" aria-label="Appearance">
            {(["light", "dark", "system"] as Theme[]).map((t) => (
              <button key={t} role="radio" aria-checked={theme === t} title={t === "system" ? "Match my system" : `${t[0].toUpperCase()}${t.slice(1)} mode`} onClick={() => setTheme(t)}>
                <Icon name={t === "light" ? "sun" : t === "dark" ? "moon" : "system"} size={16} />
              </button>
            ))}
          </div>
          <button className="side-item" onClick={onSignOut} title={collapsed ? "Sign out" : undefined}>
            <Icon name="out" />
            <span className="side-label">Sign out</span>
          </button>
          <button className="side-item collapse-btn" onClick={toggle} title={collapsed ? "Expand menu" : "Collapse menu"} aria-label={collapsed ? "Expand menu" : "Collapse menu"}>
            <Icon name="panel" />
            <span className="side-label">Collapse</span>
          </button>
        </div>
      </aside>
      {drawer && <div className="scrim" onClick={() => setDrawer(false)} aria-hidden />}
      <div className="main-col">
        <header className="topbar">
          <div className="crumbs">
            <button className="menu-btn" onClick={() => setDrawer(true)} aria-label="Open menu">
              <Icon name="menu" />
            </button>
            {crumbs.map((c, i) => (
              <span key={i} className="crumb">
                {i > 0 && <span className="sep">/</span>}
                {c.onClick ? (
                  <button className="crumb-link" onClick={c.onClick}>
                    {c.label}
                  </button>
                ) : (
                  <span className={i === crumbs.length - 1 ? "crumb-here" : undefined}>{c.label}</span>
                )}
              </span>
            ))}
          </div>
          <div className="top-right">{right}</div>
        </header>
        {children}
      </div>
    </div>
  );
}
