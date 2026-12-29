"use client";

import { useState } from "react";
import { AssignDriverModal, ChangeDriverModal, ChangeModal, ExtendModal, ReleaseModal } from "@/components/AllotmentModals";
import { ErrorState, Modal, Skeleton } from "@/components/ui/Ui";
import { useApi } from "@/hooks/useApi";
import type { AllotmentDetailData, AllotmentProject } from "@/types/domain";
import { fmtInstant, projectPeriod } from "@/utils/allotment";
import { dataEntry } from "@/utils/dataEntry";
import { formatDate } from "@/utils/format";
import type { OnRoadRow } from "@/components/OnRoadVehicles";
import { CampaignBadge, CampaignTimeline, type CampaignView } from "@/components/CampaignHalt";

type Step = "menu" | "change" | "extend" | "release" | "changeDriver" | "assignDriver";

const KV = ({ k, v }: { k: string; v: React.ReactNode }) => (
  <div><dt>{k}</dt><dd>{v === null || v === undefined || v === "" ? "—" : v}</dd></div>
);

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="onroad-sec"><h4>{title}</h4><dl className="onroad-kv">{children}</dl></section>
);

/** The allotment as the existing Vehicle / Driver modals expect it (they were written for the Vehicle Allotment list row). */
export function toProject(row: Pick<OnRoadRow, "trackingVehicle" | "projectCode">, d: AllotmentDetailData): AllotmentProject {
  const a = d.allotment;
  return {
    trackingProject: "", trackingVehicle: row.trackingVehicle, budget: null, budgetVersion: null,
    projectType: a.projectType, projectName: a.projectName, clientName: a.clientName, projectCode: a.projectCode ?? row.projectCode, trackupNumber: a.trackupNumber, pifNumber: a.pifNumber,
    billNumber: a.billNumber ?? null, startDate: a.projectStart ?? null, endDate: a.projectEnd ?? null, location: null, vehicleType: a.requestedVehicleType ?? null,
    vehicleCount: null, budgetAmount: null, approvedAt: null, budgetStatus: "APPROVED",
    allotment: {
      _id: a._id, vehicleId: a.vehicle, vehicleNo: a.vehicleNo, allottedAt: a.allottedAt, expectedReleaseAt: a.expectedReleaseAt ?? null, nextAvailableAt: a.nextAvailableAt, remarks: a.remarks ?? null,
      historical: a.status === "HISTORICAL",
      // a historical record only records its driver (it never holds one, so `active` is false)
      driver: d.driver && (d.driver.active || a.status === "HISTORICAL") ? { driverId: d.driver.driverId, driverNumber: d.driver.driverNumber, oldDriverCode: d.driver.oldDriverCode, driverName: d.driver.driverName, driverType: d.driver.driverType, mobileNumber: d.driver.mobileNumber, assignedAt: d.driver.assignedAt } : null,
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
  const campaign = useApi<CampaignView>(`/vehicle-allotments/${row.allotment}/campaign`);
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
  const halted = campaign.data?.halted ?? row.campaignState === "HALTED"; // a halted campaign has no driver and cannot change vehicle: Resume Campaign handles both
  const back = () => setStep("menu");
  const done = () => { onClose(); onDone(); };

  if (step === "change") return <ChangeModal project={project} onClose={back} onDone={done} />;
  if (step === "extend") return <ExtendModal project={project} onClose={back} onDone={done} />;
  if (step === "release") return <ReleaseModal project={project} onClose={back} onDone={done} />;
  if (step === "assignDriver" && !driver && !historical) {
    return <AssignDriverModal target={{ _id: a._id, vehicleNo: a.vehicleNo, trackupNumber: project.trackupNumber, pifNumber: project.pifNumber, projectName: project.projectName }} onClose={back} onDone={done} />;
  }
  if (step === "changeDriver" && driver) {
    return (
      <ChangeDriverModal target={{ _id: a._id, vehicleNo: a.vehicleNo, trackupNumber: project.trackupNumber, pifNumber: project.pifNumber, projectName: project.projectName, historical }}
        current={driver} onClose={back} onDone={done} />
    );
  }

  return (
    <Modal title={title} onClose={onClose} className="modal-onroad">
      <div className="onroad-body" data-section="on-road-action-info">
        <Section title="Client & Project">
          <KV k="Client / Billing Name" v={project.clientName} />
          <KV k="Project" v={project.projectName} />
          <KV k="Project Type" v={project.projectType === "ROADSHOW" ? "Roadshow" : "Signage"} />
        </Section>
        <Section title="Tracking Details">
          <KV k="Trackup Number" v={<strong className="num onroad-key">{project.trackupNumber}</strong>} />
          <KV k="PIF Number" v={<strong className="num onroad-key">{project.pifNumber}</strong>} />
        </Section>
        <Section title="Project Period">
          <KV k="Project Period" v={projectPeriod(project.startDate, project.endDate, formatDate)} />
        </Section>
        <Section title="Vehicle Details">
          {campaign.data && <KV k="Campaign Status" v={<CampaignBadge state={campaign.data.state} />} />}
          <KV k="Vehicle Number" v={<strong className="num onroad-key">{a.vehicleNo}</strong>} />
          {kind === "vehicle" && (
            <>
              <KV k="Allotted" v={fmtInstant(a.allottedAt)} />
              <KV k="Expected Release" v={a.expectedReleaseAt ? fmtInstant(a.expectedReleaseAt) : null} />
              <KV k="Next Available" v={a.nextAvailableAt ? fmtInstant(a.nextAvailableAt) : null} />
            </>
          )}
        </Section>
        <Section title="Driver Details">
          {kind === "vehicle" ? (
            <KV k="Driver" v={driver ? `${driver.driverNumber ?? ""} · ${driver.driverName ?? ""}` : "Driver not assigned"} />
          ) : (
            <>
              <KV k="Driver Number" v={driver?.driverNumber} />
              <KV k="Driver Name" v={driver?.driverName} />
              <KV k="Old Driver Code" v={driver?.oldDriverCode} />
              <KV k="Mobile Number" v={driver?.mobileNumber} />
            </>
          )}
        </Section>
        {campaign.data && campaign.data.halts.length > 0 && (
          <Section title="Campaign Days">
            <KV k="Halted Days" v={campaign.data.haltedDays} />
            <KV k="Execution Days So Far" v={campaign.data.executionDays} />
            <KV k="Halt Cycles" v={campaign.data.halts.length} />
            <KV k="Revised End Date" v={campaign.data.revisedEndDate ? formatDate(campaign.data.revisedEndDate) : null} />
          </Section>
        )}
        {campaign.data && (
          <section className="onroad-sec" data-section="campaign-history"><h4>Campaign History</h4><CampaignTimeline view={campaign.data} /></section>
        )}
        {!live && <p className="muted">This allotment is no longer active, so it cannot be changed.</p>}
        {live && !historical && <p className="muted">Changing the vehicle or driver sends it back to RSA clearance and Vehicle Deliver, as in Vehicle Allotment.</p>}
      </div>
      <div className="inline row-actions onroad-foot" data-section="on-road-action-buttons">
        {kind === "vehicle" ? (
          <>
            {live && !halted && (!historical || dataEntry.enabled) && <button type="button" className="btn btn-outline" onClick={() => setStep("change")}>Change Vehicle</button>}
            {live && !historical && <button type="button" className="btn btn-outline" onClick={() => setStep("extend")}>Extend</button>}
            {live && <button type="button" className="btn btn-outline btn-release" onClick={() => setStep("release")}>Release Vehicle</button>}
          </>
        ) : driver ? (
          live && !halted && (!historical || dataEntry.enabled) && <button type="button" className="btn btn-outline" onClick={() => setStep("changeDriver")}>Change Driver</button>
        ) : halted ? (
          <span className="muted">The campaign is halted: the driver was released. Use Resume Campaign in the table.</span>
        ) : live && !historical ? (
          <>
            <span className="muted">No driver is assigned to this vehicle.</span>
            <button type="button" className="btn btn-outline" onClick={() => setStep("assignDriver")}>Assign Driver</button>
          </>
        ) : (
          <span className="muted">No driver is assigned to this vehicle.</span>
        )}
      </div>
    </Modal>
  );
}
