/** Which workspace a payment record belongs to: Signage = red, Roadshow = black, both with white text. Takes the saved type or its label. */
export default function WorkspaceBadge({ type }: { type: string | null | undefined }) {
  const t = String(type ?? "").toUpperCase();
  if (t !== "SIGNAGE" && t !== "ROADSHOW") return <span className="muted">—</span>;
  return <span className={`type type-${t.toLowerCase()}`}>{t === "SIGNAGE" ? "Signage" : "Roadshow"}</span>;
}
