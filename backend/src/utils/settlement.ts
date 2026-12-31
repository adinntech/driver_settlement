import { EXPENSE_OPTIONS } from "../config/rsaOptions.js";
import { MAX_AMOUNT_PAISE, calculatePayable, parseAmountPaise, rupees, validatePaymentInput, type PaymentInput } from "./rsaPayment.js";
import { kmUsage, type KmAllowance } from "./kmAllowance.js";
import { dataEntry } from "../config/dataEntry.js";

/**
 * Validation and calculations of the two settlement categories. All money is handled in integer paise and every quantity in
 * hundredths, so totals never drift. The server always recalculates; values sent by the browser for computed fields are ignored.
 */
type Obj = Record<string, unknown>;
const YMD = /^\d{4}-\d{2}-\d{2}$/;
/** Printable text: no angle brackets and no control characters. */
const SAFE_TEXT = { test: (t: string) => t.length > 0 && ![...t].some((ch) => ch === "<" || ch === ">" || ch < " " || ch === "\u007f") };
const blank = (v: unknown) => v === undefined || v === null || (typeof v === "string" && v.trim() === "");
const isDate = (v: unknown): v is string => typeof v === "string" && YMD.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Inclusive day count between two YYYY-MM-DD dates. */
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

// ------------------------------------------------------------------------------------------------------------- daily payment

export interface DailyInput extends PaymentInput { fromDate: string; toDate: string }

/** Daily Vehicle Payment: the same fields and Total Payable rule as the existing RSA payment entry, plus the payment period. */
export interface DailyDateBounds {
  campaignFrom?: string | null;
  campaignTo?: string | null;
  /** The period saved on the payment being corrected: an unchanged period is accepted even if it predates this rule. */
  previous?: { fromDate?: string; toDate?: string };
}

export function validateDailyInput(input: unknown, bounds: DailyDateBounds = {}): { errors: string[]; data: DailyInput | null } {
  const b = (input && typeof input === "object" && !Array.isArray(input) ? input : {}) as Obj;
  const errors: string[] = [];
  if (!isDate(b.fromDate)) errors.push("From Date must be a valid date");
  if (!isDate(b.toDate)) errors.push("To Date must be a valid date");
  if (isDate(b.fromDate) && isDate(b.toDate) && b.toDate < b.fromDate) errors.push("To Date cannot be before From Date");
  const unchanged = dataEntry.enabled || (b.fromDate === bounds.previous?.fromDate && b.toDate === bounds.previous?.toDate);
  const { campaignFrom: cf, campaignTo: ct } = bounds;
  if (!unchanged && isDate(b.fromDate) && isDate(cf) && b.fromDate < cf) errors.push("From Date cannot be before the campaign start date");
  if (!unchanged && isDate(b.toDate) && isDate(ct) && b.toDate > ct) errors.push("To Date cannot be after the campaign end date");
  if (isDate(b.fromDate) && isDate(b.toDate) && b.toDate >= b.fromDate && daysBetween(b.fromDate, b.toDate) > 62) errors.push("A daily payment can cover at most 62 days");
  const v = validatePaymentInput(b);
  errors.push(...v.errors);
  if (dataEntry.enabled && v.data?.diesel.some((x) => !x.date)) errors.push("Every diesel entry needs its date");
  if (errors.length || !v.data) return { errors, data: null };
  return { errors, data: { ...v.data, fromDate: b.fromDate as string, toDate: b.toDate as string } };
}

export function dailyData(d: DailyInput) {
  const t = calculatePayable(d);
  return {
    paymentFor: d.paymentFor, fromDate: d.fromDate, toDate: d.toDate, cashInHand: d.cashInHand,
    dieselEntries: d.diesel.map((x) => ({ amount: rupees(x.amountPaise), mode: x.mode, reference: x.reference, ...(x.date ? { date: x.date } : {}) })),
    foodAmount: rupees(d.foodPaise), salaryAdvance: rupees(d.salaryAdvancePaise),
    expenses: d.expenses.map((e) => ({ optionKey: e.optionKey, optionLabel: e.optionLabel, description: e.description, amount: rupees(e.amountPaise), deduct: e.deduct, isDefault: e.isDefault })),
    dieselTotal: rupees(t.dieselP), expenseTotal: rupees(t.expenseAddP), deductTotal: rupees(t.expenseDeductP),
    total: rupees(t.dieselP + d.foodPaise + d.salaryAdvancePaise + t.expenseAddP), totalPayable: rupees(t.totalP),
  };
}

export interface DailyReasonLine { type: "Payment" | "Deduction"; reason: string; description: string | null; date: string | null; amount: number }

/**
 * Every item of a SAVED daily payment, each with its own reason (Diesel, Food, Salary Advance or the expense option the user
 * picked) and description. Read from the stored data only; missing parts add no lines. Not the payment category.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- stored payment data (Mixed)
export function dailyReasonLines(d: any): DailyReasonLine[] {
  const lines: DailyReasonLine[] = [];
  if (!d) return lines;
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const remark = text(d.remark); // Bulk Payment: the reason typed for the whole payment
  for (const x of d.dieselEntries ?? []) lines.push({ type: "Payment", reason: "Diesel", description: text([x.mode, x.reference, remark].filter(Boolean).join(" · ")), date: text(x.date), amount: x.amount ?? 0 });
  if (d.foodAmount) lines.push({ type: "Payment", reason: "Food", description: remark, date: null, amount: d.foodAmount });
  if (d.salaryAdvance) lines.push({ type: "Payment", reason: "Salary Advance", description: null, date: null, amount: d.salaryAdvance });
  for (const e of d.expenses ?? []) lines.push({ type: e.deduct ? "Deduction" : "Payment", reason: e.optionLabel ?? e.optionKey ?? "Other", description: text(e.description) ?? remark, date: null, amount: e.amount ?? 0 });
  return lines;
}

// ------------------------------------------------------------------------------------------------------------- final settlement

export const FINAL_EXPENSE_CATEGORIES = EXPENSE_OPTIONS.filter((o) => ["FUEL", "FLEET_BALANCE", "TOLL", "FOOD_ALLOWANCE", "TRAVEL", "PERMIT", "SERVICE", "OTHERS"].includes(o.key));
export const DEDUCTION_KEYS = ["mileageShort", "vehicleDamage", "previousSalary", "other"] as const;
export type DeductionKey = (typeof DEDUCTION_KEYS)[number];
export const DEDUCTION_LABELS: Record<DeductionKey, string> = {
  mileageShort: "Mileage Shortage Deduction", vehicleDamage: "Vehicle Damage Deduction", previousSalary: "Previous Salary Deduction", other: "Other Deduction",
};
/**
 * Lines of a SAVED settlement, for the salary statement: older ones also stored the driver-change amount as its own line, and keep
 * showing it. New ones carry it inside Previous Salary Deduction.
 */
export const savedDeductionLines = (d: Record<string, number | undefined>): [string, number][] =>
  (["mileageShort", "driverChangeTravel", "vehicleDamage", "previousSalary", "other"] as const)
    .filter((k) => k !== "driverChangeTravel" || d[k] !== undefined)
    .map((k) => [k === "driverChangeTravel" ? "Driver Change Travel Amount Deduction" : DEDUCTION_LABELS[k], Number(d[k]) || 0]);

/** Number fields of the final form: [key, label]. Values are non-negative with up to 2 decimals (kept in hundredths). */
const NUMBER_FIELDS = [
  ["estimatedKmPerDay", "Estimated KM Per Day"], ["fixedMileage", "Fixed Mileage"], ["openingKm", "Opening KM"], ["closingKm", "Closing KM"],
  ["dieselCost", "Fuel Cost (per litre)"], ["ioclLitres", "IOCL card usage (litres)"], ["ioclKms", "IOCL card usage (KMs)"],
  ["estimatedBudget", "Estimated Budget"], ["estimatedKm", "Estimated KM"], ["estimatedFuel", "Estimated Fuel"],
  ["perDaySalary", "Per Day Salary"], ["perDayFood", "Per Day Food"], ["travelPay", "Travel Pay"], ["travelKm", "Travel KM"], ["travelRate", "Travel rate per KM"],
  ["onRoadDays", "On Road Days"], ["onRoadSundays", "On Road Halt"], 
  ["suspenseAmount", "Suspense Amount"],
] as const;
type NumKey = (typeof NUMBER_FIELDS)[number][0];

/**
 * The campaign period of one final settlement: the project's own dates unless they were changed on the form. A changed period
 * affects this settlement only (never the project), and its day count replaces the project's.
 */
export function finalPeriod(input: unknown, campaign: { fromDate: string; toDate: string; totalDays: number | null }) {
  const b = (input && typeof input === "object" ? input : {}) as Obj;
  const pick = (v: unknown, fallback: string) => (blank(v) ? fallback : v);
  const fromDate = pick(b.campaignFrom, campaign.fromDate);
  const toDate = pick(b.campaignTo, campaign.toDate);
  const changed = fromDate !== campaign.fromDate || toDate !== campaign.toDate;
  const same = { fromDate: campaign.fromDate, toDate: campaign.toDate, totalDays: campaign.totalDays, days: daysBetween(campaign.fromDate, campaign.toDate) };
  if (!changed) return { errors: [] as string[], period: same };
  const errors: string[] = [];
  if (!isDate(fromDate)) errors.push("Campaign Start Date must be a valid date");
  if (!isDate(toDate)) errors.push("Campaign End Date must be a valid date");
  if (errors.length) return { errors, period: same };
  const days = daysBetween(fromDate as string, toDate as string);
  if (days < 1) errors.push("Campaign End Date cannot be before the Start Date");
  else if (days > 366) errors.push("The campaign period cannot be longer than 366 days");
  return { errors, period: { fromDate: fromDate as string, toDate: toDate as string, totalDays: days as number | null, days } };
}

export interface FinalExpenseIn { category: string; label: string; description: string | null; quantity: number; cost: number; approved: number } // hundredths / paise
export interface TravelIn { km: number; pay: number; details: string | null } // hundredths / paise
export interface FinalInput {
  jsNumber: string | null; location: string | null; reportingDate: string | null; travelDetails?: string | null; travels: TravelIn[];
  n: Record<NumKey, number>; // hundredths (quantities) or paise (money): both are value x 100
  expenses: FinalExpenseIn[];
  deductions: Record<DeductionKey, number>; // paise
  otherDeductionRemark: string | null;
  excessKm?: number | null; // hundredths; typed on the form (null = calculated from the allowance)
  idempotencyKey: string;
}

export const TRAVEL_RATE_PAISE = 100; // Rs 1 per KM
export const MIN_TRAVEL_KM_PAISE = 20000; // 200 KM
export const TRAVEL_FOOD_PAISE = 10000; // fixed Rs 100 food allowance
export const MAX_TRAVEL_ENTRIES = 20;
const KEY = /^[A-Za-z0-9_-]{8,64}$/;

export function validateFinalInput(input: unknown, ctx: { totalDays: number | null; fromDate?: string; toDate?: string; allowSuspenseExcess?: boolean }): { errors: string[]; data: FinalInput | null } {
  const b = (input && typeof input === "object" && !Array.isArray(input) ? input : {}) as Obj;
  const errors: string[] = [];
  const num = (raw: unknown, label: string) => {
    const r = parseAmountPaise(raw);
    if (r.error) errors.push(`${label} ${r.error}`);
    return r.paise ?? 0;
  };
  const text = (v: unknown, label: string, max: number, required = false): string | null => {
    if (blank(v)) {
      if (required) errors.push(`${label} is required`);
      return null;
    }
    if (typeof v !== "string") return (errors.push(`${label} is invalid`), null);
    const t = v.trim().replace(/\s+/g, " ");
    if (t.length > max) errors.push(`${label} is too long (max ${max})`);
    else if (!SAFE_TEXT.test(t)) errors.push(`${label} contains invalid characters`);
    return t;
  };
  const n = {} as Record<NumKey, number>;
  for (const [k, label] of NUMBER_FIELDS) n[k] = num(b[k], label);
  for (const k of ["onRoadDays", "onRoadSundays"] as const) if (n[k] % 100 !== 0) errors.push(`${NUMBER_FIELDS.find((f) => f[0] === k)![1]} must be a whole number`);
  // Travel Pay = KM x Rs 1 + Rs 100 food allowance per entry (client rate / amount ignored); several entries are summed.
  // A request without `travels` is the legacy single entry (travelKm / travelDetails); without KM the saved amount stands.
  n.travelRate = 0;
  const travels: TravelIn[] = [];
  const tIn: unknown[] = Array.isArray(b.travels) ? b.travels : blank(b.travelKm) ? [] : [{ km: b.travelKm, details: b.travelDetails }];
  if (b.travels !== undefined && b.travels !== null && !Array.isArray(b.travels)) errors.push("Travel entries must be a list");
  if (tIn.length > MAX_TRAVEL_ENTRIES) errors.push(`Too many travel entries (max ${MAX_TRAVEL_ENTRIES})`);
  tIn.slice(0, MAX_TRAVEL_ENTRIES).forEach((raw, i) => {
    const t = (raw && typeof raw === "object" ? raw : {}) as Obj;
    const multi = Array.isArray(b.travels); // the legacy single entry keeps its field labels
    const km = num(t.km, multi ? `Travel ${i + 1} KM` : "Travel KM");
    if (km < MIN_TRAVEL_KM_PAISE) errors.push(multi ? `Travel ${i + 1}: minimum travel distance is 200 KM.` : "Minimum travel distance is 200 KM.");
    travels.push({ km, pay: Math.round((km * TRAVEL_RATE_PAISE) / 100) + TRAVEL_FOOD_PAISE, details: text(t.details, multi ? `Travel ${i + 1} details` : "Travel details", 300) });
  });
  if (travels.length) {
    n.travelKm = travels.reduce((s, t) => s + t.km, 0);
    n.travelPay = travels.reduce((s, t) => s + t.pay, 0);
    n.travelRate = TRAVEL_RATE_PAISE;
    if (n.travelPay > MAX_AMOUNT_PAISE) errors.push("Travel Pay is too large");
  }
  if (!n.fixedMileage) errors.push("Fixed Mileage must be greater than zero");
  const excessKm = blank(b.excessKm) ? null : num(b.excessKm, "Excess KM");
  if (n.closingKm < n.openingKm) errors.push("Closing KM cannot be less than Opening KM");
  if (!n.onRoadDays && !n.onRoadSundays) errors.push("Enter the On Road Days or On Road Halt");
  const days = (n.onRoadDays + n.onRoadSundays) / 100;
  if (ctx.totalDays && days > ctx.totalDays) errors.push(`On road days and Sundays (${days}) cannot exceed the campaign's ${ctx.totalDays} days`);

  const reportingDate = blank(b.reportingDate) ? null : isDate(b.reportingDate) ? (b.reportingDate as string) : (errors.push("Reporting Date must be a valid date"), null);
  if (!dataEntry.enabled && reportingDate && ctx.fromDate && ctx.toDate && isDate(ctx.fromDate) && isDate(ctx.toDate) && (reportingDate < ctx.fromDate || reportingDate > ctx.toDate))
    errors.push("Reporting Date must be within the campaign start and end dates");

  const expenses: FinalExpenseIn[] = [];
  if (b.expenses !== undefined && b.expenses !== null) {
    if (!Array.isArray(b.expenses)) errors.push("Expenses must be a list");
    else {
      if (b.expenses.length > 50) errors.push("Too many expense rows (max 50)");
      b.expenses.slice(0, 50).forEach((raw, i) => {
        const e = (raw && typeof raw === "object" ? raw : {}) as Obj;
        const cat = FINAL_EXPENSE_CATEGORIES.find((c) => c.key === e.category);
        if (!cat) errors.push(`Expense ${i + 1}: choose one of the listed categories`);
        const description = text(e.description, `Expense ${i + 1} description`, 200, cat?.key === "OTHERS");
        const quantity = num(e.quantity, `Expense ${i + 1} quantity`);
        const cost = num(e.cost, `Expense ${i + 1} cost`);
        if (!quantity) errors.push(`Expense ${i + 1} quantity must be greater than zero`);
        if (!cost) errors.push(`Expense ${i + 1} cost must be greater than zero`);
        const claimed = Math.round((quantity * cost) / 100);
        const approved = blank(e.approved) ? claimed : num(e.approved, `Expense ${i + 1} approved amount`);
        if (approved > claimed) errors.push(`Expense ${i + 1} approved amount cannot be more than the claimed amount`);
        const sig = `${cat?.key}|${(description ?? "").toLowerCase()}`;
        if (cat && expenses.some((x) => `${x.category}|${(x.description ?? "").toLowerCase()}` === sig)) errors.push(`Expense ${i + 1} duplicates an earlier ${cat.label} entry with the same description`);
        else if (cat) expenses.push({ category: cat.key, label: cat.label, description, quantity, cost, approved });
      });
    }
  }
  const dIn = (b.deductions && typeof b.deductions === "object" ? b.deductions : {}) as Obj;
  const deductions = {} as Record<DeductionKey, number>;
  for (const k of DEDUCTION_KEYS) deductions[k] = num(dIn[k], DEDUCTION_LABELS[k]);
  const otherDeductionRemark = text(dIn.otherRemark, "Other deduction remark", 200, deductions.other > 0);
  if (typeof b.idempotencyKey !== "string" || !KEY.test(b.idempotencyKey)) errors.push("A valid submission key is required");

  const data: FinalInput = {
    jsNumber: text(b.jsNumber, "JS No", 60), location: text(b.location, "Location", 120), reportingDate, travelDetails: travels.length ? travels.map((t) => t.details).filter(Boolean).join(" | ").slice(0, 2000) || null : text(b.travelDetails, "Travel details", 300), travels, n, expenses, deductions, otherDeductionRemark, excessKm,
    idempotencyKey: b.idempotencyKey as string,
  };
  // a historical source may exceed the gross by its own suspense; whether this one may is decided where it is saved
  return errors.length ? { errors, data: null } : { errors, data };
}

/**
 * Final settlement calculation (one place, so the business rule can be changed centrally):
 *   Result KM            = Closing KM - Opening KM
 *   Expected litres      = Result KM / Fixed Mileage
 *   Variation in litres  = IOCL litres used - expected litres   (positive = more fuel used than the mileage allows)
 *   Mileage short (hint) = max(variation, 0) x Fuel Cost per litre   (shown as a suggestion; the deduction is entered by RBP)
 *   Earnings             = (On road days + On road Sundays) x Total Per Day Salary (per day salary + per day food)
 *                          + travel pay
 *   Claimed (per row)    = quantity x cost;   rejected = claimed - approved
 *   Gross                = earnings + approved expenses
 *   Total Deduction      = the entered deductions + Suspense Amount (counted here once, nowhere else)
 *   Net Amount           = Gross - Total Deduction
 */
export function calculateFinal(d: FinalInput) {
  const n = d.n;
  const resultKm = (n.closingKm - n.openingKm) / 100;
  const expectedLitres = n.fixedMileage ? r2(resultKm / (n.fixedMileage / 100)) : 0;
  const variationLitres = r2(n.ioclLitres / 100 - expectedLitres);
  const mileageShortSuggestedP = Math.max(0, Math.round(variationLitres * n.dieselCost));
  const mul = (qtyH: number, paise: number) => Math.round((qtyH * paise) / 100);
  const perDayTotal = n.perDaySalary + n.perDayFood; // Total Per Day Salary: food is paid in these two lines only
  const earnings = [
    { key: "salary", label: "On Road Days Salary", quantity: n.onRoadDays / 100, rate: perDayTotal / 100, amountP: mul(n.onRoadDays, perDayTotal) },
    { key: "sundaySalary", label: "On Road Halt Salary", quantity: n.onRoadSundays / 100, rate: perDayTotal / 100, amountP: mul(n.onRoadSundays, perDayTotal) },
    { key: "travel", label: "Travel Pay", quantity: 1, rate: n.travelPay / 100, amountP: n.travelPay },
  ];
  const earningsP = earnings.reduce((s, e) => s + e.amountP, 0);
  const expenses = d.expenses.map((e) => {
    const claimedP = mul(e.quantity, e.cost);
    return { ...e, claimedP, rejectedP: claimedP - e.approved };
  });
  const claimedP = expenses.reduce((s, e) => s + e.claimedP, 0);
  const approvedP = expenses.reduce((s, e) => s + e.approved, 0);
  const grossP = earningsP + approvedP;
  const totalDeductionP = DEDUCTION_KEYS.reduce((s, k) => s + d.deductions[k], 0) + n.suspenseAmount;
  const netP = grossP - totalDeductionP;
  return { resultKm, expectedLitres, variationLitres, mileageShortSuggestedP, earnings, earningsP, expenses, claimedP, approvedP, rejectedP: claimedP - approvedP, grossP, totalDeductionP, netP };
}

/**
 * The stored shape of a final settlement (rupees, quantities as plain numbers).
 * `km` compares the actual KM (Result KM) with the campaign's Total Allowed KM, including the one-time Extra KM pool. It is a
 * KM report only: no amount is derived from it, so Gross / Net stay exactly as calculated above (no second diesel payment).
 * An Excess KM typed on the form replaces the calculated one (also where no allowance is known); it is a record only, too.
 */
export function finalData(d: FinalInput, campaign: { fromDate: string; toDate: string; totalDays: number | null; km?: KmAllowance | null }) {
  const c = calculateFinal(d);
  const h = (k: NumKey) => d.n[k] / 100;
  return {
    jsNumber: d.jsNumber, location: d.location, reportingDate: d.reportingDate, travelDetails: d.travelDetails ?? null, travels: d.travels.map((t) => ({ km: t.km / 100, price: rupees(t.pay), details: t.details })), campaignFrom: campaign.fromDate, campaignTo: campaign.toDate, totalDays: campaign.totalDays,
    estimatedKmPerDay: h("estimatedKmPerDay"),
    km: typeof d.excessKm === "number" ? { ...kmUsage(campaign.km ?? null, c.resultKm), excessKm: d.excessKm / 100, excessKmTyped: true } : campaign.km ? kmUsage(campaign.km, c.resultKm) : null,
    fuel: { fixedMileage: h("fixedMileage"), openingKm: h("openingKm"), closingKm: h("closingKm"), resultKm: c.resultKm, dieselCost: h("dieselCost"), ioclLitres: h("ioclLitres"), ioclKms: h("ioclKms"), expectedLitres: c.expectedLitres, variationLitres: c.variationLitres, mileageShortSuggested: rupees(c.mileageShortSuggestedP) },
    estimate: { estimatedBudget: h("estimatedBudget"), estimatedKm: h("estimatedKm"), estimatedFuel: h("estimatedFuel") },
    rates: { perDaySalary: h("perDaySalary"), perDayFood: h("perDayFood"), travelPay: h("travelPay"), travelKm: h("travelKm"), travelRate: h("travelRate") },
    days: { onRoadDays: h("onRoadDays"), onRoadSundays: h("onRoadSundays") },
    earnings: c.earnings.map((e) => ({ key: e.key, label: e.label, quantity: e.quantity, rate: e.rate, amount: rupees(e.amountP) })),
    expenses: c.expenses.map((e) => ({ category: e.category, label: e.label, description: e.description, quantity: e.quantity / 100, cost: rupees(e.cost), claimed: rupees(e.claimedP), approved: rupees(e.approved), rejected: rupees(e.rejectedP) })),
    deductions: Object.fromEntries(DEDUCTION_KEYS.map((k) => [k, rupees(d.deductions[k])])) as Record<DeductionKey, number>,
    otherDeductionRemark: d.otherDeductionRemark,
    earningsTotal: rupees(c.earningsP), claimedTotal: rupees(c.claimedP), approvedTotal: rupees(c.approvedP), rejectedTotal: rupees(c.rejectedP),
    gross: rupees(c.grossP), totalDeduction: rupees(c.totalDeductionP), suspenseAmount: h("suspenseAmount"), netAmount: rupees(c.netP),
    totalDeductionIncludesSuspense: true, // settlements saved before this stored Total Deduction without it; they are left as saved
  };
}
export type FinalData = ReturnType<typeof finalData>;

/**
 * Review highlight of Final Settlement rows: EVERY earning and expense row except Food and Fuel (Diesel / Petrol, and the IOCL
 * card lines). Decided by the row's category / key, or its name for categories added later, so new ones are highlighted by default.
 * Same rule on screen, in Excel and in the salary statement PDF.
 */
export const isHighlightedExpense = (e: { category?: string; key?: string; label?: string; description?: string | null }) =>
  !/^(FOOD|FOOD_ALLOWANCE|FUEL|DIESEL|PETROL)$/i.test(e.category ?? e.key ?? "") && !/\b(food|fuel|diesel|petrol)\b/i.test(e.label ?? "") && !/iocl/i.test(e.description ?? "");
