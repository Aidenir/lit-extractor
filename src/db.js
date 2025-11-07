// IndexedDB utility for storing stories
const DB_NAME = 'StoryReaderDB';
const DB_VERSION = 2; // Increment version to trigger migration
const STORE_NAME = 'stories';

let db = null;

// Convert title to URL-safe ID
export function titleToId(title) {
  if (!title) return 'untitled-story';
  
  return title
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '') // Remove special characters except hyphens and underscores
    .replace(/\s+/g, '-') // Replace spaces with hyphens
    .replace(/-+/g, '-') // Replace multiple hyphens with single hyphen
    .replace(/^-|-$/g, '') // Remove leading/trailing hyphens
    .substring(0, 100); // Limit length
}

// Initialize IndexedDB
export function initDB() {
  return new Promise((resolve, reject) => {
    if (db) {
      resolve(db);
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onerror = () => {
      reject(new Error('Failed to open IndexedDB'));
    };

    request.onsuccess = () => {
      db = request.result;
      resolve(db);
    };

    request.onupgradeneeded = (event) => {
      const database = event.target.result;
      const oldVersion = event.oldVersion;
      const transaction = event.target.transaction;
      
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        // Create new store with 'id' as keyPath
        const objectStore = database.createObjectStore(STORE_NAME, { keyPath: 'id' });
        objectStore.createIndex('title', 'title', { unique: false });
        objectStore.createIndex('url', 'url', { unique: false });
        objectStore.createIndex('savedAt', 'savedAt', { unique: false });
      } else if (oldVersion < 2) {
        // Migration from version 1 to 2: change keyPath from 'url' to 'id'
        const oldStore = transaction.objectStore(STORE_NAME);
        
        // Get all existing stories first
        const getAllRequest = oldStore.getAll();
        getAllRequest.onsuccess = () => {
          const stories = getAllRequest.result;
          
          // Delete old store
          database.deleteObjectStore(STORE_NAME);
          
          // Create new store with 'id' as keyPath
          const newStore = database.createObjectStore(STORE_NAME, { keyPath: 'id' });
          newStore.createIndex('title', 'title', { unique: false });
          newStore.createIndex('url', 'url', { unique: false });
          newStore.createIndex('savedAt', 'savedAt', { unique: false });
          
          // Migrate existing stories - handle duplicates by appending number
          const idCounts = {};
          stories.forEach(story => {
            if (!story.id && story.title) {
              let baseId = titleToId(story.title);
              // Handle duplicate IDs
              if (idCounts[baseId]) {
                idCounts[baseId]++;
                story.id = `${baseId}-${idCounts[baseId]}`;
              } else {
                idCounts[baseId] = 1;
                story.id = baseId;
              }
            }
            if (story.id) {
              try {
                newStore.add(story);
              } catch (e) {
                console.warn('Failed to migrate story:', story.title, e);
              }
            }
          });
        };
        
        getAllRequest.onerror = () => {
          console.error('Failed to migrate stories from old database');
        };
      } else {
        // Database is already version 2+, ensure indexes exist
        const store = transaction.objectStore(STORE_NAME);
        
        // Check and create missing indexes
        try {
          store.index('url');
        } catch (e) {
          store.createIndex('url', 'url', { unique: false });
        }
        
        try {
          store.index('title');
        } catch (e) {
          store.createIndex('title', 'title', { unique: false });
        }
        
        try {
          store.index('savedAt');
        } catch (e) {
          store.createIndex('savedAt', 'savedAt', { unique: false });
        }
      }
    };
  });
}

// Get story from IndexedDB by ID
export async function getStoryById(id) {
  try {
    const database = await initDB();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction([STORE_NAME], 'readonly');
      const store = transaction.objectStore(STORE_NAME);
      const request = store.get(id);

      request.onsuccess = () => {
        resolve(request.result || null);
      };

      request.onerror = () => {
        reject(new Error('Failed to get story from IndexedDB'));
      };
    });
  } catch (error) {
    console.error('Error getting story:', error);
    return null;
  }
}

// Get story from IndexedDB by URL (for backward compatibility)
export async function getStoryByUrl(url) {
  try {
    const database = await initDB();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction([STORE_NAME], 'readonly');
      const store = transaction.objectStore(STORE_NAME);
      
      // Check if 'url' index exists, if not fall back to scanning all stories
      let index;
      try {
        index = store.index('url');
      } catch (e) {
        // Index doesn't exist, scan all stories
        const getAllRequest = store.getAll();
        getAllRequest.onsuccess = () => {
          const stories = getAllRequest.result;
          const story = stories.find(s => s.url === url);
          resolve(story || null);
        };
        getAllRequest.onerror = () => {
          reject(new Error('Failed to get story from IndexedDB'));
        };
        return;
      }
      
      const request = index.get(url);

      request.onsuccess = () => {
        resolve(request.result || null);
      };

      request.onerror = () => {
        reject(new Error('Failed to get story from IndexedDB'));
      };
    });
  } catch (error) {
    console.error('Error getting story:', error);
    return null;
  }
}

// Save story to IndexedDB
export async function saveStory(url, title, content) {
  try {
    const database = await initDB();
    
    const finalTitle = title || 'Untitled Story';
    let id = titleToId(finalTitle);
    
    // Check if ID already exists and handle duplicates
    const existingStory = await getStoryById(id);
    if (existingStory && existingStory.url !== url) {
      // ID exists for a different story, append number
      let counter = 1;
      let newId = `${id}-${counter}`;
      while (await getStoryById(newId)) {
        counter++;
        newId = `${id}-${counter}`;
      }
      id = newId;
    }
    
    return new Promise((resolve, reject) => {
      const transaction = database.transaction([STORE_NAME], 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      
      const storyData = {
        id,
        url,
        title: finalTitle,
        content,
        savedAt: new Date().toISOString()
      };

      const request = store.put(storyData);

      request.onsuccess = () => {
        resolve(storyData);
      };

      request.onerror = () => {
        reject(new Error('Failed to save story to IndexedDB'));
      };
    });
  } catch (error) {
    console.error('Error saving story:', error);
    throw error;
  }
}

// Get all stored stories
export async function getAllStories() {
  try {
    const database = await initDB();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction([STORE_NAME], 'readonly');
      const store = transaction.objectStore(STORE_NAME);
      const request = store.getAll();

      request.onsuccess = () => {
        // Sort by savedAt descending (newest first)
        const stories = request.result.sort((a, b) => {
          return new Date(b.savedAt) - new Date(a.savedAt);
        });
        resolve(stories);
      };

      request.onerror = () => {
        reject(new Error('Failed to get all stories from IndexedDB'));
      };
    });
  } catch (error) {
    console.error('Error getting all stories:', error);
    return [];
  }
}

// Delete story from IndexedDB by ID
export async function deleteStoryById(id) {
  try {
    const database = await initDB();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction([STORE_NAME], 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      const request = store.delete(id);

      request.onsuccess = () => {
        resolve();
      };

      request.onerror = () => {
        reject(new Error('Failed to delete story from IndexedDB'));
      };
    });
  } catch (error) {
    console.error('Error deleting story:', error);
    throw error;
  }
}

// Delete story from IndexedDB by URL (for backward compatibility)
export async function deleteStoryByUrl(url) {
  try {
    const story = await getStoryByUrl(url);
    if (story) {
      return await deleteStoryById(story.id);
    }
    return Promise.resolve();
  } catch (error) {
    console.error('Error deleting story:', error);
    throw error;
  }
}
