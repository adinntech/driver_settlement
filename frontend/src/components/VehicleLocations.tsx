"use client";

import Select from "@/components/ui/Select";
import { CityInput } from "@/components/ui/PlaceInput";

/**
 * Reporting location of each vehicle of one request (shown when there is more than one vehicle). Every vehicle starts on the
 * request's location; change it only for the vehicles that report elsewhere. Roadshow vehicles choose among the request's
 * reporting locations, Signage vehicles may use any city.
 */
export default function VehicleLocations({ names, locations, onChange, pool, state }: {
  names: string[]; locations: string[]; onChange: (index: number, value: string) => void; pool?: string[]; state?: string;
}) {
  if (names.length < 2) return null;
  return (
    <div className="field wide" data-section="vehicle-locations">
      <span>Reporting Location of each vehicle *</span>
      <table className="table">
        <thead><tr><th>Vehicle</th><th>Vehicle Type</th><th>Reporting Location</th></tr></thead>
        <tbody>
          {names.map((n, i) => (
            <tr key={i}>
              <td className="num">{i + 1}</td>
              <td>{n}</td>
              <td>
                {pool ? (
                  <Select value={locations[i] ?? ""} onChange={(e) => onChange(i, e.target.value)} aria-label={`Reporting location of vehicle ${i + 1}`}>
                    {!locations[i] && <option value="">Select</option>}
                    {pool.map((l) => <option key={l} value={l}>{l}</option>)}
                  </Select>
                ) : (
                  <CityInput state={state ?? ""} value={locations[i] ?? ""} onChange={(v) => onChange(i, v)} placeholder="Reporting location" />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
