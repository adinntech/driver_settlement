"use client";

import { useId } from "react";
import { INDIAN_STATES, citiesFor } from "@/utils/indiaLocations";

type Props = { value: string; onChange: (v: string) => void; placeholder?: string };

/** Searchable dropdown of the states and union territories; any other text can be typed. */
export function StateInput({ value, onChange, placeholder }: Props) {
  const id = useId();
  return (
    <>
      <input list={id} value={value} maxLength={60} onChange={(e) => onChange(e.target.value)} placeholder={placeholder ?? "Search or type a state"} aria-label="State" />
      <datalist id={id}>
        {INDIAN_STATES.map((s) => <option key={s.name} value={s.name} />)}
      </datalist>
    </>
  );
}

/** Searchable dropdown of the selected state's cities; any other text can be typed. */
export function CityInput({ state, value, onChange, placeholder }: Props & { state: string }) {
  const id = useId();
  return (
    <>
      <input list={id} value={value} maxLength={120} onChange={(e) => onChange(e.target.value)} placeholder={placeholder ?? "Search or type a city"} aria-label="City / Location" />
      <datalist id={id}>
        {citiesFor(state).map((c) => <option key={c} value={c} />)}
      </datalist>
    </>
  );
}
