const fs = require('fs');
async function testVidSrc() {
  const url = "https://vidsrc.me/embed/movie?tmdb=550";
  const html = await fetch(url).then(r => r.text());
  console.log("HTML length:", html.length);
  const match = html.match(/data-hash="([^"]+)"/i) || html.match(/id="sourcelink".*?href="([^"]+)"/i) || html.match(/src:\s*'([^']+)'/i);
  console.log("Match:", match);
  if (match) {
    const encoded = match[1];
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
    console.log("Decoded:", decoded);
  }
}
testVidSrc();
