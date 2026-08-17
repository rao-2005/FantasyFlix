import React, { useRef } from 'react';
import { View, StyleSheet, Dimensions, Platform } from 'react-native';
import { WebView, WebViewMessageEvent } from 'react-native-webview';
import { useStreamExtractorStore, SniffedStream } from '../store/streamExtractorStore';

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

  function classify(url) {
    if (!url || typeof url !== 'string') return null;
    if (/\\.m3u8/i.test(url) || /\\/hls\\//i.test(url) || /master\\.m3u8/i.test(url) || /index\\.m3u8/i.test(url)) return 'hls';
    if (/\\.mp4/i.test(url) && !/\\.mp4\\.jpg/i.test(url) && !/\\.mp4\\.png/i.test(url)) return 'mp4';
    return null;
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
    if (ticks <= 30 && ticks % 3 === 0) nudgePlay();
    report();
    if (ticks > 90) clearInterval(interval);
  }, 500);

  document.addEventListener('DOMContentLoaded', function() { setTimeout(nudgePlay, 500); });
  window.addEventListener('load', function() { setTimeout(nudgePlay, 1000); });
})();
true;
`;

const BROWSER_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

/** Classify a URL at the native (RN) level — used by onShouldStartLoadWithRequest */
function classifyUrl(url: string): 'hls' | 'mp4' | null {
  if (!url) return null;
  if (/\.m3u8/i.test(url) || /\/hls\//i.test(url)) return 'hls';
  if (/\.mp4/i.test(url) && !/\.mp4\.(jpg|png|webp)/i.test(url)) return 'mp4';
  return null;
}

export default function StreamSnifferRoot() {
  const targetUrl = useStreamExtractorStore((s) => s.targetUrl);
  const onStreamsFound = useStreamExtractorStore((s) => s.onStreamsFound);
  const onError = useStreamExtractorStore((s) => s.onError);
  const webViewRef = useRef<WebView>(null);
  // Accumulate streams found via native interception
  const nativeStreamsRef = useRef<SniffedStream[]>([]);
  const resolvedRef = useRef(false);

  if (!targetUrl) return null;

  // Reset refs for each new target
  nativeStreamsRef.current = [];
  resolvedRef.current = false;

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
        injectedJavaScriptBeforeContentLoaded={SNIFFER_JS}
        // Also inject into sub-frames (iframes) on Android
        injectedJavaScriptForMainFrameOnly={false}
        // ── NATIVE-LEVEL URL INTERCEPTION ──
        // This fires for ALL navigations: main frame, iframes, media loads.
        // Catches .m3u8/.mp4 URLs even from cross-origin iframes.
        onShouldStartLoadWithRequest={(request) => {
          const url = request.url;
          const kind = classifyUrl(url);
          if (kind && !resolvedRef.current) {
            const stream: SniffedStream = { url, kind, headers: undefined };
            // Deduplicate
            if (!nativeStreamsRef.current.some(s => s.url === url)) {
              nativeStreamsRef.current.push(stream);
              console.log('[StreamSniffer] Native intercept:', kind, url.substring(0, 100));
              // Resolve immediately — first stream found is enough
              resolvedRef.current = true;
              onStreamsFound([...nativeStreamsRef.current]);
            }
          }
          return true; // Allow all loads so the page works normally
        }}
        onMessage={(event: WebViewMessageEvent) => {
          try {
            const data = JSON.parse(event.nativeEvent.data);
            if (data.type === 'streamSniff' && data.candidates && data.candidates.length > 0 && !resolvedRef.current) {
              console.log('[StreamSniffer] JS intercept: found', data.candidates.length, 'streams');
              resolvedRef.current = true;
              onStreamsFound(data.candidates);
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
