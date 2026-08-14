import { vidlink } from 'kaizoku-core';
async function run() {
  try {
    const data = await vidlink.fetchSources({ type: 'movie', tmdbId: '550' });
    console.log(JSON.stringify(data, null, 2));
  } catch (e) {
    console.error(e);
  }
}
run();
