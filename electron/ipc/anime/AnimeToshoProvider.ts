import { BrowserWindow, ipcMain, session, net } from 'electron';
import log from '../logger';

export interface ToshoResult {
  id: string;
  title: string;
  url: string;
}

export interface ToshoDownloadOption {
  quality: string;
  name: string;
  url: string;
  sizeLabel?: string;
  isBatch?: boolean;
  batchLabel?: string;
  sourceName?: string;
}

export interface FetchDownloadOptionsResult {
  options: ToshoDownloadOption[];
  error?: string;
}

export class AnimeToshoProvider {
  private static readonly BASE_URL = 'https://animetosho.xyz';
  private static instance: AnimeToshoProvider | null = null;

  static getInstance(): AnimeToshoProvider {
    if (!AnimeToshoProvider.instance) {
      AnimeToshoProvider.instance = new AnimeToshoProvider();
    }
    return AnimeToshoProvider.instance;
  }

  // ── Step 1: Search via net.fetch + HTML parse ─────────────────────

  async searchAnime(title: string, episodeNum?: number): Promise<ToshoResult[]> {
    const episodeStr = episodeNum ? ` ${episodeNum}` : '';
    const searchQuery = `${title}${episodeStr}`;
    const searchUrl = `${AnimeToshoProvider.BASE_URL}/search?q=${encodeURIComponent(searchQuery)}`;
    log.info(`[AnimeToshoProvider] Searching: ${searchUrl}`);
    
    try {
      // Use Electron net.fetch — works from main process without CORS issues
      const response = await net.fetch(searchUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
        },
      });

      log.info(`[AnimeToshoProvider] Search HTTP status: ${response.status}`);
      if (!response.ok) {
        log.warn(`[AnimeToshoProvider] Search returned non-OK status: ${response.status}`);
        return [];
      }

      const html = await response.text();
      log.info(`[AnimeToshoProvider] Search HTML length: ${html.length} chars`);

      // Check for Cloudflare challenge page
      if (html.includes('Just a moment') || html.includes('cf-browser-verification')) {
        log.warn(`[AnimeToshoProvider] Cloudflare challenge detected — search page blocked`);
        return [];
      }

      const results: ToshoResult[] = [];
      let count = 0;

      const rawBlocks = html.split(/<div class="home_list_entry/);
      log.info(`[AnimeToshoProvider] Found ${rawBlocks.length - 1} raw entry blocks`);

      for (let i = 1; i < rawBlocks.length && count < 10; i++) {
        const block = rawBlocks[i];
        const linkMatch = block.match(/<div class="link"><a href="\/view\/(\d+)"[^>]*title="([^"]+)"/);
        if (!linkMatch) continue;
        results.push({ id: linkMatch[1], title: linkMatch[2].trim(), url: `${AnimeToshoProvider.BASE_URL}/view/${linkMatch[1]}` });
        log.info(`[AnimeToshoProvider]  Result: id=${linkMatch[1]} title="${linkMatch[2].trim()}"`);
        count++;
      }

      if (results.length === 0) {
        const fallbackRegex = /<a[^>]*href="\/view\/(\d+)"[^>]*>([^<]{10,200}?)<\/a>/gi;
        let m: RegExpExecArray | null;
        while ((m = fallbackRegex.exec(html)) !== null && count < 10) {
          if (!results.find((r) => r.id === m![1])) {
            results.push({ id: m[1], title: m[2].trim().replace(/<[^>]+>/g, ''), url: `${AnimeToshoProvider.BASE_URL}/view/${m[1]}` });
            log.info(`[AnimeToshoProvider]  Fallback result: id=${m[1]}`);
            count++;
          }
        }
      }

      log.info(`[AnimeToshoProvider] Total results: ${results.length}`);
      return results;
    } catch (e: any) {
      log.warn(`[AnimeToshoProvider] Search failed: ${e.message}`);
      return [];
    }
  }

  // ── Similarity helpers (mirrors AnimeDownloadService.ts in mobile app) ────

  private titleSimilarity(query: string, candidate: string): number {
    const qWords = query.toLowerCase().split(/\s+/).filter(Boolean);
    const cLower = candidate.toLowerCase();
    if (!qWords.length) return 0;
    return qWords.filter((w) => cLower.includes(w)).length / qWords.length;
  }

  private cleanTitle(title: string): string {
    return title.replace(/[^a-zA-Z0-9\s-]/g, ' ').replace(/\s{2,}/g, ' ').trim();
  }

  /**
   * Checks if a result title represents a batch/pack that contains the target episode.
   * e.g. title "One Piece 001-100" contains episode 100.
   * Returns a human-readable batch label like "Episodes 001–100" if matched, null otherwise.
   */
  private detectBatchRange(resultTitle: string, episodeNum: number): string | null {
    const rangeMatch = resultTitle.match(/(\d{1,4})[-~\s]+(?:to\s+)?(\d{1,4})/);
    if (!rangeMatch) return null;
    const start = parseInt(rangeMatch[1], 10);
    const end = parseInt(rangeMatch[2], 10);
    if (isNaN(start) || isNaN(end) || start >= end) return null;
    if (episodeNum >= start && episodeNum <= end) {
      const pad = (n: number) => String(n).padStart(3, '0');
      return `Episodes ${pad(start)}\u2013${pad(end)}`;
    }
    return null;
  }

  /**
   * Search for an exact episode, sort by title similarity, and return the first
   * result that has extractable download links. Mirrors mobile trySearch().
   */
  private async trySearch(title: string, epNum?: number): Promise<ToshoDownloadOption[]> {
    const results = await this.searchAnime(title, epNum);
    if (!results.length) return [];

    const clean = this.cleanTitle(title);
    const sorted = [...results]
      .map(r => ({ result: r, score: this.titleSimilarity(clean, r.title ?? '') }))
      .sort((a, b) => b.score - a.score);

    for (const item of sorted) {
      log.info(`[DOWNLOAD_FLOW] Trying match: "${item.result.title}" (score=${item.score.toFixed(2)})`);
      const links = await this.getDownloadLinksViaWebView(item.result.id);
      log.info(`[DOWNLOAD_FLOW] Links extracted: ${links.length} for id=${item.result.id}`);
      if (links.length > 0) {
        log.info(`[DOWNLOAD_FLOW] Found ${links.length} links for "${title}"`);
        return links.map(link => ({
          quality: link.quality,
          name: link.name || 'GoFile',
          url: link.url,
          sizeLabel: link.sizeLabel || '',
          sourceName: 'AnimeTosho',
        } as ToshoDownloadOption));
      }
      log.info(`[DOWNLOAD_FLOW] No usable links for this result, trying next…`);
    }
    return [];
  }

  /**
   * Search without episode number to surface batch/pack entries (e.g. "One Piece 001-100").
   * Mirrors mobile tryBatchSearch().
   */
  private async tryBatchSearch(title: string, episodeNum: number): Promise<ToshoDownloadOption[]> {
    // Search without episode number to surface batch/pack entries
    const results = await this.searchAnime(title, undefined);
    if (!results.length) return [];

    const clean = this.cleanTitle(title);
    const batchResults: Array<{ result: ToshoResult; batchLabel: string; score: number }> = [];

    for (const r of results) {
      const batchLabel = this.detectBatchRange(r.title ?? '', episodeNum);
      if (!batchLabel) continue;
      const score = this.titleSimilarity(clean, r.title ?? '');
      batchResults.push({ result: r, batchLabel, score });
    }

    batchResults.sort((a, b) => b.score - a.score);

    for (const item of batchResults) {
      log.info(`[DOWNLOAD_FLOW] Trying batch match: "${item.result.title}" (${item.batchLabel})`);
      const links = await this.getDownloadLinksViaWebView(item.result.id);
      if (links.length > 0) {
        log.info(`[DOWNLOAD_FLOW] Found ${links.length} batch link(s) for "${title}"`);
        return links.map(link => ({
          quality: link.quality,
          name: link.name || 'GoFile',
          url: link.url,
          sizeLabel: link.sizeLabel || '',
          isBatch: true,
          batchLabel: item.batchLabel,
          sourceName: 'AnimeTosho',
        } as ToshoDownloadOption));
      }
    }
    return [];
  }

  /**
   * Full GoFile-only cascade:
   * 1. English title
   * 2. Romaji title, if different
   * 3. Batch/pack scan containing the target episode
   */
  async fetchDownloadOptions(
    animeTitle: string,
    animeTitleRomaji: string,
    episodeNum: number,
    isMovie = false,
  ): Promise<FetchDownloadOptionsResult> {
    log.info(`[DOWNLOAD_FLOW] Starting for "${animeTitle}" ep ${episodeNum} (movie: ${isMovie})`);

    const epNum = isMovie ? undefined : episodeNum;

    try {
      // Attempt 1: English title
      log.info(`[DOWNLOAD_FLOW] Attempt 1: English title "${animeTitle}"`);
      let options = await this.trySearch(animeTitle, epNum);

      // Attempt 2: Romaji title (if different and Attempt 1 yielded nothing)
      if (!options.length && animeTitleRomaji && animeTitleRomaji !== animeTitle) {
        log.info(`[DOWNLOAD_FLOW] Attempt 2: Romaji title "${animeTitleRomaji}"`);
        options = await this.trySearch(animeTitleRomaji, epNum);
      }

      // Attempt 3: Batch/pack results that contain the episode
      if (!options.length && !isMovie) {
        log.info(`[DOWNLOAD_FLOW] Attempt 3: scanning batch results for episode ${episodeNum}`);
        const batchOptions = await this.tryBatchSearch(animeTitle, episodeNum);
        if (batchOptions.length) {
          options = batchOptions;
        } else if (animeTitleRomaji && animeTitleRomaji !== animeTitle) {
          options = await this.tryBatchSearch(animeTitleRomaji, episodeNum);
        }
      }

      if (!options.length) return { options: [], error: 'No download options available' };
      return { options };
    } catch (e) {
      return { options: [], error: (e as any)?.message ?? 'Unknown error' };
    }
  }

  // ── Helper: Open Hidden Window to Bypass Cloudflare/Parse DOM ─────────────

  private async executeInHiddenWindow<T>(
    url: string,
    script: string,
    timeoutMs: number = 30000,
    interceptRequest?: (requestUrl: string, win: BrowserWindow, settle: (result: T) => void) => boolean
  ): Promise<T | null> {
    return new Promise((resolve) => {
      let settled = false;
      const partitionName = `tosho-${Date.now()}`;
      let win: BrowserWindow | null = new BrowserWindow({
        show: false,
        webPreferences: {
          nodeIntegration: true,          // required: injected scripts call require('electron')
          contextIsolation: false,        // required: allows window.ReactNativeWebView assignment
          partition: partitionName,
          webSecurity: false,
        }
      });

      const cleanup = () => {
        try {
          if (win && !win.isDestroyed()) {
            win.destroy();
          }
        } catch (_) {}
        win = null;
      };

      // ipcRenderer.send goes to ipcMain (not webContents.ipc) when nodeIntegration is true.
      // Declare handler + cleanup ref first so settle() can safely call ipcMainCleanup.
      let ipcMainCleanup: () => void = () => {};

      const settle = (result: T | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutId);
        ipcMainCleanup();
        cleanup();
        resolve(result);
      };

      const timeoutId = setTimeout(() => {
        log.warn(`[AnimeToshoProvider] Window timeout for ${url}`);
        settle(null);
      }, timeoutMs);

      if (interceptRequest) {
        win.webContents.session.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
          const handled = win ? interceptRequest(details.url, win, settle) : false;
          if (handled) {
            callback({ cancel: true });
            return;
          }
          callback({ cancel: false });
        });
      }

      // Scope the listener to this specific window via sender.id to avoid cross-window collisions.
      const ipcHandler = (event: Electron.IpcMainEvent, data: any) => {
        if (!win || event.sender.id !== win.webContents.id) return;
        try {
          const parsed = typeof data === 'string' ? JSON.parse(data) : data;
          settle(parsed);
        } catch (err) {
          settle(null);
        }
      };
      ipcMain.on('webview-message', ipcHandler);
      ipcMainCleanup = () => ipcMain.removeListener('webview-message', ipcHandler);

      const injectScript = () => {
        if (!win || win.isDestroyed()) return;
        
        // Expose ipcRenderer as window.ReactNativeWebView.postMessage to reuse mobile script
        win.webContents.executeJavaScript(`
          window.ReactNativeWebView = {
            postMessage: function(msg) {
              const { ipcRenderer } = require('electron');
              ipcRenderer.send('webview-message', msg);
            }
          };
          ${script}
        `).catch(err => {
          log.warn(`[AnimeToshoProvider] JS injection failed:`, err);
        });
      };
      win.webContents.on('dom-ready', injectScript);
      win.webContents.on('did-finish-load', injectScript);

      win.loadURL(url, {
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/124.0.0.0'
      }).catch(err => {
        log.warn(`[AnimeToshoProvider] Failed to load ${url}:`, err);
        settle(null);
      });
    });
  }

  // ── Resolve GoFile Links ──────────────────────────────────────────────────

  async resolveGoFileLink(gofileUrl: string): Promise<{ url: string; userAgent: string; cookies: string } | null> {
    log.info(`[GoFile] Resolving direct link: ${gofileUrl}`);

    const script = `
      (function() {
        var attempts = 0;
        var maxAttempts = 40;
        if (!window.fetchLoggerHooked) {
          window.fetchLoggerHooked = true;
          var originalFetch = window.fetch;
          window.fetch = async function() {
            var res = await originalFetch.apply(this, arguments);
            var clone = res.clone();
            clone.text().then(function(text) {
              if (res.url && res.url.includes('api.gofile.io/contents/')) {
                 try {
                   var json = JSON.parse(text);
                   var findLink = function(obj) {
                     if (!obj) return null;
                     if (typeof obj === 'string' && obj.startsWith('https://') && obj.includes('gofile.io') && (obj.includes('/download/') || obj.includes('.mkv') || obj.includes('.mp4'))) return obj;
                     if (typeof obj === 'object') { for (var k in obj) { var l = findLink(obj[k]); if (l) return l; } }
                     return null;
                   };
                   var link = findLink(json);
                   if (link) { window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'gofileResolved', url: link, userAgent: navigator.userAgent, cookies: document.cookie })); }
                 } catch(e) {}
              }
            }).catch(function(){});
            return res;
          };
        }
        var interval = setInterval(function() {
          attempts++;
          var anchors = document.querySelectorAll('a[href]');
          for (var i = 0; i < anchors.length; i++) {
            var href = anchors[i].href || '';
            if (href.includes('gofile.io/download/')) { clearInterval(interval); window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'gofileResolved', url: href, userAgent: navigator.userAgent, cookies: document.cookie })); return; }
          }
          try {
            var downloadBtn = document.querySelector('.item_download');
            if (downloadBtn) { var event = new MouseEvent('click', { bubbles: true, cancelable: true, view: window }); downloadBtn.dispatchEvent(event); downloadBtn.click(); }
          } catch(e) {}
          if (attempts >= maxAttempts) { clearInterval(interval); window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'gofileResolved', url: null })); }
        }, 1000);
      })();
    `;

    const res = await this.executeInHiddenWindow<{type: string, url: string|null, userAgent: string, cookies: string}>(
      gofileUrl,
      script,
      45000,
      (requestUrl, win, settle) => {
        const lower = requestUrl.toLowerCase();
        const isGoFileDirect = lower.includes('gofile.io')
          && (lower.includes('/download/') || lower.includes('.mkv') || lower.includes('.mp4'));
        if (!isGoFileDirect) return false;
        log.info(`[GoFile] Intercepted direct download URL: ${requestUrl}`);
        win.webContents.session.cookies.get({ url: requestUrl }).then((cookies) => {
          settle({
            type: 'gofileResolved',
            url: requestUrl,
            userAgent: win.webContents.getUserAgent(),
            cookies: cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; '),
          });
        }).catch(() => {
          settle({
            type: 'gofileResolved',
            url: requestUrl,
            userAgent: win.webContents.getUserAgent(),
            cookies: '',
          });
        });
        return true;
      }
    );
    return res && res.url ? { url: res.url, userAgent: res.userAgent, cookies: res.cookies } : null;
  }

  // ── Step 2: Extract DDL links via DOM injection ───────────────────────────

  async getDownloadLinksViaWebView(resultId: string): Promise<ToshoDownloadOption[]> {
    log.info('[AnimeToshoProvider] Extracting links via Hidden Window…');
    const viewUrl = `${AnimeToshoProvider.BASE_URL}/view/${resultId}`;

    const script = `
      (function() {
        try {
          var pageTitle = document.title || '';
          var pageText = document.body ? (document.body.innerText || document.body.textContent || '') : '';
          var qm = pageTitle.match(/(\\d{3,4}p)/i) || pageText.match(/(\\d{3,4}p)/i);
          var pageQuality = qm ? qm[1] : 'Unknown';
          var sizeMatch = pageText.match(/([\\d]+(?:\\.[\\d]+)?\\s*(?:GiB|MiB|KiB|GB|MB|KB))/i);
          var pageSize = sizeMatch ? sizeMatch[1].trim() : '';

          function isInsideExtractionsRow(el) {
            var node = el;
            while (node && node !== document.body) {
              var tag = (node.tagName || '').toLowerCase();
              if (tag === 'tr' || tag === 'div') {
                var labelCell = node.querySelector('td:first-child, th:first-child');
                if (!labelCell) {
                  var parent = node.parentElement;
                  if (parent) {
                    var firstChild = parent.firstElementChild;
                    if (firstChild && firstChild !== node) {
                      var lc = (firstChild.innerText || firstChild.textContent || '').toLowerCase();
                      if (lc.includes('extract')) return true;
                    }
                  }
                } else {
                  var lc = (labelCell.innerText || labelCell.textContent || '').toLowerCase();
                  if (lc.includes('extract')) return true;
                }
              }
              node = node.parentElement;
            }
            return false;
          }

          var allLinks = document.querySelectorAll('a[href]');
          var ddlLinks = [];
          var reliableProviders = ['gofile'];
          var skipProviders = ['nyaa', 'animetosho.xyz/search', 'animetosho.xyz/view'];

          // Debug: collect all hrefs on page
          var allHrefs = [];
          allLinks.forEach(function(l) {
            var h = l.getAttribute('href') || '';
            if (h && h.startsWith('http')) allHrefs.push(h.substring(0, 80));
          });
          
          allLinks.forEach(function(link) {
            var href = link.getAttribute('href') || '';
            var text = (link.innerText || link.textContent || '').trim();
            if (!href) return;
            var absHref = href;
            try { absHref = new URL(href, window.location.href).href; } catch(e) {}
            var lcHref = absHref.toLowerCase();
            var isReliable = reliableProviders.some(function(p) { return lcHref.includes(p); });
            var shouldSkip = skipProviders.some(function(s) { return absHref.includes(s) || text.toLowerCase().indexOf(s) !== -1; });
            if (!isReliable || shouldSkip) return;

            if (isInsideExtractionsRow(link)) return;

            if (lcHref.includes('.mka') || lcHref.includes('/audio')) return;
            var lcText = text.toLowerCase();
            if (lcText.includes('.mka') || lcText.includes('audio only') || lcText.includes('[audio]')) return;

            // Determine provider name from URL
            ddlLinks.push({ quality: pageQuality, name: 'GoFile', url: absHref, sizeLabel: pageSize });
          });
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'toshoLinks', links: ddlLinks, debug: { allHrefs: allHrefs.slice(0, 30), totalLinks: allLinks.length } }));
        } catch (e) {
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'toshoLinks', links: [] }));
        }
      })();
    `;

    const res = await this.executeInHiddenWindow<{type: string, links: ToshoDownloadOption[], debug?: any}>(viewUrl, script, 15000);
    if (res?.debug) {
      log.info(`[AnimeToshoProvider] Page had ${res.debug.totalLinks} total links. Sample hrefs: ${JSON.stringify(res.debug.allHrefs?.slice(0, 10))}`);
    }
    if (!res) {
      log.warn(`[AnimeToshoProvider] Hidden window timed out for ${viewUrl}`);
    }
    return res ? res.links : [];
  }
}
