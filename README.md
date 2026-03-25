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
