"use client";

import { AssignDriverModal, ChangeDriverModal, ChangeModal } from "@/components/AllotmentModals";
import { toProject } from "@/components/OnRoadActions";
import { ErrorState, Modal, Skeleton } from "@/components/ui/Ui";
import { useApi } from "@/hooks/useApi";
import type { AllotmentDetailData } from "@/types/domain";

export type CorrectionKind = "vehicle" | "driver";

/** Opens the existing Change Vehicle / Change Driver form for an allocation RSA rejected. It is not on road yet, so On Road Vehicles does not list it. */
export default function CorrectAllotment({ kind, allotmentId, projectCode, onClose, onDone }: { kind: CorrectionKind; allotmentId: string; projectCode?: string | null; onClose: () => void; onDone: () => void }) {
  const detail = useApi<AllotmentDetailData>(`/vehicle-allotments/${allotmentId}`);
  if (!detail.data) {
    return (
      <Modal title={kind === "vehicle" ? "Change Vehicle" : "Change Driver"} onClose={onClose}>
        {detail.loading ? <Skeleton rows={3} /> : <ErrorState message={detail.error ?? "Could not load the allotment"} onRetry={detail.reload} />}
      </Modal>
    );
  }
  const project = toProject({ trackingVehicle: "", projectCode }, detail.data);
  const a = project.allotment!;
  if (kind === "vehicle") return <ChangeModal project={project} onClose={onClose} onDone={onDone} />;
  const target = { _id: a._id, vehicleNo: a.vehicleNo, trackupNumber: project.trackupNumber, pifNumber: project.pifNumber, projectName: project.projectName, historical: a.historical };
  return a.driver
    ? <ChangeDriverModal target={target} current={a.driver} onClose={onClose} onDone={onDone} />
    : <AssignDriverModal target={target} onClose={onClose} onDone={onDone} />;
}
