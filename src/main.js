import { html, reactive } from '@arrow-js/core';
import { initDB, getStoryById, getStoryByUrl, saveStory, getAllStories, deleteStoryById, deleteStoryByUrl, titleToId } from './db.js';

// State management
const state = reactive({
  storyId: '',
  storyUrl: '',
  storyContent: '',
  storyTitle: '',
  loading: false,
  status: '',
  statusType: 'info', // info, error, success
  currentPage: 0,
  totalPages: 0,
  storedStories: [],
  showStoredStories: true,
  copySuccess: false
});

// URL management functions
function updateURL(storyId, scrollPosition) {
  const params = new URLSearchParams();
  if (storyId) {
    params.set('story', storyId); // ID is already URL-safe
  }
  if (scrollPosition !== undefined && scrollPosition !== null) {
    params.set('scroll', scrollPosition.toString());
  }
  
  const newURL = params.toString() 
    ? `${window.location.pathname}?${params.toString()}`
    : window.location.pathname;
  
  window.history.replaceState({}, '', newURL);
}

function getURLParams() {
  const params = new URLSearchParams(window.location.search);
  const storyId = params.get('story');
  const scrollPosition = params.get('scroll') ? parseInt(params.get('scroll'), 10) : null;
  return { 
    storyId: storyId && storyId.trim() ? storyId.trim() : null, 
    scrollPosition 
  };
}

// Scroll position tracking (throttled)
let scrollTimeout = null;
let isRestoringScroll = false; // Flag to prevent saving during restoration

function saveScrollPosition() {
  // Don't save scroll position while we're restoring it
  if (isRestoringScroll) {
    return;
  }
  
  if (scrollTimeout) {
    clearTimeout(scrollTimeout);
  }
  
  scrollTimeout = setTimeout(() => {
    const scrollY = window.scrollY || window.pageYOffset;
    if (state.storyId && scrollY > 0) {
      updateURL(state.storyId, scrollY);
    }
  }, 100); // Throttle to every 100ms
}

// Restore scroll position
function restoreScrollPosition(scrollPosition) {
  if (scrollPosition !== null && scrollPosition !== undefined && scrollPosition > 0) {
    isRestoringScroll = true;
    
    // Prevent browser from scrolling to top initially
    if (window.scrollY === 0) {
      // Set scroll position immediately to prevent jump
      window.scrollTo(0, scrollPosition);
    }
    
    // Wait for content to be fully rendered - check multiple times
    const attemptScroll = (attempt = 0) => {
      const storyContent = document.querySelector('.story-content');
      const bodyHeight = document.body.scrollHeight;
      const currentScroll = window.scrollY || window.pageYOffset;
      
      // Check if content is rendered and page height is sufficient
      if (storyContent && storyContent.offsetHeight > 0 && bodyHeight > scrollPosition) {
        // Content is rendered, ensure we're at the right position
        if (Math.abs(currentScroll - scrollPosition) > 5) {
          window.scrollTo({
            top: scrollPosition,
            behavior: 'instant'
          });
        }
        
        // Wait a bit then verify scroll position stuck
        setTimeout(() => {
          const finalScroll = window.scrollY || window.pageYOffset;
          if (Math.abs(finalScroll - scrollPosition) > 5) {
            // Scroll didn't stick, try one more time
            window.scrollTo({
              top: scrollPosition,
              behavior: 'instant'
            });
          }
          // Re-enable scroll saving after a delay
          setTimeout(() => {
            isRestoringScroll = false;
          }, 300);
        }, 150);
      } else if (attempt < 40) {
        // Content not ready yet, try again (up to 40 attempts = 2 seconds)
        // Keep scroll position while waiting
        if (currentScroll !== scrollPosition && bodyHeight > scrollPosition) {
          window.scrollTo({
            top: scrollPosition,
            behavior: 'instant'
          });
        }
        setTimeout(() => attemptScroll(attempt + 1), 50);
      } else {
        // Give up after max attempts
        isRestoringScroll = false;
      }
    };
    
    // Start attempting after a small delay to let initial render happen
    requestAnimationFrame(() => {
      setTimeout(() => {
        attemptScroll();
      }, 50);
    });
  }
}

// Update header and saved stories visibility based on story content
function updateUIState(skipScrollUpdate = false) {
  const hasStory = !!state.storyContent;
  
  // Collapse saved stories when a story is loaded (set state immediately)
  state.showStoredStories = !hasStory;
  
  // Update URL with story ID (but don't update scroll position if we're restoring)
  if (hasStory && state.storyId) {
    if (!skipScrollUpdate && !isRestoringScroll) {
      updateURL(state.storyId, window.scrollY || window.pageYOffset);
    } else {
      // Just update story ID, keep existing scroll position
      const { scrollPosition } = getURLParams();
      updateURL(state.storyId, scrollPosition);
    }
  } else if (!hasStory) {
    updateURL(null, null);
  }
  
  // Use requestAnimationFrame to ensure DOM is updated before manipulating header
  requestAnimationFrame(() => {
    const header = document.getElementById('header');
    if (header) {
      if (hasStory) {
        header.classList.add('collapsed');
      } else {
        header.classList.remove('collapsed');
      }
    }
  });
}

// Initialize DB and load stored stories on app start
initDB().then(async () => {
  await loadStoredStories();
  
  // Wait for DOM to be ready
  await new Promise(resolve => {
    if (document.readyState === 'complete') {
      resolve();
    } else {
      window.addEventListener('load', resolve);
    }
  });
  
  // Check URL params for story ID and scroll position
  const { storyId, scrollPosition } = getURLParams();
  console.log('URL params:', { storyId, scrollPosition });
  
  // If we have a scroll position, set it immediately to prevent jump to top
  if (scrollPosition && scrollPosition > 0) {
    // Set scroll position immediately before content loads
    window.scrollTo(0, scrollPosition);
  }
  
  if (storyId) {
    console.log('Loading story from URL:', storyId);
    // Try to load story from DB by ID
    let story = await getStoryById(storyId);
    
    // If not found, try with number suffixes (in case of duplicates)
    if (!story) {
      console.log('Story not found by exact ID, trying variations...');
      for (let i = 1; i <= 10; i++) {
        const variantId = `${storyId}-${i}`;
        story = await getStoryById(variantId);
        if (story) {
          console.log(`Story found with ID variant: ${variantId}`);
          // Update URL to use the correct ID
          updateURL(variantId, scrollPosition);
          break;
        }
      }
    }
    
    // If still not found, search all stories for a match
    if (!story) {
      console.log('Searching all stories for partial match...');
      const allStories = await getAllStories();
      console.log(`Found ${allStories.length} stories in database`);
      console.log('Story IDs:', allStories.map(s => s.id));
      
      // Try to find by partial match (starts with the ID)
      story = allStories.find(s => s.id.startsWith(storyId) || storyId.startsWith(s.id));
      
      if (story) {
        console.log(`Found story by partial match: ${story.id}`);
        // Update URL to use the correct ID
        updateURL(story.id, scrollPosition);
      }
    }
    
    if (story) {
      console.log('Story found:', story.title);
      state.storyId = story.id;
      state.storyUrl = story.url;
      state.storyContent = story.content;
      state.storyTitle = story.title;
      state.status = 'Loaded from saved stories';
      state.statusType = 'success';
      // Update UI but don't update scroll in URL yet
      updateUIState(true);
      // Wait for DOM to update, then restore scroll position
      requestAnimationFrame(() => {
        setTimeout(() => {
          restoreScrollPosition(scrollPosition);
        }, 100);
      });
    } else {
      console.log('Story not found by ID:', storyId);
      // Story not found by ID, try to find by URL (backward compatibility)
      // Check if storyId might actually be a URL (for old bookmarks)
      if (storyId.startsWith('http')) {
        const storyByUrl = await getStoryByUrl(storyId);
        if (storyByUrl) {
          console.log('Story found by URL:', storyByUrl.title);
          state.storyId = storyByUrl.id;
          state.storyUrl = storyByUrl.url;
          state.storyContent = storyByUrl.content;
          state.storyTitle = storyByUrl.title;
          state.status = 'Loaded from saved stories';
          state.statusType = 'success';
          updateUIState(true);
          // Update URL to use ID instead of URL
          updateURL(storyByUrl.id, scrollPosition);
          requestAnimationFrame(() => {
            setTimeout(() => {
              restoreScrollPosition(scrollPosition);
            }, 100);
          });
        } else {
          console.log('Story not found by URL either');
          state.status = 'Story not found';
          state.statusType = 'error';
        }
      } else {
        console.log('Story ID is not a URL, and story not found');
        state.status = 'Story not found';
        state.statusType = 'error';
      }
    }
  }
  
  // Set up scroll listener to save scroll position
  window.addEventListener('scroll', saveScrollPosition, { passive: true });
  
  // Set up header click handler to unload story
  const header = document.getElementById('header');
  if (header) {
    header.addEventListener('click', () => {
      if (state.storyContent) {
        unloadStory();
      }
    });
  }
});

// Extract story title from HTML
function extractStoryTitle(html) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  
  // Try common title selectors
  const titleSelectors = [
    'h1.bc-title',
    'h1',
    'title',
    '.story-title',
    '[class*="title"]'
  ];
  
  for (const selector of titleSelectors) {
    const titleEl = doc.querySelector(selector);
    if (titleEl) {
      const title = titleEl.textContent.trim();
      if (title && title.length > 0 && title.length < 200) {
        return title;
      }
    }
  }
  
  return null;
}

// Extract story content from HTML
function extractStoryContent(html) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  
  // Try to find the story content - look for common story container classes
  const storyDiv = doc.querySelector('.aa_ht') || doc.querySelector('[class*="story"]');
  
  if (storyDiv) {
    // Remove unwanted elements like ads, navigation, etc.
    const unwanted = storyDiv.querySelectorAll('script, style, .ad, .advertisement, nav, header, footer');
    unwanted.forEach(el => el.remove());
    
    // Get all paragraphs
    const paragraphs = storyDiv.querySelectorAll('p');
    return Array.from(paragraphs)
      .map(p => p.textContent.trim())
      .filter(text => text.length > 0)
      .join('\n\n');
  }
  
  // Fallback: try to find any content in common containers
  const fallback = doc.querySelector('article') || doc.querySelector('.content') || doc.querySelector('main');
  if (fallback) {
    return fallback.textContent.trim();
  }
  
  return 'Could not extract story content. The page structure may have changed.';
}

// Fetch a single page
async function fetchPage(url, pageNum = 1) {
  // Ensure URL doesn't already have query parameters
  const baseUrl = url.split('?')[0];
  const pageUrl = pageNum === 1 ? baseUrl : `${baseUrl}?page=${pageNum}`;
  const corsUrl = `https://api.cors.lol/?url=${encodeURIComponent(pageUrl)}`;
  
  console.log(`Fetching: ${pageUrl}`);
  
  try {
    const response = await fetch(corsUrl);
    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }
    const html = await response.text();
    const content = extractStoryContent(html);
    
    if (!content || content.trim().length === 0) {
      console.warn(`Page ${pageNum} returned empty content after extraction`);
    }
    
    return { content, html };
  } catch (error) {
    console.error(`Error fetching page ${pageNum} from ${pageUrl}:`, error);
    throw new Error(`Failed to fetch page ${pageNum}: ${error.message}`);
  }
}

// Detect total number of pages by trying to fetch them sequentially
async function detectTotalPages(url) {
  try {
    const corsUrl = `https://api.cors.lol/?url=${encodeURIComponent(url)}`;
    const response = await fetch(corsUrl);
    const html = await response.text();
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    
    let maxPage = 1;
    
    // Look for pagination links - search for links with href containing ?page=
    const pageLinks = doc.querySelectorAll('a[href*="?page="], a[href*="&page="]');
    
    pageLinks.forEach(link => {
      const href = link.getAttribute('href') || link.href || '';
      const match = href.match(/[?&]page=(\d+)/);
      if (match) {
        const pageNum = parseInt(match[1], 10);
        if (pageNum > maxPage && pageNum <= 100) { // Reasonable limit
          maxPage = pageNum;
        }
      }
    });
    
    // Also check for "Next Page" title attribute
    const nextLinks = Array.from(doc.querySelectorAll('a[title*="Next"], a[title*="next"]'));
    if (nextLinks.length > 0 && maxPage === 1) {
      // There's at least a page 2
      maxPage = 2;
    }
    
    // If we found pagination links, verify by trying to fetch pages
    if (maxPage > 1) {
      console.log('Found pagination links, max page:', maxPage);
      // Try fetching pages sequentially to verify
      for (let page = 2; page <= Math.min(maxPage + 2, 20); page++) {
        try {
          const baseUrl = url.split('?')[0];
          const pageUrl = `${baseUrl}?page=${page}`;
          const testCorsUrl = `https://api.cors.lol/?url=${encodeURIComponent(pageUrl)}`;
          
          const testResponse = await fetch(testCorsUrl);
          if (!testResponse.ok) {
            break;
          }
          
          const testHtml = await testResponse.text();
          const testContent = extractStoryContent(testHtml);
          
          if (testContent && testContent.trim().length > 50) {
            maxPage = Math.max(maxPage, page);
          } else {
            break;
          }
        } catch (error) {
          break;
        }
      }
    }
    
    console.log('Detected total pages:', maxPage);
    return Math.max(1, maxPage);
  } catch (error) {
    console.error('Error detecting pages:', error);
    return 1;
  }
}

// Load all stored stories for the list
async function loadStoredStories() {
  try {
    const stories = await getAllStories();
    state.storedStories = stories;
  } catch (error) {
    console.error('Error loading stored stories:', error);
  }
}

// Fetch all pages of the story
async function fetchStory(url) {
  // Normalize URL (remove query params for base URL)
  const baseUrl = url.split('?')[0];
  
  // Check if this is a manual fetch (not from URL params)
  const { storyId: urlParamId } = getURLParams();
  const isManualFetch = !urlParamId;
  
  // Check IndexedDB first
  state.loading = true;
  state.status = 'Checking saved stories...';
  state.statusType = 'info';
  
  const stored = await getStoryByUrl(baseUrl);
  if (stored) {
    state.storyId = stored.id;
    state.storyContent = stored.content;
    state.storyTitle = stored.title;
    state.storyUrl = baseUrl;
    state.status = 'Loaded from saved stories';
    state.statusType = 'success';
    state.loading = false;
    // Update UI but skip scroll update if restoring from URL
    updateUIState(!isManualFetch);
    // Restore scroll position if loading from URL params, otherwise reset to top
    if (isManualFetch) {
      window.scrollTo(0, 0);
      updateURL(stored.id, 0);
    } else {
      const { scrollPosition } = getURLParams();
      restoreScrollPosition(scrollPosition);
    }
    return;
  }
  
  // Not in DB, fetch from API
  state.status = 'Detecting story pages...';
  state.storyContent = '';
  state.storyTitle = '';
  state.currentPage = 0;
  
  try {
    // Detect total pages
    const totalPages = await detectTotalPages(baseUrl);
    state.totalPages = totalPages;
    state.status = `Found ${totalPages} page(s). Fetching content...`;
    
    // Fetch all pages
    const pages = [];
    let firstPageHtml = null;
    for (let page = 1; page <= totalPages; page++) {
      state.currentPage = page;
      state.status = `Fetching page ${page} of ${totalPages}...`;
      
      try {
        const { content, html } = await fetchPage(baseUrl, page);
        if (content && content.trim().length > 0) {
          pages.push(content);
          if (page === 1) {
            firstPageHtml = html;
          }
          console.log(`Successfully fetched page ${page}, content length: ${content.length}`);
        } else {
          console.warn(`Page ${page} returned empty content`);
        }
      } catch (pageError) {
        console.error(`Error fetching page ${page}:`, pageError);
        // Continue with other pages even if one fails
        if (pages.length === 0) {
          throw pageError; // Only throw if it's the first page
        }
      }
      
      // Small delay to avoid rate limiting
      if (page < totalPages) {
        await new Promise(resolve => setTimeout(resolve, 500));
      }
    }
    
    if (pages.length === 0) {
      throw new Error('No content was fetched from any page');
    }
    
    // Extract title from first page
    let title = null;
    if (firstPageHtml) {
      title = extractStoryTitle(firstPageHtml);
    }
    
    // Combine all pages
    const fullContent = pages.join('\n\n--- Page Break ---\n\n');
    state.storyContent = fullContent;
    state.storyTitle = title || 'Untitled Story';
    
    // Save to IndexedDB
    try {
      const savedStory = await saveStory(baseUrl, title, fullContent);
      state.storyId = savedStory.id;
      state.storyUrl = baseUrl;
      await loadStoredStories(); // Refresh the list
    } catch (saveError) {
      console.error('Error saving story to IndexedDB:', saveError);
    }
    
    state.status = `Successfully loaded ${pages.length} of ${totalPages} page(s)!`;
    state.statusType = 'success';
    // Update UI but skip scroll update if restoring from URL
    updateUIState(!isManualFetch);
    // Restore scroll position if loading from URL params, otherwise reset to top
    if (isManualFetch) {
      window.scrollTo(0, 0);
      updateURL(state.storyId, 0);
    } else {
      const { scrollPosition } = getURLParams();
      restoreScrollPosition(scrollPosition);
    }
  } catch (error) {
    state.status = `Error: ${error.message}`;
    state.statusType = 'error';
    console.error('Error fetching story:', error);
  } finally {
    state.loading = false;
  }
}

// Load a story from the stored list
async function loadStoredStory(story) {
  state.storyId = story.id;
  state.storyUrl = story.url;
  state.storyContent = story.content;
  state.storyTitle = story.title;
  state.status = 'Loaded from saved stories';
  state.statusType = 'success';
  updateUIState();
  // Reset scroll to top when loading a new story
  window.scrollTo(0, 0);
  updateURL(story.id, 0);
}

// Delete a stored story
async function removeStoredStory(story, event) {
  event.stopPropagation();
  try {
    await deleteStoryById(story.id);
    await loadStoredStories();
    if (state.storyId === story.id) {
      state.storyContent = '';
      state.storyTitle = '';
      state.storyUrl = '';
      state.storyId = '';
      updateUIState();
      // Clear URL params when story is deleted
      updateURL(null, null);
    }
  } catch (error) {
    console.error('Error deleting story:', error);
    state.status = `Error deleting story: ${error.message}`;
    state.statusType = 'error';
  }
}

// Unload story and return to landing page
function unloadStory() {
  state.storyId = '';
  state.storyUrl = '';
  state.storyContent = '';
  state.storyTitle = '';
  state.status = '';
  state.statusType = 'info';
  updateUIState();
  // Clear URL params
  updateURL(null, null);
  // Scroll to top
  window.scrollTo(0, 0);
}

// Copy story text to clipboard
async function copyStoryToClipboard() {
  try {
    const textToCopy = state.storyTitle 
      ? `${state.storyTitle}\n\n${state.storyContent}`
      : state.storyContent;
    
    await navigator.clipboard.writeText(textToCopy);
    state.copySuccess = true;
    state.status = 'Story copied to clipboard!';
    state.statusType = 'success';
    
    // Reset copy success indicator after 2 seconds
    setTimeout(() => {
      state.copySuccess = false;
    }, 2000);
  } catch (error) {
    console.error('Error copying to clipboard:', error);
    state.status = `Error copying to clipboard: ${error.message}`;
    state.statusType = 'error';
  }
}

// Main app component
const App = () => html`
  <div class="input-section">
    <div class="input-group">
      <input 
        type="text" 
        placeholder="Enter story URL"
        value="${() => state.storyUrl}"
        @input="${(e) => state.storyUrl = e.target.value}"
        @keypress="${(e) => e.key === 'Enter' && !state.loading && state.storyUrl && fetchStory(state.storyUrl)}"
      />
      <button 
        @click="${() => state.storyUrl && fetchStory(state.storyUrl)}"
        disabled="${() => state.loading || !state.storyUrl}"
      >
        ${() => state.loading ? 'Loading...' : 'Extract Story'}
      </button>
    </div>
    ${() => state.status ? html`
      <div class="${() => `status ${state.statusType}`}">
        ${() => state.status}
        ${() => state.loading && state.totalPages > 0 ? html`
          <div style="margin-top: 10px;">
            <progress value="${() => state.currentPage}" max="${() => state.totalPages}" style="width: 100%;"></progress>
          </div>
        ` : ''}
      </div>
    ` : ''}
  </div>
  ${() => state.storedStories.length > 0 ? html`
    <div class="${() => `stored-stories-section ${state.showStoredStories ? '' : 'collapsed'}`}">
      <h2>Saved Stories</h2>
      <div class="stored-stories-list">
        ${() => state.storedStories.map(story => html`
          <div 
            class="stored-story-item"
            @click="${() => loadStoredStory(story)}"
          >
            <div class="stored-story-content">
              <div class="stored-story-title">${story.title}</div>
              <div class="stored-story-meta">
                ${new Date(story.savedAt).toLocaleDateString()}
              </div>
            </div>
            <button 
              class="delete-story-btn"
              @click="${(e) => removeStoredStory(story, e)}"
              title="Delete story"
            >
              ×
            </button>
          </div>
        `)}
      </div>
    </div>
  ` : ''}
  ${() => state.loading && !state.storyContent ? html`
    <div class="loading">
      <div class="spinner"></div>
      <p>${() => state.status || 'Loading story...'}</p>
    </div>
  ` : ''}
  ${() => state.storyContent ? html`
    <div class="story-content-wrapper">
      <div class="story-actions">
        <button 
          class="copy-story-btn"
          @click="${copyStoryToClipboard}"
          title="Copy story text to clipboard"
        >
          ${() => state.copySuccess ? '✓ Copied!' : '📋 Copy Story'}
        </button>
      </div>
      <div class="story-content">
        ${() => state.storyTitle ? html`<h2 class="story-title">${state.storyTitle}</h2>` : ''}
        ${() => state.storyContent.split('\n\n').map(para => 
          para.trim() ? html`<p>${para.trim()}</p>` : ''
        )}
      </div>
    </div>
  ` : ''}
`;

// Mount the app
App()(document.getElementById('app'));
