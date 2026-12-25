import { createHash, randomBytes } from "node:crypto";
import { Router } from "express";
import { db } from "./db/knex";

type ShortLink = {
  slug: string;
  destination_url: string;
  created_at: Date;
  expires_at: Date | null;
  visit_key_hash: string | null;
  visit_count: string;
};

type LinkDetails = Pick<ShortLink, "slug" | "destination_url" | "created_at" | "expires_at">;
type RedirectLink = Pick<ShortLink, "slug" | "destination_url" | "expires_at"> & { tracks_visits: boolean };

export const links = Router();
export const redirects = Router();

const reservedSlugs = new Set(["api", "examples", "health"]);
const customSlugPattern = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const expirationPattern = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const redirectCacheLimit = 1000;
const redirectCacheLifetime = 60_000;
const redirectCache = new Map<string, { link: RedirectLink; validUntil: number }>();
const detailsColumns = ["slug", "destination_url", "created_at", "expires_at"] as const;

function parseDestination(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^https?:\/\//i.test(value.trim())) {
    return;
  }

  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") return;
    if (url.username || url.password) return;
    return url.href;
  } catch {
    return;
  }
}

function parseExpiration(value: unknown): Date | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || !expirationPattern.test(value)) return;

  const expiration = new Date(value);
  if (!Number.isFinite(expiration.getTime()) || expiration.getTime() <= Date.now()) return;

  // JavaScript can roll invalid dates forward, such as February 30 into March.
  const calendarDay = value.slice(0, 10);
  const parsedDay = new Date(`${calendarDay}T00:00:00Z`);
  if (!Number.isFinite(parsedDay.getTime()) || parsedDay.toISOString().slice(0, 10) !== calendarDay) return;

  return expiration;
}

function linkDetails(link: LinkDetails) {
  return {
    slug: link.slug,
    destinationUrl: link.destination_url,
    createdAt: link.created_at,
    expiresAt: link.expires_at,
  };
}

function hashVisitKey(key: string) {
  return createHash("sha256").update(key).digest("hex");
}

links.post("/", async (req, res, next) => {
  const destination = parseDestination(req.body?.url);
  if (!destination) {
    res.status(400).json({ error: "Enter a valid HTTP or HTTPS URL." });
    return;
  }

  const customSlug: unknown = req.body?.slug;
  if (customSlug !== undefined) {
    if (typeof customSlug !== "string" || !customSlugPattern.test(customSlug)) {
      res.status(400).json({ error: "Use 1 to 64 letters, numbers, hyphens, or underscores. Start with a letter or number." });
      return;
    }
    if (reservedSlugs.has(customSlug.toLowerCase())) {
      res.status(400).json({ error: "That short link name is reserved. Choose another one." });
      return;
    }
  }

  const expiresAt = parseExpiration(req.body?.expiresAt);
  if (expiresAt === undefined) {
    res.status(400).json({ error: "Choose a valid future expiration time and include its time zone." });
    return;
  }

  const trackVisits: unknown = req.body?.trackVisits;
  if (trackVisits !== undefined && typeof trackVisits !== "boolean") {
    res.status(400).json({ error: "Set trackVisits to true or false." });
    return;
  }
  const visitKey = trackVisits ? randomBytes(32).toString("base64url") : undefined;
  const visitKeyHash = visitKey ? hashVisitKey(visitKey) : null;

  try {
    for (let attempt = 0; attempt < 5; attempt++) {
      const slug = customSlug ?? randomBytes(6).toString("base64url");
      // Let the database resolve collisions, even when requests arrive together.
      const [link] = await db<ShortLink>("short_links")
        .insert({ slug, destination_url: destination, expires_at: expiresAt, visit_key_hash: visitKeyHash })
        .onConflict("slug")
        .ignore()
        .returning(detailsColumns);

      if (link) {
        res.set("Cache-Control", "no-store").status(201).json({ ...linkDetails(link), visitKey });
        return;
      }

      if (customSlug !== undefined) {
        res.status(409).json({ error: "That short link name is already taken." });
        return;
      }
    }

    res.status(503).json({ error: "Could not create a short link. Please try again." });
  } catch (error) {
    next(error);
  }
});

const slugRoute = "/:slug([A-Za-z0-9_-]+)";

links.get(slugRoute, async (req, res, next) => {
  try {
    const link = await db<ShortLink>("short_links").where({ slug: req.params.slug }).first(...detailsColumns);
    if (!link) {
      res.status(404).json({ error: "Short link not found." });
      return;
    }

    res.json(linkDetails(link));
  } catch (error) {
    next(error);
  }
});

links.get(`${slugRoute}/visits`, async (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  const visitKey = /^Bearer ([a-z0-9_-]{43})$/i.exec(req.get("Authorization") ?? "")?.[1];
  try {
    const link = visitKey && await db<ShortLink>("short_links")
      .where({ slug: req.params.slug, visit_key_hash: hashVisitKey(visitKey) })
      .first("visit_count");

    if (!link) {
      res.set("WWW-Authenticate", "Bearer").status(401).json({ error: "This visit count is private." });
      return;
    }

    res.json({ visits: String(link.visit_count) });
  } catch (error) {
    next(error);
  }
});

async function findRedirect(slug: string) {
  const cached = redirectCache.get(slug);
  if (cached) {
    redirectCache.delete(slug);
    if (cached.validUntil > Date.now()) {
      // Move recently used links to the end so the oldest can be removed first.
      redirectCache.set(slug, cached);
      return cached.link;
    }
  }

  const link = await db<ShortLink>("short_links").where({ slug }).first<RedirectLink>(
    "slug", "destination_url", "expires_at", db.raw("visit_key_hash is not null as tracks_visits"),
  );
  if (!link) return;

  const now = Date.now();
  const validUntil = Math.min(now + redirectCacheLifetime, link.expires_at?.getTime() ?? Infinity);
  if (validUntil > now) {
    redirectCache.set(slug, { link, validUntil });
    if (redirectCache.size > redirectCacheLimit) {
      const oldest = redirectCache.keys().next().value;
      if (oldest !== undefined) redirectCache.delete(oldest);
    }
  }

  return link;
}

async function recordVisit(slug: string) {
  try {
    // Let PostgreSQL add the visit so simultaneous requests cannot overwrite each other.
    return await db<ShortLink>("short_links")
      .where({ slug })
      .whereNotNull("visit_key_hash")
      .andWhere((query) => query.whereNull("expires_at").orWhere("expires_at", ">", db.raw("clock_timestamp()")))
      .increment("visit_count", 1)
      .timeout(1500, { cancel: true });
  } catch {
    // A missed count should not stop someone whose link is still active.
    console.warn("Could not record a short link visit.");
    return null;
  }
}

redirects.get(slugRoute, async (req, res, next) => {
  res.set("Cache-Control", "no-store");
  try {
    const link = await findRedirect(req.params.slug);
    if (!link) {
      res.status(404).json({ error: "Short link not found." });
      return;
    }

    const isExpired = () => link.expires_at !== null && link.expires_at.getTime() <= Date.now();
    if (isExpired()) {
      res.status(410).json({ error: "This short link has expired." });
      return;
    }

    if (link.tracks_visits && req.method === "GET") {
      const recorded = await recordVisit(link.slug);
      if (recorded === 0 || (recorded === null && isExpired())) {
        res.status(410).json({ error: "This short link has expired." });
        return;
      }
    }

    res.redirect(302, link.destination_url);
  } catch (error) {
    next(error);
  }
});
