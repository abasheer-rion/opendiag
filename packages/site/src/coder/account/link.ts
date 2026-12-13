// The one-time code an email link arrives with. Read once, then taken out of the address bar.
export const LINK_TYPES = ["email", "recovery", "email_change"] as const;
export type LinkType = (typeof LINK_TYPES)[number];
export interface EmailLink {
  token_hash: string;
  type: LinkType;
}

export function readLink(search: string): EmailLink | undefined {
  const q = new URLSearchParams(search);
  const token_hash = q.get("token_hash") ?? "";
  const type = LINK_TYPES.find((t) => t === q.get("type"));
  return type && /^[A-Za-z0-9_-]{10,200}$/.test(token_hash) ? { token_hash, type } : undefined;
}
