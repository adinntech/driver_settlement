"use client";

import { useState } from "react";
import { dataEntry } from "../../utils/dataEntry";
import DateTimePicker from "./DateTimePicker";

/**
 * The business date & time of a workflow action. DATA ENTRY MODE: a required date that starts blank, sent as
 * `eventDate` with a blank `eventTime` (the server attaches the current time when saving). PRODUCTION MODE: nothing is shown or sent and the server uses its own time.
 */
export function useActionDate(label: string) {
  const [value, setValue] = useState({ date: "", time: "" });
  const on = dataEntry.enabled;
  return {
    error: on && !value.date ? `${label} date is required` : "",
    body: on ? { eventDate: value.date, eventTime: value.time } : {},
    reset: () => setValue({ date: "", time: "" }),
    field: on ? (
      <div className="field">
        <span>{label} date *</span>
        <DateTimePicker date={value.date} time={value.time} label={label} onChange={(date, time) => setValue({ date, time })} />
      </div>
    ) : null,
  };
}
