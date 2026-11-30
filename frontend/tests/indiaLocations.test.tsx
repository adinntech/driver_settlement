import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { INDIAN_STATES, citiesFor, cityFits, findState, pickedFromList, stateCodeFor } from "../src/utils/indiaLocations";
import { CityInput, StateInput } from "../src/components/ui/PlaceInput";

test("all 28 states and 8 union territories, each with a unique GST code and cities", () => {
  assert.equal(INDIAN_STATES.filter((s) => s.type === "STATE").length, 28);
  assert.equal(INDIAN_STATES.filter((s) => s.type === "UT").length, 8);
  assert.equal(new Set(INDIAN_STATES.map((s) => s.name)).size, 36);
  assert.equal(new Set(INDIAN_STATES.map((s) => s.code)).size, 36);
  for (const s of INDIAN_STATES) assert.ok(s.cities.length && new Set(s.cities).size === s.cities.length, s.name);
  const html = renderToStaticMarkup(<StateInput value="" onChange={() => {}} />);
  for (const s of INDIAN_STATES) assert.ok(html.includes(`value="${s.name}"`), s.name);
});

test("cities follow the state; custom states and cities are kept", () => {
  assert.ok(citiesFor("tamil nadu").includes("Ramnad") && !citiesFor("Tamil Nadu").includes("Kochi"));
  assert.ok(citiesFor("Kerala").includes("Kochi"));
  assert.ok(citiesFor("").includes("Kochi") && citiesFor("").includes("Chennai"));
  assert.deepEqual(citiesFor("Somewhere Else"), []);
  assert.equal(cityFits("Chennai", "Kerala"), false);
  assert.equal(cityFits("chennai", "Tamil Nadu"), true);
  assert.equal(cityFits("Tiny Hamlet", "Kerala"), true);
  assert.equal(cityFits("Chennai", "Somewhere Else"), true);
  assert.equal(findState("  TAMIL   NADU ")?.code, "33");
  assert.equal(stateCodeFor("Kerala", "Tamil Nadu", "33"), "32");
  assert.equal(stateCodeFor("Keral", "Kerala", "32"), "");
  assert.equal(stateCodeFor("My State", "", "99"), "99");
  const html = renderToStaticMarkup(<CityInput state="Kerala" value="Tiny Hamlet" onChange={() => {}} />);
  assert.ok(html.includes('value="Tiny Hamlet"') && html.includes('value="Kochi"') && !html.includes('value="Chennai"'));
});

test("a selected state offers only its own cities; with no state every city in India is searchable", () => {
  for (const s of INDIAN_STATES) assert.deepEqual(citiesFor(s.name), s.cities, s.name);
  const all = citiesFor("");
  assert.deepEqual(citiesFor(undefined), all);
  assert.equal(new Set(all).size, all.length);
  for (const s of INDIAN_STATES) for (const c of s.cities) assert.ok(all.includes(c), `${s.name}: ${c}`);
  assert.ok(all.length > 900, `${all.length} cities`);
  const html = renderToStaticMarkup(<CityInput state="" value="" onChange={() => {}} />);
  for (const c of ["Ramnad", "Kochi", "Leh", "Aizawl"]) assert.ok(html.includes(`value="${c}"`), c);
});

test("custom entries and saved values are kept as they are; only a listed city of another state is incompatible", () => {
  for (const [state, city] of [["My State", "My Town"], ["Kerala", "Salem Junction"], ["", "Anywhere"], ["Tamil Nadu", "RAMNAD"]]) {
    assert.equal(cityFits(city, state), true, `${state} / ${city}`);
    assert.ok(renderToStaticMarkup(<CityInput state={state} value={city} onChange={() => {}} />).includes(`value="${city}"`));
    assert.ok(renderToStaticMarkup(<StateInput value={state} onChange={() => {}} />).includes(`value="${state}"`));
  }
  // a saved pair that disagrees is shown unchanged: only a state change by the user clears the city
  assert.ok(renderToStaticMarkup(<CityInput state="Kerala" value="Chennai" onChange={() => {}} />).includes('value="Chennai"'));
  assert.equal(cityFits("Chennai", "Kerala"), false);
});

test("a city is added at once only when picked from the list, not while a longer name is being typed", () => {
  assert.equal(pickedFromList({ inputType: "insertText" }), false);
  assert.equal(pickedFromList({ inputType: "deleteContentBackward" }), false);
  assert.equal(pickedFromList({ inputType: "insertReplacementText" }), true);
  assert.equal(pickedFromList({}), true);
});
