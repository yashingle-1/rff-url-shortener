export type ShortLink = {
  slug: string;
  destinationUrl: string;
  createdAt: string;
  expiresAt: string | null;
  disabledAt?: string | null;
  visitKey?: string;
  managementKey?: string;
};

type NewLink = { url: string; slug?: string; expiresAt?: string; trackVisits?: boolean };

export const campaignFields = [
  { key: "utm_source", label: "Source", placeholder: "newsletter" },
  { key: "utm_medium", label: "Medium", placeholder: "email" },
  { key: "utm_campaign", label: "Campaign", placeholder: "summer-launch" },
] as const;

export type Campaign = Partial<Record<(typeof campaignFields)[number]["key"], string>>;

const api = new URL(import.meta.env.VITE_API_URL || window.location.origin);
if (!import.meta.env.VITE_API_URL) api.port = "8000";

export const shortLinkHost = api.host;
export const customSlugPattern = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const legacyHistoryKey = "linkfold.history";
const historyPrefix = `${legacyHistoryKey}.`;

export function shortUrl(slug: string) {
  return new URL(`/${encodeURIComponent(slug)}`, api).href;
}

export function isExpired(link: ShortLink, now: number) {
  return link.expiresAt !== null && Date.parse(link.expiresAt) <= now;
}

export function isWebUrl(value: string) {
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return !url.username && !url.password;
  } catch {
    return false;
  }
}

export function withCampaignTags(destination: string, campaign: Campaign) {
  const tags = campaignFields.filter(({ key }) => campaign[key]?.trim());
  if (tags.length === 0 || !isWebUrl(destination)) return destination;

  const url = new URL(destination);
  for (const { key } of tags) url.searchParams.set(key, campaign[key]?.trim() ?? "");
  return url.href;
}

export class LinkRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function createLink(link: NewLink): Promise<ShortLink> {
  const response = await fetch(new URL("/api/links", api), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(link),
  });
  const data = await response.json().catch(() => null);

  if (!response.ok) {
    const message = response.status < 500 && typeof data?.error === "string"
      ? data.error
      : "The link service is having trouble. Please try again.";
    throw new LinkRequestError(message, response.status);
  }

  if (!isShortLink(data)) {
    throw new LinkRequestError("The link service sent an unexpected response. Please try again.", 502);
  }
  return data;
}

export async function getVisitCount(slug: string, key: string, signal: AbortSignal): Promise<string> {
  const response = await fetch(new URL(`/api/links/${encodeURIComponent(slug)}/visits`, api), {
    headers: { Authorization: `Bearer ${key}` },
    signal,
  });
  if (response.status === 401) throw new Error("This browser no longer has access to this visit count.");
  if (!response.ok) throw new Error("Couldn't load the visit count. Please try again.");

  const data = await response.json().catch(() => null);
  if (typeof data?.visits !== "string" || !/^\d+$/.test(data.visits)) {
    throw new Error("Couldn't read the visit count. Please try again.");
  }
  return data.visits;
}

export async function deactivateLink(slug: string, key: string): Promise<string> {
  const response = await fetch(new URL(`/api/links/${encodeURIComponent(slug)}`, api), {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({ disabled: true }),
    signal: AbortSignal.timeout(10000),
  });
  if (response.status === 401) throw new Error("This browser does not have the key to manage this link.");
  const data = await response.json().catch(() => null);
  if (!response.ok || !isDateString(data?.disabledAt)) {
    throw new Error("Couldn't confirm deactivation. Please try again.");
  }
  return data.disabledAt;
}

function isDateString(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function isOptionalKey(value: unknown) {
  return value === undefined || (typeof value === "string" && /^[a-z0-9_-]{43}$/i.test(value));
}

function isShortLink(value: unknown): value is ShortLink {
  if (typeof value !== "object" || value === null) return false;
  const link = value as Partial<ShortLink>;
  return typeof link.slug === "string" && /^[a-z0-9_-]{1,64}$/i.test(link.slug)
    && typeof link.destinationUrl === "string"
    && typeof link.createdAt === "string"
    && isOptionalKey(link.visitKey) && isOptionalKey(link.managementKey)
    && (link.expiresAt === null || isDateString(link.expiresAt))
    && (link.disabledAt == null || isDateString(link.disabledAt));
}

function parseStoredValue(value: string | null): unknown {
  try {
    return value === null ? null : JSON.parse(value);
  } catch {
    return null;
  }
}

function orderedHistory(links: ShortLink[]) {
  const bySlug = new Map(links.map((link) => [link.slug, link]));
  return [...bySlug.values()].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export function isHistoryStorageKey(key: string | null) {
  return key === null || key === legacyHistoryKey || key.startsWith(historyPrefix);
}

export function readHistory(): ShortLink[] {
  try {
    const legacy = parseStoredValue(localStorage.getItem(legacyHistoryKey));
    const links = Array.isArray(legacy) ? legacy.filter(isShortLink) : [];
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (!key?.startsWith(historyPrefix)) continue;
      const link = parseStoredValue(localStorage.getItem(key));
      if (isShortLink(link)) links.push(link);
    }
    return orderedHistory(links);
  } catch {
    return [];
  }
}

export function rememberLink(link: ShortLink) {
  try {
    // Each link has its own key so saves from different tabs do not replace the whole list.
    localStorage.setItem(`${historyPrefix}${link.slug}`, JSON.stringify(link));
  } catch {
    // The current page can still show recent links if storage is unavailable.
  }
}

export function mergeHistory(current: ShortLink[], link: ShortLink) {
  return orderedHistory([...current, ...readHistory(), link]);
}
