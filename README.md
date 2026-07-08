# lit-extractor

Tools for extracting and reading stories from Literotica.

## Web App

A browser-based reader built with Arrow.js that extracts and displays stories as continuous text.

### Setup

```bash
npm install
npm run dev
```

### Usage

1. Open the app in your browser
2. Paste a story URL
3. Click "Extract Story" or press Enter
4. The app will fetch all pages and display the complete story

### Tech Stack

- **Arrow.js** - Reactive UI framework
- **Vite** - Build tool and dev server
- **CORS Proxy** - api.cors.lol for fetching cross-origin content

## Running the Server with Docker

The Express server (`server.js`) serves the reader UI and an API backed by the
scraped stories in `./stories`. To run it in a container:

```bash
# Unpack the bundled stories archive first (if you haven't already)
npm run unpack-stories

# Build and start
docker compose up -d
```

The app is then available at http://localhost:3001 (override the host port with
`PORT=8080 docker compose up -d`).

- `./stories` on the host is bind-mounted into the container, so existing
  downloads are served and any new scrapes persist on the host.
- JSON state (bookmarks, progress, history, read, reading-lists) is stored in
  the `app-data` named volume.

```bash
docker compose logs -f   # view logs
docker compose down      # stop
```

### Automatic new-story refresh

The server periodically polls each category's **"new stories" feed** — the
category landing page (`/c/<slug>`), a single request that lists the most
recently published stories — and fetches only the ones not already on disk.
This is far lighter than crawling every alphabetical listing page. Newly
fetched stories are added to the in-memory index incrementally (no full
rebuild), and progress is reported through the same `/api/scraper/progress`
endpoint as manual scrapes. Scheduled runs never collide with a manual task.

The landing page shows when the catalog was last refreshed and how many new
stories the most recent refresh pulled in.

Configure it with environment variables:

- `REFRESH_ENABLED` — set to `false` to disable the scheduler (default: enabled).
- `REFRESH_INTERVAL_MIN` — minutes between refreshes (default: `60`, minimum `5`).

You can also trigger a refresh on demand:

```bash
curl -X POST http://localhost:3001/api/scraper/refresh   # start now
curl http://localhost:3001/api/scraper/refresh            # last run summary
```

> The feed surfaces roughly the newest ~10 stories per category. Polling hourly
> reliably catches everything for normal publish volumes; if a category gets a
> large burst within a single interval, lower `REFRESH_INTERVAL_MIN` or run a
> full `node scraper.js <slug>` crawl to backfill.

## CLI Scraper

A Node.js script that bulk-downloads all stories from a given category.

### Usage

```bash
node scraper.js <category-slug> [output-dir]
```

The output directory defaults to `./stories/<category-slug>`. Stories are saved as individual `.txt` files, and already-downloaded stories are skipped on subsequent runs.

### Example

```bash
node scraper.js taboo-sex-stories ./stories/taboo
```

## Deploying the Web App to GitHub Pages

1. Enable GitHub Pages in your repository settings (Settings > Pages > Source: GitHub Actions)
2. If needed, update the base path in `vite.config.js`:
   ```js
   const base = '/lit-extractor/';
   ```
3. Push to `main` to trigger automatic deployment via GitHub Actions
