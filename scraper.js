#!/usr/bin/env node
import * as fs from 'fs';
import * as path from 'path';
import { scrapeCategory, updateMetadata, fixPages } from './scraper-lib.js';

const PROGRESS_FILE = path.resolve('./scraper-progress.json');

function writeProgressFile(data) {
  try { fs.writeFileSync(PROGRESS_FILE, JSON.stringify({ ...data, updatedAt: Date.now() })); } catch {}
}
function clearProgressFile() {
  try { fs.unlinkSync(PROGRESS_FILE); } catch {}
}
async function triggerReindex() {
  try {
    const res = await fetch('http://localhost:3001/api/reindex', { method: 'POST' });
    if (res.ok) { const d = await res.json(); console.log(`Server reindexed (${d.count} stories)`); }
  } catch { console.log('Server not running, skipping reindex'); }
}

function logProgress(data) {
  writeProgressFile(data);
  if (data.phase === 'done') return;
  if (data.phase === 'discovering') {
    process.stdout.write(`  [${data.letter}] Page ${data.page}/${data.pageCount}... ${data.storiesFound} stories\n`);
  } else {
    process.stdout.write(`  [${data.current}/${data.total}] "${data.item}"...\n`);
  }
}

const args = process.argv.slice(2);
const updateMetaFlag = args.includes('--update-metadata');
const fixPagesFlag = args.includes('--fix-pages');
const filteredArgs = args.filter(a => !a.startsWith('--'));

if (filteredArgs.length === 0) {
  console.log('Usage: node scraper.js <category-slug> [output-dir]');
  console.log('       node scraper.js <category-slug> --update-metadata');
  console.log('       node scraper.js <category-slug> --fix-pages');
  console.log('Example: node scraper.js taboo-sex-stories ./stories/taboo');
  process.exit(1);
}

const categorySlug = filteredArgs[0];
const outputDir = filteredArgs[1] || `./stories/${categorySlug}`;
const opts = { onProgress: logProgress };

try {
  if (fixPagesFlag) {
    const result = await fixPages(outputDir, opts);
    console.log(`\nDone. Fixed: ${result.fixed}, Skipped: ${result.skipped}, Errors: ${result.errors}`);
  } else if (updateMetaFlag) {
    const result = await updateMetadata(outputDir, opts);
    console.log(`\nDone. Updated: ${result.updated}, Skipped: ${result.skipped}, Errors: ${result.errors}`);
  } else {
    const result = await scrapeCategory(categorySlug, outputDir, opts);
    console.log(`\nDone. Found: ${result.totalStoriesFound}, Fetched: ${result.fetched}, Skipped: ${result.skipped}, Errors: ${result.errors}`);
  }
  clearProgressFile();
  await triggerReindex();
} catch (err) {
  clearProgressFile();
  console.error('Fatal error:', err.message);
  process.exit(1);
}
