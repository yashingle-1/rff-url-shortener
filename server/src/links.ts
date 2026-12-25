import { randomBytes } from "node:crypto";
import { Router } from "express";
import { db } from "./db/knex";

type ShortLink = {
  slug: string;
  destination_url: string;
  created_at: Date;
};

export const links = Router();
export const redirects = Router();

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

function linkDetails(link: ShortLink) {
  return {
    slug: link.slug,
    destinationUrl: link.destination_url,
    createdAt: link.created_at,
  };
}

links.post("/", async (req, res, next) => {
  const destination = parseDestination(req.body?.url);
  if (!destination) {
    res.status(400).json({ error: "Enter a valid HTTP or HTTPS URL." });
    return;
  }

  try {
    for (let attempt = 0; attempt < 5; attempt++) {
      const slug = randomBytes(6).toString("base64url");
      // Let the database resolve collisions, even when requests arrive together.
      const [link] = await db<ShortLink>("short_links")
        .insert({ slug, destination_url: destination })
        .onConflict("slug")
        .ignore()
        .returning("*");

      if (link) {
        res.status(201).json(linkDetails(link));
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

redirects.get(slugRoute, async (req, res, next) => {
  try {
    const link = await db<ShortLink>("short_links").where({ slug: req.params.slug }).first();
    if (!link) {
      res.status(404).json({ error: "Short link not found." });
      return;
    }

    res.set("Cache-Control", "no-store").redirect(302, link.destination_url);
  } catch (error) {
    next(error);
  }
});
