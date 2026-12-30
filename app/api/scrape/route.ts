import { NextRequest } from "next/server";
import { badRequest, jsonError, requireAccess } from "@/lib/api-guard";
import { callBudget, type BudgetScope } from "@/lib/call-budget";
import { MENA_COUNTRIES, centerListForDivision, divisionLabel } from "@/lib/mena-data";
import { scrapeStream, type ScrapeTarget } from "@/lib/places";
import { MAX_SCRAPE_BODY, parseScrape, readJson, type ScrapeRequest } from "@/lib/request-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

// One running scrape per user. In memory: a restart also ends every run.
const running = new Set<string>();

export async function POST(req: NextRequest) {
  const access = await requireAccess(req);
  if (access instanceof Response) return access;
  const { userId } = access;

  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  if (!apiKey) return jsonError(500, "GOOGLE_MAPS_API_KEY not set");

  let input: ScrapeRequest;
  try {
    input = parseScrape(await readJson(req, MAX_SCRAPE_BODY));
  } catch (e) {
    return badRequest(e);
  }
  const { industry, countryKey, divisionKeys, language } = input;
  const country = MENA_COUNTRIES[countryKey];

  const budget = callBudget();
  let exhausted: BudgetScope | null;
  try {
    exhausted = budget.exhausted(userId);
  } catch (e) {
    console.error("call budget unavailable:", e);
    return jsonError(503, "budget_unavailable");
  }
  if (exhausted) return jsonError(429, exhausted === "user" ? "daily_limit_user" : "daily_limit_global");
  // No await between this check and the add, so two requests cannot both pass.
  if (running.has(userId)) return jsonError(409, "already_running");
  running.add(userId);

  const countryLabel = language === "ar" ? country.countryInAr : country.countryInEn;
  const inWord = language === "ar" ? "في" : "in";

  const targets: ScrapeTarget[] = [];
  for (const key of divisionKeys) {
    const centers = centerListForDivision(countryKey, key, language);
    const divLabel = divisionLabel(countryKey, key, language);
    for (const center of centers) {
      const query =
        language === "ar"
          ? `${industry} ${inWord} ${center}`
          : `${industry} ${inWord} ${center}, ${countryLabel}`;
      targets.push({ country: countryLabel, governorate: divLabel, center, query });
    }
  }

  const encoder = new TextEncoder();
  const stop = new AbortController();
  const signal = AbortSignal.any([req.signal, stop.signal]);
  const stream = new ReadableStream({
    async start(controller) {
      const send = (obj: unknown) => {
        if (!signal.aborted) controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
      };
      try {
        for await (const evt of scrapeStream(targets, apiKey, language, signal, () => budget.take(userId))) {
          send(evt);
        }
      } catch (e) {
        if (!signal.aborted) {
          console.error("scrape stopped:", e);
          send({ type: "warning", message: "The search stopped because of a server error." });
        }
      } finally {
        running.delete(userId);
        // Already closed when the client went away.
        if (!stop.signal.aborted) controller.close();
      }
    },
    cancel() {
      stop.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
