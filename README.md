# Story Reader

A simple web app built with Arrow.js that extracts and displays stories as continuous text.

## Features

- Input box for story URLs
- Automatic page detection and fetching
- Uses CORS proxy (api.cors.lol) to fetch content
- Displays story as one continuous text
- Progress indicator during loading

## Setup

1. Install dependencies:
```bash
npm install
```

2. Run development server:
```bash
npm run dev
```

3. Build for production:
```bash
npm run build
```

4. Preview production build:
```bash
npm run preview
```

## Usage

1. Open the app in your browser
2. Paste a story URL
3. Click "Extract Story" or press Enter
4. The app will fetch all pages and display the complete story

## Technology Stack

- **Arrow.js** - Reactive UI framework
- **Vite** - Build tool and dev server
- **CORS Proxy** - api.cors.lol for fetching cross-origin content

## Deploying to GitHub Pages

This project includes a GitHub Actions workflow for automatic deployment to GitHub Pages.

### Setup Steps:

1. **Push your code to GitHub** (if you haven't already):
   ```bash
   git add .
   git commit -m "Initial commit"
   git push origin main
   ```

2. **Enable GitHub Pages**:
   - Go to your repository on GitHub
   - Click **Settings** → **Pages**
   - Under **Source**, select **GitHub Actions**
   - Save the settings

3. **Configure the base path** (if needed):
   - If your repository is named `lit-extractor` and you want it at `username.github.io/lit-extractor/`, update `vite.config.js`:
     ```js
     const base = '/lit-extractor/';
     ```
   - If it's a user/organization page (`username.github.io`), keep it as `/`

4. **Push to trigger deployment**:
   - The GitHub Actions workflow will automatically build and deploy when you push to the `main` branch
   - You can also manually trigger it from the **Actions** tab

5. **Access your site**:
   - After deployment completes, your site will be available at:
     - `https://username.github.io/lit-extractor/` (project page)
     - or `https://username.github.io/` (user/organization page)

### Manual Deployment (Alternative):

If you prefer to deploy manually:

1. Build the project:
   ```bash
   npm run build
   ```

2. Push the `dist` folder to the `gh-pages` branch:
   ```bash
   git subtree push --prefix dist origin gh-pages
   ```

3. Configure GitHub Pages to use the `gh-pages` branch in repository settings.
