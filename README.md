# Linkfold

**Long links. Cut short.** Paste a URL, give it a name worth sharing, and copy the result. Set an expiry for a limited offer, add campaign tags for a newsletter, or download a QR code for print.

Built on the Reward Flight Finder take-home starter with React, Express, and PostgreSQL.

![Linkfold on desktop, with a short link ready to copy and a history of active and deactivated links](docs/images/linkfold-desktop.png)

[Run locally](#run-locally) · [Try the workflow](#try-the-workflow) · [Architecture](#architecture) · [Benchmark](#redirect-benchmark) · [Tests](#verify-the-app)

## Run locally

Open the project root with Docker running:

```sh
docker compose up --build
```

Open [Linkfold on port 3000](http://localhost:3000). Compose starts PostgreSQL, applies the migrations, and waits for the API to reach the database before starting the frontend. A fresh checkout runs with the same defaults documented in [`.env.example`](.env.example). Copy the example to a root `.env` to override settings. The local `.env` is ignored by Git.

<details>
<summary>Ports, local database, and environment settings</summary>

Use this Compose stack on a trusted development machine. It publishes development ports and uses sample database and admin credentials.

- **Frontend** [localhost:3000](http://localhost:3000). **API** [localhost:8000/health](http://localhost:8000/health).
- **pgAdmin** [localhost:5050](http://localhost:5050), with `admin@example.com` and `pass`. In its database connection, use host `db`, port `5432`, database `rff`, and username and password `rff`.
- **MailHog** [localhost:8025](http://localhost:8025) is the starter's email test inbox. Linkfold does not send email.
- The browser uses port `8000` on the frontend's hostname by default. To point it at a different API origin, set `VITE_API_URL` in `.env` and recreate the frontend. If Express sits behind a proxy, set `PUBLIC_API_ORIGIN` to the public short-link origin so the API can recognize its own addresses.
- The one-API Compose stack enables the in-memory redirect cache. For multiple API processes, set `REDIRECT_CACHE_MODE=database` on **every** process so they all check PostgreSQL before redirecting. Running the API outside Compose uses database mode by default.
- `docker compose down` stops the app and keeps saved links in the PostgreSQL volume.

</details>

## Try the workflow

1. **Shorten a link.** Paste `https://example.com/flights`, press **Shorten link**, then copy or open the result. Linkfold generates an eight-character ending by default.
2. **Make it yours.** Open **Link options** to choose a custom ending, add an expiry using your browser's time zone, or preview campaign tags before saving. The expiry field asks you to choose another time if a clock change skips or repeats the time you entered. When a link expires, the creation result and history both stop offering share actions.
3. **Share it and come back.** Download the QR code or find the link in **Recent links**. Each entry is saved separately in this browser, so two tabs can create links without replacing each other's entries or management keys. Previously saved entries still appear. If you turned on **Count visits**, you can open the private total from the same list.
4. **Turn a link off.** Open **Manage → Deactivate link** in Recent links. It permanently stops the redirect and keeps any visit total available. Links created before this feature keep working under their existing settings but have no management key.

### Share or turn off a link from your phone

<img src="docs/images/qr-mobile.png" alt="Mobile QR sharing dialog showing a scannable code and a Download PNG button" width="300" />
<img src="docs/images/manage-mobile.png" alt="Mobile Manage link dialog asking the owner to confirm permanent deactivation" width="300" />

A QR code contains the short address. To scan it on another device, use an API origin that device can reach. A `localhost` address only opens on the machine running the app.

<details>
<summary>See the campaign tag preview</summary>

<img src="docs/images/campaign-options.png" alt="Link options showing a custom ending, campaign tags, a destination preview, and the Count visits checkbox" width="480" />

</details>

## Architecture

Vite serves the React app on port `3000`. The app calls Express directly on port `8000`. Visitors opening a short address also go directly to Express, which returns the destination in a `302` response for an active link.

```mermaid
flowchart TD
    Author["Creator's browser<br/>React and QR generation"]
    History["Browser storage<br/>Recent links and private keys"]
    Visitor["Visitor's browser"]
    Destination["Destination website"]

    subgraph Compose["Docker Compose · local development"]
        Frontend["Vite frontend · port 3000"]
        Migration["Knex migration service"]
        subgraph Backend["Express process · port 8000"]
            API["Link API, health and redirects"]
            Cache["Optional in-memory redirect cache"]
        end
        DB[("PostgreSQL<br/>Links, status and visit totals")]
    end

    Frontend -->|Serves the app| Author
    Author <-->|History| History
    Author <-->|Links, visits and management| API
    Visitor <-->|Short URL request and redirect response| API
    Visitor -->|Follows redirect| Destination
    API <-->|Redirect lookup| Cache
    API <-->|Reads and writes| DB
    Migration -->|Applies schema before API starts| DB
```

- **Redirects go straight to Express.** In single-process mode, it checks its cache first and reads PostgreSQL on a miss. The cache holds up to 1,000 destinations for up to 60 seconds, capped by each link's expiry. Database mode reads PostgreSQL on every request. Missing links return `404`. Expired and deactivated links return `410`, as do old links that point directly to their own short address.
- **PostgreSQL is the source of truth.** It enforces unique endings, so simultaneous requests cannot claim the same one. Restarting the API clears the cache, and the next request reloads the record from the database.
- **Visit counting is opt-in.** A tracked GET redirect attempts an atomic database increment. Ordinary redirects skip the write. The public link lookup does not return the count or key. Clearing browser storage removes the UI's saved key.
- **Deactivation requires a separate management key.** PostgreSQL saves when the link was deactivated. The single-process cache evicts that link before the API replies. In database mode, requests to any API instance see the saved state after deactivation succeeds. The creator's browser saves the management key with the recent link.
- **Campaign tags and QR images are assembled in the browser.** The API stores the full tagged destination. Opening the short link sends the visitor to that destination.

## Redirect benchmark

In one local run in single-process cache mode, with the API on Windows and PostgreSQL in Docker, the median redirect dropped from **21.70 ms to 5.05 ms** on repeat visits. All 400 redirects succeeded, with 200 database lookups across both passes.

| Pass | Requests | Median | 95th percentile | Successful requests/sec |
| --- | ---: | ---: | ---: | ---: |
| First visit | 200 | 21.70 ms | 54.43 ms | 370 |
| Repeat visit | 200 | 5.05 ms | 10.26 ms | 1,765 |

Run `node server/scripts/benchmark-redirects.mjs` with the app running and Node.js 20 or newer. The script creates 200 links with visit counting off, then requests each link twice in two separate passes with up to ten requests in flight. It checks every `302` and its destination without following the redirect. Pass an API origin as the first argument to target another development instance. Timings vary by machine and deployment.

## Verify the app

With Docker Compose running and Node.js 20 or newer installed:

```sh
npm --prefix server run test:integration
```

The tests create sample links against the running API and database. They cover health, creation and redirection, input validation, direct redirect loops, competing requests for the same ending, expiration, private visit counts, and deactivation. Set `TEST_API_URL` to target another local instance. To run the cross-instance deactivation check, run two APIs in database mode against the same PostgreSQL database and also set `TEST_SECOND_API_URL` to the second origin.

## API reference

The local API is at `http://localhost:8000`.

| Request | Response |
| --- | --- |
| `GET /health` | `200` when the migrated database is reachable, or `503`. |
| `POST /api/links` | `201` with link details, `400` for invalid input, or `409` for a duplicate custom ending. |
| `GET /api/links/:slug` | Link details, or `404` when missing. |
| `PATCH /api/links/:slug` | Accepts `{ "disabled": true }` and returns `200` with `disabledAt`. A missing or incorrect management key returns `401`. |
| `GET /api/links/:slug/visits` | A private total such as `{ "visits": "12" }`, or `401` for a missing or incorrect key. |
| `GET /:slug` | `302` with the destination, `404` when missing, or `410` when expired or deactivated. |

Creation accepts a `url`, an optional `slug`, and an optional future `expiresAt` with a time-zone offset or `Z`. Creation and lookup return `slug`, `destinationUrl`, `createdAt`, `expiresAt`, and `disabledAt`. Unset expiration and deactivation dates are `null`.

Creation returns a `managementKey` once. Use `Authorization: Bearer <managementKey>` to deactivate that link. To count visits, include `"trackVisits": true` at creation and use `Authorization: Bearer <visitKey>` when requesting the count. The visit key grants read access to the count only. Counts remain readable after expiration or deactivation.

## Project layout

- [`client/`](client/) contains the React UI, browser history, and QR sharing.
- [`server/`](server/) contains the Express API, database migrations, tests, and benchmark.
- [`docker-compose.yml`](docker-compose.yml) configures the development stack.

To create a migration, install the server dependencies and run `npm --prefix server run migration:new -- "your migration name"`. Knex adds the timestamp prefix and Compose applies new migrations at startup.
