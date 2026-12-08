import type { AppNotification } from "@/types/domain";

/** Same retention as the server: notifications older than 5 days (5 × 24 hours) are never shown. */
export const NOTIFICATION_RETENTION_MS = 5 * 24 * 60 * 60 * 1000;

export const withinRetention = <T extends Pick<AppNotification, "createdAt">>(items: T[], now = Date.now()): T[] =>
  items.filter((n) => now - new Date(n.createdAt).getTime() < NOTIFICATION_RETENTION_MS);

export type DesktopState = "unsupported" | "default" | "granted" | "denied";

/** The browser's Notification API, or null where there is none (older browsers, some in-app webviews, the server). */
export interface NotificationApi {
  permission: NotificationPermission;
  requestPermission(): Promise<NotificationPermission>;
  new (title: string, options?: NotificationOptions): { onclick: ((this: unknown, ev: Event) => unknown) | null; close(): void };
}

export const browserNotificationApi = (): NotificationApi | null =>
  typeof window !== "undefined" && "Notification" in window ? (window.Notification as unknown as NotificationApi) : null;

export const desktopState = (api: NotificationApi | null): DesktopState => (api ? api.permission : "unsupported");

/** Asks for permission: called only from the user's own click on "Enable desktop alerts". Never throws. */
export async function enableDesktop(api: NotificationApi | null): Promise<DesktopState> {
  if (!api) return "unsupported";
  if (api.permission !== "default") return api.permission;
  try {
    return await api.requestPermission();
  } catch {
    return desktopState(api);
  }
}

/**
 * Unread notifications that should appear on the desktop now: not shown (or already listed) before in this tab. Read ones never are.
 */
export function pickForDesktop(items: AppNotification[], shown: Set<string>): AppNotification[] {
  return items.filter((n) => !n.read && !shown.has(n._id));
}

/** The list present when the tab opens is only remembered, never shown, so opening the app does not replay old notifications. */
export function primeDesktop(items: AppNotification[], shown: Set<string>): void {
  for (const n of items) shown.add(n._id);
}

/**
 * Shows them when permission is granted, otherwise does nothing (the in-app bell keeps working). The notification id is the
 * tag, so other open tabs showing the same one replace it instead of adding a duplicate.
 */
export function showDesktop(api: NotificationApi | null, items: AppNotification[], shown: Set<string>, onOpen: (n: AppNotification) => void): number {
  let count = 0;
  for (const n of items) {
    shown.add(n._id);
    if (desktopState(api) !== "granted") continue;
    try {
      const d = new api!(n.title, { body: n.message, tag: n._id });
      d.onclick = () => {
        window.focus();
        onOpen(n);
        d.close();
      };
      count++;
    } catch {
      // some browsers allow notifications only from a service worker: the in-app bell still shows it
    }
  }
  return count;
}
