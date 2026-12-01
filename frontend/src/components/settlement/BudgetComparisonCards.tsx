import { formatInr } from "@/utils/format";
import type { BudgetComparison } from "@/utils/settlement";

const money = (n: number | null) => (n === null ? "Not available" : formatInr(n));
const LABEL = { WITHIN: "Within Budget", EXCEEDED: "Budget Exceeded", UNAVAILABLE: "Comparison not available" };

/** Final settlement against the vehicle's budget. All figures but the Net Amount come from the server. */
export default function BudgetComparisonCards({ c, netAmount }: { c: BudgetComparison; netAmount: number }) {
  const tone = `bc-${c.status.toLowerCase()}`;
  const card = (label: string, value: string, extra = "") => (
    <div className={`bc-card ${extra}`}><span>{label}</span><b>{value}</b></div>
  );
  return (
    <section className="ds-sec">
      <h4>Budget comparison</h4>
      <div className={`bc-status ${tone}`} role="status">
        <b>{LABEL[c.status]}</b>
        {c.difference !== null && <span>{c.difference < 0 ? "Excess" : "Remaining"} {formatInr(Math.abs(c.difference))}</span>}
      </div>
      <div className="bc-grid">
        {card("RBP Proposed Budget", money(c.proposedBudget))}
        {card("RSOM Allotted / Approved Budget", money(c.allottedBudget))}
        {card("Total Campaign Cost", money(c.totalCampaignCost), tone)}
        {card("Final Settlement Net Amount (payable)", formatInr(netAmount), tone)}
        {card("Previous Daily Payments", formatInr(c.previousDailyPayments))}
        {card("Final Settlement Gross", money(c.gross))}
      </div>
    </section>
  );
}
