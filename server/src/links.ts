import { randomBytes } from "node:crypto";
import { Router } from "express";
import { db } from "./db/knex";

type ShortLink = {
  slug: string;
  destination_url: string;
  created_at: Date;
  expires_at: Date | null;
};

export const links = Router();
export const redirects = Router();

const reservedSlugs = new Set(["api", "examples", "health"]);
const customSlugPattern = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const expirationPattern = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const redirectCacheLimit = 1000;
const redirectCacheLifetime = 60_000;
const redirectCache = new Map<string, { link: ShortLink; validUntil: number }>();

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

function linkDetails(link: ShortLink) {
  return {
    slug: link.slug,
    destinationUrl: link.destination_url,
    createdAt: link.created_at,
    expiresAt: link.expires_at,
  };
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

  try {
    for (let attempt = 0; attempt < 5; attempt++) {
      const slug = customSlug ?? randomBytes(6).toString("base64url");
      // Let the database resolve collisions, even when requests arrive together.
      const [link] = await db<ShortLink>("short_links")
        .insert({ slug, destination_url: destination, expires_at: expiresAt })
        .onConflict("slug")
        .ignore()
        .returning("*");

      if (link) {
        res.status(201).json(linkDetails(link));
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
    const link = await db<ShortLink>("short_links").where({ slug: req.params.slug }).first();
    if (!link) {
      res.status(404).json({ error: "Short link not found." });
      return;
    }

    res.json(linkDetails(link));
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

  const link = await db<ShortLink>("short_links").where({ slug }).first();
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

redirects.get(slugRoute, async (req, res, next) => {
  res.set("Cache-Control", "no-store");
  try {
    const link = await findRedirect(req.params.slug);
    if (!link) {
      res.status(404).json({ error: "Short link not found." });
      return;
    }

    if (link.expires_at && link.expires_at.getTime() <= Date.now()) {
      res.status(410).json({ error: "This short link has expired." });
      return;
    }

    res.redirect(302, link.destination_url);
  } catch (error) {
    next(error);
  }
});
