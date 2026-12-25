import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

const api = new URL(process.env.TEST_API_URL || "http://localhost:8000");
const secondApi = process.env.TEST_SECOND_API_URL;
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

function deactivate(slug, key, disabled = true) {
  return request(`/api/links/${slug}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...(key && { Authorization: `Bearer ${key}` }) },
    body: JSON.stringify({ disabled }),
  });
}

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
  const { managementKey, ...link } = await created.json();
  assert.match(managementKey, /^[a-z0-9_-]{43}$/i);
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

test("reject a direct self-redirect and allow a different link on the same host", async () => {
  const slug = `test-${randomUUID()}`;
  const ownAddress = new URL(`/${slug}/?source=test#details`, api);
  const rejected = await create({ slug, url: ownAddress.href });
  assert.equal(rejected.status, 400);
  assert.match((await rejected.json()).error, /own address/);

  const differentAddress = new URL(`/${randomUUID()}`, api);
  assert.equal((await create({ slug, url: differentAddress.href })).status, 201);
  const redirect = await request(`/${slug}`);
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.get("location"), differentAddress.href);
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
  assert.equal("visitKey" in lookup || "managementKey" in lookup || "visits" in lookup, false);
  assert.equal((await request(`/api/links/${link.slug}/visits`)).status, 401);
  assert.equal((await request(`/${link.slug}`, { method: "HEAD" })).status, 302);
  assert.deepEqual(await readVisits(link), { visits: "0" });

  const visits = await Promise.all(Array.from({ length: 8 }, () => request(`/${link.slug}`)));
  assert.ok(visits.every(({ status }) => status === 302));
  assert.deepEqual(await readVisits(link), { visits: "8" });
});

test("only the management key for this link can deactivate it", async () => {
  const link = await (await create({ trackVisits: true })).json();
  const anotherLink = await (await create()).json();
  for (const key of [undefined, link.visitKey, anotherLink.managementKey]) {
    assert.equal((await deactivate(link.slug, key)).status, 401);
  }
  assert.equal((await deactivate(link.slug, link.managementKey, false)).status, 400);
  assert.equal((await request(`/${link.slug}`)).status, 302);
});

test("deactivation evicts a cached redirect even with visit counting off", async () => {
  for (const trackVisits of [false, true]) {
    const link = await (await create({ trackVisits })).json();
    for (let i = 0; i < 2; i++) assert.equal((await request(`/${link.slug}`)).status, 302);

    const response = await deactivate(link.slug, link.managementKey);
    assert.equal(response.status, 200);
    const { disabledAt } = await response.json();
    assert.ok(Number.isFinite(Date.parse(disabledAt)));

    const redirects = await Promise.all(Array.from({ length: 5 }, () => request(`/${link.slug}`)));
    for (const redirect of redirects) {
      assert.equal(redirect.status, 410);
      assert.equal(redirect.headers.get("location"), null);
    }
    assert.equal((await request(`/${link.slug}`, { method: "HEAD" })).status, 410);
    assert.deepEqual(await (await deactivate(link.slug, link.managementKey)).json(), { disabledAt });
    const details = await (await request(`/api/links/${link.slug}`)).json();
    assert.equal(details.disabledAt, disabledAt);
    if (trackVisits) assert.deepEqual(await readVisits(link), { visits: "2" });
  }
});

test("deactivation is immediately visible on a second API in database mode", { skip: !secondApi }, async () => {
  const created = await create({ trackVisits: false });
  assert.equal(created.status, 201);
  const link = await created.json();
  const address = new URL(`/${link.slug}`, secondApi);
  assert.equal((await request(address)).status, 302);
  assert.equal((await request(address)).status, 302);

  assert.equal((await deactivate(link.slug, link.managementKey)).status, 200);
  const redirect = await request(address);
  assert.equal(redirect.status, 410);
  assert.equal(redirect.headers.get("location"), null);
});
