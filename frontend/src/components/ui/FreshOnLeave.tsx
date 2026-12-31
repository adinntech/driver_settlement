"use client";

import { Fragment, useLayoutEffect, useState, type ReactNode } from "react";

/**
 * cacheComponents keeps a left page alive (hidden) with its state. A form wrapped in this is rebuilt when its page is left, so it never
 * comes back with the previous record's values or still "Saving…".
 */
export default function FreshOnLeave({ children }: { children: ReactNode }) {
  const [visit, setVisit] = useState(0);
  useLayoutEffect(() => () => setVisit((n) => n + 1), []);
  return <Fragment key={visit}>{children}</Fragment>;
}
