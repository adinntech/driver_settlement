import { draftFromData, type Draft, type DraftContext } from "./budgetForm";
import { inYmdRange } from "./dates";
import type { BudgetData } from "@/types/domain";

/** The latest usable budget of the same vehicle type in the same project (chosen by the server). */
export interface BudgetSuggestion {
  budgetNumber: string;
  status: "DRAFT" | "PENDING" | "APPROVED";
  total: number;
  updatedAt: string;
  pifNumber: string;
  trackupNumber: string;
  vehicleType: string | null;
  vehicleIndex: number;
  vehicleNo: string | null;
  data: BudgetData;
}

/**
 * The source values as a new, fully editable draft for the target vehicle. Requests of one project can run on different
 * dates: when the source schedule does not fit the target campaign, the form keeps its own dates and number of days.
 */
export function applySuggestion(current: Draft, data: BudgetData, ctx: DraftContext): { draft: Draft; keptDates: boolean } {
  const copy = draftFromData(JSON.parse(JSON.stringify(data)), ctx); // deep copy: nothing is shared with the source
  const fits = [copy.onRoadDate, copy.completionDate].every((d) => !!d && inYmdRange(d, ctx.campaignFrom, ctx.campaignTo));
  if (fits) return { draft: copy, keptDates: false };
  const { onRoadDate, completionDate, sundayHalt, numberOfDays } = current;
  return { draft: { ...copy, onRoadDate, completionDate, sundayHalt, numberOfDays }, keptDates: true };
}
