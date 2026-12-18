import type { FinalForm, SettlementContext } from "./settlement";

/**
 * TEST ONLY: an editable, client-side draft of the Final Settlement form for one driver / vehicle (TN58BL4204), switched on by `?mockDraft=1`.
 * It is applied to the form state in the browser and is never saved: nothing is written until someone presses Save, and the server
 * still recalculates (and, for the suspense and closing balance, checks) every figure then. Values come from a reference screenshot;
 * fields that were not visible there are left as the saved records give them.
 */
export const MOCK_DRAFT_VEHICLE = "TN58BL4204";

export const isMockDraftTarget = (ctx: Pick<SettlementContext, "vehicleNo">) => ctx.vehicleNo === MOCK_DRAFT_VEHICLE;

export function applyMockFinalDraft(f: FinalForm): FinalForm {
  return {
    ...f,
    location: "Chennai", reportingDate: "2026-12-09", campaignFrom: "2026-12-07", campaignTo: "2026-12-10",
    n: { ...f.n, estimatedKmPerDay: "60", fixedMileage: "16", dieselCost: "109", ioclLitres: "72", perDaySalary: "0", perDayFood: "250", onRoadDays: "1", onRoadSundays: "0", suspenseAmount: "8883.18" },
    expenses: [
      { id: "m1", category: "OTHERS", description: "thodaneri distance PER KM /1", quantity: "1", cost: "396", approved: "" },
      { id: "m2", category: "OTHERS", description: "TRAVEL THODANERI TO CHERUKUNRAM /PER KM-1", quantity: "1", cost: "285", approved: "" },
      { id: "m3", category: "OTHERS", description: "OT APPROVAL BALA/ CINNA KARUPPU", quantity: "4", cost: "50", approved: "" },
      { id: "m4", category: "FUEL", description: "IOCL CARD", quantity: "1", cost: "6883.18", approved: "" },
    ],
    otherRemark: "START FUEL-12/ END FUEL-3/ IDLE HRS- 2",
  };
}
