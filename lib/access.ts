/** Who may use the paid Google endpoints. Empty or unset list: nobody. */
export interface AccessUser {
  id: string;
  primaryEmail: string | null;
  primaryEmailVerified: boolean;
}

export type AccessError = { status: 401 | 403; error: "unauthorized" | "email_unverified" | "not_allowed" };

export function accessError(user: AccessUser | null, allowList: string | undefined): AccessError | null {
  if (!user) return { status: 401, error: "unauthorized" };
  if (!user.primaryEmail || !user.primaryEmailVerified) return { status: 403, error: "email_unverified" };
  const allowed = (allowList ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return allowed.includes(user.primaryEmail.trim().toLowerCase()) ? null : { status: 403, error: "not_allowed" };
}
