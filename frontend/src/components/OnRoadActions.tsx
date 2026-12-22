"use client";

import { useState } from "react";
import { ChangeDriverModal, ChangeModal, ExtendModal, ReleaseModal } from "@/components/AllotmentModals";
import { ErrorState, Modal, Skeleton } from "@/components/ui/Ui";
import { useApi } from "@/hooks/useApi";
import type { AllotmentDetailData, AllotmentProject } from "@/types/domain";
import { fmtInstant, projectPeriod } from "@/utils/allotment";
import { dataEntry } from "@/utils/dataEntry";
import { formatDate } from "@/utils/format";
import type { OnRoadRow } from "@/components/OnRoadVehicles";

type Step = "menu" | "change" | "extend" | "release" | "changeDriver";

const KV = ({ k, v }: { k: string; v: React.ReactNode }) => (
  <div><dt>{k}</dt><dd>{v === null || v === undefined || v === "" ? "—" : v}</dd></div>
);

/** The allotment as the existing Vehicle / Driver modals expect it (they were written for the Vehicle Allotment list row). */
function toProject(row: OnRoadRow, d: AllotmentDetailData): AllotmentProject {
  const a = d.allotment;
  return {
    trackingProject: "", trackingVehicle: row.trackingVehicle, budget: null, budgetVersion: null,
    projectType: a.projectType, projectName: a.projectName, clientName: a.clientName, projectCode: a.projectCode ?? row.projectCode, trackupNumber: a.trackupNumber, pifNumber: a.pifNumber,
    billNumber: a.billNumber ?? null, startDate: a.projectStart ?? null, endDate: a.projectEnd ?? null, location: null, vehicleType: a.requestedVehicleType ?? null,
    vehicleCount: null, budgetAmount: null, approvedAt: null, budgetStatus: "APPROVED",
    allotment: {
      _id: a._id, vehicleId: a.vehicle, vehicleNo: a.vehicleNo, allottedAt: a.allottedAt, expectedReleaseAt: a.expectedReleaseAt ?? null, nextAvailableAt: a.nextAvailableAt, remarks: a.remarks ?? null,
      historical: a.status === "HISTORICAL",
      driver: d.driver && d.driver.active ? { driverId: d.driver.driverId, driverNumber: d.driver.driverNumber, oldDriverCode: d.driver.oldDriverCode, driverName: d.driver.driverName, driverType: d.driver.driverType, mobileNumber: d.driver.mobileNumber, assignedAt: d.driver.assignedAt } : null,
    },
  };
}

/**
 * On Road Vehicles popup behind the Vehicle Number (kind "vehicle": Change Vehicle / Extend / Release Vehicle) and the Driver Name
 * (kind "driver": Change Driver). It loads the vehicle's current allotment and opens the existing allotment modals, so the validation,
 * history, availability and RSA re-clearance rules are the ones of the Vehicle Allotment workflow.
 */
export default function OnRoadActions({ row, kind, onClose, onDone }: { row: OnRoadRow; kind: "vehicle" | "driver"; onClose: () => void; onDone: () => void }) {
  const [step, setStep] = useState<Step>("menu");
  const detail = useApi<AllotmentDetailData>(`/vehicle-allotments/${row.allotment}`);
  const title = kind === "vehicle" ? `Vehicle ${row.vehicleNo ?? ""}` : `Driver ${row.driverName ?? ""}`;

  if (!detail.data) {
    return (
      <Modal title={title} onClose={onClose}>
        {detail.loading ? <Skeleton rows={3} /> : <ErrorState message={detail.error ?? "Could not load the allotment"} onRetry={detail.reload} />}
      </Modal>
    );
  }
  const project = toProject(row, detail.data);
  const a = project.allotment!;
  const historical = !!a.historical;
  const live = detail.data.allotment.status === "ACTIVE" || historical;
  const driver = a.driver;
  const back = () => setStep("menu");
  const done = () => { onClose(); onDone(); };

  if (step === "change") return <ChangeModal project={project} onClose={back} onDone={done} />;
  if (step === "extend") return <ExtendModal project={project} onClose={back} onDone={done} />;
  if (step === "release") return <ReleaseModal project={project} onClose={back} onDone={done} />;
  if (step === "changeDriver" && driver) {
    return (
      <ChangeDriverModal target={{ _id: a._id, vehicleNo: a.vehicleNo, trackupNumber: project.trackupNumber, pifNumber: project.pifNumber, projectName: project.projectName, historical }}
        current={driver} onClose={back} onDone={done} />
    );
  }

  return (
    <Modal title={title} onClose={onClose}>
      <dl className="kv allot-proj" data-section="on-road-action-info">
        <KV k="Client / Billing Name" v={project.clientName} />
        <KV k="Project" v={project.projectName} />
        <KV k="Project Type" v={project.projectType === "ROADSHOW" ? "Roadshow" : "Signage"} />
        <KV k="Trackup Number" v={<strong className="num">{project.trackupNumber}</strong>} />
        <KV k="PIF Number" v={<strong className="num">{project.pifNumber}</strong>} />
        <KV k="Project Period" v={projectPeriod(project.startDate, project.endDate, formatDate)} />
        <KV k="Vehicle Number" v={<strong className="num">{a.vehicleNo}</strong>} />
        {kind === "vehicle" ? (
          <>
            <KV k="Allotted" v={fmtInstant(a.allottedAt)} />
            <KV k="Expected Release" v={a.expectedReleaseAt ? fmtInstant(a.expectedReleaseAt) : null} />
            <KV k="Next Available" v={a.nextAvailableAt ? fmtInstant(a.nextAvailableAt) : null} />
            <KV k="Driver" v={driver ? `${driver.driverNumber ?? ""} · ${driver.driverName ?? ""}` : "Driver not assigned"} />
          </>
        ) : (
          <>
            <KV k="Driver Number" v={driver?.driverNumber} />
            <KV k="Driver Name" v={driver?.driverName} />
            <KV k="Old Driver Code" v={driver?.oldDriverCode} />
            <KV k="Mobile Number" v={driver?.mobileNumber} />
          </>
        )}
      </dl>
      {!live && <p className="muted">This allotment is no longer active, so it cannot be changed.</p>}
      {live && !historical && <p className="muted">Changing the vehicle or driver sends it back to RSA clearance and Vehicle Deliver, as in Vehicle Allotment.</p>}
      <div className="inline row-actions" data-section="on-road-action-buttons">
        {kind === "vehicle" ? (
          <>
            {live && (!historical || dataEntry.enabled) && <button type="button" className="btn btn-outline" onClick={() => setStep("change")}>Change Vehicle</button>}
            {live && !historical && <button type="button" className="btn btn-outline" onClick={() => setStep("extend")}>Extend</button>}
            {live && <button type="button" className="btn btn-outline" onClick={() => setStep("release")}>Release Vehicle</button>}
          </>
        ) : driver ? (
          live && (!historical || dataEntry.enabled) && <button type="button" className="btn btn-outline" onClick={() => setStep("changeDriver")}>Change Driver</button>
        ) : (
          <span className="muted">No driver is assigned to this vehicle.</span>
        )}
      </div>
    </Modal>
  );
}
