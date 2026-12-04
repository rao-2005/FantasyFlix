import React, { useRef } from 'react';
import { View, StyleSheet, Dimensions, Platform } from 'react-native';
import { WebView, WebViewMessageEvent } from 'react-native-webview';
import { useStreamExtractorStore, SniffedStream } from '../store/streamExtractorStore';
import { MUTE_MEDIA_JS } from '../constants/snifferScripts';

const { width: SW, height: SH } = Dimensions.get('window');

/**
 * Sniffer JS — injected into the WebView to intercept stream URLs.
 *
 * Hooks into fetch, XHR, video.src setter, MutationObserver, and
 * periodically nudges playback so the provider actually requests the
 * stream playlist.
 */
const SNIFFER_JS = `
(function() {
  if (window.__streamSnifferHooked) return;
  window.__streamSnifferHooked = true;
  var captured = [];
  var seen = {};

  function isDecoy(url) {
    // Reject provider placeholder / preview / ad files and audio-only renditions
    return /demo[-_.]?video|placeholder|dummy|\/ads?\/|[-_](sample|preview|intro|trailer|teaser|promo|advert)[-_.]|blank\.mp4|sample\.mp4|test\.mp4|videoplayback\?quality=small|\/streaming\/preview|\/audio\/|audio\.m3u8|_audio|-audio|\/audios\/|track\/audio|\.aac|\.m4a/i.test(url);
  }

  function classify(url) {
    if (!url || typeof url !== 'string') return null;
    var kind = null;
    if (/\\.m3u8/i.test(url) || /\\/hls\\//i.test(url) || /master\\.m3u8/i.test(url) || /index\\.m3u8/i.test(url)) kind = 'hls';
    else if (/\\.mp4/i.test(url) && !/\\.mp4\\.jpg/i.test(url) && !/\\.mp4\\.png/i.test(url)) kind = 'mp4';
    if (!kind) return null;
    if (isDecoy(url)) return null;
    return kind;
  }

  function record(url, headers) {
    try {
      if (!url || typeof url !== 'string') return;
      if (url.startsWith('//')) url = location.protocol + url;
      else if (url.startsWith('/')) url = location.origin + url;
      var kind = classify(url);
      if (!kind || seen[url]) return;
      seen[url] = true;
      captured.push({ url: url, kind: kind, headers: headers || null });
      report();
    } catch(e){}
  }

  function headersFromInit(init) {
    try {
      if (!init || !init.headers) return null;
      var out = {};
      if (typeof init.headers.forEach === 'function') {
        init.headers.forEach(function(v, k) { out[k] = v; });
      } else if (typeof init.headers === 'object') {
        for (var k in init.headers) out[k] = init.headers[k];
      }
      return Object.keys(out).length ? out : null;
    } catch (e) { return null; }
  }

  // 1. Hook fetch
  var origFetch = window.fetch;
  window.fetch = function(input, init) {
    try {
      var url = (typeof input === 'string') ? input : (input && input.url);
      record(url, headersFromInit(init));
    } catch (e) {}
    return origFetch.apply(this, arguments);
  };

  // 2. Hook XHR
  var origOpen = XMLHttpRequest.prototype.open;
  var origSetHeader = XMLHttpRequest.prototype.setRequestHeader;
  var origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function(method, url) {
    this.__snifferUrl = url;
    this.__snifferHeaders = {};
    return origOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.setRequestHeader = function(k, v) {
    try { if (this.__snifferHeaders) this.__snifferHeaders[k] = v; } catch (e) {}
    return origSetHeader.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function() {
    try { record(this.__snifferUrl, this.__snifferHeaders); } catch (e) {}
    return origSend.apply(this, arguments);
  };

  // 3. Hook HTMLMediaElement.src setter
  try {
    var srcDesc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
    if (srcDesc && srcDesc.set) {
      var origSet = srcDesc.set;
      Object.defineProperty(HTMLMediaElement.prototype, 'src', {
        set: function(val) { record(val, null); return origSet.call(this, val); },
        get: srcDesc.get,
        configurable: true,
      });
    }
  } catch(e) {}

  // 4. MutationObserver for dynamically added video/source elements
  try {
    var mo = new MutationObserver(function(muts) {
      muts.forEach(function(m) {
        m.addedNodes.forEach(function(n) {
          if (!n.tagName) return;
          if (n.tagName === 'VIDEO' || n.tagName === 'SOURCE') { record(n.src, null); record(n.currentSrc, null); }
          if (n.tagName === 'IFRAME') record(n.src, null);
          if (n.querySelectorAll) {
            n.querySelectorAll('video, source, iframe').forEach(function(el) { record(el.src, null); record(el.currentSrc, null); });
          }
        });
        if (m.type === 'attributes' && m.target && m.target.tagName) {
          if (['VIDEO','SOURCE','IFRAME'].indexOf(m.target.tagName) >= 0) {
            record(m.target.src, null);
          }
        }
      });
    });
    mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
  } catch(e) {}

  // 5. Nudge playback
  function nudgePlay() {
    try {
      var vids = document.querySelectorAll('video');
      for (var i = 0; i < vids.length; i++) {
        vids[i].muted = true;
        vids[i].volume = 0;
        if (vids[i].src) record(vids[i].src, null);
        if (vids[i].currentSrc) record(vids[i].currentSrc, null);
        var p = vids[i].play();
        if (p && p.catch) p.catch(function() {});
      }
      // Also scan all <source> elements
      document.querySelectorAll('source').forEach(function(s) {
        if (s.src) record(s.src, null);
      });
      // Click play buttons
      var selectors = [
        '[class*="play"]', '[id*="play"]',
        '.vjs-big-play-button', '.jw-display-icon-container',
        'button[aria-label*="play" i]', 'button[aria-label*="Play" i]',
        '.plyr__control--overlaid', '[data-plyr="play"]',
      ];
      var btns = document.querySelectorAll(selectors.join(','));
      for (var j = 0; j < Math.min(btns.length, 5); j++) {
        try { btns[j].click(); } catch (e) {}
      }
    } catch (e) {}
  }

  function report() {
    try {
      window.ReactNativeWebView.postMessage(JSON.stringify({
        type: 'streamSniff',
        candidates: captured,
        pageUrl: location.href,
        origin: location.origin,
      }));
    } catch (e) {}
  }

  var ticks = 0;
  var interval = setInterval(function() {
    ticks++;
    if (ticks <= 60 && ticks % 3 === 0) nudgePlay();
    report();
    if (ticks > 130) clearInterval(interval);
  }, 500);

  document.addEventListener('DOMContentLoaded', function() { setTimeout(nudgePlay, 500); });
  window.addEventListener('load', function() { setTimeout(nudgePlay, 1000); });
})();
true;
`;

const BROWSER_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

/** Reject provider placeholder / preview / ad files (e.g. vidrock's demo-video.mp4) */
function isDecoyUrl(url: string): boolean {
  return /demo[-_.]?video|placeholder|dummy|\/ads?\/|[-_](sample|preview|intro|trailer|teaser|promo|advert)[-_.]|blank\.mp4|sample\.mp4|test\.mp4|videoplayback\?quality=small|\/streaming\/preview/i.test(url);
}

/** Classify a URL at the native (RN) level — used by onShouldStartLoadWithRequest */
function classifyUrl(url: string): 'hls' | 'mp4' | null {
  if (!url) return null;
  let kind: 'hls' | 'mp4' | null = null;
  if (/\.m3u8/i.test(url) || /\/hls\//i.test(url)) kind = 'hls';
  else if (/\.mp4/i.test(url) && !/\.mp4\.(jpg|png|webp)/i.test(url)) kind = 'mp4';
  if (!kind) return null;
  if (isDecoyUrl(url)) return null;
  return kind;
}

export default function StreamSnifferRoot() {
  const targetUrl = useStreamExtractorStore((s) => s.targetUrl);
  const onStreamsFound = useStreamExtractorStore((s) => s.onStreamsFound);
  const onError = useStreamExtractorStore((s) => s.onError);
  const webViewRef = useRef<WebView>(null);

  // Collected candidates (native + JS), the resolved latch, and the MP4 grace
  // timer. Refs — must survive re-renders (do NOT reset on every render).
  const streamsRef = useRef<SniffedStream[]>([]);
  const resolvedRef = useRef(false);
  const graceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTargetRef = useRef<string | null>(null);

  // Reset the collector ONLY when the target actually changes.
  if (targetUrl && targetUrl !== lastTargetRef.current) {
    lastTargetRef.current = targetUrl;
    streamsRef.current = [];
    resolvedRef.current = false;
    if (graceTimerRef.current) { clearTimeout(graceTimerRef.current); graceTimerRef.current = null; }
  }
  if (!targetUrl) { lastTargetRef.current = null; return null; }

  // Resolve with the best-ranked candidate: real HLS playlist first (full
  // segmented stream), then progressive MP4.
  const finalize = () => {
    if (resolvedRef.current || streamsRef.current.length === 0) return;
    resolvedRef.current = true;
    if (graceTimerRef.current) { clearTimeout(graceTimerRef.current); graceTimerRef.current = null; }
    const hls = streamsRef.current.filter(s => s.kind === 'hls');
    const mp4 = streamsRef.current.filter(s => s.kind === 'mp4');
    console.log('[StreamSniffer] Resolving:', hls.length, 'hls +', mp4.length, 'mp4');
    onStreamsFound([...hls, ...mp4]);
  };

  const addCandidates = (list: SniffedStream[]) => {
    if (resolvedRef.current) return;
    let added = false;
    for (const s of list) {
      if (!s?.url) continue;
      if (!streamsRef.current.some(x => x.url === s.url)) {
        streamsRef.current.push(s);
        added = true;
        console.log('[StreamSniffer] candidate:', s.kind, s.url.substring(0, 90));
      }
    }
    if (!added) return;
    // DO NOT finalize on the first HLS. Providers often auto-play a short
    // preview/teaser stream before the real episode loads a moment later —
    // locking onto the first one downloads the teaser instead of the episode.
    // Keep collecting; resolve once no NEW candidate has arrived for a quiet
    // window, so the real stream has time to appear. Which captured HLS is
    // the full episode is decided by downloadService's duration ranking.
    if (graceTimerRef.current) { clearTimeout(graceTimerRef.current); graceTimerRef.current = null; }
    graceTimerRef.current = setTimeout(finalize, 3500);
  };

  return (
    <View
      style={{
        position: 'absolute',
        // On-screen but invisible — Android kills JS in off-screen WebViews
        top: 0,
        left: 0,
        width: SW,
        height: SH,
        opacity: 0,
        zIndex: -9999,
      }}
      pointerEvents="none"
    >
      <WebView
        ref={webViewRef}
        source={{ uri: targetUrl }}
        userAgent={BROWSER_UA}
        javaScriptEnabled={true}
        domStorageEnabled={true}
        thirdPartyCookiesEnabled={true}
        sharedCookiesEnabled={true}
        // Inject sniffer hooks into all frames
        injectedJavaScript={SNIFFER_JS}
        // Silent from the first frame: the provider page is a real player and autoplays with sound.
        injectedJavaScriptBeforeContentLoaded={MUTE_MEDIA_JS + SNIFFER_JS}
        injectedJavaScriptBeforeContentLoadedForMainFrameOnly={false}
        // Also inject into sub-frames (iframes) on Android
        injectedJavaScriptForMainFrameOnly={false}
        // ── NATIVE-LEVEL URL INTERCEPTION ──
        // This fires for ALL navigations: main frame, iframes, media loads.
        // Catches .m3u8/.mp4 URLs even from cross-origin iframes.
        onShouldStartLoadWithRequest={(request) => {
          const url = request.url;
          // Skip non-http URLs (about:srcdoc, blob:, data:, javascript:) to prevent
          // them being dispatched to Linking.openURL which causes "Can't open url" warnings
          if (!url || !url.startsWith('http')) return true;
          const kind = classifyUrl(url);
          if (kind) addCandidates([{ url, kind, headers: undefined }]);
          return true; // Allow all loads so the page works normally
        }}
        onMessage={(event: WebViewMessageEvent) => {
          try {
            const data = JSON.parse(event.nativeEvent.data);
            if (data.type === 'streamSniff' && Array.isArray(data.candidates) && data.candidates.length > 0) {
              addCandidates(data.candidates);
            }
          } catch (e) {
            // Ignore non-sniffer messages
          }
        }}
        onError={(e) => {
          console.error('[StreamSniffer] WebView error:', e.nativeEvent.description);
          if (!resolvedRef.current) {
            onError(new Error(e.nativeEvent.description));
          }
        }}
        onHttpError={(e) => {
          console.warn('[StreamSniffer] HTTP error:', e.nativeEvent.statusCode, e.nativeEvent.url?.substring(0, 80));
        }}
        mediaPlaybackRequiresUserAction={false}
        allowsInlineMediaPlayback={true}
        allowsFullscreenVideo={false}
        originWhitelist={['*']}
        mixedContentMode="always"
        style={{ width: SW, height: SH }}
      />
    </View>
  );
}
