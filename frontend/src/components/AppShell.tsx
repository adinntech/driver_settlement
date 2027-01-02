"use client";

import Link from "next/link";
import { BASE_PATH } from "@/utils/config";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@/context/AuthContext";
import type { RoleKey } from "@/types/domain";
import { homeFor } from "@/utils/budgetDescribe";
import { verticalLabel } from "@/utils/vertical";
import NotificationBell from "@/components/NotificationBell";
import RejectedBadge from "@/components/RejectedBadge";
import { ALLOCATION_REJECTIONS_CHANGED } from "@/utils/rejectionViews";
import { EXPIRING_CHANGED } from "@/utils/campaignExtension";
import { Skeleton } from "@/components/ui/Ui";
import { useNetworkActivity } from "@/hooks/useApi";

// Modular navigation: add an entry per role to onboard new modules.
export const NAV: Record<RoleKey, { href: string; label: string }[]> = {
  RSOP: [
    { href: "/rsop", label: "Dashboard" },
    { href: "/rsop/new", label: "New Tracking Request" },
  ],
  RBP: [
    { href: "/rbp", label: "Projects & Budgets" },
    { href: "/rbp/vehicles", label: "Vehicle Management" },
    { href: "/rbp/drivers", label: "Driver Management" },
    { href: "/rbp/on-road", label: "Vehicle Deliver" },
    { href: "/rbp/on-road-vehicles", label: "On Road Vehicles" },
    { href: "/rbp/expiring-campaigns", label: "Expiring Campaigns" },
    { href: "/rbp/payments", label: "Driver Payments" },
    { href: "/rbp/reports", label: "Reports" },
    { href: "/rbp/monitoring", label: "Monitoring" },
  ],
  RSOM: [
    { href: "/rsom", label: "Budget Approvals" },
    { href: "/rsom/payments", label: "Daily Payment Approvals" },
    { href: "/rsom/vehicle-delays", label: "Vehicle Delay Approvals" },
  ],
  RSA: [
    { href: "/rsa", label: "Payments" },
    { href: "/rsa/clearance", label: "Vehicle & Driver Clearance" },
    { href: "/rsa/on-road-vehicles", label: "On Road Vehicles" },
    { href: "/rsa/driver-payments", label: "Driver Payments" },
    { href: "/rsa/settlements/completed", label: "Payment Completed" },
    { href: "/rsa/iocl-data", label: "IOCL Data" },
    { href: "/rsa/monitoring", label: "Monitoring" },
  ],
  RSO: [
    { href: "/rso", label: "Final Settlement Approvals" },
    { href: "/rso/reports", label: "Reports" },
  ],
};

/** Exact match, or a sub-page of this entry unless another entry matches more specifically. */
function isActive(path: string, href: string, all: { href: string }[]): boolean {
  if (path === href) return true;
  if (!path.startsWith(`${href}/`)) return false;
  return !all.some((o) => o.href !== href && o.href.length > href.length && (path === o.href || path.startsWith(`${o.href}/`)));
}

const COLLAPSED_KEY = "ds_sidebar_collapsed";
/** The shell is mounted again on every page, so the choice is kept in the browser (it is only rendered after sign-in, never on the server). */
function readCollapsed(): boolean {
  try {
    return typeof window !== "undefined" && localStorage.getItem(COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

const PanelIcon = ({ collapsed }: { collapsed: boolean }) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="4" width="18" height="16" rx="3" />
    <path d="M9 4v16" />
    <path d={collapsed ? "m13.5 9.5 2.5 2.5-2.5 2.5" : "M16 9.5 13.5 12l2.5 2.5"} />
  </svg>
);

export default function AppShell({ role, children }: { role: RoleKey; children: ReactNode }) {
  const { user, ready, logout } = useAuth();
  const router = useRouter();
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const collapseBtn = useRef<HTMLButtonElement>(null);
  const expandBtn = useRef<HTMLButtonElement>(null);
  const [signingOut, setSigningOut] = useState(false);
  const busy = useNetworkActivity() > 0;

  useEffect(() => {
    if (!ready) return;
    if (!user) router.replace("/login");
    else if (user.role !== role) router.replace(homeFor(user.role));
  }, [ready, user, role, router]);

  const collapse = (next: boolean) => {
    setCollapsed(next);
    try {
      localStorage.setItem(COLLAPSED_KEY, next ? "1" : "0");
    } catch {
      // storage is blocked: the choice lasts for this page only
    }
    // the clicked button disappears: keep the keyboard focus on its counterpart
    requestAnimationFrame(() => (next ? expandBtn : collapseBtn).current?.focus({ preventScroll: true }));
  };

  if (!ready || !user || user.role !== role)
    return (
      <div className="boot">
        <Skeleton rows={3} />
      </div>
    );

  return (
    <div className={`app${collapsed ? " is-collapsed" : ""}`}>
      <aside id="app-sidebar" className={`sidebar${open ? " open" : ""}`}>
        <div className="brand">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`${BASE_PATH}/adinn-logo.png`} alt="Adinn Advertising Services" className="brand-logo" />
          <div>
            <strong>Driver Settlement</strong>
            <small>{verticalLabel(user.workspace)} workspace · {role}</small>
          </div>
          <button ref={collapseBtn} type="button" className="icon-btn side-toggle" onClick={() => collapse(true)} aria-label="Collapse sidebar" aria-controls="app-sidebar" aria-expanded={true} title="Collapse sidebar">
            <PanelIcon collapsed={false} />
          </button>
        </div>
        <nav>
          {NAV[role].map((n) => (
            <Link
              key={n.href}
              href={n.href}
              className={isActive(path, n.href, NAV[role]) ? "active" : ""}
              onClick={() => setOpen(false)}
            >
              {n.label}
              {role === "RBP" && n.href === "/rbp" && <RejectedBadge />}
              {role === "RBP" && n.href === "/rbp/on-road" && <RejectedBadge path="/on-road-vehicles/rejections/unviewed" event={ALLOCATION_REJECTIONS_CHANGED} what="rejected allocations not viewed" />}
              {role === "RBP" && n.href === "/rbp/expiring-campaigns" && <RejectedBadge path="/campaign-extensions/expiring/count" event={EXPIRING_CHANGED} what="expiring campaigns" />}
            </Link>
          ))}
        </nav>
        <div className="side-foot">
          <div className="who">
            <span className="avatar">{user.username[0]}</span>
            <div>
              <strong>{user.username}</strong>
              <small>{role}</small>
            </div>
          </div>
          <button
            className="btn btn-ghost"
            disabled={signingOut}
            onClick={() => {
              setSigningOut(true);
              logout(); // clears the session and loads /login
            }}
          >
            {signingOut ? "Signing out…" : "Sign out"}
          </button>
        </div>
      </aside>
      {open && <div className="scrim" onClick={() => setOpen(false)} />}
      <div className={`net-bar${busy ? " is-on" : ""}`} role="progressbar" aria-hidden={!busy} aria-label="Loading" />
      <div className="content">
        <header className="topbar">
          <button className="icon-btn menu-btn" onClick={() => setOpen(true)} aria-label="Open menu">
            ☰
          </button>
          {collapsed && (
            <button ref={expandBtn} type="button" className="icon-btn side-toggle" onClick={() => collapse(false)} aria-label="Expand sidebar" aria-controls="app-sidebar" aria-expanded={false} title="Expand sidebar">
              <PanelIcon collapsed />
            </button>
          )}
          <span className="muted">Signed in as {user.username} · {verticalLabel(user.workspace)}</span>
          <span className="topbar-spacer" />
          <NotificationBell />
        </header>
        <main className="page">{children}</main>
      </div>
    </div>
  );
}
