import assert from "node:assert/strict";
import { test } from "node:test";
import { MENA_COUNTRIES } from "../lib/mena-data.ts";
import { BadRequest, MAX_EXPORT_ROWS, parseExport, parseScrape, readJson } from "../lib/request-body.ts";

const countryKey = Object.keys(MENA_COUNTRIES)[0];
const [division] = Object.keys(MENA_COUNTRIES[countryKey].divisions);
const scrape = { industry: " gyms ", countryKey, divisionKeys: [division, division], language: "en" };
const post = (body: string) => new Request("http://x/", { method: "POST", body });

test("scrape body: trims, and drops repeated regions", () => {
  assert.deepEqual(parseScrape(scrape), { ...scrape, industry: "gyms", divisionKeys: [division] });
});

test("scrape body: refuses everything else with BadRequest", () => {
  const bad: unknown[] = [
    null,
    [],
    "text",
    { ...scrape, industry: 5 },
    { ...scrape, industry: "  " },
    { ...scrape, industry: "x".repeat(81) },
    { ...scrape, language: "fr" },
    { ...scrape, countryKey: "nowhere" },
    { ...scrape, countryKey: "__proto__" },
    { ...scrape, countryKey: "constructor" },
    { ...scrape, divisionKeys: [] },
    { ...scrape, divisionKeys: division },
    { ...scrape, divisionKeys: { length: 1 } },
    { ...scrape, divisionKeys: [division, "nowhere"] },
    { ...scrape, divisionKeys: ["toString"] },
    { ...scrape, divisionKeys: [1] },
  ];
  for (const body of bad) assert.throws(() => parseScrape(body), BadRequest, JSON.stringify(body));
});

test("readJson: malformed JSON is 400, an oversized body 413", async () => {
  await assert.rejects(readJson(post("{oops"), 100), { status: 400 });
  await assert.rejects(readJson(post(""), 100), { status: 400 });
  await assert.rejects(readJson(post(JSON.stringify("x".repeat(200))), 100), { status: 413 });
  assert.deepEqual(await readJson(post('{"a":1}'), 100), { a: 1 });
});

const row = {
  name: "n", address: "", phone: "", website: "", hours: "", lat: 1, lng: null, rating: null, totalRatings: 3,
  country: "Egypt", governorate: "Cairo", center: "Maadi", placeId: "p1",
};

test("export body: accepts what the page sends", () => {
  assert.equal(parseExport({ rows: [row], locale: "ar" }).rows.length, 1);
});

test("export body: refuses bad shapes, too many rows and too many regions", () => {
  const bad: unknown[] = [
    null,
    { rows: [row] },
    { rows: [row], locale: "fr" },
    { rows: "x", locale: "en" },
    { rows: [], locale: "en" },
    { rows: [null], locale: "en" },
    { rows: [{ ...row, name: {} }], locale: "en" },
    { rows: [{ ...row, name: "x".repeat(5001) }], locale: "en" },
    { rows: [{ ...row, lat: "1" }], locale: "en" },
    { rows: Array(MAX_EXPORT_ROWS + 1).fill(row), locale: "en" },
    { rows: Array.from({ length: 101 }, (_, i) => ({ ...row, governorate: `g${i}` })), locale: "en" },
  ];
  for (const body of bad) assert.throws(() => parseExport(body), BadRequest);
});
