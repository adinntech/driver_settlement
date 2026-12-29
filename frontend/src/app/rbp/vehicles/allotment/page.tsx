"use client";

import TableWrap from "@/components/ui/TableWrap";
import Select from "@/components/ui/Select";
import { useState } from "react";
import AppShell from "@/components/AppShell";
import { AllotModal, AssignDriverModal } from "@/components/AllotmentModals";
import { AllotmentDriverCell } from "@/components/AllotmentDriver";
import VehicleTabs from "@/components/VehicleTabs";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/Ui";
import { useApi } from "@/hooks/useApi";
import { useDebounce } from "@/hooks/useDebounce";
import type { AllotmentProject } from "@/types/domain";
import { fmtInstant, projectPeriod } from "@/utils/allotment";
import { dataEntry } from "@/utils/dataEntry";
import { formatDate, formatInr } from "@/utils/format";

interface Page { items: AllotmentProject[]; total: number; page: number; limit: number }
type Action = { kind: "allot" | "assignDriver"; project: AllotmentProject } | null;

export default function AllotmentPage() {
  return (
    <AppShell role="RBP">
      <Allotment />
    </AppShell>
  );
}

const NO_FILTERS = { q: "", projectCode: "", client: "", location: "", projectType: "", allotted: "" };

function Allotment() {
  const [f, setF] = useState(NO_FILTERS);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [action, setAction] = useState<Action>(null);
  const df = useDebounce(f);
  // the search and every filter work together, on the server
  const qs = new URLSearchParams({ ...Object.fromEntries(Object.entries(df).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v)), page: String(page), limit: String(limit) });
  const list = useApi<Page>(`/vehicle-allotments/projects?${qs}`);
  const set = (k: keyof typeof f, v: string) => { setF((x) => ({ ...x, [k]: v })); setPage(1); };
  const active = Object.values(f).some((v) => v);
  const pages = list.data ? Math.max(1, Math.ceil(list.data.total / limit)) : 1;
  const done = () => { setAction(null); list.reload(); };

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Vehicle Management</h1>
          <p className="muted">Allot available vehicles to RSOM-approved projects.</p>
        </div>
      </div>
      <VehicleTabs />

      <div className="card">
        <div className="filters-vehicle">
          <input className="search-wide" placeholder="Search client, project, trackup no, PIF no, job sheet, roadshow / signage" value={f.q}
            onChange={(e) => set("q", e.target.value)} aria-label="Search approved projects" />
          <input placeholder="Project code" value={f.projectCode} onChange={(e) => set("projectCode", e.target.value)} aria-label="Project code filter" />
          <input placeholder="Client" value={f.client} onChange={(e) => set("client", e.target.value)} aria-label="Client filter" />
          <input placeholder="Location" value={f.location} onChange={(e) => set("location", e.target.value)} aria-label="Location filter" />
          <Select value={f.projectType} onChange={(e) => set("projectType", e.target.value)} aria-label="Vertical filter">
            <option value="">All verticals</option><option value="SIGNAGE">Signage</option><option value="ROADSHOW">Roadshow</option>
          </Select>
          <Select value={f.allotted} onChange={(e) => set("allotted", e.target.value)} aria-label="Allotment filter">
            <option value="">All allotments</option><option value="NO">Not allotted</option><option value="YES">Allotted</option>
          </Select>
          <button type="button" className="btn btn-outline" disabled={!active} onClick={() => { setF(NO_FILTERS); setPage(1); }}>Clear Filters</button>
        </div>
        <p className="av-note-strong">Only projects whose latest budget is approved by RSOM are listed.</p>

        {list.loading ? (
          <Skeleton rows={6} />
        ) : list.error ? (
          <ErrorState message={list.error} onRetry={list.reload} />
        ) : !list.data || list.data.items.length === 0 ? (
          <EmptyState title={active ? "No approved project matches" : "No approved projects yet"} hint={active ? "Try clearing the filters." : "A project appears here once RSOM approves its budget."} />
        ) : (
          <>
            <TableWrap>
              <table className="table sticky-act">
                <thead>
                  <tr>
                    <th>Client / Billing</th><th>Vertical</th><th>Project Code</th><th>Trackup No</th><th>PIF No</th><th>Project</th><th>Location</th><th>Period</th>
                    <th>Vehicles</th><th>Vehicle Type</th><th>Approved Budget</th><th>Approved On</th><th>Budget</th><th>Allotted Vehicle</th><th>Driver</th><th />
                  </tr>
                </thead>
                <tbody>
                  {list.data.items.map((p) => (
                    <tr key={p.trackingVehicle}>
                      <td>{p.clientName}</td>
                      <td>{p.projectType === "ROADSHOW" ? "Roadshow" : "Signage"}</td>
                      <td className="num">{p.projectCode || "—"}</td>
                      <td><strong className="num">{p.trackupNumber}</strong></td>
                      <td><strong className="num">{p.pifNumber}</strong></td>
                      <td>{p.projectName}</td>
                      <td>{p.location?.trim() || "—"}</td>
                      <td>{projectPeriod(p.startDate, p.endDate, formatDate)}</td>
                      <td>{p.vehicleCount ?? "—"}</td>
                      <td>{p.vehicleType ?? "—"}</td>
                      <td>{formatInr(p.budgetAmount)}</td>
                      <td>{fmtInstant(p.approvedAt)}</td>
                      <td><span className="badge badge-av-green">Approved</span></td>
                      <td>
                        {p.allotment ? (
                          <div className="av-cell">
                            <strong className="num">{p.allotment.vehicleNo}</strong>
                            <small>Allotted {fmtInstant(p.allotment.allottedAt)}</small>
                            <small>{p.allotment.nextAvailableAt ? `Next available ${fmtInstant(p.allotment.nextAvailableAt)}` : "No next available date"}</small>
                          </div>
                        ) : (
                          <span className="muted">Not allotted</span>
                        )}
                      </td>
                      <td><AllotmentDriverCell allotment={p.allotment} /></td>
                      <td>
                        <div className="inline row-actions">
                          {p.allotment ? (
                            // the vehicle and driver change, extend and release actions are on the On Road Vehicles page
                            (!p.allotment.historical || dataEntry.enabled) && !p.allotment.driver && <button className="btn btn-outline btn-sm" onClick={() => setAction({ kind: "assignDriver", project: p })}>Assign Driver</button>
                          ) : (
                            <button className="btn btn-primary btn-sm" onClick={() => setAction({ kind: "allot", project: p })}>Allot Vehicle</button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
            <div className="pager">
              <span className="muted">{list.data.total} project(s) · page {page} of {pages}</span>
              <div className="inline">
                <label className="muted size-pick">
                  Rows
                  <Select value={limit} onChange={(e) => { setLimit(Number(e.target.value)); setPage(1); }} aria-label="Page size">
                    {[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}
                  </Select>
                </label>
                <button className="btn btn-outline btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
                <button className="btn btn-outline btn-sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
              </div>
            </div>
          </>
        )}
      </div>

      {action?.kind === "allot" && <AllotModal project={action.project} onClose={() => setAction(null)} onDone={done} />}
      {action?.kind === "assignDriver" && action.project.allotment && (
        <AssignDriverModal target={{ _id: action.project.allotment._id, vehicleNo: action.project.allotment.vehicleNo, trackupNumber: action.project.trackupNumber, pifNumber: action.project.pifNumber, projectName: action.project.projectName, historical: action.project.allotment.historical }} onClose={() => setAction(null)} onDone={done} />
      )}
    </>
  );
}
