const searchInput = document.getElementById('search-input');
const categoryList = document.getElementById('category-list');
const storyList = document.getElementById('story-list');
const storyListView = document.getElementById('story-list-view');
const storyReader = document.getElementById('story-reader');
const resultCount = document.getElementById('result-count');
const pagination = document.getElementById('pagination');
const homeLink = document.getElementById('home-link');
const sidebar = document.getElementById('sidebar');

const bookmarksView = document.getElementById('bookmarks-view');
const bookmarksList = document.getElementById('bookmarks-list');
const bookmarkBtn = document.getElementById('bookmark-btn');
const bookmarksLink = document.getElementById('bookmarks-link');

const historyView = document.getElementById('history-view');
const historyList = document.getElementById('history-list');
const historyLink = document.getElementById('history-link');

const listsView = document.getElementById('lists-view');
const listsContent = document.getElementById('lists-content');
const listsLink = document.getElementById('lists-link');

const sortSelect = document.getElementById('sort-select');

let currentCategory = '';
let currentSearch = '';
let currentAuthor = '';
let currentTags = [];
let excludeTags = [];
let currentSort = 'title';
let currentPage = 1;
let totalPages = 1;
let pushingState = false;
let currentStoryCategory = '';
let currentStoryFilename = '';
let currentStoryPage = 1;
let bookmarksCache = [];
let readCache = [];
let progressCache = [];

// --- Theme & Font ---

const savedTheme = localStorage.getItem('theme') || 'dark';
const savedFontSize = parseInt(localStorage.getItem('fontSize')) || 105;
document.body.dataset.theme = savedTheme;

function applyFontSize(size) {
  document.getElementById('story-content').style.fontSize = size + '%';
  localStorage.setItem('fontSize', size);
}

function updateThemeButtons() {
  document.querySelectorAll('.theme-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.theme === document.body.dataset.theme);
  });
}

// --- History / routing ---

function buildHash() {
  const params = new URLSearchParams();
  if (currentCategory) params.set('category', currentCategory);
  if (currentSearch) params.set('search', currentSearch);
  if (currentAuthor) params.set('author', currentAuthor);
  if (currentTags.length) params.set('tags', currentTags.join(','));
  if (excludeTags.length) params.set('excludeTags', excludeTags.join(','));
  if (currentSort !== 'title') params.set('sort', currentSort);
  if (currentPage > 1) params.set('page', currentPage);
  const qs = params.toString();
  return qs ? `#list?${qs}` : '#list';
}

function storyHash(category, filename, storyPage) {
  const base = `#story/${encodeURIComponent(category)}/${encodeURIComponent(filename)}`;
  return storyPage ? `${base}?p=${storyPage}` : base;
}

function pushState(hash) {
  if (location.hash === hash) return;
  pushingState = true;
  history.pushState(null, '', hash);
  pushingState = false;
  localStorage.setItem('lastHash', hash);
}

const scraperView = document.getElementById('scraper-view');
const scraperIndicator = document.getElementById('scraper-indicator');

function hideAllViews() {
  storyListView.classList.add('hidden');
  storyReader.classList.add('hidden');
  bookmarksView.classList.add('hidden');
  historyView.classList.add('hidden');
  listsView.classList.add('hidden');
  scraperView.classList.add('hidden');
  sidebar.classList.add('hidden');
}

function navigateFromHash(fromPopstate = false) {
  const hash = location.hash || '#list';

  if (hash === '#bookmarks') { showBookmarks(false); return; }
  if (hash === '#history') { showHistory(false); return; }
  if (hash === '#lists') { showLists(false); return; }
  if (hash === '#scraper') { showScraper(false); return; }

  if (hash.startsWith('#story/')) {
    const [pathPart, queryPart] = hash.substring(7).split('?');
    const parts = pathPart.split('/');
    if (parts.length >= 2) {
      const category = decodeURIComponent(parts[0]);
      const filename = decodeURIComponent(parts.slice(1).join('/'));
      const sp = new URLSearchParams(queryPart || '');
      const storyPage = parseInt(sp.get('p')) || 1;
      openStory(category, filename, storyPage, false, fromPopstate);
    }
    return;
  }

  // List view
  const qs = hash.includes('?') ? hash.substring(hash.indexOf('?') + 1) : '';
  const params = new URLSearchParams(qs);
  currentCategory = params.get('category') || '';
  currentSearch = params.get('search') || '';
  currentAuthor = params.get('author') || '';
  currentTags = params.get('tags') ? params.get('tags').split(',') : [];
  excludeTags = params.get('excludeTags') ? params.get('excludeTags').split(',') : [];
  currentSort = params.get('sort') || 'title';
  currentPage = parseInt(params.get('page')) || 1;

  searchInput.value = currentSearch;
  sortSelect.value = currentSort;
  showListView();
  updateCategoryHighlight();
  fetchStories(false, fromPopstate);
}

if ('scrollRestoration' in history) {
  history.scrollRestoration = 'auto';
}

window.addEventListener('popstate', () => {
  if (!pushingState) navigateFromHash(true);
});

// --- Categories ---

async function fetchCategories() {
  const res = await fetch('/api/categories');
  const categories = await res.json();
  renderCategories(categories);
}

function renderCategories(categories) {
  const allCount = categories.reduce((sum, c) => sum + c.count, 0);
  categoryList.innerHTML =
    `<li data-category="">All <span class="count">${allCount}</span></li>` +
    categories.map(c =>
      `<li data-category="${c.name}">${formatCategoryName(c.name)} <span class="count">${c.count}</span></li>`
    ).join('');

  categoryList.querySelectorAll('li').forEach(li => {
    li.addEventListener('click', () => {
      currentCategory = li.dataset.category;
      currentAuthor = '';
      currentPage = 1;
      updateCategoryHighlight();
      fetchStories();
    });
  });
  updateCategoryHighlight();
}

function updateCategoryHighlight() {
  categoryList.querySelectorAll('li').forEach(li => {
    li.classList.toggle('active', li.dataset.category === currentCategory);
  });
}

function formatCategoryName(slug) {
  return slug.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

// --- Popular tags ---

let allTopTags = [];

async function fetchPopularTags() {
  const res = await fetch('/api/tags');
  const tags = await res.json();
  allTopTags = tags.slice(0, 30);
  renderTagSections();
}

function renderTagSections() {
  const container = document.getElementById('popular-tags');

  function renderSection(id, label, tags, activeSet, cls) {
    return `<div class="tag-section">
      <div class="popular-tags-header"><span class="popular-tags-toggle" data-section="${id}">${label} ▸</span></div>
      <div class="popular-tags-bar collapsed" data-section="${id}">${tags.map(t =>
        `<span class="tag clickable-tag ${cls}${activeSet.includes(t.name) ? ' active-tag' : ''}" data-tag="${escapeAttr(t.name)}" data-action="${id}">${escapeHtml(t.name)} <span class="tag-count">${t.count}</span></span>`
      ).join('')}</div>
    </div>`;
  }

  container.innerHTML =
    renderSection('include', 'Include Tags', allTopTags, currentTags, 'include-tag') +
    renderSection('exclude', 'Exclude Tags', allTopTags, excludeTags, 'exclude-tag');

  container.querySelectorAll('.popular-tags-toggle').forEach(toggle => {
    toggle.addEventListener('click', () => {
      const section = toggle.dataset.section;
      const bar = container.querySelector(`.popular-tags-bar[data-section="${section}"]`);
      bar.classList.toggle('collapsed');
      const label = section === 'include' ? 'Include Tags' : 'Exclude Tags';
      toggle.textContent = bar.classList.contains('collapsed') ? `${label} ▸` : `${label} ▾`;
    });
  });

  container.querySelectorAll('.clickable-tag').forEach(el => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      const tag = el.dataset.tag;
      const action = el.dataset.action;

      if (action === 'include') {
        const exIdx = excludeTags.indexOf(tag);
        if (exIdx !== -1) excludeTags.splice(exIdx, 1);
        const idx = currentTags.indexOf(tag);
        if (idx !== -1) currentTags.splice(idx, 1);
        else currentTags.push(tag);
      } else {
        const incIdx = currentTags.indexOf(tag);
        if (incIdx !== -1) currentTags.splice(incIdx, 1);
        const idx = excludeTags.indexOf(tag);
        if (idx !== -1) excludeTags.splice(idx, 1);
        else excludeTags.push(tag);
      }

      currentAuthor = '';
      currentPage = 1;
      fetchStories();
      updatePopularTagsHighlight();
    });
  });
}

function updatePopularTagsHighlight() {
  document.querySelectorAll('#popular-tags .clickable-tag').forEach(el => {
    const tag = el.dataset.tag;
    const action = el.dataset.action;
    if (action === 'include') {
      el.classList.toggle('active-tag', currentTags.includes(tag));
    } else {
      el.classList.toggle('active-tag', excludeTags.includes(tag));
    }
  });
}

function hasActiveFilters() {
  return currentCategory || currentSearch || currentAuthor || currentTags.length || excludeTags.length || currentSort !== 'title';
}

function renderActiveFilters() {
  const container = document.getElementById('active-filters');
  if (!hasActiveFilters()) {
    container.innerHTML = '';
    return;
  }

  let html = '<div class="active-filters-bar">';
  if (currentCategory) html += `<span class="filter-chip">Category: ${escapeHtml(formatCategoryName(currentCategory))} <button class="remove-filter" data-type="category">&times;</button></span>`;
  if (currentAuthor) html += `<span class="filter-chip">Author: ${escapeHtml(currentAuthor)} <button class="remove-filter" data-type="author">&times;</button></span>`;
  for (const tag of currentTags) {
    html += `<span class="filter-chip include-chip">+${escapeHtml(tag)} <button class="remove-filter" data-type="includeTag" data-value="${escapeAttr(tag)}">&times;</button></span>`;
  }
  for (const tag of excludeTags) {
    html += `<span class="filter-chip exclude-chip">-${escapeHtml(tag)} <button class="remove-filter" data-type="excludeTag" data-value="${escapeAttr(tag)}">&times;</button></span>`;
  }
  html += '<button id="clear-filters-btn">Clear all</button></div>';
  container.innerHTML = html;

  container.querySelector('#clear-filters-btn').addEventListener('click', clearAllFilters);

  container.querySelectorAll('.remove-filter').forEach(btn => {
    btn.addEventListener('click', () => {
      const type = btn.dataset.type;
      const value = btn.dataset.value;
      if (type === 'category') currentCategory = '';
      else if (type === 'author') currentAuthor = '';
      else if (type === 'includeTag') currentTags = currentTags.filter(t => t !== value);
      else if (type === 'excludeTag') excludeTags = excludeTags.filter(t => t !== value);
      currentPage = 1;
      updateCategoryHighlight();
      updatePopularTagsHighlight();
      fetchStories();
    });
  });
}

function clearAllFilters() {
  currentCategory = '';
  currentSearch = '';
  currentAuthor = '';
  currentTags = [];
  excludeTags = [];
  currentSort = 'title';
  currentPage = 1;
  searchInput.value = '';
  sortSelect.value = 'title';
  updateCategoryHighlight();
  updatePopularTagsHighlight();
  fetchStories();
}

// --- Quick views (top stories on home page) ---

// Shows when the catalog was last refreshed by the daily scrape and how many
// new stories it pulled in. Only on the unfiltered landing page.
async function renderRefreshBanner() {
  const container = document.getElementById('refresh-banner');
  if (!container) return;
  if (hasActiveFilters() || currentPage > 1 || currentSearch || currentAuthor) {
    container.innerHTML = '';
    return;
  }
  try {
    const res = await fetch('/api/scraper/refresh');
    const { lastRun } = await res.json();
    if (!lastRun || !lastRun.finishedAt) { container.innerHTML = ''; return; }
    const count = lastRun.newStories ?? (lastRun.summary || []).reduce((sum, r) => sum + (r.fetched || 0), 0);
    const when = new Date(lastRun.finishedAt).toLocaleString();
    container.innerHTML = `<div class="refresh-info">Last refreshed ${escapeHtml(when)} · `
      + `<strong>${count.toLocaleString()}</strong> new ${count === 1 ? 'story' : 'stories'} fetched</div>`;
  } catch {
    container.innerHTML = '';
  }
}

let quickViewsLoaded = false;

async function renderQuickViews() {
  const container = document.getElementById('quick-views');
  // Only show on unfiltered home page, first page
  if (hasActiveFilters() || currentPage > 1 || currentSearch || currentAuthor) {
    container.innerHTML = '';
    return;
  }
  if (quickViewsLoaded) return; // only load once

  const res = await fetch('/api/top-stories?limit=5');
  const data = await res.json();
  quickViewsLoaded = true;

  function renderSection(title, icon, stories, highlightFn) {
    return `<div class="quick-view-section">
      <h3 class="quick-view-title">${icon} ${title}</h3>
      <div class="quick-view-list">${stories.map(s => {
        const tagsHtml = (s.tags || []).slice(0, 3).map(t =>
          `<span class="qv-tag">${escapeHtml(t)}</span>`
        ).join('');
        return `<div class="quick-view-item" data-category="${escapeAttr(s.category)}" data-filename="${escapeAttr(s.filename)}">
          <span class="qv-title">${escapeHtml(s.title)}</span>
          <span class="qv-author">${escapeHtml(s.author || 'Unknown')}</span>
          <span class="qv-highlight">${highlightFn(s)}</span>
          ${s.description ? `<span class="qv-desc">${escapeHtml(s.description)}</span>` : ''}
          ${tagsHtml ? `<div class="qv-tags">${tagsHtml}</div>` : ''}
          <span class="qv-meta">${s.words ? s.words.toLocaleString() + ' words' : ''}${s.readingTime ? ' · ' + s.readingTime + ' min' : ''}</span>
        </div>`;
      }).join('')}</div>
    </div>`;
  }

  container.innerHTML =
    renderSection('Top Rated', '&#9733;', data.topRated, s => `${s.rating.toFixed(2)} ★ from ${s.ratingCount.toLocaleString()} votes`) +
    renderSection('Most Viewed', '&#128065;', data.mostViewed, s => `${(s.views || 0).toLocaleString()} views`) +
    renderSection('Random Picks', '&#127922;', data.randomPicks, s => `${s.rating.toFixed(1)}★ · ${(s.views || 0).toLocaleString()} views`);

  container.querySelectorAll('.quick-view-item').forEach(el => {
    el.addEventListener('click', () => openStory(el.dataset.category, el.dataset.filename));
  });
}

// --- Story list ---

async function fetchStories(push = true, skipScroll = false) {
  const params = new URLSearchParams({ page: currentPage, limit: 50 });
  if (currentCategory) params.set('category', currentCategory);
  if (currentSearch) params.set('search', currentSearch);
  if (currentAuthor) params.set('author', currentAuthor);
  if (currentTags.length) params.set('tags', currentTags.join(','));
  if (excludeTags.length) params.set('excludeTags', excludeTags.join(','));
  if (currentSort) params.set('sort', currentSort);

  const res = await fetch(`/api/stories?${params}`);
  const data = await res.json();
  totalPages = data.totalPages;

  let label = `${data.totalCount} stories`;
  if (currentAuthor) label = `${data.totalCount} stories by ${currentAuthor}`;
  if (currentTags.length) label += ` tagged "${currentTags.join('", "')}"`;
  if (excludeTags.length) label += ` excluding "${excludeTags.join('", "')}"`;

  resultCount.textContent = label;

  renderStoryList(data.stories);
  renderPagination();
  renderActiveFilters();
  renderRefreshBanner();
  renderQuickViews();

  if (push) pushState(buildHash());
  if (!skipScroll) window.scrollTo(0, 0);
}

function isRead(category, filename) {
  return readCache.some(r => r.category === category && r.filename === filename);
}

function getProgress(category, filename) {
  return progressCache.find(p => p.category === category && p.filename === filename);
}

function renderStoryList(stories) {
  if (stories.length === 0) {
    storyList.innerHTML = '<div style="color:#666;padding:20px;">No stories found.</div>';
    return;
  }

  storyList.innerHTML = stories.map(s => {
    const metaParts = [];
    if (s.rating) metaParts.push(`${s.rating.toFixed(1)}★`);
    if (s.words) metaParts.push(`${(s.words / 1000).toFixed(0)}k words`);
    if (s.date) metaParts.push(s.date);
    if (s.authorStoryCount > 1) metaParts.push(`${s.authorStoryCount} stories`);
    const read = isRead(s.category, s.filename);
    const prog = getProgress(s.category, s.filename);
    let progressHtml = '';
    if (prog && prog.totalStoryPages > 1) {
      const pct = Math.round((prog.storyPage / prog.totalStoryPages) * 100);
      progressHtml = `<span class="progress-indicator">${pct}%</span>`;
    }
    return `<div class="story-item${read ? ' read-item' : ''}" data-category="${escapeAttr(s.category)}" data-filename="${escapeAttr(s.filename)}">
      <div class="story-item-info">
        <span class="title">${read ? '<span class="read-check">✓</span> ' : ''}${escapeHtml(s.title)}${progressHtml}</span>
        <span class="story-item-details">
          ${s.author ? `<span class="author" data-author="${escapeAttr(s.author)}">${escapeHtml(s.author)}</span>` : ''}
          ${metaParts.length ? `<span class="story-item-meta">${metaParts.join(' · ')}</span>` : ''}
        </span>
        ${s.description ? `<span class="description">${escapeHtml(s.description)}</span>` : ''}
        ${s.tags?.length ? `<span class="story-item-tags">${s.tags.map(t => `<span class="tag clickable-tag" data-tag="${escapeAttr(t)}">${escapeHtml(t)}</span>`).join('')}</span>` : ''}
      </div>
      <span class="meta">${s.pages}p</span>
    </div>`;
  }).join('');

  storyList.querySelectorAll('.story-item').forEach(el => {
    el.addEventListener('click', (e) => {
      if (e.target.classList.contains('author') || e.target.classList.contains('clickable-tag')) return;
      const prog = getProgress(el.dataset.category, el.dataset.filename);
      const page = prog ? prog.storyPage : 1;
      openStory(el.dataset.category, el.dataset.filename, page);
    });
  });

  storyList.querySelectorAll('.author').forEach(el => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      currentAuthor = el.dataset.author;
      currentTags = [];
      currentPage = 1;
      fetchStories();
    });
  });

  storyList.querySelectorAll('.clickable-tag').forEach(el => {
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const tag = el.dataset.tag;
      const idx = currentTags.indexOf(tag);
      if (idx !== -1) currentTags.splice(idx, 1);
      else currentTags.push(tag);
      currentAuthor = '';
      currentPage = 1;
      fetchStories();
      updatePopularTagsHighlight();
    });
  });
}

function renderPagination() {
  if (totalPages <= 1) {
    pagination.innerHTML = '';
    return;
  }

  pagination.innerHTML = `
    <button id="prev-btn" ${currentPage <= 1 ? 'disabled' : ''}>&laquo; Prev</button>
    <span class="page-info">${currentPage} / ${totalPages}</span>
    <button id="next-btn" ${currentPage >= totalPages ? 'disabled' : ''}>Next &raquo;</button>
  `;

  document.getElementById('prev-btn')?.addEventListener('click', () => {
    if (currentPage > 1) { currentPage--; fetchStories(); }
  });
  document.getElementById('next-btn')?.addEventListener('click', () => {
    if (currentPage < totalPages) { currentPage++; fetchStories(); }
  });
}

// --- Story reader ---

let currentStoryData = null;

async function openStory(category, filename, storyPage = 1, push = true, skipScroll = false) {
  hideAllViews();
  storyReader.classList.remove('hidden');

  currentStoryCategory = category;
  currentStoryFilename = filename;
  currentStoryPage = storyPage;

  document.getElementById('story-title').textContent = 'Loading...';
  document.getElementById('story-meta').innerHTML = '';
  document.getElementById('story-content').innerHTML = '';
  document.getElementById('story-nav').innerHTML = '';
  document.getElementById('series-chapters').innerHTML = '';
  document.getElementById('more-by-author').innerHTML = '';
  document.getElementById('related-stories').innerHTML = '';
  document.getElementById('reading-time-bar').innerHTML = '';

  if (push) pushState(storyHash(category, filename, storyPage));

  const res = await fetch(`/api/stories/${encodeURIComponent(category)}/${encodeURIComponent(filename)}?page=${storyPage}`);
  const story = await res.json();
  currentStoryData = story;

  document.getElementById('story-title').textContent = story.title;

  // Reading time bar
  if (story.readingTime || story.words) {
    const rtParts = [];
    if (story.readingTime) rtParts.push(`${story.readingTime} min read`);
    if (story.words) rtParts.push(`${story.words.toLocaleString()} words`);
    if (story.totalStoryPages > 1) rtParts.push(`Page ${story.storyPage}/${story.totalStoryPages}`);
    document.getElementById('reading-time-bar').innerHTML = `<div class="reading-time-display">${rtParts.join(' · ')}</div>`;
  }

  const authorLink = story.author
    ? `<a href="#" class="author-link" data-author="${escapeAttr(story.author)}">${escapeHtml(story.author)}</a>`
    : '';
  const metaParts = [formatCategoryName(story.category)];
  if (authorLink) metaParts.push(`by ${authorLink}`);
  if (story.rating) metaParts.push(`${story.rating.toFixed(1)}★ (${story.ratingCount} votes)`);
  if (story.views) metaParts.push(`${story.views.toLocaleString()} views`);
  if (story.favorites) metaParts.push(`${story.favorites} favs`);
  if (story.date) metaParts.push(story.date);

  let metaHtml = `<div class="meta-line">${metaParts.join(' · ')}</div>`;
  if (story.description) {
    metaHtml += `<div class="meta-description">${escapeHtml(story.description)}</div>`;
  }
  if (story.tags?.length) {
    metaHtml += `<div class="meta-tags">${story.tags.map(t => `<span class="tag clickable-tag" data-tag="${escapeAttr(t)}">${escapeHtml(t)}</span>`).join('')}</div>`;
  }
  if (story.series) {
    metaHtml += `<div class="meta-series">Series: ${escapeHtml(story.series)}</div>`;
  }
  document.getElementById('story-meta').innerHTML = metaHtml;

  const contentEl = document.getElementById('story-content');
  contentEl.innerHTML = formatContent(story.content);
  applyFontSize(parseInt(localStorage.getItem('fontSize')) || 105);

  // Story page pagination + prev/next story nav
  let navHtml = '';

  if (story.totalStoryPages > 1) {
    navHtml += '<div class="story-page-nav">';
    navHtml += `<button class="sp-prev" ${story.storyPage <= 1 ? 'disabled' : ''}>&laquo; Prev Page</button>`;
    navHtml += `<span class="page-info">Page ${story.storyPage} / ${story.totalStoryPages}</span>`;
    navHtml += `<button class="sp-next" ${story.storyPage >= story.totalStoryPages ? 'disabled' : ''}>Next Page &raquo;</button>`;
    navHtml += '</div>';
  }

  navHtml += '<div class="story-nav-buttons">';
  if (story.prev) {
    navHtml += `<button class="nav-prev" data-category="${escapeAttr(story.prev.category)}" data-filename="${escapeAttr(story.prev.filename)}">&larr; ${escapeHtml(story.prev.title)}</button>`;
  } else {
    navHtml += '<span></span>';
  }
  if (story.next) {
    navHtml += `<button class="nav-next" data-category="${escapeAttr(story.next.category)}" data-filename="${escapeAttr(story.next.filename)}">${escapeHtml(story.next.title)} &rarr;</button>`;
  } else {
    navHtml += '<span></span>';
  }
  navHtml += '</div>';
  document.getElementById('story-nav').innerHTML = navHtml;

  // Story page navigation
  document.querySelector('.sp-prev')?.addEventListener('click', () => {
    if (story.storyPage > 1) openStory(category, filename, story.storyPage - 1);
  });
  document.querySelector('.sp-next')?.addEventListener('click', () => {
    if (story.storyPage < story.totalStoryPages) openStory(category, filename, story.storyPage + 1);
  });

  // Prev/next story navigation
  document.querySelector('.nav-prev')?.addEventListener('click', (e) => {
    openStory(e.currentTarget.dataset.category, e.currentTarget.dataset.filename);
  });
  document.querySelector('.nav-next')?.addEventListener('click', (e) => {
    openStory(e.currentTarget.dataset.category, e.currentTarget.dataset.filename);
  });

  // Author link in meta
  document.querySelector('.author-link')?.addEventListener('click', (e) => {
    e.preventDefault();
    currentAuthor = e.target.dataset.author;
    currentTags = [];
    currentPage = 1;
    showListView();
    fetchStories();
  });

  // Tag links in meta
  document.querySelectorAll('#story-meta .clickable-tag').forEach(el => {
    el.addEventListener('click', () => {
      currentTags = [el.dataset.tag];
      currentAuthor = '';
      currentPage = 1;
      showListView();
      fetchStories();
      updatePopularTagsHighlight();
    });
  });

  updateBookmarkBtn();
  updateReadBtn();
  if (!skipScroll) window.scrollTo(0, 0);

  // Save progress & history (fire and forget)
  if (story.totalStoryPages > 1) {
    fetch('/api/progress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category, filename, storyPage: story.storyPage, totalStoryPages: story.totalStoryPages }),
    }).then(() => loadProgressCache());
  }

  fetch('/api/history', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category, filename, title: story.title, author: story.author }),
  });

  // Load series chapters, more by author & related stories
  loadSeriesChapters(story);
  loadMoreByAuthor(story);
  loadRelatedStories(story);
}

async function loadSeriesChapters(story) {
  const container = document.getElementById('series-chapters');
  const res = await fetch(`/api/series-chapters?title=${encodeURIComponent(story.title)}`);
  const chapters = await res.json();
  if (!chapters.length) { container.innerHTML = ''; return; }

  container.innerHTML = `<h3 class="rec-heading">All Chapters</h3>
    <div class="rec-list">${chapters.map(c =>
      `<div class="rec-item${c.filename === currentStoryFilename ? ' current-chapter' : ''}" data-category="${escapeAttr(c.category)}" data-filename="${escapeAttr(c.filename)}">
        <span class="rec-title">${escapeHtml(c.title)}</span>
        ${c.rating ? `<span class="rec-meta">${c.rating.toFixed(1)}★</span>` : ''}
      </div>`
    ).join('')}</div>`;

  container.querySelectorAll('.rec-item:not(.current-chapter)').forEach(el => {
    el.addEventListener('click', () => openStory(el.dataset.category, el.dataset.filename));
  });
}

async function loadMoreByAuthor(story) {
  if (!story.author) return;
  const container = document.getElementById('more-by-author');
  const res = await fetch(`/api/stories/by-author/${encodeURIComponent(story.author)}?limit=5&exclude=${encodeURIComponent(story.filename || '')}`);
  const stories = await res.json();
  if (!stories.length) return;

  container.innerHTML = `<h3 class="rec-heading">More by ${escapeHtml(story.author)}</h3>
    <div class="rec-list">${stories.map(s =>
      `<div class="rec-item" data-category="${escapeAttr(s.category)}" data-filename="${escapeAttr(s.filename)}">
        <span class="rec-title">${escapeHtml(s.title)}</span>
        <span class="rec-meta">${s.rating ? s.rating.toFixed(1) + '★' : ''} ${s.words ? (s.words / 1000).toFixed(0) + 'k words' : ''}</span>
      </div>`
    ).join('')}</div>`;

  container.querySelectorAll('.rec-item').forEach(el => {
    el.addEventListener('click', () => openStory(el.dataset.category, el.dataset.filename));
  });
}

async function loadRelatedStories(story) {
  const container = document.getElementById('related-stories');
  const res = await fetch(`/api/stories/related/${encodeURIComponent(story.category)}/${encodeURIComponent(currentStoryFilename)}?limit=5`);
  const stories = await res.json();
  if (!stories.length) return;

  container.innerHTML = `<h3 class="rec-heading">Related Stories</h3>
    <div class="rec-list">${stories.map(s =>
      `<div class="rec-item" data-category="${escapeAttr(s.category)}" data-filename="${escapeAttr(s.filename)}">
        <span class="rec-title">${escapeHtml(s.title)}</span>
        <span class="rec-meta">${s.author ? escapeHtml(s.author) : ''} ${s.rating ? '· ' + s.rating.toFixed(1) + '★' : ''}</span>
      </div>`
    ).join('')}</div>`;

  container.querySelectorAll('.rec-item').forEach(el => {
    el.addEventListener('click', () => openStory(el.dataset.category, el.dataset.filename));
  });
}

function showListView() {
  hideAllViews();
  storyListView.classList.remove('hidden');
  sidebar.classList.remove('hidden');
}

// --- Bookmarks ---

async function fetchBookmarks() {
  const res = await fetch('/api/bookmarks');
  bookmarksCache = await res.json();
}

function isBookmarked(category, filename) {
  return bookmarksCache.some(b => b.category === category && b.filename === filename);
}

function updateBookmarkBtn() {
  if (isBookmarked(currentStoryCategory, currentStoryFilename)) {
    bookmarkBtn.textContent = 'Bookmarked';
    bookmarkBtn.classList.add('bookmarked');
  } else {
    bookmarkBtn.textContent = 'Bookmark';
    bookmarkBtn.classList.remove('bookmarked');
  }
}

async function toggleBookmark() {
  const category = currentStoryCategory;
  const filename = currentStoryFilename;
  const bookmarked = isBookmarked(category, filename);

  if (bookmarked) {
    await fetch('/api/bookmarks', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category, filename }),
    });
  } else {
    const title = document.getElementById('story-title').textContent;
    await fetch('/api/bookmarks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category, filename, title, storyPage: currentStoryPage }),
    });
  }

  await fetchBookmarks();
  updateBookmarkBtn();
}

async function showBookmarks(push = true) {
  hideAllViews();
  bookmarksView.classList.remove('hidden');
  if (push) pushState('#bookmarks');

  await fetchBookmarks();

  if (bookmarksCache.length === 0) {
    bookmarksList.innerHTML = '<div style="color:#666;padding:20px;">No bookmarks yet.</div>';
    return;
  }

  bookmarksList.innerHTML = bookmarksCache.map(b => {
    const metaParts = [];
    if (b.author) metaParts.push(escapeHtml(b.author));
    if (b.rating) metaParts.push(`${b.rating.toFixed(1)}★`);
    if (b.storyPage > 1) metaParts.push(`page ${b.storyPage}`);
    return `<div class="story-item bookmark-item" data-category="${escapeAttr(b.category)}" data-filename="${escapeAttr(b.filename)}" data-page="${b.storyPage || 1}">
      <div class="story-item-info">
        <span class="title">${escapeHtml(b.title)}</span>
        ${metaParts.length ? `<span class="story-item-meta">${metaParts.join(' · ')}</span>` : ''}
      </div>
      <button class="remove-bookmark" data-category="${escapeAttr(b.category)}" data-filename="${escapeAttr(b.filename)}">Remove</button>
    </div>`;
  }).join('');

  bookmarksList.querySelectorAll('.bookmark-item').forEach(el => {
    el.addEventListener('click', (e) => {
      if (e.target.classList.contains('remove-bookmark')) return;
      openStory(el.dataset.category, el.dataset.filename, parseInt(el.dataset.page) || 1);
    });
  });

  bookmarksList.querySelectorAll('.remove-bookmark').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await fetch('/api/bookmarks', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: btn.dataset.category, filename: btn.dataset.filename }),
      });
      await showBookmarks(false);
    });
  });
}

// --- Mark as read ---

async function loadReadCache() {
  const res = await fetch('/api/read');
  readCache = await res.json();
}

async function loadProgressCache() {
  const res = await fetch('/api/progress');
  progressCache = await res.json();
}

function updateReadBtn() {
  const btn = document.getElementById('mark-read-btn');
  if (isRead(currentStoryCategory, currentStoryFilename)) {
    btn.textContent = 'Read ✓';
    btn.classList.add('is-read');
  } else {
    btn.textContent = 'Mark as read';
    btn.classList.remove('is-read');
  }
}

async function toggleRead() {
  const category = currentStoryCategory;
  const filename = currentStoryFilename;
  const read = isRead(category, filename);

  await fetch('/api/read', {
    method: read ? 'DELETE' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category, filename }),
  });

  await loadReadCache();
  updateReadBtn();
}

// --- Reading history ---

async function showHistory(push = true) {
  hideAllViews();
  historyView.classList.remove('hidden');
  if (push) pushState('#history');

  const res = await fetch('/api/history?limit=50');
  const history = await res.json();

  if (history.length === 0) {
    historyList.innerHTML = '<div style="color:#666;padding:20px;">No reading history yet.</div>';
    return;
  }

  historyList.innerHTML = history.map(h => {
    const metaParts = [];
    if (h.author) metaParts.push(escapeHtml(h.author));
    if (h.viewedAt) metaParts.push(new Date(h.viewedAt).toLocaleDateString());
    return `<div class="story-item" data-category="${escapeAttr(h.category)}" data-filename="${escapeAttr(h.filename)}">
      <div class="story-item-info">
        <span class="title">${escapeHtml(h.title || h.filename)}</span>
        ${metaParts.length ? `<span class="story-item-meta">${metaParts.join(' · ')}</span>` : ''}
      </div>
    </div>`;
  }).join('');

  historyList.querySelectorAll('.story-item').forEach(el => {
    el.addEventListener('click', () => openStory(el.dataset.category, el.dataset.filename));
  });
}

// --- Reading lists ---

async function showLists(push = true) {
  hideAllViews();
  listsView.classList.remove('hidden');
  if (push) pushState('#lists');

  const res = await fetch('/api/lists');
  const lists = await res.json();

  if (lists.length === 0) {
    listsContent.innerHTML = '<div style="color:#666;padding:20px;">No reading lists yet. Create one above.</div>';
    return;
  }

  listsContent.innerHTML = lists.map(l =>
    `<div class="reading-list">
      <div class="reading-list-header">
        <h3>${escapeHtml(l.name)} <span class="count">${l.stories.length}</span></h3>
        <button class="delete-list-btn" data-name="${escapeAttr(l.name)}">Delete</button>
      </div>
      <div class="reading-list-stories">${l.stories.length ? l.stories.map(s =>
        `<div class="story-item" data-category="${escapeAttr(s.category)}" data-filename="${escapeAttr(s.filename)}">
          <div class="story-item-info">
            <span class="title">${escapeHtml(s.title || s.filename)}</span>
            ${s.author ? `<span class="story-item-meta">${escapeHtml(s.author)}</span>` : ''}
          </div>
          <button class="remove-from-list" data-list="${escapeAttr(l.name)}" data-category="${escapeAttr(s.category)}" data-filename="${escapeAttr(s.filename)}">Remove</button>
        </div>`
      ).join('') : '<div style="color:#666;padding:8px;">Empty list</div>'}</div>
    </div>`
  ).join('');

  listsContent.querySelectorAll('.delete-list-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      await fetch('/api/lists', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: btn.dataset.name }),
      });
      await showLists(false);
    });
  });

  listsContent.querySelectorAll('.story-item').forEach(el => {
    el.addEventListener('click', (e) => {
      if (e.target.classList.contains('remove-from-list')) return;
      openStory(el.dataset.category, el.dataset.filename);
    });
  });

  listsContent.querySelectorAll('.remove-from-list').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      await fetch(`/api/lists/${encodeURIComponent(btn.dataset.list)}/stories`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: btn.dataset.category, filename: btn.dataset.filename }),
      });
      await showLists(false);
    });
  });
}

// --- Add to list dropdown ---

async function showListDropdown() {
  const dropdown = document.getElementById('list-dropdown');
  if (!dropdown.classList.contains('hidden')) {
    dropdown.classList.add('hidden');
    return;
  }

  const res = await fetch('/api/lists');
  const lists = await res.json();

  if (lists.length === 0) {
    dropdown.innerHTML = '<div class="dropdown-empty">No lists yet</div>';
  } else {
    dropdown.innerHTML = lists.map(l =>
      `<div class="dropdown-item" data-name="${escapeAttr(l.name)}">${escapeHtml(l.name)}</div>`
    ).join('');
  }

  dropdown.classList.remove('hidden');

  dropdown.querySelectorAll('.dropdown-item').forEach(el => {
    el.addEventListener('click', async () => {
      await fetch(`/api/lists/${encodeURIComponent(el.dataset.name)}/stories`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category: currentStoryCategory,
          filename: currentStoryFilename,
          title: currentStoryData?.title || '',
          author: currentStoryData?.author || '',
        }),
      });
      dropdown.classList.add('hidden');
    });
  });
}

// --- Random story ---

async function openRandomStory() {
  const params = new URLSearchParams();
  if (currentCategory) params.set('category', currentCategory);
  if (currentTags.length) params.set('tags', currentTags.join(','));
  if (excludeTags.length) params.set('excludeTags', excludeTags.join(','));

  const res = await fetch(`/api/stories/random?${params}`);
  if (!res.ok) return;
  const story = await res.json();
  openStory(story.category, story.filename);
}

// --- Utilities ---

function formatContent(text) {
  text = text.replace(/\r\n/g, '\n');

  const allowedTagRe = /^\/?(p|br|div|span|em|i|b|u|strong|center|hr|blockquote|pre|a)(\s[^>]*)?\/?$/i;
  const hasAnyHtml = /<[^>]+>/i.test(text);

  if (hasAnyHtml) {
    // Keep allowed tags, escape everything else
    const sanitized = text.replace(/<(\/?)([^>]+)>/g, (match, slash, inner) => {
      const tag = (slash + inner).trim();
      return allowedTagRe.test(tag) ? match : escapeHtml(match);
    });
    // If block-level tags exist, return as-is
    if (/<\/?(?:p|div|blockquote)\b/i.test(sanitized)) return sanitized;
    // Otherwise wrap in paragraphs
    return sanitized
      .split(/\n{2,}/)
      .map(p => `<p>${p.replace(/\n/g, '<br>')}</p>`)
      .join('');
  }

  // Plain text
  const escaped = escapeHtml(text);
  return escaped
    .split(/\n{2,}/)
    .map(p => `<p>${p.replace(/\n/g, '<br>')}</p>`)
    .join('');
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function escapeAttr(text) {
  return text.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

// --- Keyboard shortcuts ---

document.addEventListener('keydown', (e) => {
  // Don't handle if typing in an input
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') {
    if (e.key === 'Escape') e.target.blur();
    return;
  }

  const inReader = !storyReader.classList.contains('hidden');

  switch (e.key) {
    case 'ArrowLeft':
      if (inReader) {
        document.querySelector('.sp-prev')?.click();
        e.preventDefault();
      }
      break;
    case 'ArrowRight':
      if (inReader) {
        document.querySelector('.sp-next')?.click();
        e.preventDefault();
      }
      break;
    case 'b':
      if (inReader) toggleBookmark();
      break;
    case 'r':
      openRandomStory();
      break;
    case '/':
      e.preventDefault();
      searchInput.focus();
      break;
    case 'Escape':
      if (inReader) {
        showListView();
        pushState(buildHash());
      }
      document.getElementById('keyboard-help').classList.add('hidden');
      break;
    case '?':
      document.getElementById('keyboard-help').classList.toggle('hidden');
      break;
  }
});

// --- Event listeners ---

document.getElementById('back-btn').addEventListener('click', () => {
  showListView();
  pushState(buildHash());
});

homeLink.addEventListener('click', (e) => {
  e.preventDefault();
  clearAllFilters();
  showListView();
});

sortSelect.addEventListener('change', () => {
  currentSort = sortSelect.value;
  currentPage = 1;
  fetchStories();
});

bookmarkBtn.addEventListener('click', toggleBookmark);
document.getElementById('mark-read-btn').addEventListener('click', toggleRead);
document.getElementById('add-to-list-btn').addEventListener('click', showListDropdown);

bookmarksLink.addEventListener('click', (e) => { e.preventDefault(); showBookmarks(); });
historyLink.addEventListener('click', (e) => { e.preventDefault(); showHistory(); });
listsLink.addEventListener('click', (e) => { e.preventDefault(); showLists(); });

document.getElementById('random-btn').addEventListener('click', (e) => {
  e.preventDefault();
  openRandomStory();
});

document.getElementById('create-list-btn').addEventListener('click', async () => {
  const input = document.getElementById('new-list-input');
  const name = input.value.trim();
  if (!name) return;
  await fetch('/api/lists', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  input.value = '';
  await showLists(false);
});

document.getElementById('close-help').addEventListener('click', () => {
  document.getElementById('keyboard-help').classList.add('hidden');
});

// Close dropdown when clicking outside
document.addEventListener('click', (e) => {
  const dropdown = document.getElementById('list-dropdown');
  if (!e.target.closest('.add-to-list-wrap')) {
    dropdown.classList.add('hidden');
  }
});

// Font size controls
let currentFontSize = parseInt(localStorage.getItem('fontSize')) || 105;
document.getElementById('font-down').addEventListener('click', () => {
  currentFontSize = Math.max(70, currentFontSize - 10);
  applyFontSize(currentFontSize);
});
document.getElementById('font-up').addEventListener('click', () => {
  currentFontSize = Math.min(200, currentFontSize + 10);
  applyFontSize(currentFontSize);
});

// Theme controls
document.querySelectorAll('.theme-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    document.body.dataset.theme = btn.dataset.theme;
    localStorage.setItem('theme', btn.dataset.theme);
    updateThemeButtons();
  });
});
updateThemeButtons();

let debounceTimer;
searchInput.addEventListener('input', () => {
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    currentSearch = searchInput.value.trim();
    currentAuthor = '';
    currentPage = 1;
    fetchStories();
  }, 300);
});

// --- Scraper ---
let scraperPolling = null;

function showScraper(push = true) {
  hideAllViews();
  scraperView.classList.remove('hidden');
  if (push) pushState('#scraper');
  pollScraperProgress();
}

function formatScraperProgress(p) {
  if (!p.running) return '<div class="scraper-idle">No task running.</div>';
  if (p.phase === 'starting') return '<div class="scraper-running">Starting...</div>';
  if (p.phase === 'done') return `<div class="scraper-done">Done! ${JSON.stringify(p.result || {})}</div>`;
  if (p.phase === 'stopped') return `<div class="scraper-stopped">Stopped: ${p.error || ''}</div>`;

  let html = `<div class="scraper-running"><strong>${p.task}</strong>`;
  if (p.phase === 'discovering') {
    html += ` — Discovering [${p.letter}] page ${p.page}/${p.pageCount}, ${p.storiesFound} stories found`;
  } else if (p.current && p.total) {
    const pct = ((p.current / p.total) * 100).toFixed(1);
    html += ` — ${p.current}/${p.total} (${pct}%)`;
    if (p.item) html += ` — ${escapeHtml(p.item)}`;
    html += `<div class="scraper-progress-bar"><div class="scraper-progress-fill" style="width:${pct}%"></div></div>`;
  }

  const stats = [];
  if (p.fetched != null) stats.push(`Fetched: ${p.fetched}`);
  if (p.updated != null) stats.push(`Updated: ${p.updated}`);
  if (p.fixed != null) stats.push(`Fixed: ${p.fixed}`);
  if (p.skipped != null) stats.push(`Skipped: ${p.skipped}`);
  if (p.errors != null) stats.push(`Errors: ${p.errors}`);
  if (stats.length) html += `<div class="scraper-stats">${stats.join(' · ')}</div>`;

  html += '</div>';
  return html;
}

async function pollScraperProgress() {
  try {
    const res = await fetch('/api/scraper/progress');
    const p = await res.json();
    document.getElementById('scraper-status').innerHTML = formatScraperProgress(p);

    const startBtn = document.getElementById('scraper-start-btn');
    const stopBtn = document.getElementById('scraper-stop-btn');
    startBtn.disabled = p.running;
    stopBtn.disabled = !p.running;

    // Header indicator
    if (p.running && p.phase !== 'done' && p.phase !== 'stopped') {
      scraperIndicator.classList.remove('hidden');
      scraperIndicator.textContent = p.current && p.total
        ? `${p.task} ${((p.current / p.total) * 100).toFixed(0)}%`
        : p.task;
    } else {
      scraperIndicator.classList.add('hidden');
    }
  } catch {}
}

// Poll every 2 seconds
setInterval(pollScraperProgress, 2000);

document.getElementById('scraper-start-btn').addEventListener('click', async () => {
  const task = document.getElementById('scraper-task').value;
  const category = document.getElementById('scraper-category').value.trim();
  if (!category) return;

  try {
    const res = await fetch('/api/scraper/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ task, category }),
    });
    const data = await res.json();
    if (!res.ok) alert(data.error);
    pollScraperProgress();
  } catch (err) {
    alert('Failed to start: ' + err.message);
  }
});

document.getElementById('scraper-stop-btn').addEventListener('click', async () => {
  try {
    await fetch('/api/scraper/stop', { method: 'POST' });
    pollScraperProgress();
  } catch {}
});

// --- Init ---
Promise.all([
  fetchCategories(),
  fetchPopularTags(),
  fetchBookmarks(),
  loadReadCache(),
  loadProgressCache(),
]).then(() => {
  // Restore last URL when PWA reopens without a hash
  if (!location.hash) {
    const saved = localStorage.getItem('lastHash');
    if (saved) {
      history.replaceState(null, '', saved);
    }
  }
  if (location.hash) {
    navigateFromHash();
  } else {
    fetchStories();
  }
});
