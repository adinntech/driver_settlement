import type { DriverAvStatus } from "@/types/domain";
import type { DriverType } from "@/utils/driverForm";
import { CATEGORY_SHORT, type PaymentCategory, type SettlementStatus } from "@/utils/settlement";

/** RSA Monitoring: shapes returned by /monitoring (read-only) and the filter state. */
export interface MonitoringFilters { from: string; to: string; vehicle: string; vehicleNo: string }
export const emptyMonitoringFilters = (): MonitoringFilters => ({ from: "", to: "", vehicle: "", vehicleNo: "" });
export const hasMonitoringFilters = (f: MonitoringFilters) => !!(f.from || f.to || f.vehicle);

export function monitoringQuery(f: MonitoringFilters, extra: Record<string, string | number> = {}): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ from: f.from, to: f.to, vehicle: f.vehicle, ...extra })) if (v !== "") p.set(k, String(v));
  return p.toString();
}

/** The export endpoint and the file name to save it under (the browser may not see the server's header across origins). */
export function outstandingDownload(f: MonitoringFilters, who: { driver?: { id: string; number: string | null }; q?: string } = {}) {
  const query = monitoringQuery(f, who.driver ? {} : { q: who.q?.trim() ?? "" });
  const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
  const name = who.driver ? `Outstanding_${who.driver.number ?? "Driver"}` : "Monitoring_Outstanding_All_Drivers";
  return { path: `/monitoring/${who.driver ? `drivers/${who.driver.id}/` : ""}export${query ? `?${query}` : ""}`, filename: `${name}_${today}.xlsx` };
}

export const filterError = (f: MonitoringFilters) => (f.from && f.to && f.from > f.to ? "From date cannot be after To date" : "");

export interface MonitoringDriver {
  _id: string; driverNumber: string | null; oldDriverCode?: string | null; driverName: string; mobileNumber: string | null; driverType: DriverType | null;
  availabilityStatus: DriverAvStatus | null; vehicle: { vehicleNo: string; current: boolean } | null;
  bank?: { accountName: string | null; accountNumber: string | null; bankName: string | null; ifscCode: string | null }; // full details: RSA only
}
export interface MonitoringDriverPage { items: MonitoringDriver[]; total: number; page: number; limit: number }

export interface MonitoringPayment {
  _id: string; paymentNumber: string; category: PaymentCategory; status: SettlementStatus; amount: number; fromDate: string; toDate: string;
  vehicleNo: string | null; submittedDate: string | null; approvedDate: string | null; paymentDate: string | null;
}
export type CampaignStatus = "UPCOMING" | "ONGOING" | "ENDED" | "UNKNOWN";
export const CAMPAIGN_STATUS_LABEL: Record<CampaignStatus, string> = { UPCOMING: "Upcoming", ONGOING: "Ongoing", ENDED: "Ended", UNKNOWN: "Dates not set" };
export const CAMPAIGN_STATUS_CLASS: Record<CampaignStatus, string> = { UPCOMING: "ds-approved", ONGOING: "ds-completed", ENDED: "badge-v-inactive", UNKNOWN: "badge-v-inactive" };

export interface TimelineVehicle { allotment: string; vehicle: string; vehicleNo: string | null; assignedFrom: string | null; assignedTo: string | null; allotmentStatus: string; current: boolean }
export interface TimelineEntry {
  trackingVehicle: string; projectName: string | null; clientName: string | null; projectType: string | null; trackupNumber: string | null; pifNumber: string | null; jsNumber: string | null;
  startDate: string | null; endDate: string | null; campaignStatus: CampaignStatus; vehicles: TimelineVehicle[]; payments: MonitoringPayment[];
}
export interface OutstandingRecord extends MonitoringPayment {
  projectName: string | null; clientName: string | null; outstandingAmount: number; paidAmount: number; remainingAmount: number; inFilters: boolean;
}
export interface Totals { count: number; amount: number }
export interface Outstanding extends Totals { byStatus: (Totals & { status: SettlementStatus })[]; inFilters: Totals; outsideFilters: Totals; records: OutstandingRecord[] }
export interface MonitoringHistory { driver: MonitoringDriver; timeline: TimelineEntry[]; outstanding: Outstanding }

export const paymentDescription = (p: Pick<MonitoringPayment, "category">) => (p.category === "DAILY" ? `${CATEGORY_SHORT.DAILY} payment` : `${CATEGORY_SHORT.FINAL} settlement`);
