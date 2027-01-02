import type { KmAllowance } from "@/utils/kmAllowance";

export type RoleKey = "RSOP" | "RBP" | "RSOM" | "RSA" | "RSO";
export type ProjectType = "ROADSHOW" | "SIGNAGE";

export interface RoleInfo {
  label: string;
  defaultUsername: string;
  description: string;
}
export type RolesMap = Record<RoleKey, RoleInfo>;

export interface AuthUser {
  username: string;
  role: RoleKey;
  /** Chosen at sign-in and fixed for the session: only this vertical's projects are served. */
  workspace: ProjectType;
}

export interface Vehicle {
  _id: string;
  project: string;
  vehicleIndex: number;
  trackupNumber: string;
  pifNumber: string;
  budgetStatus: "PENDING" | "CREATED";
  vehicleType?: string | null; // requested type (tracking vehicles)
  extendedTo?: string | null; // this vehicle's end date after an approved extension / delay
  approvalStatus?: "DRAFT" | "PENDING" | "APPROVED" | "REJECTED" | null;
  createdAt: string;
}

export type Details = Record<string, string | number | string[] | { code: string; name: string; quantity: number }[] | undefined>;

export interface Project {
  _id: string;
  projectType: ProjectType;
  clientName: string;
  /** 8-digit Project Code (absent on requests created before it existed). */
  projectCode?: string;
  vehicleCount: number;
  details: Details;
  createdByName: string;
  createdAt: string;
  vehicles: Vehicle[];
}

export interface Stats {
  total: number;
  roadshow: number;
  signage: number;
  pendingBudget: number;
  budgetCreated: number;
  recent: { _id: string; trackupNumber: string; createdAt: string }[];
}

/** Saved budget payload. v2 (schemaVersion 2) is the redesigned form; older records have the legacy shape. */
export type BudgetData = Record<string, unknown>;

/** A Campaign Extend or Vehicle Delay request of one project vehicle. */
export interface CampaignExtension {
  _id: string; type: "CAMPAIGN_EXTENDED" | "VEHICLE_DELAY"; status: string; trackingVehicle: string; projectType: string; trackupNumber: string | null; pifNumber: string | null; clientName: string | null;
  vehicleNo: string | null; driverName: string | null; fromDate: string; toDate: string; billing: "BILLABLE" | "FOC" | null; bd: { name: string; employeeCode: string | null; email: string | null } | null;
  proof: { name: string; url: string } | null; reason: string | null; attachments: { name: string; url: string }[]; delayDecision: "PENDING" | "APPROVED" | "REJECTED" | null; delayRemarks: string | null;
  requestedBy: string; createdAt: string;
}

export interface Budget {
  extension?: { request: string; type: "CAMPAIGN_EXTENDED" | "VEHICLE_DELAY"; fromDate: string; toDate: string; billing: string | null } | null;
  submittedOn?: string | null;
  reviewedOn?: string | null;
  _id: string;
  budgetNumber: string;
  data: BudgetData;
  total: number;
  currentVersion: number;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
  approvalStatus?: "DRAFT" | "PENDING" | "APPROVED" | "REJECTED";
  submittedVersion?: number;
  submittedBy?: string;
  submittedAt?: string;
  resubmissionComment?: string;
  approvedVersion?: number;
  rejectedVersion?: number;
  rejectionViewedVersion?: number | null;
  selfRevisedVersion?: number | null;
  reviewedBy?: string;
  reviewedAt?: string;
  rejection?: Rejection;
}

export interface Rejection {
  version: number;
  reason: string | null;
  fields: { field: string; comment: string }[];
  rejectedBy: string;
  rejectedAt: string;
}

export interface BudgetEvent {
  _id: string;
  version: number;
  action: "CREATED" | "UPDATED" | "SUBMITTED" | "RESUBMITTED" | "APPROVED" | "REJECTED";
  username: string;
  role: string;
  details: Record<string, unknown> | null;
  createdAt: string;
}

export interface AppNotification {
  _id: string;
  type: string;
  title: string;
  message: string;
  link: string;
  read: boolean;
  createdAt: string;
}

export interface Stamp {
  at: string;
  by: string;
  version: number;
  superseded?: boolean;
}

export interface Activity {
  createdAt: string | null;
  createdBy: string;
  lastEdited: Stamp | null;
  lastSubmitted: Stamp | null;
  lastResubmitted: Stamp | null;
  lastApproved: Stamp | null;
  lastRejected: Stamp | null;
  currentStatus: string;
}

export interface BudgetContext {
  projectType: ProjectType;
  client: string;
  jobSheetNumber: string | null;
  paSystem: string | null;
  sundayHalt: boolean;
  location: string;
  /** This vehicle's own reporting location: the budget's To field (absent / null on older vehicles that carry none). */
  toLocation?: string | null;
  campaignFrom: string;
  campaignTo: string;
  reportingDate: string | null;
  numberOfDays: number | string;
  /** RoadShow KM allotment incl. the one-time Extra KM pool (null for signage; absent from older servers). */
  km?: KmAllowance | null;
  trackupNumber: string;
  pifNumber: string;
  vehicleIndex: number;
  vehicleType?: string | null;
}

export interface BudgetVersion {
  _id: string;
  version: number;
  data: BudgetData;
  total: number;
  changes: { field: string; from: unknown; to: unknown }[];
  updatedBy: string;
  createdAt: string;
}

export interface Attachment {
  storage: "local" | "space";
  key: string;
  name: string;
  size: number;
  mimeType: string;
  url?: string;
}

export interface VehicleDoc {
  nextRenewalDate: string;
  attachment: Attachment | null;
}

export interface VehicleAvailability {
  status?: "AVAILABLE" | "IN_USE" | "ISSUE" | null;
  availableFromDate?: string | null;
  availableFromTime?: string | null;
  project?: {
    trackingProject?: string | null; projectType?: string | null; projectName?: string | null; clientName?: string | null;
    projectCode?: string | null; trackupNumber?: string | null; pifNumber?: string | null; startDate?: string | null; endDate?: string | null;
    location?: string | null; remarks?: string | null;
  } | null;
  expectedReleaseDate?: string | null;
  expectedReleaseTime?: string | null;
  nextAvailableDate?: string | null;
  nextAvailableTime?: string | null;
  issue?: {
    category?: string | null; description?: string | null; reportedDate?: string | null; reportedTime?: string | null;
    expectedRepairDate?: string | null; expectedRepairTime?: string | null; garage?: string | null; repairRemarks?: string | null;
    issueStatus?: string | null;
  } | null;
  nextAvailableAt?: string | null;
  issueResolvedAt?: string | null;
}

export interface Vehicle {
  _id: string;
  vehicleNo?: string | null;
  make?: string | null;
  model?: string | null;
  type?: string | null;
  yearOfManufacture?: number | null;
  purchaseDate?: string | null;
  currentRunning?: number | null;
  totalRunning?: number | null;
  stepneyStatus?: string | null;
  batteryStatus?: string | null;
  oilTopUpOn?: string | null;
  greasePackingOn?: string | null;
  generalCheckUpOn?: string | null;
  fc: VehicleDoc[];
  insurance: VehicleDoc[];
  rtoPermission: VehicleDoc[];
  policePermission: VehicleDoc[];
  permit: VehicleDoc[];
  condition?: string | null;
  specification?: string | null;
  status: "DRAFT" | "ACTIVE" | "INACTIVE";
  insuranceExpiry?: string | null;
  fcExpiry?: string | null;
  insuranceStatus: "VALID" | "EXPIRING_SOON" | "EXPIRED" | "NONE";
  fcStatus: "VALID" | "EXPIRING_SOON" | "EXPIRED" | "NONE";
  availability?: VehicleAvailability | null;
  allocatable?: boolean;
  allocationNote?: string;
  releaseOverdue?: boolean;
  allocationReview?: string;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface VehicleHistoryRow {
  _id: string;
  action: string;
  changes: { field: string; from: unknown; to: unknown }[];
  username: string;
  createdAt: string;
  previousStatus?: string | null;
  newStatus?: string | null;
  reason?: string | null;
  project?: { projectName?: string | null; clientName?: string | null; trackupNumber?: string | null; pifNumber?: string | null } | null;
  issueReason?: string | null;
}

// ---- vehicle allotment
export interface AvailableVehicle { _id: string; vehicleNo: string; make: string | null; model: string | null; type: string | null }

/** A driver that can be assigned right now (Available Now only): what a suggestion shows. */
export interface AvailableDriver { _id: string; driverNumber: string; oldDriverCode?: string | null; driverName: string; driverType: "COMPANY_DRIVER" | "ACTING_DRIVER"; mobileNumber: string }
/** The driver currently on an allotment (null = Driver Not Assigned). */
export interface AllotmentDriverRef { driverId: string; driverNumber: string | null; oldDriverCode?: string | null; driverName: string | null; driverType: string | null; mobileNumber: string | null; assignedAt: string | null }
export interface AllotmentRef {
  _id: string; vehicleId: string; vehicleNo: string; allottedAt: string; expectedReleaseAt: string | null; nextAvailableAt: string | null; remarks: string | null;
  driver?: AllotmentDriverRef | null; // absent on older API responses
  historical?: boolean; // data entry record: holds no vehicle or driver, can only be released
}
export interface AllotmentProject {
  trackingProject: string; trackingVehicle: string; budget: string | null; budgetVersion: number | null; budgetNumber?: string;
  projectType: string; projectName: string; clientName: string; projectCode?: string | null; trackupNumber: string; pifNumber: string; billNumber: string | null;
  startDate: string | null; endDate: string | null; location: string | null;
  totalAllowedKm?: number | null; extraKmAllotted?: number | null; // RoadShow KM allotment (read-only)
  vehicleType?: string | null;
  vehicleCount: number | null; budgetAmount: number | null; approvedAt: string | null; budgetStatus: string; allotment: AllotmentRef | null;
}
export interface Allotment {
  _id: string; vehicle: string; vehicleNo: string; vehicleMake?: string; vehicleModel?: string;
  projectCode?: string | null; trackupNumber: string; pifNumber: string; billNumber?: string | null; clientName: string; projectType: string; projectName: string;
  projectStart?: string | null; projectEnd?: string | null;
  requestedVehicleType?: string | null;
  allottedAt: string; expectedReleaseAt?: string | null; nextAvailableAt: string | null; remarks?: string | null;
  status: "ACTIVE" | "RELEASED" | "CHANGED" | "HISTORICAL"; releasedAt?: string; releaseReason?: string; source?: string;
  previousAllotment?: string; changedFromVehicleNo?: string; changeReason?: string; changeRemarks?: string; changeAttachments: Attachment[]; changedAt?: string;
  driver?: string; driverNumber?: string; oldDriverCode?: string | null; driverName?: string; driverType?: string; driverMobile?: string; driverAssignedAt?: string; driverAssignedBy?: string; driverReleasedAt?: string;
  createdBy: string; updatedBy: string; createdAt: string; updatedAt: string;
}
export interface AllotmentEventRow { _id: string; action: string; username: string; details: Record<string, unknown> | null; createdAt: string }
export interface AllotmentDetailData {
  allotment: Allotment;
  original: { vehicleNo: string; vehicleMake?: string; vehicleModel?: string } | null;
  current: { vehicleNo: string; vehicleMake?: string; vehicleModel?: string; status: string } | null;
  chain: Allotment[];
  vehicle: { vehicleNo?: string; make?: string; model?: string; type?: string; availabilityStatus?: string | null } | null;
  locked?: boolean; // RSA approved and not delivered yet: vehicle and driver cannot be changed
  /** The allotment's driver (live status included); null / absent = Driver Not Assigned. */
  driver?: {
    driverId: string; active: boolean; driverNumber: string | null; oldDriverCode?: string | null; driverName: string | null; driverType: string | null; mobileNumber: string | null;
    assignedAt: string | null; assignedBy: string | null; releasedAt: string | null; status: string | null;
  } | null;
  events: AllotmentEventRow[];
}

// ---- driver management
export interface Driver {
  _id: string; driverNumber?: string | null; driverName: string; oldDriverCode?: string | null; driverType?: "COMPANY_DRIVER" | "ACTING_DRIVER" | null; // blank on imported drivers
  codeImport?: boolean;
  address?: string | null; mobileNumber?: string | null; accountName?: string | null; accountNumber?: string | null; ifscCode?: string | null;
  bankName?: string | null; licenceNumber?: string | null; licenceType?: string | null; licenceExpiryDate?: string | null;
  attachment: Attachment | null; salary: number; status: "ACTIVE" | "INACTIVE";
  availability?: DriverAvailability | null; // absent on drivers created before availability existed
  createdBy: string; updatedBy: string; createdAt: string; updatedAt: string;
}
export type DriverAvStatus = "AVAILABLE" | "IN_USE" | "NOT_AVAILABLE";
export interface DriverAvailability {
  status: DriverAvStatus | null; availableFromDate?: string | null; availableFromTime?: string | null;
  project?: {
    trackingProject?: string | null; trackingVehicle?: string | null; budget?: string | null; budgetVersion?: number | null; projectType?: string | null;
    projectName?: string | null; clientName?: string | null; trackupNumber?: string | null; pifNumber?: string | null;
    startDate?: string | null; endDate?: string | null; remarks?: string | null;
  } | null;
  notAvailable?: { reason?: string | null; category?: string | null; fromDate?: string | null; expectedAvailableDate?: string | null; remarks?: string | null } | null;
  lastStatusUpdatedBy?: string | null; lastStatusUpdatedAt?: string | null; autoReleasedAt?: string | null;
}
export interface DriverHistoryRow {
  _id: string; action: string; changes: { field: string; from: unknown; to: unknown }[]; username: string; createdAt: string;
  previousStatus?: string | null; newStatus?: string | null; project?: Record<string, unknown> | null; reason?: string | null;
}

// ---- driver advance (RBP, View Driver Details)
export interface DriverAdvanceRow {
  workspace?: string | null; // where it was entered; null on older advances
  advanceOn?: string | null;
  _id: string; driver: string; driverNumber: string; oldDriverCode?: string | null; driverName: string; workingDays: number; perDaySalary: number; eligibleAdvanceAmount: number;
  calculatedHalfAmount: number; finalAdvanceAmount: number; roundingUnit: number; roundingMethod: string; submittedBy: string; submittedAt: string; createdAt: string;
}
