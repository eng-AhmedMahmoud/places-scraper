import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { accessError } from "../lib/access.ts";
import { CallBudget, limitFrom } from "../lib/call-budget.ts";
import { scrapeStream, type ScrapeEvent } from "../lib/places.ts";

const user = { id: "u1", primaryEmail: "Rep@Devya.dev", primaryEmailVerified: true };

test("access: signed in, verified and listed, in that order", () => {
  assert.equal(accessError(null, "rep@devya.dev")?.status, 401);
  assert.equal(accessError({ ...user, primaryEmailVerified: false }, "rep@devya.dev")?.error, "email_unverified");
  assert.equal(accessError({ ...user, primaryEmail: null }, "rep@devya.dev")?.error, "email_unverified");
  assert.equal(accessError(user, "other@devya.dev")?.error, "not_allowed");
  assert.equal(accessError(user, " other@devya.dev , REP@devya.dev "), null);
});

test("access: an empty or missing list lets nobody in", () => {
  for (const list of [undefined, "", " , "]) assert.equal(accessError(user, list)?.error, "not_allowed");
});

const dir = () => mkdtempSync(join(tmpdir(), "budget-"));

test("budget: per user, then global, and kept across a restart", () => {
  const d = dir();
  const make = () => new CallBudget(d, 2, 3);
  assert.equal(make().take("a"), null);
  assert.equal(make().take("a"), null);
  assert.equal(make().take("a"), "user");
  assert.equal(make().take("b"), null);
  assert.equal(make().take("b"), "global");
  assert.equal(make().exhausted("c"), "global");
});

test("budget: starts again on the next UTC day", () => {
  const d = dir();
  const on = (iso: string) => new CallBudget(d, 1, 1, () => new Date(iso));
  assert.equal(on("2026-12-30T23:59:00Z").take("a"), null);
  assert.equal(on("2026-12-30T23:59:59Z").take("a"), "global");
  assert.equal(on("2026-12-31T00:00:00Z").take("a"), null);
});

test("budget: a damaged or unwritable file throws instead of allowing calls", () => {
  const d = dir();
  writeFileSync(join(d, "google-calls.json"), "{oops");
  assert.throws(() => new CallBudget(d, 5, 5).take("a"));
  assert.throws(() => new CallBudget("/dev/null/nope", 5, 5).take("a"));
});

test("limits: a bad env value falls back instead of removing the limit", () => {
  assert.equal(limitFrom("50", 200), 50);
  assert.equal(limitFrom("0", 200), 0);
  for (const v of [undefined, "", "lots", "-1", "1.5"]) assert.equal(limitFrom(v, 200), 200);
});

const targets = ["x", "y", "z"].map((center) => ({ country: "c", governorate: "g", center, query: center }));

async function run(take: () => "user" | "global" | null, cap: number) {
  let calls = 0;
  const real = globalThis.fetch;
  globalThis.fetch = (async () => {
    calls += 1;
    return Response.json({ places: [{ id: `p${calls}` }] });
  }) as typeof fetch;
  try {
    const events: ScrapeEvent[] = [];
    for await (const e of scrapeStream(targets, "k", "en", new AbortController().signal, take, cap)) events.push(e);
    return { calls, last: events.at(-1) };
  } finally {
    globalThis.fetch = real;
  }
}

test("scrape: every Google call is counted first, and a refusal stops the run", async () => {
  let left = 2;
  const { calls, last } = await run(() => (left-- > 0 ? null : "user"), 10);
  assert.equal(calls, 2);
  assert.deepEqual(last, { type: "capped", calls: 2, cap: 2, reason: "user" });
});

test("scrape: stops at the per-run cap", async () => {
  const { calls, last } = await run(() => null, 1);
  assert.equal(calls, 1);
  assert.equal(last?.type === "capped" && last.reason, "run");
});
