const fs = require('fs');
const html = fs.readFileSync('vv.html', 'utf8');
const options = [];
const regex = /<a[^>]*href=["']([^"']+)["'][^>]*>(.*?)<\/a>/gi;
let match;
while ((match = regex.exec(html)) !== null) {
  options.push({ href: match[1], text: match[2].trim() });
}
console.log(options);
