import ReadMore from "@/components/ui/ReadMore";
import { formatDateTime, formatInr } from "@/utils/format";
import { versionChanges, versionFields, type SettlementVersion } from "@/utils/settlement";

const VERB: Record<string, string> = { SUBMITTED: "Submitted", RESUBMITTED: "Resubmitted", MILEAGE_EDITED: "Mileage edited", EDITED: "Edited" };

/** Every saved version of a payment, newest first: who made it, why, when, and what changed from the one before. */
export default function VersionHistory({ versions, current, daily = false }: { versions: SettlementVersion[]; current: number; daily?: boolean }) {
  return (
    <section className="ds-sec">
      <h4>Version history</h4>
      <ol className="ds-timeline ds-versions">
        {versions.map((v, i) => {
          const changes = i ? versionChanges(versions[i - 1].data, v.data) : [];
          return (
            <li key={v.version}>
              <strong>Version {v.version}</strong> <span className={`badge${v.version === current ? " badge-created" : ""}`}>{v.version === current ? "Current" : "Previous"}</span>
              <div className="muted">{i ? VERB[v.action] ?? v.action : daily ? "Original payment, submitted" : "Original settlement, submitted"} by {v.username} ({v.role}) · {formatDateTime(v.createdAt)}{v.amount !== null && ` · ${formatInr(v.amount)}`}</div>
              {v.reason && <div className="ds-tl-note"><ReadMore>{`Reason: ${v.reason}`}</ReadMore></div>}
              {changes.length > 0 && (
                <table className="table ds-mini">
                  <thead><tr><th>Changed</th><th>Previous</th><th>Updated</th></tr></thead>
                  <tbody>{changes.map((c) => <tr key={c.field}><td>{c.field}</td><td>{c.before}</td><td>{c.after}</td></tr>)}</tbody>
                </table>
              )}
              <details>
                <summary>{daily ? "Payment" : "Settlement"} data of version {v.version}</summary>
                <table className="table ds-mini"><tbody>{[...versionFields(v.data)].map(([k, x]) => <tr key={k}><td>{k}</td><td>{x}</td></tr>)}</tbody></table>
              </details>
            </li>
          );
        }).reverse()}
      </ol>
    </section>
  );
}
