'use strict';
/* Standalone runner for local development: `node service/lib/main.js` (no webOS needed). */
var server = require('./server');
server.start({ version: require('../package.json').version }, function (err, i) {
  if (err) { console.error('failed to start:', err.message); process.exit(1); }
  console.log('FantasyFlix service on ' + i.base + ' token=' + i.token + ' downloads=' + i.downloadsDir);
});
