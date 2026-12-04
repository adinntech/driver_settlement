import DateInput, { to12 } from "./DateInput";
import { dataEntry } from "../../utils/dataEntry";

/**
 * One field for a date and a time (IST, 12 hour AM/PM display), built on the shared calendar. The values stay the same two
 * strings the API takes: date "YYYY-MM-DD" and time "HH:mm". No timezone conversion happens here.
 * DATA ENTRY MODE: only the date is chosen. A newly chosen date has a blank time (the current time is attached when saved);
 * the saved time of an unchanged date is kept.
 */
export default function DateTimePicker({ date, time, onChange, label, min, max, disabled }: {
  date: string;
  time: string;
  onChange: (date: string, time: string) => void;
  label: string;
  min?: string;
  max?: string;
  disabled?: boolean;
}) {
  if (dataEntry.enabled) {
    const t = to12(time);
    return (
      <>
        <DateInput value={date} onChange={(e) => { if (e.target.value !== date) onChange(e.target.value, ""); }} min={min} max={max} disabled={disabled} aria-label={`${label} date`} />
        {date && <small className="muted">{t ? `Saved time: ${String(t.h).padStart(2, "0")}:${String(t.m).padStart(2, "0")} ${t.ap} (IST)` : "The current time (IST) is added when you save"}</small>}
      </>
    );
  }
  return <DateInput value={date} time={time} onDateTime={onChange} min={min} max={max} disabled={disabled} aria-label={`${label} date and time`} />;
}
