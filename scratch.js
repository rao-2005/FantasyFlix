const fetch = require('node-fetch');

async function run() {
  const url = 'https://vidvault.ru/movie/76600'; // Avatar: The Way of Water
  const res = await fetch(url);
  const html = await res.text();
  console.log(html.substring(0, 5000));
}

run();
