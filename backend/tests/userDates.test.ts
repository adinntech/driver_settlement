import test from "node:test";
import assert from "node:assert/strict";
import { dmy, isYmd, parseUserDate } from "../src/utils/dates.js";

test("dmy shows YYYY-MM-DD as DD-MM-YYYY, day first", () => {
  assert.equal(dmy("2027-01-05"), "05-01-2027");
  assert.equal(dmy("2026-12-22"), "22-12-2026");
  assert.equal(dmy("2026-12-31"), "31-12-2026");
  assert.equal(dmy("2028-02-29"), "29-02-2028");
  assert.equal(dmy(""), "");
  assert.equal(dmy(null), "");
  assert.equal(dmy("not a date"), "not a date");
});

test("parseUserDate: DD-MM-YYYY is day first and round-trips; ambiguous or invalid layouts are refused", () => {
  assert.equal(parseUserDate("05-01-2027"), "2027-01-05"); // 5 January, not 1 May
  assert.equal(parseUserDate("22-12-2026"), "2026-12-22");
  assert.equal(parseUserDate(" 31-12-2026 "), "2026-12-31");
  assert.equal(parseUserDate("01-01-2027"), "2027-01-01"); // year boundary
  assert.equal(parseUserDate("29-02-2028"), "2028-02-29"); // leap day
  assert.equal(parseUserDate("2027-01-05"), "2027-01-05"); // the unambiguous ISO form still works
  for (const bad of ["29-02-2027", "31-04-2026", "00-01-2026", "05-13-2026", "5-1-2027", "05/01/2027", "05.01.2027", "2027/01/05", "05-01-27", "5 Jan 2027", "01-05", "", null, undefined, 20250])
    assert.equal(parseUserDate(bad), null, String(bad));
  for (const d of ["2026-12-31", "2027-01-05", "2028-02-29"]) assert.equal(parseUserDate(dmy(d)), d);
  assert.ok(isYmd(parseUserDate("05-01-2027")));
});
