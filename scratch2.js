const fetch = require('node-fetch');

async function run() {
  const url = 'https://vidvault.ru/movie/76600'; // Avatar: The Way of Water
  const res = await fetch(url);
  const html = await res.text();
  
  const regex = /<a[^>]*href=["']([^"']+)["'][^>]*>(.*?)<\/a>/gi;
  let match;
  while ((match = regex.exec(html)) !== null) {
      const href = match[1];
      const text = match[2].replace(/<[^>]+>/g, '').trim();
      if (href.includes('download') || href.includes('.mp4') || href.includes('.mkv') || href.includes('.zip') || text.includes('Download') || text.includes('1080p') || text.includes('720p') || text.includes('480p') || text.includes('360p')) {
          console.log(`Link: ${text} -> ${href}`);
      }
  }
}

run();
