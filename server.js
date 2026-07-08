import express from 'express';
import * as fs from 'fs/promises';
import { readFileSync, existsSync } from 'fs';
import * as path from 'path';
import https from 'https';
import { scrapeCategory, updateMetadata, fixPages, scrapeNewFromFeed } from './scraper-lib.js';

const app = express();
const PORT = process.env.PORT || 3001;
const STORIES_DIR = process.env.STORIES_DIR || './stories';
const DATA_DIR = process.env.DATA_DIR || '.';

let storyIndex = [];

// --- Scraper task runner ---
let activeTask = null; // { task, abortController, progress, startedAt }
const BOOKMARKS_FILE = path.resolve(DATA_DIR, 'bookmarks.json');
const PROGRESS_FILE = path.resolve(DATA_DIR, 'progress.json');
const HISTORY_FILE = path.resolve(DATA_DIR, 'history.json');
const READ_FILE = path.resolve(DATA_DIR, 'read.json');
const READING_LISTS_FILE = path.resolve(DATA_DIR, 'reading-lists.json');

function makeJsonHelpers(filePath, defaultValue) {
  return {
    async load() {
      try {
        const data = await fs.readFile(filePath, 'utf-8');
        return JSON.parse(data);
      } catch {
        return defaultValue();
      }
    },
    async save(value) {
      await fs.writeFile(filePath, JSON.stringify(value, null, 2), 'utf-8');
    },
  };
}

async function loadBookmarks() {
  try {
    const data = await fs.readFile(BOOKMARKS_FILE, 'utf-8');
    return JSON.parse(data);
  } catch {
    return [];
  }
}

async function saveBookmarks(bookmarks) {
  await fs.writeFile(BOOKMARKS_FILE, JSON.stringify(bookmarks, null, 2), 'utf-8');
}

const REFRESH_FILE = path.resolve(DATA_DIR, 'refresh-run.json');

const { load: loadProgress, save: saveProgress } = makeJsonHelpers(PROGRESS_FILE, () => []);
const { load: loadHistory, save: saveHistory } = makeJsonHelpers(HISTORY_FILE, () => []);
const { load: loadRead, save: saveRead } = makeJsonHelpers(READ_FILE, () => []);
const { load: loadReadingLists, save: saveReadingLists } = makeJsonHelpers(READING_LISTS_FILE, () => []);
const { load: loadRefresh, save: saveRefresh } = makeJsonHelpers(REFRESH_FILE, () => null);

async function listCategories() {
  const storiesPath = path.resolve(STORIES_DIR);
  try {
    const entries = await fs.readdir(storiesPath, { withFileTypes: true });
    return entries.filter(e => e.isDirectory()).map(e => e.name);
  } catch {
    return [];
  }
}

// Parse one story file's header into an index entry (reads only the first 1KB).
async function parseStoryEntry(filePath, file, category) {
  const handle = await fs.open(filePath, 'r');
  const buf = Buffer.alloc(1024);
  await handle.read(buf, 0, 1024, 0);
  await handle.close();

  const header = buf.toString('utf-8');
  const get = (key) => header.match(new RegExp(`^${key}: (.+)`, 'm'))?.[1]?.trim() || '';

  const title = get('Title') || file.replace('.txt', '');
  const author = get('Author');
  const ratingMatch = get('Rating').match(/([\d.]+)\s*\((\d+)/);
  return {
    title,
    titleLower: title.toLowerCase(),
    author,
    authorLower: author.toLowerCase(),
    url: get('URL'),
    pages: parseInt(get('Pages')) || 1,
    description: get('Description'),
    rating: ratingMatch ? parseFloat(ratingMatch[1]) : 0,
    ratingCount: ratingMatch ? parseInt(ratingMatch[2]) : 0,
    views: parseInt(get('Views')) || 0,
    favorites: parseInt(get('Favorites')) || 0,
    comments: parseInt(get('Comments')) || 0,
    words: parseInt(get('Words')) || 0,
    readingTime: parseInt(get('Reading Time')) || 0,
    date: get('Date'),
    tags: get('Tags') ? get('Tags').split(', ') : [],
    series: get('Series'),
    isHot: get('Hot') === 'true',
    category,
    filename: file,
    filePath,
  };
}

async function buildIndex() {
  storyIndex = [];
  const storiesPath = path.resolve(STORIES_DIR);

  const categories = await listCategories();
  if (categories.length === 0) {
    console.log('No stories directory found. Start the scraper first.');
    return;
  }

  for (const category of categories) {
    const catPath = path.join(storiesPath, category);
    const files = await fs.readdir(catPath);
    const txtFiles = files.filter(f => f.endsWith('.txt'));

    for (const file of txtFiles) {
      try {
        storyIndex.push(await parseStoryEntry(path.join(catPath, file), file, category));
      } catch {
        // skip unreadable files
      }
    }
  }

  storyIndex.sort((a, b) => a.titleLower.localeCompare(b.titleLower));
  console.log(`Indexed ${storyIndex.length} stories across ${categories.length} categories`);
}

// Add (or replace) specific newly-scraped files in the in-memory index without
// rebuilding the whole thing — cheap enough to run after every refresh.
async function indexNewFiles(category, filenames) {
  if (!filenames || filenames.length === 0) return;
  const catPath = path.join(path.resolve(STORIES_DIR), category);
  for (const file of filenames) {
    try {
      const entry = await parseStoryEntry(path.join(catPath, file), file, category);
      const existing = storyIndex.findIndex(s => s.category === category && s.filename === file);
      if (existing !== -1) storyIndex[existing] = entry;
      else storyIndex.push(entry);
    } catch {
      // skip unreadable files
    }
  }
  storyIndex.sort((a, b) => a.titleLower.localeCompare(b.titleLower));
}

const SORT_OPTIONS = {
  title: (a, b) => a.titleLower.localeCompare(b.titleLower),
  'title-desc': (a, b) => b.titleLower.localeCompare(a.titleLower),
  rating: (a, b) => b.rating - a.rating || b.ratingCount - a.ratingCount,
  views: (a, b) => b.views - a.views,
  favorites: (a, b) => b.favorites - a.favorites,
  words: (a, b) => b.words - a.words,
  'words-asc': (a, b) => a.words - b.words,
  date: (a, b) => (b.date || '').localeCompare(a.date || ''),
  'date-asc': (a, b) => (a.date || '').localeCompare(b.date || ''),
};

function filterStories(query) {
  const { category, search, author, tags, excludeTags, sort = 'title', page = '1', limit = '50' } = query;
  const pageNum = Math.max(1, parseInt(page));
  const limitNum = Math.min(100, Math.max(1, parseInt(limit)));

  let filtered = storyIndex;

  if (category) {
    filtered = filtered.filter(s => s.category === category);
  }
  if (search) {
    const term = search.toLowerCase();
    filtered = filtered.filter(s => s.titleLower.includes(term) || s.authorLower.includes(term));
  }
  if (author) {
    filtered = filtered.filter(s => s.author === author);
  }
  if (tags) {
    const tagList = tags.split(',').map(t => t.toLowerCase());
    filtered = filtered.filter(s => tagList.every(tl => s.tags.some(t => t.toLowerCase() === tl)));
  }
  if (excludeTags) {
    const exList = excludeTags.split(',').map(t => t.toLowerCase());
    filtered = filtered.filter(s => !exList.some(et => s.tags.some(t => t.toLowerCase() === et)));
  }

  const sortFn = SORT_OPTIONS[sort] || SORT_OPTIONS.title;
  filtered = [...filtered].sort(sortFn);

  // Build author story counts
  const authorCounts = {};
  for (const s of storyIndex) {
    authorCounts[s.author] = (authorCounts[s.author] || 0) + 1;
  }

  const totalCount = filtered.length;
  const totalPages = Math.ceil(totalCount / limitNum) || 1;
  const offset = (pageNum - 1) * limitNum;
  const stories = filtered.slice(offset, offset + limitNum).map(s => ({
    title: s.title,
    author: s.author,
    category: s.category,
    pages: s.pages,
    filename: s.filename,
    rating: s.rating,
    ratingCount: s.ratingCount,
    words: s.words,
    date: s.date,
    description: s.description,
    tags: s.tags,
    authorStoryCount: authorCounts[s.author] || 0,
  }));

  return { stories, page: pageNum, totalPages, totalCount };
}

// API routes
app.get('/api/categories', (req, res) => {
  const counts = {};
  for (const s of storyIndex) {
    counts[s.category] = (counts[s.category] || 0) + 1;
  }
  const categories = Object.entries(counts)
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => a.name.localeCompare(b.name));
  res.json(categories);
});

app.get('/api/tags', (req, res) => {
  const counts = {};
  for (const s of storyIndex) {
    for (const t of s.tags) {
      counts[t] = (counts[t] || 0) + 1;
    }
  }
  const tags = Object.entries(counts)
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);
  res.json(tags);
});

app.get('/api/stories', (req, res) => {
  res.json(filterStories(req.query));
});

function splitByParagraphs(text, numPages) {
  const paragraphs = text.split(/(?:\r?\n){2,}/);
  const targetLen = Math.ceil(text.length / numPages);
  const pages = [];
  let current = [];
  let currentLen = 0;

  for (const para of paragraphs) {
    current.push(para);
    currentLen += para.length + 2;
    if (currentLen >= targetLen && pages.length < numPages - 1) {
      pages.push(current.join('\n\n'));
      current = [];
      currentLen = 0;
    }
  }
  if (current.length) pages.push(current.join('\n\n'));
  return pages;
}

// Series detection helper
function getSeriesBase(title) {
  return title
    .replace(/\s*(Ch\.|Chapter|Part|Pt\.)\s*\d+.*/i, '')
    .replace(/\s*\d+\s*$/, '')
    .trim();
}

// Top stories endpoint for home page quick views
app.get('/api/top-stories', (req, res) => {
  const limit = Math.min(20, Math.max(1, parseInt(req.query.limit) || 10));

  const mapStory = (s) => ({
    title: s.title, author: s.author, category: s.category, filename: s.filename,
    rating: s.rating, ratingCount: s.ratingCount, words: s.words, views: s.views,
    favorites: s.favorites, description: s.description, readingTime: s.readingTime,
    tags: s.tags.slice(0, 5),
  });

  const topRated = [...storyIndex]
    .filter(s => s.ratingCount >= 50)
    .sort((a, b) => b.rating - a.rating || b.ratingCount - a.ratingCount)
    .slice(0, limit)
    .map(mapStory);

  const mostViewed = [...storyIndex]
    .sort((a, b) => b.views - a.views)
    .slice(0, limit)
    .map(mapStory);

  // Random picks (with decent rating)
  const pool = storyIndex.filter(s => s.rating >= 4.0 && s.ratingCount >= 20);
  const randomPicks = [];
  const used = new Set();
  while (randomPicks.length < limit && randomPicks.length < pool.length) {
    const idx = Math.floor(Math.random() * pool.length);
    if (!used.has(idx)) {
      used.add(idx);
      randomPicks.push(mapStory(pool[idx]));
    }
  }

  res.json({ topRated, mostViewed, randomPicks });
});

// Series chapters endpoint
app.get('/api/series-chapters', (req, res) => {
  const { title } = req.query;
  if (!title) return res.status(400).json({ error: 'title required' });

  const base = getSeriesBase(title);
  if (!base || base === title) return res.json([]);

  const chapters = storyIndex
    .filter(s => {
      const sBase = getSeriesBase(s.title);
      return sBase === base;
    })
    .sort((a, b) => a.titleLower.localeCompare(b.titleLower))
    .map(s => ({ title: s.title, category: s.category, filename: s.filename, rating: s.rating }));

  // Only return if there are multiple chapters
  if (chapters.length <= 1) return res.json([]);
  res.json(chapters);
});

// Random story endpoint (must be before :category/:filename)
app.get('/api/stories/random', (req, res) => {
  const { stories } = filterStories(req.query);
  if (stories.length === 0) return res.status(404).json({ error: 'No stories match the filters' });
  const random = stories[Math.floor(Math.random() * stories.length)];
  res.json(random);
});

// More by author endpoint
app.get('/api/stories/by-author/:author', (req, res) => {
  const { author } = req.params;
  const limit = Math.min(50, Math.max(1, parseInt(req.query.limit) || 10));
  const exclude = req.query.exclude || '';

  const stories = storyIndex
    .filter(s => s.author === author && s.filename !== exclude)
    .slice(0, limit)
    .map(s => ({
      title: s.title,
      author: s.author,
      category: s.category,
      filename: s.filename,
      rating: s.rating,
      ratingCount: s.ratingCount,
      words: s.words,
      date: s.date,
      tags: s.tags,
    }));

  res.json(stories);
});

// Related stories endpoint
app.get('/api/stories/related/:category/:filename', (req, res) => {
  const { category, filename } = req.params;
  const limit = Math.min(20, Math.max(1, parseInt(req.query.limit) || 5));

  const story = storyIndex.find(s => s.category === category && s.filename === filename);
  if (!story) return res.status(404).json({ error: 'Story not found' });

  const storyTags = new Set(story.tags.map(t => t.toLowerCase()));
  if (storyTags.size === 0) return res.json([]);

  const scored = storyIndex
    .filter(s => !(s.category === category && s.filename === filename))
    .map(s => {
      const shared = s.tags.filter(t => storyTags.has(t.toLowerCase())).length;
      return { story: s, shared };
    })
    .filter(s => s.shared > 0)
    .sort((a, b) => b.shared - a.shared)
    .slice(0, limit)
    .map(({ story: s }) => ({
      title: s.title,
      author: s.author,
      category: s.category,
      filename: s.filename,
      rating: s.rating,
      ratingCount: s.ratingCount,
      words: s.words,
      date: s.date,
      tags: s.tags,
    }));

  res.json(scored);
});

app.get('/api/stories/:category/:filename', async (req, res) => {
  const { category, filename } = req.params;
  const storyPage = parseInt(req.query.page) || 1;
  const idx = storyIndex.findIndex(
    s => s.category === category && s.filename === filename
  );

  if (idx === -1) return res.status(404).json({ error: 'Story not found' });

  const entry = storyIndex[idx];
  const prev = idx > 0 ? storyIndex[idx - 1] : null;
  const next = idx < storyIndex.length - 1 ? storyIndex[idx + 1] : null;

  try {
    const raw = await fs.readFile(entry.filePath, 'utf-8');
    const separatorIdx = raw.indexOf('='.repeat(60));
    const fullContent = separatorIdx !== -1
      ? raw.substring(separatorIdx + 61).trim()
      : raw;

    // Split by page markers if present, otherwise split by paragraph breaks
    const PAGE_MARKER = '<!-- PAGE_BREAK -->';
    let contentPages;
    if (fullContent.includes(PAGE_MARKER)) {
      const rawPages = fullContent.split(PAGE_MARKER).map(p => p.trim());
      // Deduplicate: if the API returned identical content for all pages, treat as single page
      const unique = [...new Set(rawPages)];
      contentPages = unique.length === 1 && rawPages.length > 1
        ? (unique[0].length > 25000 ? splitByParagraphs(unique[0], rawPages.length) : unique)
        : rawPages;
    } else if (entry.pages > 1) {
      // No markers but multiple original pages — split evenly by paragraph
      contentPages = splitByParagraphs(fullContent, entry.pages);
    } else if (fullContent.length > 25000) {
      // Single-page story that's very long — split into ~20k char chunks
      contentPages = splitByParagraphs(fullContent, Math.ceil(fullContent.length / 20000));
    } else {
      contentPages = [fullContent];
    }

    const totalStoryPages = contentPages.length;
    const pageIdx = Math.max(0, Math.min(storyPage - 1, totalStoryPages - 1));

    res.json({
      title: entry.title,
      author: entry.author,
      url: entry.url,
      pages: entry.pages,
      category: entry.category,
      description: entry.description,
      rating: entry.rating,
      ratingCount: entry.ratingCount,
      views: entry.views,
      favorites: entry.favorites,
      comments: entry.comments,
      words: entry.words,
      readingTime: entry.readingTime,
      date: entry.date,
      tags: entry.tags,
      series: entry.series,
      isHot: entry.isHot,
      content: contentPages[pageIdx],
      storyPage: pageIdx + 1,
      totalStoryPages,
      prev: prev ? { category: prev.category, filename: prev.filename, title: prev.title } : null,
      next: next ? { category: next.category, filename: next.filename, title: next.title } : null,
    });
  } catch {
    res.status(500).json({ error: 'Failed to read story' });
  }
});

// Bookmark routes
app.use(express.json());

app.get('/api/bookmarks', async (req, res) => {
  const bookmarks = await loadBookmarks();
  // Enrich with current story metadata
  const enriched = bookmarks.map(bm => {
    const entry = storyIndex.find(s => s.category === bm.category && s.filename === bm.filename);
    return {
      ...bm,
      title: entry?.title || bm.title,
      author: entry?.author || bm.author || '',
      rating: entry?.rating || 0,
    };
  });
  res.json(enriched);
});

app.post('/api/bookmarks', async (req, res) => {
  const { category, filename, title, author, storyPage } = req.body;
  if (!category || !filename) return res.status(400).json({ error: 'category and filename required' });

  const bookmarks = await loadBookmarks();
  const existing = bookmarks.findIndex(b => b.category === category && b.filename === filename);
  if (existing !== -1) {
    bookmarks[existing] = { ...bookmarks[existing], storyPage, updatedAt: new Date().toISOString() };
  } else {
    bookmarks.push({ category, filename, title, author, storyPage: storyPage || 1, createdAt: new Date().toISOString() });
  }
  await saveBookmarks(bookmarks);
  res.json({ ok: true });
});

app.delete('/api/bookmarks', async (req, res) => {
  const { category, filename } = req.body;
  if (!category || !filename) return res.status(400).json({ error: 'category and filename required' });

  let bookmarks = await loadBookmarks();
  bookmarks = bookmarks.filter(b => !(b.category === category && b.filename === filename));
  await saveBookmarks(bookmarks);
  res.json({ ok: true });
});

// Reading progress routes
app.get('/api/progress', async (req, res) => {
  const progress = await loadProgress();
  res.json(progress);
});

app.post('/api/progress', async (req, res) => {
  const { category, filename, storyPage, totalStoryPages } = req.body;
  if (!category || !filename) return res.status(400).json({ error: 'category and filename required' });

  const progress = await loadProgress();
  const existing = progress.findIndex(p => p.category === category && p.filename === filename);
  const entry = { category, filename, storyPage, totalStoryPages, updatedAt: new Date().toISOString() };
  if (existing !== -1) {
    progress[existing] = entry;
  } else {
    progress.push(entry);
  }
  await saveProgress(progress);
  res.json({ ok: true });
});

// Reading history routes
app.get('/api/history', async (req, res) => {
  const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 20));
  const history = await loadHistory();
  res.json(history.slice(0, limit));
});

app.post('/api/history', async (req, res) => {
  const { category, filename, title, author } = req.body;
  if (!category || !filename) return res.status(400).json({ error: 'category and filename required' });

  let history = await loadHistory();
  // Remove existing entry for deduplication
  history = history.filter(h => !(h.category === category && h.filename === filename));
  // Add to top
  history.unshift({ category, filename, title, author, viewedAt: new Date().toISOString() });
  // Cap at 100 entries
  if (history.length > 100) history = history.slice(0, 100);
  await saveHistory(history);
  res.json({ ok: true });
});

// Mark as read routes
app.get('/api/read', async (req, res) => {
  const read = await loadRead();
  res.json(read);
});

app.post('/api/read', async (req, res) => {
  const { category, filename } = req.body;
  if (!category || !filename) return res.status(400).json({ error: 'category and filename required' });

  const read = await loadRead();
  const exists = read.some(r => r.category === category && r.filename === filename);
  if (!exists) {
    read.push({ category, filename, readAt: new Date().toISOString() });
    await saveRead(read);
  }
  res.json({ ok: true });
});

app.delete('/api/read', async (req, res) => {
  const { category, filename } = req.body;
  if (!category || !filename) return res.status(400).json({ error: 'category and filename required' });

  let read = await loadRead();
  read = read.filter(r => !(r.category === category && r.filename === filename));
  await saveRead(read);
  res.json({ ok: true });
});

// Reading lists routes
app.get('/api/lists', async (req, res) => {
  const lists = await loadReadingLists();
  res.json(lists);
});

app.post('/api/lists', async (req, res) => {
  const { name } = req.body;
  if (!name) return res.status(400).json({ error: 'name required' });

  const lists = await loadReadingLists();
  if (lists.some(l => l.name === name)) return res.status(409).json({ error: 'List already exists' });
  lists.push({ name, stories: [], createdAt: new Date().toISOString() });
  await saveReadingLists(lists);
  res.json({ ok: true });
});

app.delete('/api/lists', async (req, res) => {
  const { name } = req.body;
  if (!name) return res.status(400).json({ error: 'name required' });

  let lists = await loadReadingLists();
  lists = lists.filter(l => l.name !== name);
  await saveReadingLists(lists);
  res.json({ ok: true });
});

app.post('/api/lists/:name/stories', async (req, res) => {
  const { name } = req.params;
  const { category, filename, title, author } = req.body;
  if (!category || !filename) return res.status(400).json({ error: 'category and filename required' });

  const lists = await loadReadingLists();
  const list = lists.find(l => l.name === name);
  if (!list) return res.status(404).json({ error: 'List not found' });

  const exists = list.stories.some(s => s.category === category && s.filename === filename);
  if (!exists) {
    list.stories.push({ category, filename, title, author, addedAt: new Date().toISOString() });
    await saveReadingLists(lists);
  }
  res.json({ ok: true });
});

app.delete('/api/lists/:name/stories', async (req, res) => {
  const { name } = req.params;
  const { category, filename } = req.body;
  if (!category || !filename) return res.status(400).json({ error: 'category and filename required' });

  const lists = await loadReadingLists();
  const list = lists.find(l => l.name === name);
  if (!list) return res.status(404).json({ error: 'List not found' });

  list.stories = list.stories.filter(s => !(s.category === category && s.filename === filename));
  await saveReadingLists(lists);
  res.json({ ok: true });
});

// --- Scraper API ---
app.get('/api/scraper/progress', (req, res) => {
  if (activeTask) {
    res.json({ running: true, ...activeTask.progress, startedAt: activeTask.startedAt });
  } else {
    res.json({ running: false });
  }
});

// Set up the shared activeTask slot and kick off the underlying operation.
// Returns the operation promise (resolves with the task result). Callers are
// responsible for checking `activeTask` is free before calling.
function launchTask(task, category) {
  const abortController = new AbortController();
  const outputDir = path.join(STORIES_DIR, category);
  activeTask = {
    task,
    category,
    abortController,
    progress: { task, category, phase: 'starting' },
    startedAt: new Date().toISOString(),
  };

  const onProgress = (data) => { activeTask.progress = { ...data, category }; };
  const opts = { onProgress, signal: abortController.signal };

  if (task === 'scrape') return scrapeCategory(category, outputDir, opts);
  if (task === 'feed') {
    // Dedupe against stories already indexed, keyed on the stable URL slug
    // (the on-disk filename is title-derived and titles change over time).
    const knownUrls = new Set(
      storyIndex
        .map(s => s.url.match(/\/s\/(.+?)\/?$/)?.[1])
        .filter(Boolean)
    );
    return scrapeNewFromFeed(category, outputDir, { ...opts, knownUrls });
  }
  if (task === 'update-metadata') return updateMetadata(outputDir, opts);
  return fixPages(outputDir, opts);
}

app.post('/api/scraper/start', (req, res) => {
  const { task, category } = req.body;
  if (!task || !category) return res.status(400).json({ error: 'task and category required' });
  if (!['scrape', 'update-metadata', 'fix-pages'].includes(task)) {
    return res.status(400).json({ error: 'task must be scrape, update-metadata, or fix-pages' });
  }
  if (activeTask) {
    return res.status(409).json({ error: 'Task already running', progress: activeTask.progress });
  }

  launchTask(task, category).then(async (result) => {
    activeTask.progress = { ...activeTask.progress, phase: 'done', result };
    // Keep result visible for 5 seconds then clear
    setTimeout(() => { if (activeTask?.progress?.phase === 'done') activeTask = null; }, 5000);
    await buildIndex();
  }).catch(async (err) => {
    const wasDone = activeTask?.progress?.phase === 'done';
    if (!wasDone) {
      activeTask.progress = { ...activeTask.progress, phase: 'stopped', error: err.message };
      setTimeout(() => { activeTask = null; }, 5000);
    }
    await buildIndex();
  });

  res.json({ ok: true, task: activeTask.progress });
});

// --- Feed refresh scheduler ---
// Polls each category's "new stories" feed (one lightweight request per
// category) on an interval and fetches only stories not already on disk. Runs
// serially through the same activeTask slot so it never collides with a
// manually started task, and re-entry is guarded by `refreshing`.
let lastRefresh = null;
let refreshing = false;

async function runRefresh() {
  if (refreshing) { console.log('[refresh] skipped — already refreshing'); return { skipped: true }; }
  if (activeTask) { console.log('[refresh] skipped — a task is already running'); return { skipped: true }; }

  const categories = await listCategories();
  if (categories.length === 0) { console.log('[refresh] no categories'); return { categories: 0 }; }

  refreshing = true;
  const summary = [];
  try {
    for (const category of categories) {
      if (activeTask) break; // a manual task grabbed the slot between iterations
      try {
        const result = await launchTask('feed', category);
        if (result.fetched > 0) {
          console.log(`[refresh] ${category}: ${result.fetched} new (of ${result.totalStoriesFound} in feed)`);
        }
        summary.push({ category, fetched: result.fetched, skipped: result.skipped, errors: result.errors, feedSize: result.totalStoriesFound });
        activeTask = null;
        // Index just the new files — no full rebuild needed.
        await indexNewFiles(category, result.fetchedItems);
      } catch (err) {
        console.error(`[refresh] ${category}: ${err.message}`);
        summary.push({ category, error: err.message });
        activeTask = null;
      }
    }

    const newStories = summary.reduce((sum, r) => sum + (r.fetched || 0), 0);
    lastRefresh = { finishedAt: new Date().toISOString(), newStories, summary };
    await saveRefresh(lastRefresh);
    if (newStories > 0) console.log(`[refresh] complete — ${newStories} new stor${newStories === 1 ? 'y' : 'ies'} fetched`);
    return lastRefresh;
  } finally {
    refreshing = false;
  }
}

function scheduleRefresh() {
  if (process.env.REFRESH_ENABLED === 'false') {
    console.log('Feed refresh disabled (REFRESH_ENABLED=false).');
    return;
  }
  const minutes = Math.max(5, parseInt(process.env.REFRESH_INTERVAL_MIN) || 60);
  console.log(`Feed refresh scheduled every ${minutes} min.`);
  setInterval(() => {
    runRefresh().catch(err => console.error('[refresh] failed:', err.message));
  }, minutes * 60 * 1000);
}

// Manually trigger a feed refresh now. Returns immediately; follow progress via
// /api/scraper/progress.
app.post('/api/scraper/refresh', (req, res) => {
  if (refreshing || activeTask) {
    return res.status(409).json({ error: 'A task is already running', progress: activeTask?.progress });
  }
  runRefresh().catch(err => console.error('[refresh] failed:', err.message));
  res.json({ ok: true, message: 'Refresh started' });
});

app.get('/api/scraper/refresh', (req, res) => {
  res.json({ lastRun: lastRefresh });
});

app.post('/api/scraper/stop', (req, res) => {
  if (!activeTask) return res.json({ ok: true, message: 'Nothing running' });
  activeTask.abortController.abort();
  res.json({ ok: true });
});

app.post('/api/reindex', async (req, res) => {
  await buildIndex();
  res.json({ count: storyIndex.length });
});

// Static frontend
app.use(express.static('public'));

// Restore the last refresh summary immediately so the landing-page banner is
// available right away — independent of the (slow) full index build below.
loadRefresh().then(r => { lastRefresh = r; });

// Start — index in background so the server is immediately available
buildIndex().then(() => {
  console.log('Indexing complete.');
  // Start the recurring feed refresh once the index is ready (it uses the
  // in-memory index to dedupe by URL).
  scheduleRefresh();
});

// Try HTTPS with mkcert certs, fall back to HTTP
const certFiles = [
  { cert: './10.55.77.124+2.pem', key: './10.55.77.124+2-key.pem' },
];
const found = certFiles.find(f => existsSync(f.cert) && existsSync(f.key));

if (found) {
  const httpsServer = https.createServer({
    cert: readFileSync(found.cert),
    key: readFileSync(found.key),
  }, app);
  const HTTPS_PORT = process.env.HTTPS_PORT || 3443;
  httpsServer.listen(HTTPS_PORT, '0.0.0.0', () => {
    console.log(`HTTPS server running at https://0.0.0.0:${HTTPS_PORT}`);
  });
}

app.listen(PORT, '0.0.0.0', () => {
  console.log(`HTTP server running at http://0.0.0.0:${PORT}`);
});
