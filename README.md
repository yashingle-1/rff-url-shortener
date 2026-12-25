# Linkfold

Linkfold is a URL shortener built on the Reward Flight Finder take-home starter. Create a shareable link, give it a custom ending, or set a time for it to expire. You can also download a QR code, add campaign tags, and opt in to a private visit count.

## Run locally

From the project root, run `docker compose up --build` and open [Linkfold](http://localhost:3000). The first launch creates the database tables automatically. Try shortening `https://example.com`, copying the result, and opening it in another tab.

- **Link options** holds custom endings, expiration, and campaign tags. Expiration uses the time zone of your browser. Campaign tags use standard UTM parameters and can be read by analytics on the destination site.
- **Recent links** shows up to 50 links created in this browser. Your recent list belongs to this browser. The links themselves live in PostgreSQL and survive container restarts.
- **QR code** opens a preview and downloads a PNG. A short link on `localhost` can only open on the computer running the app. A code meant to be scanned on another device needs a short-link origin that device can reach.
- **Count visits** in **Link options** enables a private total for the new link. Open **Visits** from **Recent links** to see it. Opening the link again adds another visit. The browser keeps the key alongside the recent entry, so clearing browser storage or losing that entry also removes access from the app. Existing links don't gain a count retroactively.

The root `.env.example` lists the local settings. Docker Compose uses the same defaults on a fresh checkout, or you can copy the example to `.env` to override them. The API defaults to port 8000 on the same hostname as the page. To use a different API origin, set `VITE_API_URL` in `.env` and run `docker compose up -d --force-recreate frontend`. Use `docker compose down` to stop the stack and keep the saved links.

The starter's development tools remain available at [pgAdmin](http://localhost:5050) and [MailHog](http://localhost:8025). Sign into the local pgAdmin website with `admin@example.com` / `pass`. PostgreSQL uses `rff` for the database name, username, and password. If you register the server manually inside pgAdmin, use `db` as the host and `5432` as the port.

## How it works

1. The React screen sends the destination and any custom ending or expiration to the Express API. When campaign tags are set, the screen adds them to the destination before submitting. The QR image is generated in the browser from the short address.
2. The API validates the request and saves the link in PostgreSQL. The short ending is the unique key, so two requests cannot claim the same name. Automatically generated endings are eight characters long.
3. When someone opens a short link, the API checks its in-memory cache, reads PostgreSQL on a miss, and sends a temporary redirect. Each server process keeps up to 1,000 recent destinations for up to 60 seconds. A link's expiration can shorten that time, and the API checks expiration before every redirect.
4. If visit counting is enabled, PostgreSQL adds one to the total before the redirect. If that write fails, an active link can still redirect. The count stores a total only, without visitor details. Ordinary redirects skip the write.

The cache is local to each server process. Each can restart with an empty cache because PostgreSQL keeps the original records. The browser's recent list is separate and does not require an account.

## API

The local API is at `http://localhost:8000`.

| Request | Response |
| --- | --- |
| `GET /health` | Returns `200` once the API can reach the migrated database, or `503` while it is unavailable. |
| `POST /api/links` | Creates a link and returns `201` with its details. |
| `GET /api/links/:slug` | Returns its details, including expiration, or `404`. |
| `GET /api/links/:slug/visits` | Returns a private total as `{ "visits": "12" }` with a valid access key. A missing or incorrect key returns `401`. |
| `GET /:slug` | Redirects with `302`, returns `404` if missing, or `410` if expired. |

For creation, send JSON with a `url` and optionally a `slug` and a future `expiresAt` with a time-zone offset or `Z`.

```json
{
  "url": "https://example.com/flights?utm_source=newsletter",
  "slug": "summer-flights",
  "expiresAt": "2090-07-01T12:00:00Z"
}
```

Successful creation and lookup return `slug`, `destinationUrl`, `createdAt`, and `expiresAt`. The last field is `null` if no expiration was set. Invalid creation requests return `400` and a duplicate custom ending returns `409`.

Send `"trackVisits": true` to enable visit counting. Creation returns a `visitKey` once. Keep it private and send it as `Authorization: Bearer <visitKey>` to the visits endpoint. The public lookup returns the link details without the key or count. Counts remain readable after a link expires.

## Verify the app

With Docker Compose running and Node.js 20 or newer installed, run the API integration tests from the project root:

```sh
npm --prefix server run test:integration
```

The tests create sample links and exercise the real API and database. They check automatic and custom endings, redirects, invalid input, simultaneous requests, expiration after a link has been opened, and private visit counts. Set `TEST_API_URL` to test a different local instance. For a browser check, shorten a URL, copy it, open it in another tab, and confirm that it appears under **Recent links** after reloading.

## Database changes

To create a migration, install the server dependencies and run `npm --prefix server run migration:new -- "your migration name"`. Knex generates the timestamp prefix. Docker Compose applies new migrations at startup through the `db-migration` service.

## Redirect benchmark

With the app running and Node.js 20 or newer installed, run:

```sh
node server/scripts/benchmark-redirects.mjs
```

You can pass another API origin as the first argument. Use a development database because each run saves 200 benchmark links with visit counting off. The script times one redirect per link and then repeats the same requests with up to ten in flight. It checks the status and destination of every redirect without visiting the destination site.

One local run with the API on Windows and PostgreSQL in Docker produced these results:

| Redirect pass | Requests | Median | 95th percentile | Successful requests per second |
| --- | ---: | ---: | ---: | ---: |
| First visit | 200 | 21.70 ms | 54.43 ms | 370 |
| Repeat visit | 200 | 5.05 ms | 10.26 ms | 1,765 |

All 400 redirects succeeded. PostgreSQL recorded 200 link lookups across both passes. These timings describe this local run and will vary by machine and deployment.

## Project layout

- `client/` contains the React screen, browser history, and QR sharing.
- `server/` contains the API, database migrations, and benchmark.
- `docker-compose.yml` starts the frontend, API, and database together.
