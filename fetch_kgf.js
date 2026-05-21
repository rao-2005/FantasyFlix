const https = require('https');
https.get('https://api.themoviedb.org/3/movie/558509?api_key=3bd196029e8addf396cb35cbe1692c7c', (res) => {
  let data = '';
  res.on('data', chunk => data += chunk);
  res.on('end', () => console.log(JSON.parse(data).backdrop_path));
});
