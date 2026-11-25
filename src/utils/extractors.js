/**
 * Stream Extractors for Native Playback
 * 
 * These functions bypass provider iframes and extract the raw .m3u8 stream
 * so it can be played natively without ads.
 */

// Utility to fetch via our proxy to bypass CORS
async function fetchProxied(url, options = {}) {
  const proxyUrl = '/proxy-api?url=' + encodeURIComponent(url);
  return fetch(proxyUrl, options);
}

/**
 * Extractor for VidSrc (used by primesrc.me)
 * Uses the Hex decoding algorithm documented in Flyx
 */
export async function extractVidSrc(tmdbId, season, episode, isTv = false) {
  try {
    // 1. Fetch the embed page
    let url = `https://vidsrc.me/embed/movie?tmdb=${tmdbId}`;
    if (isTv) {
      url = `https://vidsrc.me/embed/tv?tmdb=${tmdbId}&season=${season}&episode=${episode}`;
    }
    
    const response = await fetchProxied(url);
    const html = await response.text();
    
    // 2. Find the encoded source string
    // This regex looks for common patterns in vidsrc's HTML
    const match = html.match(/data-hash="([^"]+)"/i) || html.match(/id="sourcelink".*?href="([^"]+)"/i) || html.match(/src:\s*'([^']+)'/i);
    
    if (match && match[1]) {
      let encoded = match[1];
      
      // If it's a URL (like a redirect), we need to follow it or parse it
      if (encoded.startsWith('//') || encoded.startsWith('http')) {
        if (encoded.startsWith('//')) encoded = 'https:' + encoded;
        // Fetch the redirect/source to get the actual m3u8
        const res = await fetchProxied(encoded, { headers: { 'Referer': url } });
        const sourceHtml = await res.text();
        const m3u8Match = sourceHtml.match(/(https:\/\/[^"']+\.m3u8[^"']*)/i);
        if (m3u8Match) return m3u8Match[1];
      }
      
      // Otherwise, attempt the Hex Decoding algorithm from Flyx
      const reversed = encoded.split('').reverse().join('');
      let adjusted = '';
      for (let i = 0; i < reversed.length; i++) {
        adjusted += String.fromCharCode(reversed.charCodeAt(i) - 1);
      }
      const hexClean = adjusted.replace(/[^0-9a-fA-F]/g, '');
      let decoded = '';
      for (let i = 0; i < hexClean.length; i += 2) {
        decoded += String.fromCharCode(parseInt(hexClean.substr(i, 2), 16));
      }
      
      if (decoded.includes('.m3u8')) {
        return decoded;
      }
    }
    
    return null;
  } catch (error) {
    console.error('VidSrc extraction failed:', error);
    return null;
  }
}

/**
 * Extractor for VidLink
 */
export async function extractVidLink(tmdbId, season, episode, isTv = false) {
  // Vidlink API extraction is currently unavailable due to Cloudflare Turnstile.
  // We will fallback to the iframe player for VidLink.
  return null;
}

/**
 * Main function to try multiple extractors
 */
export async function extractStream(providerId, tmdbId, season, episode, isTv = false) {
  if (providerId === 'primesrc' || providerId === 'vidsrc') {
    return await extractVidSrc(tmdbId, season, episode, isTv);
  }
  
  if (providerId === 'vidlink' || providerId === 'vidnest') {
    return await extractVidLink(tmdbId, season, episode, isTv);
  }
  
  // For other providers, we don't have extractors yet
  return null;
}
