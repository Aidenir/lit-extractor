import fetch from 'node-fetch';
import * as fs from 'fs';
import * as path from 'path';

const BASE_URL = 'https://www.literotica.com';
const STORY_API = 'https://literotica.com/api/3/stories';
const DELAY_MS = 300;
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function fetchWithTimeout(url, opts = {}, ms = 30000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return fetch(url, { ...opts, signal: controller.signal }).finally(() => clearTimeout(timer));
}

function sanitizeFilename(name) {
  return name.replace(/[<>:"/\\|?*]/g, '_').replace(/\s+/g, ' ').trim().substring(0, 200);
}

function extractStoriesFromPage(html) {
  const subIdx = html.indexOf('submissionsByLetterData');
  if (subIdx === -1) return [];

  const afterSub = html.substring(subIdx);
  const refMatch = afterSub.match(/\$R\[\d+\]=\(\$R\[(\d+)\]/);
  if (!refMatch) return [];

  const promiseRef = refMatch[1];
  // The data is delivered via a resolve call: $R[<n>]($R[<promiseRef>], <data>).
  // The leading $R[<n>] index changes between site bundle builds (it was 26,
  // now 22), so match it dynamically rather than hardcoding the number.
  const resolveMatch = html.match(new RegExp(`\\$R\\[\\d+\\]\\(\\$R\\[${promiseRef}\\],`));
  if (!resolveMatch) return [];

  const afterResolve = html.substring(resolveMatch.index + resolveMatch[0].length);
  if (afterResolve.startsWith('null)')) return [];

  let depth = 1;
  let endIdx = 0;
  for (let i = 0; i < afterResolve.length && depth > 0; i++) {
    if (afterResolve[i] === '(') depth++;
    else if (afterResolve[i] === ')') depth--;
    endIdx = i;
  }

  const dataBlock = afterResolve.substring(0, endIdx);
  const pattern = /title:"([^"]+)",type:"story",url:"([^"]+)"/g;
  const stories = [];
  const seen = new Set();
  let match;

  while ((match = pattern.exec(dataBlock)) !== null) {
    const [, title, url] = match;
    if (!seen.has(url)) {
      seen.add(url);
      stories.push({ url, title });
    }
  }

  return stories;
}

async function fetchCategoryPage(categorySlug, letter, page) {
  const pageSuffix = page === 1 ? '' : `-${page}`;
  const url = `${BASE_URL}/c/${categorySlug}/${letter}${pageSuffix}`;

  const response = await fetchWithTimeout(url, {
    headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml' },
  });

  if (!response.ok) {
    if (response.status === 404) return [];
    throw new Error(`HTTP ${response.status} for ${url}`);
  }

  const html = await response.text();
  return extractStoriesFromPage(html);
}

function extractPageTextFromHtml(html) {
  const match = html.match(/pageText:"((?:[^"\\]|\\[\s\S])*)"(?:,|\})/);
  if (!match) return '';
  return match[1]
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\r/g, '\r')
    .replace(/\\n/g, '\n')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\');
}

export async function fetchStoryContent(storySlug) {
  const apiRes = await fetchWithTimeout(`${STORY_API}/${storySlug}?page=1`, {
    headers: { 'User-Agent': UA, 'Accept': 'application/json' },
  });
  if (!apiRes.ok) throw new Error(`HTTP ${apiRes.status} for story ${storySlug}`);
  const apiData = await apiRes.json();

  const totalPages = apiData.meta?.pages_count || 1;
  const s = apiData.submission || {};
  const tags = (s.tags || []).filter(t => !t.is_banned).map(t => t.tag);
  const meta = {
    title: s.title || storySlug,
    author: s.authorname || 'Unknown',
    description: s.description || '',
    category: s.category_info?.pageUrl || '',
    rating: s.rate_all || 0,
    ratingCount: s.rate_count || 0,
    views: s.view_count || 0,
    favorites: s.favorite_count || 0,
    comments: s.comment_count || 0,
    words: s.words_count || 0,
    readingTime: s.reading_time || 0,
    dateApproved: s.date_approve || '',
    isHot: s.is_hot || false,
    tags,
    series: (Array.isArray(s.series) ? s.series : []).map(sr => ({ title: sr.title, url: sr.url })),
  };

  let allText = '';
  for (let page = 1; page <= totalPages; page++) {
    const htmlRes = await fetchWithTimeout(`${BASE_URL}/s/${storySlug}?page=${page}`, {
      headers: { 'User-Agent': UA },
    });
    if (!htmlRes.ok) throw new Error(`HTTP ${htmlRes.status} for story HTML ${storySlug} page ${page}`);
    const html = await htmlRes.text();
    const pageText = extractPageTextFromHtml(html);

    if (pageText) {
      if (allText) allText += '\n\n<!-- PAGE_BREAK -->\n\n';
      allText += pageText;
    }

    if (page < totalPages) await sleep(DELAY_MS);
  }

  return { ...meta, content: allText, totalPages };
}

async function fetchStoryMeta(storySlug) {
  const url = `${STORY_API}/${storySlug}?page=1`;
  const response = await fetchWithTimeout(url, {
    headers: { 'User-Agent': UA, 'Accept': 'application/json' },
  });

  if (!response.ok) throw new Error(`HTTP ${response.status} for ${storySlug}`);

  const data = await response.json();
  const s = data.submission || {};
  const tags = (s.tags || []).filter(t => !t.is_banned).map(t => t.tag);
  const totalPages = data.meta?.pages_count || 1;

  return {
    title: s.title || storySlug,
    author: s.authorname || 'Unknown',
    description: s.description || '',
    category: s.category_info?.pageUrl || '',
    rating: s.rate_all || 0,
    ratingCount: s.rate_count || 0,
    views: s.view_count || 0,
    favorites: s.favorite_count || 0,
    comments: s.comment_count || 0,
    words: s.words_count || 0,
    readingTime: s.reading_time || 0,
    dateApproved: s.date_approve || '',
    isHot: s.is_hot || false,
    tags,
    series: (Array.isArray(s.series) ? s.series : []).map(sr => ({ title: sr.title, url: sr.url })),
    totalPages,
  };
}

async function fetchCategoryLetters(categorySlug) {
  const url = `${BASE_URL}/c/${categorySlug}/*`;
  const response = await fetchWithTimeout(url, {
    headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml' },
  });

  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const html = await response.text();

  const letterPattern = /\["([a-z]?)",(\d+)\]/g;
  const letters = [];
  let match;
  while ((match = letterPattern.exec(html)) !== null) {
    const [, letter, pageCount] = match;
    if (parseInt(pageCount) > 0) {
      letters.push({ letter: letter || '*', pageCount: parseInt(pageCount) });
    }
  }

  if (letters.length === 0) return [{ letter: '*', pageCount: 1 }];
  return letters;
}

// Fetch the category landing page (a single request) and extract the recently
// published stories it embeds, newest first. Far lighter than crawling every
// alphabetical listing page. Results are scoped to this category's numeric id
// so cross-category stories in the page's sliders are excluded.
export async function fetchCategoryFeed(categorySlug) {
  const url = `${BASE_URL}/c/${categorySlug}`;
  const response = await fetchWithTimeout(url, {
    headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml' },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);
  const html = await response.text();

  // Derive this category's numeric id as the most frequent `category:N` on the
  // page: the landing page is overwhelmingly its own category's stories, while
  // cross-category sliders contribute only scattered other ids. This is far more
  // robust than matching a fixed serialization order.
  const catCounts = {};
  for (const m of html.matchAll(/category:(\d+)/g)) catCounts[m[1]] = (catCounts[m[1]] || 0) + 1;
  const cid = Object.entries(catCounts).sort((a, b) => b[1] - a[1])[0]?.[0] || null;

  const re = /title:"([^"]+)",type:"story",url:"([^"]+)"/g;
  const seen = new Set();
  const stories = [];
  let m;
  while ((m = re.exec(html)) !== null) {
    const [, title, slug] = m;
    if (seen.has(slug)) continue;
    // Within the same serialized object the category id and publish date follow
    // shortly after the url; look ahead a bounded window for both.
    const win = html.substring(m.index, m.index + 700);
    const cm = win.match(/category:(\d+)/);
    if (cid && (!cm || cm[1] !== cid)) continue; // belongs to a different category
    const dm = win.match(/date_approve:"(\d{2}\/\d{2}\/\d{4})"/);
    seen.add(slug);
    stories.push({ url: slug, title, date: dm ? dm[1] : '' });
  }

  // Sort newest first (MM/DD/YYYY → YYYYMMDD); undated entries sink to the end.
  const key = (d) => { const [mm, dd, yy] = (d || '').split('/'); return d ? `${yy}${mm}${dd}` : '0'; };
  stories.sort((a, b) => key(b.date).localeCompare(key(a.date)));
  return stories;
}

// Scrape only the stories surfaced by the category's "new" feed, skipping any
// already on disk. Returns the list of newly written filenames so callers can
// index them incrementally.
export async function scrapeNewFromFeed(categorySlug, outputDir, { onProgress, signal, knownUrls } = {}) {
  fs.mkdirSync(outputDir, { recursive: true });
  const stories = await fetchCategoryFeed(categorySlug);

  let fetched = 0, skipped = 0, errors = 0;
  const fetchedItems = [];

  for (let i = 0; i < stories.length; i++) {
    if (signal?.aborted) throw new Error('Aborted');
    const story = stories[i];
    const filename = sanitizeFilename(story.title) + '.txt';
    const filepath = path.join(outputDir, filename);

    onProgress?.({
      task: 'feed', phase: 'fetching',
      current: i + 1, total: stories.length, item: story.title,
      fetched, skipped, errors, totalStoriesFound: stories.length,
    });

    // Skip by stable URL slug first (titles drift over time, so a filename
    // derived from the title would miss renamed stories and re-download them),
    // then by filename as a fallback.
    if (knownUrls?.has(story.url) || fs.existsSync(filepath)) { skipped++; continue; }

    try {
      const storyData = await fetchStoryContent(story.url);
      if (!storyData.content || storyData.content.trim().length === 0) { errors++; continue; }
      const header = buildHeader(storyData, `${BASE_URL}/s/${story.url}`, storyData.totalPages);
      fs.writeFileSync(filepath, `${header}\n\n${'='.repeat(60)}\n\n${storyData.content}`, 'utf-8');
      fetched++;
      fetchedItems.push(filename);
      await sleep(DELAY_MS);
    } catch {
      errors++;
    }
  }

  onProgress?.({ task: 'feed', phase: 'done', fetched, skipped, errors, totalStoriesFound: stories.length });
  return { totalStoriesFound: stories.length, fetched, skipped, errors, fetchedItems };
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

// --- Main operations ---

export async function scrapeCategory(categorySlug, outputDir, { onProgress, signal } = {}) {
  fs.mkdirSync(outputDir, { recursive: true });

  const letters = await fetchCategoryLetters(categorySlug);
  const totalCatPages = letters.reduce((sum, l) => sum + l.pageCount, 0);

  let totalStoriesFound = 0;
  let totalFetched = 0;
  let totalSkipped = 0;
  let totalErrors = 0;

  for (const { letter, pageCount } of letters) {
    if (signal?.aborted) throw new Error('Aborted');

    const allStories = [];
    const seenUrls = new Set();

    for (let page = 1; page <= pageCount; page++) {
      if (signal?.aborted) throw new Error('Aborted');
      try {
        const stories = await fetchCategoryPage(categorySlug, letter, page);
        if (stories.length === 0) break;

        for (const s of stories) {
          if (!seenUrls.has(s.url)) {
            seenUrls.add(s.url);
            allStories.push(s);
          }
        }
        await sleep(DELAY_MS);
      } catch (err) {
        // skip page errors
      }

      onProgress?.({
        task: 'scrape', phase: 'discovering', letter, page, pageCount,
        storiesFound: allStories.length, totalStoriesFound,
        fetched: totalFetched, skipped: totalSkipped, errors: totalErrors,
      });
    }

    totalStoriesFound += allStories.length;

    for (let i = 0; i < allStories.length; i++) {
      if (signal?.aborted) throw new Error('Aborted');

      const story = allStories[i];
      const filename = sanitizeFilename(story.title) + '.txt';
      const filepath = path.join(outputDir, filename);

      onProgress?.({
        task: 'scrape', phase: 'fetching', letter,
        current: i + 1, total: allStories.length, item: story.title,
        fetched: totalFetched, skipped: totalSkipped, errors: totalErrors,
        totalStoriesFound,
      });

      if (fs.existsSync(filepath)) {
        totalSkipped++;
        continue;
      }

      try {
        const storyData = await fetchStoryContent(story.url);
        if (!storyData.content || storyData.content.trim().length === 0) {
          totalErrors++;
          continue;
        }

        const header = buildHeader(storyData, `${BASE_URL}/s/${story.url}`, storyData.totalPages);
        const fileContent = `${header}\n\n${'='.repeat(60)}\n\n${storyData.content}`;
        fs.writeFileSync(filepath, fileContent, 'utf-8');
        totalFetched++;
        await sleep(DELAY_MS);
      } catch {
        totalErrors++;
      }
    }
  }

  onProgress?.({
    task: 'scrape', phase: 'done',
    fetched: totalFetched, skipped: totalSkipped, errors: totalErrors,
    totalStoriesFound,
  });

  return { totalStoriesFound, fetched: totalFetched, skipped: totalSkipped, errors: totalErrors };
}

export async function updateMetadata(outputDir, { onProgress, signal } = {}) {
  const files = fs.readdirSync(outputDir).filter(f => f.endsWith('.txt'));
  let updated = 0, skipped = 0, errors = 0;

  for (let i = 0; i < files.length; i++) {
    if (signal?.aborted) throw new Error('Aborted');

    const filepath = path.join(outputDir, files[i]);
    const raw = fs.readFileSync(filepath, 'utf-8');

    const urlMatch = raw.match(/^URL:\s*(.+)$/m);
    if (!urlMatch) { skipped++; continue; }
    const slugMatch = urlMatch[1].trim().match(/\/s\/(.+?)$/);
    if (!slugMatch) { skipped++; continue; }

    onProgress?.({
      task: 'update-metadata', current: i + 1, total: files.length,
      item: files[i], updated, skipped, errors,
    });

    try {
      const meta = await fetchStoryMeta(slugMatch[1]);
      const separator = '='.repeat(60);
      const sepIdx = raw.indexOf(separator);
      const content = sepIdx !== -1 ? raw.substring(sepIdx + separator.length).trim() : raw;
      const header = buildHeader(meta, urlMatch[1].trim(), meta.totalPages);
      fs.writeFileSync(filepath, `${header}\n\n${separator}\n\n${content}`, 'utf-8');
      updated++;
      await sleep(DELAY_MS);
    } catch {
      errors++;
    }
  }

  onProgress?.({ task: 'update-metadata', phase: 'done', updated, skipped, errors, total: files.length });
  return { updated, skipped, errors };
}

export async function fixPages(outputDir, { onProgress, signal } = {}) {
  const files = fs.readdirSync(outputDir).filter(f => f.endsWith('.txt'));
  let fixed = 0, skipped = 0, errors = 0;

  for (let i = 0; i < files.length; i++) {
    if (signal?.aborted) throw new Error('Aborted');

    const filepath = path.join(outputDir, files[i]);
    const raw = fs.readFileSync(filepath, 'utf-8');

    const pagesMatch = raw.match(/^Pages:\s*(\d+)/m);
    const pageCount = pagesMatch ? parseInt(pagesMatch[1]) : 1;
    if (pageCount <= 1) { skipped++; continue; }

    const separator = '='.repeat(60);
    const sepIdx = raw.indexOf(separator);
    const content = sepIdx !== -1 ? raw.substring(sepIdx + separator.length).trim() : raw;
    const PAGE_MARKER = '<!-- PAGE_BREAK -->';

    if (content.includes(PAGE_MARKER)) {
      const pages = content.split(PAGE_MARKER).map(p => p.trim());
      const allSame = pages.every(p => p === pages[0]);
      if (!allSame) { skipped++; continue; }
    }

    const urlMatch = raw.match(/^URL:\s*(.+)$/m);
    if (!urlMatch) { skipped++; continue; }
    const slugMatch = urlMatch[1].trim().match(/\/s\/(.+?)$/);
    if (!slugMatch) { skipped++; continue; }

    onProgress?.({
      task: 'fix-pages', current: i + 1, total: files.length,
      item: files[i], fixed, skipped, errors,
    });

    try {
      const storyData = await fetchStoryContent(slugMatch[1]);
      if (!storyData.content || storyData.content.trim().length === 0) {
        errors++;
        continue;
      }

      const header = buildHeader(storyData, urlMatch[1].trim(), storyData.totalPages);
      fs.writeFileSync(filepath, `${header}\n\n${separator}\n\n${storyData.content}`, 'utf-8');

      const actualPages = storyData.content.split(PAGE_MARKER).length;
      fixed++;
      await sleep(DELAY_MS);
    } catch {
      errors++;
    }
  }

  onProgress?.({ task: 'fix-pages', phase: 'done', fixed, skipped, errors, total: files.length });
  return { fixed, skipped, errors };
}
