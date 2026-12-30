import "server-only";
import type { NextRequest } from "next/server";
import { stackServerApp } from "@/stack";
import { accessError } from "./access.ts";
import { BadRequest } from "./request-body.ts";

export function jsonError(status: number, error: string, message?: string): Response {
  return Response.json(message ? { error, message } : { error }, { status });
}

/**
 * Signed in, email verified and on SCRAPE_ALLOWED_EMAILS. Anyone can sign up,
 * and every scrape spends the owner's paid Google key.
 */
export async function requireAccess(req: NextRequest): Promise<{ userId: string } | Response> {
  const user = await stackServerApp.getUser({ tokenStore: req });
  const denied = accessError(user, process.env.SCRAPE_ALLOWED_EMAILS);
  if (denied || !user) return jsonError(denied?.status ?? 401, denied?.error ?? "unauthorized");
  return { userId: user.id };
}

export function badRequest(e: unknown): Response {
  if (e instanceof BadRequest) return jsonError(e.status, e.status === 413 ? "too_large" : "bad_request", e.message);
  throw e;
}
