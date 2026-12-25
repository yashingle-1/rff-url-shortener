import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

const api = new URL(process.env.TEST_API_URL || "http://localhost:8000");
const destination = "https://example.com/flights?city=London%20City#dates";

function request(path, options) {
  return fetch(new URL(path, api), {
    redirect: "manual",
    signal: AbortSignal.timeout(5000),
    ...options,
  });
}

function post(body) {
  return request("/api/links", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
}

const create = (fields = {}) => post(JSON.stringify({ url: destination, ...fields }));

async function readVisits({ slug, visitKey }) {
  const response = await request(`/api/links/${slug}/visits`, {
    headers: { Authorization: `Bearer ${visitKey}` },
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /no-store/);
  return response.json();
}

test("the API can reach the migrated database", async () => {
  const response = await request("/health");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "ok" });
});

test("create, look up and redirect an automatically named link", async () => {
  const created = await create();
  assert.equal(created.status, 201);
  const link = await created.json();
  assert.match(link.slug, /^[a-z0-9_-]{8}$/i);
  assert.equal(link.destinationUrl, destination);
  assert.equal(link.expiresAt, null);
  assert.ok(Number.isFinite(Date.parse(link.createdAt)));

  const lookup = await request(`/api/links/${link.slug}`);
  assert.equal(lookup.status, 200);
  assert.deepEqual(await lookup.json(), link);

  const redirect = await request(`/${link.slug}`);
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.get("location"), destination);
  assert.equal(redirect.headers.get("cache-control"), "no-store");
});

test("reject invalid inputs and report missing links", async () => {
  const invalid = [
    { url: "" },
    { url: "javascript:alert(1)" },
    { slug: "has spaces" },
    { slug: "health" },
    { expiresAt: "2000-01-01T00:00:00Z" },
    { expiresAt: "2090-02-30T00:00:00Z" },
    { trackVisits: "true" },
  ];
  for (const fields of invalid) {
    const response = await create(fields);
    assert.equal(response.status, 400);
    assert.equal(typeof (await response.json()).error, "string");
  }

  const malformed = await post('{"url":');
  assert.equal(malformed.status, 400);
  assert.equal(typeof (await malformed.json()).error, "string");

  const oversized = await post(JSON.stringify({ url: destination, padding: "a".repeat(105_000) }));
  assert.equal(oversized.status, 413);
  assert.equal(typeof (await oversized.json()).error, "string");

  const missing = randomUUID();
  assert.equal((await request(`/api/links/${missing}`)).status, 404);
  assert.equal((await request(`/${missing}`)).status, 404);
});

test("only one concurrent request can claim a custom ending", async () => {
  const slug = `test-${randomUUID()}`;
  const responses = await Promise.all(Array.from({ length: 6 }, () => create({ slug })));
  assert.deepEqual(responses.map(({ status }) => status).sort(), [201, 409, 409, 409, 409, 409]);
  const created = responses.find(({ status }) => status === 201);
  assert.equal((await created.json()).slug, slug);
});

test("a previously opened link stops redirecting once it expires", async () => {
  const deadline = Date.now() + 3500;
  const expiresAt = new Date(deadline).toISOString();
  const created = await create({ expiresAt });
  assert.equal(created.status, 201);
  const link = await created.json();
  assert.equal(link.expiresAt, expiresAt);

  assert.equal((await request(`/${link.slug}`)).status, 302);
  assert.equal((await request(`/${link.slug}`)).status, 302);
  await delay(Math.max(0, deadline - Date.now() + 150));

  const expired = await request(`/${link.slug}`);
  assert.equal(expired.status, 410);
  assert.equal(expired.headers.get("location"), null);
  assert.equal((await request(`/api/links/${link.slug}`)).status, 200);
});

test("keep visit counts private and add concurrent visits correctly", async () => {
  const created = await create({ trackVisits: true });
  assert.equal(created.status, 201);
  const link = await created.json();
  assert.equal(typeof link.visitKey, "string");

  const lookup = await (await request(`/api/links/${link.slug}`)).json();
  assert.equal("visitKey" in lookup || "visits" in lookup, false);
  assert.equal((await request(`/api/links/${link.slug}/visits`)).status, 401);
  assert.equal((await request(`/${link.slug}`, { method: "HEAD" })).status, 302);
  assert.deepEqual(await readVisits(link), { visits: "0" });

  const visits = await Promise.all(Array.from({ length: 8 }, () => request(`/${link.slug}`)));
  assert.ok(visits.every(({ status }) => status === 302));
  assert.deepEqual(await readVisits(link), { visits: "8" });
});
