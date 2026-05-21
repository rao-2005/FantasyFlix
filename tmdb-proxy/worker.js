export default {
  async fetch(request) {
    const url = new URL(request.url);
    const tmdbUrl = 'https://api.themoviedb.org' + url.pathname + url.search;
    
    // Fetch from TMDB server-side
    const response = await fetch(tmdbUrl, {
      headers: { 'Accept-Encoding': 'gzip' }
    });
    
    // Create new response and append CORS headers so the app can read it
    const newResponse = new Response(response.body, response);
    newResponse.headers.set('Access-Control-Allow-Origin', '*');
    newResponse.headers.set('Access-Control-Allow-Methods', 'GET, HEAD, POST, OPTIONS');
    newResponse.headers.set('Access-Control-Allow-Headers', '*');
    
    // Handle preflight OPTIONS requests gracefully
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        headers: newResponse.headers
      });
    }

    return newResponse;
  }
}
