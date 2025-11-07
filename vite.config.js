import { defineConfig } from 'vite';

// GitHub Pages base path - change this if your repo name is different
// For user/organization pages (username.github.io), use '/'
// For project pages (username.github.io/repo-name), use '/repo-name/'
const base = process.env.GITHUB_PAGES_BASE || '/';

export default defineConfig({
  base: base,
  server: {
    host: '0.0.0.0',
    port: 5173
  },
  build: {
    outDir: 'dist',
    rollupOptions: {
      input: {
        main: './index.html'
      }
    }
  }
});
