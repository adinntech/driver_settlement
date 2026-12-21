"use client";

import { SettlementBadge } from "@/components/settlement/PaymentQueue";
import { EmptyState } from "@/components/ui/Ui";
import WorkspaceBadge from "@/components/ui/WorkspaceBadge";
import { formatDate, formatInr } from "@/utils/format";
import { historyStatusLabel, isSettlement, type HistoryRow, type PaymentHistory } from "@/utils/monitoring";

const Fact = ({ k, v }: { k: string; v: string | null | undefined }) => (v ? <div><dt>{k}</dt><dd>{v}</dd></div> : null);

/** One saved entry. Daily payments and Final Settlements open the existing payment details. */
function Entry({ r, onOpen }: { r: HistoryRow; onOpen: (id: string) => void }) {
  return (
    <li className="mon-entry" data-type={r.type}>
      <article className="card mon-campaign">
        <header className="mon-entry-head">
          <div className="mon-tx-head">
            <time className="num" dateTime={r.date}>{formatDate(r.date)}</time>
            <WorkspaceBadge type={r.workspace} />
            <strong>{r.typeLabel}</strong>
            {r.paymentNumber && (isSettlement(r)
              ? <button type="button" className="mon-ref num" title="Open payment details" onClick={() => onOpen(r._id)}>{r.paymentNumber}</button>
              : <span className="num">{r.paymentNumber}</span>)}
          </div>
          <div className="mon-tx-head">
            {isSettlement(r) ? <SettlementBadge status={r.status} /> : <span className="badge badge-created">{historyStatusLabel(r.status)}</span>}
            <strong className="mon-tx-amt">{formatInr(r.amount)}</strong>
          </div>
        </header>
        <dl className="mon-facts mon-tx-facts">
          <Fact k="Project" v={r.projectName} /><Fact k="Client" v={r.clientName} />
          <Fact k="Project code / Trackup / PIF" v={[r.projectCode, r.trackupNumber, r.pifNumber].filter(Boolean).join(" · ")} />
          <Fact k="Vehicle" v={r.vehicleNo} />
          <Fact k="Period" v={r.fromDate && `${formatDate(r.fromDate)} to ${formatDate(r.toDate)}`} />
          <Fact k="Gross" v={r.gross === null ? null : formatInr(r.gross)} />
          <Fact k="Deductions" v={r.deductionTotal ? formatInr(r.deductionTotal) : null} />
          <Fact k="Closing balance" v={r.closingBalance === null ? null : formatInr(r.closingBalance)} />
          <Fact k="Paid on" v={r.paymentDate && [formatDate(r.paymentDate), r.paymentMode].filter(Boolean).join(" · ")} />
          <Fact k="Reference" v={r.reference} /><Fact k="Entered by" v={r.enteredBy} /><Fact k="Remarks" v={r.remarks} />
        </dl>
        {!!r.deductions.length && <ul className="mon-tx-ded" aria-label="Deductions">{r.deductions.map((x, i) => <li key={i}><span>{x.label}</span><b>−{formatInr(x.amount)}</b></li>)}</ul>}
      </article>
    </li>
  );
}

/** Every payment and settlement entry of one driver, oldest first, both workspaces. The campaign filters do not apply here. */
export default function PaymentTimeline({ data, onOpen }: { data: PaymentHistory; onOpen: (id: string) => void }) {
  const s = data.summary;
  if (!data.items.length) return <div className="card"><EmptyState title="No payment entries yet" hint="Payments, advances and settlements of this driver appear here." /></div>;
  return (
    <>
      <ul className="mon-tx-sum">
        <li><span>Total paid (daily + final)</span><strong>{formatInr(s.paid)}</strong></li>
        <li><span>Pending closing balance</span><strong>{formatInr(s.closingBalance)}</strong></li>
        <li><span>Suspense carried forward</span><strong>{formatInr(s.carriedForward)}</strong></li>
      </ul>
      <ol className="mon-timeline">{data.items.map((r) => <Entry key={`${r.type}:${r._id}`} r={r} onOpen={onOpen} />)}</ol>
    </>
  );
}
