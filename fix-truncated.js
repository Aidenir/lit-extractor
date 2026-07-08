#!/usr/bin/env node
// Re-fetches stories identified as truncated by the quote-in-regex bug.
// Usage: node fix-truncated.js [truncated-list.txt]
// Reads filenames from the list (tab-separated: pct, words, filename),
// looks up the URL from each file's header, and re-fetches the full content.

import * as fs from 'fs';
import * as path from 'path';
import { fetchStoryContent } from './scraper-lib.js';

const STORIES_DIR = path.resolve('./stories/taboo-sex-stories');
const SEPARATOR = '='.repeat(60);
const LIST_FILE = process.argv[2] || '/tmp/truncated_stories.txt';
const DELAY_MS = 400;

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

function buildHeader(meta, url, totalPages) {
  return [
    `Title: ${meta.title}`,
    `Author: ${meta.author}`,
    `URL: ${url}`,
    `Pages: ${totalPages}`,
    `Description: ${meta.description}`,
    `Rating: ${meta.rating} (${meta.ratingCount} votes)`,
    `Views: ${meta.views}`,
    `Favorites: ${meta.favorites}`,
    `Comments: ${meta.comments}`,
    `Words: ${meta.words}`,
    `Reading Time: ${meta.readingTime} min`,
    `Date: ${meta.dateApproved}`,
    `Tags: ${meta.tags.join(', ')}`,
    meta.series.length ? `Series: ${meta.series.map(s => s.title).join(', ')}` : null,
    meta.isHot ? `Hot: true` : null,
  ].filter(Boolean).join('\n');
}

const lines = fs.readFileSync(LIST_FILE, 'utf-8').trim().split('\n');
const filenames = lines.map(l => l.split('\t')[2]).filter(Boolean);

console.log(`Re-fetching ${filenames.length} truncated stories...`);

let fixed = 0, skipped = 0, errors = 0;
const startTime = Date.now();

for (let i = 0; i < filenames.length; i++) {
  const fname = filenames[i];
  const filepath = path.join(STORIES_DIR, fname);

  if (!fs.existsSync(filepath)) {
    skipped++;
    continue;
  }

  const raw = fs.readFileSync(filepath, 'utf-8');
  const urlMatch = raw.match(/^URL:\s*(.+)$/m);
  if (!urlMatch) { skipped++; continue; }
  const slugMatch = urlMatch[1].trim().match(/\/s\/(.+?)$/);
  if (!slugMatch) { skipped++; continue; }
  const slug = slugMatch[1];

  const elapsed = Math.round((Date.now() - startTime) / 1000);
  const eta = i > 0 ? Math.round((elapsed / i) * (filenames.length - i)) : '?';
  process.stdout.write(`[${i + 1}/${filenames.length}] ${fname.substring(0, 60)}... `);

  try {
    const storyData = await fetchStoryContent(slug);
    if (!storyData.content || storyData.content.trim().length === 0) {
      console.log('EMPTY');
      errors++;
      continue;
    }
    const header = buildHeader(storyData, urlMatch[1].trim(), storyData.totalPages);
    fs.writeFileSync(filepath, `${header}\n\n${SEPARATOR}\n\n${storyData.content}`, 'utf-8');
    console.log(`OK (${storyData.words} words, ${storyData.totalPages}p) eta=${eta}s`);
    fixed++;
    await sleep(DELAY_MS);
  } catch (err) {
    console.log(`ERROR: ${err.message}`);
    errors++;
    await sleep(DELAY_MS);
  }
}

console.log(`\nDone. Fixed: ${fixed}, Skipped: ${skipped}, Errors: ${errors}`);
