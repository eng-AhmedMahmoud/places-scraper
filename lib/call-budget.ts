import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Daily Google call counts (UTC day), kept in a file so a restart does not
// reset them. One container serves the app and every step here is synchronous,
// so a count can never be read twice before it is written. An unreadable or
// unwritable file throws: callers must then stop, never call Google uncounted.

export type BudgetScope = "user" | "global";

interface Counts {
  day: string;
  total: number;
  users: Record<string, number>;
}

/** Positive whole number from an env value; anything else is the fallback. */
export function limitFrom(value: string | undefined, fallback: number): number {
  const n = Number(value);
  return value?.trim() && Number.isInteger(n) && n >= 0 ? n : fallback;
}

export class CallBudget {
  private readonly file: string;
  private readonly dir: string;
  private readonly perUser: number;
  private readonly global: number;
  private readonly now: () => Date;

  constructor(dir: string, perUser: number, global: number, now: () => Date = () => new Date()) {
    this.dir = dir;
    this.perUser = perUser;
    this.global = global;
    this.now = now;
    this.file = join(dir, "google-calls.json");
  }

  /** The limit already reached, or null when a call is still allowed. */
  exhausted(userId: string): BudgetScope | null {
    return this.over(this.read(), userId);
  }

  /** Counts one call before it is made. Returns the limit that refuses it. */
  take(userId: string): BudgetScope | null {
    const counts = this.read();
    const over = this.over(counts, userId);
    if (over) return over;
    counts.total += 1;
    counts.users[userId] = (counts.users[userId] ?? 0) + 1;
    mkdirSync(this.dir, { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(counts), { mode: 0o600 });
    renameSync(tmp, this.file);
    return null;
  }

  private over(counts: Counts, userId: string): BudgetScope | null {
    if (counts.total >= this.global) return "global";
    return (counts.users[userId] ?? 0) >= this.perUser ? "user" : null;
  }

  private read(): Counts {
    const day = this.now().toISOString().slice(0, 10);
    const empty = (): Counts => ({ day, total: 0, users: Object.create(null) });
    let raw: string;
    try {
      raw = readFileSync(this.file, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return empty();
      throw e;
    }
    const saved = JSON.parse(raw) as Counts;
    if (typeof saved.day !== "string" || !Number.isInteger(saved.total) || typeof saved.users !== "object") {
      throw new Error("call budget file is malformed");
    }
    return saved.day === day ? { ...saved, users: Object.assign(Object.create(null), saved.users) } : empty();
  }
}

export function callBudget(): CallBudget {
  return new CallBudget(
    process.env.SCRAPE_DATA_DIR || ".data",
    limitFrom(process.env.SCRAPE_DAILY_CALLS_PER_USER, 200),
    limitFrom(process.env.SCRAPE_DAILY_CALLS_GLOBAL, 400),
  );
}
