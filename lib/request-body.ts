import { MENA_COUNTRIES } from "./mena-data.ts";
import type { PlaceRow } from "./places.ts";

/** A request the caller has to fix. Its message is safe to send back. */
export class BadRequest extends Error {
  readonly status: 400 | 413;

  constructor(message: string, status: 400 | 413 = 400) {
    super(message);
    this.status = status;
  }
}

export const MAX_SCRAPE_BODY = 32 * 1024;
// nginx allows 5 MB on this host (deploy/nginx.conf).
export const MAX_EXPORT_BODY = 5 * 1024 * 1024;
export const MAX_EXPORT_ROWS = 5000;
export const MAX_EXPORT_GROUPS = 100;
const MAX_CELL = 5000;

/** Reads JSON without ever buffering more than `maxBytes`. */
export async function readJson(req: Request, maxBytes: number): Promise<unknown> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = req.body?.getReader();
  while (reader) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new BadRequest("request body is too large", 413);
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new BadRequest("body must be valid JSON");
  }
}

function asObject(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new BadRequest(`${what} must be an object`);
  }
  return value as Record<string, unknown>;
}

export interface ScrapeRequest {
  industry: string;
  countryKey: string;
  divisionKeys: string[];
  language: "ar" | "en";
}

export function parseScrape(value: unknown): ScrapeRequest {
  const { industry, countryKey, divisionKeys, language } = asObject(value, "body");
  if (typeof industry !== "string" || !industry.trim() || industry.trim().length > 80) {
    throw new BadRequest("industry must be a string of 1 to 80 characters");
  }
  if (language !== "ar" && language !== "en") throw new BadRequest("language must be ar or en");
  if (typeof countryKey !== "string" || !Object.hasOwn(MENA_COUNTRIES, countryKey)) {
    throw new BadRequest("unknown country");
  }
  const known = MENA_COUNTRIES[countryKey].divisions;
  if (
    !Array.isArray(divisionKeys) ||
    divisionKeys.length === 0 ||
    !divisionKeys.every((k): k is string => typeof k === "string" && Object.hasOwn(known, k))
  ) {
    throw new BadRequest("divisionKeys must be a list of known regions of that country");
  }
  return { industry: industry.trim(), countryKey, divisionKeys: [...new Set(divisionKeys)], language };
}

const TEXT_FIELDS = [
  "name", "address", "phone", "website", "hours", "country", "governorate", "center", "placeId",
] as const satisfies readonly (keyof PlaceRow)[];
const NUMBER_FIELDS = ["lat", "lng", "rating", "totalRatings"] as const satisfies readonly (keyof PlaceRow)[];

export function parseExport(value: unknown): { rows: PlaceRow[]; locale: "en" | "ar" } {
  const { rows, locale } = asObject(value, "body");
  if (locale !== "ar" && locale !== "en") throw new BadRequest("locale must be ar or en");
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > MAX_EXPORT_ROWS) {
    throw new BadRequest(`rows must be a list of 1 to ${MAX_EXPORT_ROWS} results`);
  }
  const groups = new Set<string>();
  const clean = rows.map((raw, i) => {
    const row = asObject(raw, `rows[${i}]`);
    for (const f of TEXT_FIELDS) {
      const v = row[f];
      if (typeof v !== "string" || v.length > MAX_CELL) throw new BadRequest(`rows[${i}].${f} must be text`);
    }
    for (const f of NUMBER_FIELDS) {
      if (row[f] !== null && typeof row[f] !== "number") throw new BadRequest(`rows[${i}].${f} must be a number or null`);
    }
    groups.add(`${row.country} - ${row.governorate}`);
    return row as unknown as PlaceRow;
  });
  if (groups.size > MAX_EXPORT_GROUPS) throw new BadRequest(`rows cover more than ${MAX_EXPORT_GROUPS} regions`);
  return { rows: clean, locale };
}
