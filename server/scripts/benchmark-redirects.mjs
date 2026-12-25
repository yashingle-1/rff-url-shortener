import { performance } from "node:perf_hooks";

const api = new URL(process.argv[2] ?? "http://localhost:8000");
const destination = "https://example.com/linkfold-benchmark";
const samples = 200;
const concurrency = 10;

async function runBatch(items, work) {
  let next = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (next < items.length) {
      const index = next++;
      await work(items[index]);
    }
  }));
}

async function createLink() {
  const response = await fetch(new URL("/api/links", api), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: destination }),
    signal: AbortSignal.timeout(5000),
  });
  const { slug } = await response.json();
  if (response.status !== 201 || typeof slug !== "string") {
    throw new Error(`Could not set up benchmark links (HTTP ${response.status}).`);
  }
  return slug;
}

async function measure(label, slugs) {
  const timings = [];
  let failures = 0;
  const batchStart = performance.now();

  await runBatch(slugs, async (slug) => {
    const start = performance.now();
    try {
      const response = await fetch(new URL(`/${slug}`, api), {
        redirect: "manual",
        signal: AbortSignal.timeout(5000),
      });
      await response.arrayBuffer();
      if (response.status === 302 && response.headers.get("location") === destination) {
        timings.push(performance.now() - start);
      } else {
        failures++;
      }
    } catch {
      failures++;
    }
  });

  const seconds = (performance.now() - batchStart) / 1000;
  timings.sort((a, b) => a - b);
  const percentile = (share) => timings[Math.ceil(share * timings.length) - 1]?.toFixed(2) ?? "—";
  return {
    run: label,
    requests: slugs.length,
    failures,
    "p50 (ms)": percentile(0.5),
    "p95 (ms)": percentile(0.95),
    "successful requests/s": Math.round(timings.length / seconds),
  };
}

try {
  const slugs = [];
  await runBatch(Array.from({ length: samples }), async () => slugs.push(await createLink()));
  console.log(`Testing ${samples} redirects per pass with up to ${concurrency} requests in flight.`);
  // New links enter the cache on their first redirect, so a second pass can reuse them.
  const first = await measure("First visit", slugs);
  const repeat = await measure("Repeat visit", slugs);
  console.table([first, repeat]);
  if (first.failures || repeat.failures) process.exitCode = 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
