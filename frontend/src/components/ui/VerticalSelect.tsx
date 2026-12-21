"use client";

import Select from "@/components/ui/Select";
import { VERTICAL_OPTIONS } from "@/utils/vertical";

/**
 * The Vertical filter of the lists both workspaces share: vehicles and drivers (by current project) and payments.
 * "" (All Verticals, the default), "ROADSHOW" or "SIGNAGE". Every other list holds one workspace only and has no such filter.
 */
export default function VerticalSelect({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Vertical">
      {VERTICAL_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </Select>
  );
}
