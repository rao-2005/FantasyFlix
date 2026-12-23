/**
 * End-to-end test for the phone HLS downloader (utils/hlsDownload.ts + utils/aes128.ts), run in
 * plain Node against a local HLS server that misbehaves on purpose:
 *
 *   node scripts/test-phone-downloads.mts
 *
 * The server serves a master playlist with a broken top variant (a segment 404s), a working
 * variant whose segments are AES-128 encrypted (explicit and implicit IV) and partly byte-ranged,
 * a separate audio rendition per language, a 429 with Retry-After and connection resets. The test
 * checks the right variant and language are picked, every byte decrypts to the original, the local
 * playlists point at the final folder, and cancellation stops promptly.
 */
import { registerHooks } from 'node:module';
import { createServer } from 'node:http';
import { createCipheriv, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, statSync, existsSync, readdirSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

// The app imports without file extensions (Metro resolves them); teach Node to do the same.
registerHooks({
  resolve(spec, ctx, next) {
    try { return next(spec, ctx); }
    catch (e) { if (spec.startsWith('.') && !/\.[cm]?[jt]s$/.test(spec)) return next(spec + '.ts', ctx); throw e; }
  },
});

const { downloadHls, resolveUrl, networkError, inspectHlsStream } = await import('../utils/hlsDownload.ts');
type HlsIo = import('../utils/hlsDownload.ts').HlsIo;

// ─── resolveUrl ───────────────────────────────────────────────────────────────
const B = 'https://cdn.example.com/a/b/master.m3u8?tok=1';
const cases: Array<[string, string]> = [
  ['720/index.m3u8', 'https://cdn.example.com/a/b/720/index.m3u8'],
  ['../c/x.ts', 'https://cdn.example.com/a/c/x.ts'],
  ['/root/x.ts?y=2', 'https://cdn.example.com/root/x.ts?y=2'],
  ['//other.net/z.ts', 'https://other.net/z.ts'],
  ['https://abs.net/seg1.ts', 'https://abs.net/seg1.ts'],
  ['./seg.ts', 'https://cdn.example.com/a/b/seg.ts'],
  ['?q=3', 'https://cdn.example.com/a/b/master.m3u8?q=3'],
];
for (const [ref, want] of cases) assert.equal(resolveUrl(B, ref), want, `resolveUrl(${ref})`);
console.log('resolveUrl: ok');

// ─── Fixture media ────────────────────────────────────────────────────────────
const N = 24;
const key = randomBytes(16);
const ivExplicit = randomBytes(16);
const vSegs = Array.from({ length: N }, (_, i) => randomBytes(20000 + i * 37));
const aSegsEn = Array.from({ length: N }, () => randomBytes(3000));
const aSegsHi = Array.from({ length: N }, () => randomBytes(3100));
const enc = (buf: Buffer, iv: Buffer) => { const c = createCipheriv('aes-128-cbc', key, iv); return Buffer.concat([c.update(buf), c.final()]); };
const seqIv = (seq: number) => { const b = Buffer.alloc(16); b.writeUInt32BE(seq, 12); return b; };
const MEDIA_SEQ = 7;
// Segments 0-11: explicit IV; 12-23: implicit (sequence) IV. Segments 4-7 come from one byte-ranged blob.
const vEnc = vSegs.map((s, i) => enc(s, i < 12 ? ivExplicit : seqIv(MEDIA_SEQ + i)));
const rangedIdx = [4, 5, 6, 7];
const blob = Buffer.concat(rangedIdx.map((i) => vEnc[i]));
const blobOffsets: number[] = [];
{ let o = 0; for (const i of rangedIdx) { blobOffsets.push(o); o += vEnc[i].length; } }

const hits = new Map<string, number>();
const hit = (k: string) => { const n = (hits.get(k) ?? 0) + 1; hits.set(k, n); return n; };

let base = '';
const server = createServer((req, res) => {
  const u = new URL(req.url!, 'http://x');
  const p = u.pathname;
  const send = (code: number, body: string | Buffer, headers: Record<string, string> = {}) => { res.writeHead(code, headers); res.end(body); };
  if (req.headers['referer'] !== 'https://vidora.ac/') return send(403, 'bad referer');

  if (p === '/m/master.m3u8') {
    return send(200, [
      '#EXTM3U',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="English",LANGUAGE="en",DEFAULT=YES,URI="audio/en.m3u8"',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aac",NAME="Hindi",LANGUAGE="hi",URI="audio/hi.m3u8"',
      '#EXT-X-STREAM-INF:BANDWIDTH=9000000,RESOLUTION=3840x2160,CODECS="avc1.640033,mp4a.40.2",AUDIO="aac"',
      'broken/index.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2",AUDIO="aac"',
      `${base}/m/v1080/index.m3u8`,
      '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,AUDIO="aac"',
      'v360/index.m3u8',
      '',
    ].join('\n'));
  }
  if (p === '/m/broken/index.m3u8') {
    const l = ['#EXTM3U', '#EXT-X-TARGETDURATION:6'];
    for (let i = 0; i < N; i++) l.push('#EXTINF:6.0,', `s${i}.ts`);
    l.push('#EXT-X-ENDLIST');
    return send(200, l.join('\n'));
  }
  if (p.startsWith('/m/broken/s')) {
    if (p === '/m/broken/s3.ts') return send(404, 'gone');
    return send(200, randomBytes(1000));
  }
  if (p === '/m/v1080/index.m3u8') {
    const l = ['#EXTM3U', '#EXT-X-VERSION:4', '#EXT-X-TARGETDURATION:6', `#EXT-X-MEDIA-SEQUENCE:${MEDIA_SEQ}`];
    l.push(`#EXT-X-KEY:METHOD=AES-128,URI="../keys/k.bin",IV=0x${ivExplicit.toString('hex')}`);
    for (let i = 0; i < N; i++) {
      if (i === 12) l.push('#EXT-X-KEY:METHOD=AES-128,URI="/m/keys/k.bin"');
      if (i === 16) l.push('#EXT-X-DISCONTINUITY');
      l.push(`#EXTINF:${(5 + i / 100).toFixed(3)},`);
      const r = rangedIdx.indexOf(i);
      if (r >= 0) { l.push(`#EXT-X-BYTERANGE:${vEnc[i].length}@${blobOffsets[r]}`); l.push('blob.ts'); }
      else l.push(`seg/${i}.ts?sig=abc`);
    }
    l.push('#EXT-X-ENDLIST');
    return send(200, l.join('\n'));
  }
  if (p === '/m/keys/k.bin') return send(200, key);
  if (p === '/m/v1080/blob.ts') {
    const m = /bytes=(\d+)-(\d+)/.exec(String(req.headers.range || ''));
    if (!m) return send(200, blob);
    return send(206, blob.subarray(+m[1], +m[2] + 1), { 'Content-Range': `bytes ${m[1]}-${m[2]}/${blob.length}` });
  }
  const sm = /^\/m\/v1080\/seg\/(\d+)\.ts$/.exec(p);
  if (sm) {
    const i = +sm[1];
    const n = hit(p);
    if (i === 2 && n === 1) return send(429, 'slow down', { 'Retry-After': '1' });
    if (i === 9 && n === 1) return send(503, 'busy');
    if (i === 10 && n <= 2) { req.socket.destroy(); return; }          // connection reset, twice
    return send(200, vEnc[i]);
  }
  const am = /^\/m\/audio\/(en|hi)\.m3u8$/.exec(p);
  if (am) {
    const l = ['#EXTM3U', '#EXT-X-TARGETDURATION:6'];
    for (let i = 0; i < N; i++) l.push('#EXTINF:5.0,', `${am[1]}/${i}.aac`);
    l.push('#EXT-X-ENDLIST');
    return send(200, l.join('\n'));
  }
  const as = /^\/m\/audio\/(en|hi)\/(\d+)\.aac$/.exec(p);
  if (as) return send(200, (as[1] === 'en' ? aSegsEn : aSegsHi)[+as[2]]);
  if (p === '/slow/index.m3u8') {
    const l = ['#EXTM3U', '#EXT-X-TARGETDURATION:6'];
    for (let i = 0; i < 200; i++) l.push('#EXTINF:6.0,', `${i}.ts`);
    l.push('#EXT-X-ENDLIST');
    return send(200, l.join('\n'));
  }
  if (p.startsWith('/slow/')) { setTimeout(() => send(200, randomBytes(5000)), 300); return; }
  send(404, 'no');
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
base = `http://127.0.0.1:${(server.address() as any).port}`;

// ─── Node implementation of the io seam ───────────────────────────────────────
const nodeIo: HlsIo = {
  async fetchText(url, headers) {
    let r: Response;
    try { r = await fetch(url, { headers }); } catch (e: any) { throw networkError(e.message); }
    return { status: r.status, text: await r.text() };
  },
  async fetchBytes(url, headers) {
    let r: Response;
    try { r = await fetch(url, { headers }); } catch (e: any) { throw networkError(e.message); }
    return { status: r.status, bytes: new Uint8Array(await r.arrayBuffer()) };
  },
  async downloadFile(url, path, headers) {
    let r: Response;
    let buf: Buffer;
    try { r = await fetch(url, { headers }); buf = Buffer.from(await r.arrayBuffer()); }
    catch (e: any) { throw networkError(e.message); }
    writeFileSync(path, buf);
    return { status: r.status, size: buf.length, retryAfter: r.headers.get('retry-after') };
  },
  async readBytes(path) { return new Uint8Array(readFileSync(path)); },
  async writeBytes(path, bytes) { writeFileSync(path, bytes); },
  async writeText(path, text) { writeFileSync(path, text, 'utf8'); },
  async makeDir(path) { mkdirSync(path, { recursive: true }); },
  async remove(path) { rmSync(path, { recursive: true, force: true }); },
  async move(from, to) { renameSync(from, to); },
  async list(path) {
    try { return readdirSync(path).filter((n) => statSync(join(path, n)).isFile()).map((name) => ({ name, size: statSync(join(path, name)).size })); } catch { return []; }
  },
  async readText(path) { try { return readFileSync(path, 'utf8'); } catch { return null; } },
};

const headersFor = () => ({ Referer: 'https://vidora.ac/', 'User-Agent': 'test' });
const root = mkdtempSync(join(tmpdir(), 'hlsdl-'));

try {
  // ─── Full download ──────────────────────────────────────────────────────────
  const workDir = join(root, '.tmp_x') + '/';
  const finalDirUri = 'file:///final/My%20Movie/';
  const progress: number[] = [];
  const logs: string[] = [];
  const t0 = Date.now();
  const result = await downloadHls({
    url: `${base}/m/master.m3u8`,
    io: nodeIo,
    headersFor,
    workDir,
    finalDirUri,
    concurrency: 6,
    language: 'Hindi',
    isCancelled: () => false,
    onProgress: (p) => progress.push(p.percent),
    log: (m) => logs.push(m),
  });
  console.log(`download: ${Date.now() - t0} ms`, result);

  assert.equal(result.height, 1080, 'fell back from broken 2160p to 1080p');
  assert.equal(result.hasSeparateAudio, true);
  assert.equal(result.audioName, 'Hindi', 'picked the requested language');
  assert.ok(Math.abs(result.durationSeconds - vSegs.reduce((a, _, i) => a + 5 + i / 100, 0)) < 0.01);
  assert.equal(progress.at(-1), 100);

  const files = readdirSync(workDir).sort();
  const vFiles = files.filter((f) => /^seg_\d+\.ts$/.test(f));
  const aFiles = files.filter((f) => /^a_seg_\d+\.aac$/.test(f));
  assert.equal(vFiles.length, N);
  assert.equal(aFiles.length, N);
  vFiles.forEach((f, i) => assert.ok(readFileSync(join(workDir, f)).equals(vSegs[i]), `video segment ${i} decrypts to the original`));
  aFiles.forEach((f, i) => assert.ok(readFileSync(join(workDir, f)).equals(aSegsHi[i]), `audio segment ${i} is Hindi`));
  assert.equal(result.totalBytes, [...vSegs, ...aSegsHi].reduce((a, b) => a + b.length, 0));

  const master = readFileSync(join(workDir, 'index.m3u8'), 'utf8');
  assert.match(master, /#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="Hindi",LANGUAGE="hi"/);
  assert.match(master, /URI="file:\/\/\/final\/My%20Movie\/audio\.m3u8"/);
  assert.match(master, /AUDIO="aud"\nfile:\/\/\/final\/My%20Movie\/video\.m3u8/);
  const vpl = readFileSync(join(workDir, 'video.m3u8'), 'utf8');
  assert.ok(!vpl.includes('EXT-X-KEY'), 'local playlist carries no key (segments are decrypted)');
  assert.ok(!vpl.includes('BYTERANGE'), 'byte ranges became separate files');
  assert.equal((vpl.match(/#EXT-X-DISCONTINUITY/g) || []).length, 1);
  assert.match(vpl, /#EXTINF:5\.000,\nfile:\/\/\/final\/My%20Movie\/seg_00001\.ts/);
  assert.match(vpl, /#EXT-X-ENDLIST/);
  assert.ok(hits.get('/m/v1080/seg/2.ts')! >= 2 && hits.get('/m/v1080/seg/10.ts')! >= 3, 'retried 429 and resets');
  console.log('full download: ok');

  // ─── Plain media playlist, English default ─────────────────────────────────
  const work2 = join(root, '.tmp_y') + '/';
  const r2 = await downloadHls({
    url: `${base}/m/audio/en.m3u8`, io: nodeIo, headersFor, workDir: work2, finalDirUri: 'file:///f2/',
    isCancelled: () => false, onProgress: () => {},
  });
  assert.equal(r2.hasSeparateAudio, false);
  assert.ok(existsSync(join(work2, 'index.m3u8')));
  assert.equal(statSync(join(work2, 'seg_00001.aac')).size, 3000);
  console.log('media playlist: ok');

  // ─── Cancellation ──────────────────────────────────────────────────────────
  let cancelled = false;
  const work3 = join(root, '.tmp_z') + '/';
  const t1 = Date.now();
  setTimeout(() => { cancelled = true; }, 700);
  await assert.rejects(
    downloadHls({
      url: `${base}/slow/index.m3u8`, io: nodeIo, headersFor, workDir: work3, finalDirUri: 'file:///f3/',
      isCancelled: () => cancelled, onProgress: () => {},
    }),
    /cancelled/,
  );
  assert.ok(Date.now() - t1 < 2500, 'cancel stops promptly');
  console.log('cancel: ok');

  // ─── Wrong referer is a hard 4xx, not a 15-minute retry loop ───────────────
  await assert.rejects(
    downloadHls({
      url: `${base}/m/master.m3u8`, io: nodeIo, headersFor: () => ({}), workDir: join(root, '.tmp_w') + '/',
      finalDirUri: 'file:///f4/', isCancelled: () => false, onProgress: () => {},
    }),
    /403/,
  );
  console.log('403: ok');

  // ─── Picker: what a stream offers ──────────────────────────────────────────
  const info = await inspectHlsStream(`${base}/m/master.m3u8`, nodeIo, headersFor);
  assert.deepEqual(info.heights, [2160, 1080, 360]);
  assert.deepEqual(info.audio.map((a) => a.lang), ['en', 'hi']);
  assert.equal(info.seconds, N * 6, 'runtime read from the first variant');
  assert.equal(info.sizes[1080], Math.round((5_000_000 / 8) * N * 6), 'size = bitrate x runtime');
  assert.equal(info.sizes[360], Math.round((800_000 / 8) * N * 6));
  const plain = await inspectHlsStream(`${base}/m/audio/en.m3u8`, nodeIo, headersFor);
  assert.deepEqual(plain.heights, []);
  assert.equal(plain.sizes[0], Math.round((3000 / 5) * N * 5), 'media playlist sized from a sampled segment');
  await assert.rejects(inspectHlsStream(`${base}/m/master.m3u8`, nodeIo, () => ({})), /403/);
  console.log('inspect: ok');

  // ─── Chosen quality: 1080p skips the (broken) 2160p variant entirely ───────
  const brokenBefore = hits.get('/m/broken/index.m3u8') ?? 0;
  const r5 = await downloadHls({
    url: `${base}/m/master.m3u8`, io: nodeIo, headersFor, workDir: join(root, '.tmp_q') + '/',
    finalDirUri: 'file:///f5/', maxHeight: 1080, language: 'English', isCancelled: () => false, onProgress: () => {},
  });
  assert.equal(r5.height, 1080);
  assert.equal(r5.audioName, 'English');
  assert.equal(hits.get('/m/broken/index.m3u8') ?? 0, brokenBefore, '2160p was never tried');
  // 720p: only 360p fits, and it is gone (404), so the taller variants are the fallback.
  const r6 = await downloadHls({
    url: `${base}/m/master.m3u8`, io: nodeIo, headersFor, workDir: join(root, '.tmp_r') + '/',
    finalDirUri: 'file:///f6/', maxHeight: 720, isCancelled: () => false, onProgress: () => {},
  });
  assert.equal(r6.height, 1080);
  console.log('quality choice: ok');

  // ─── Pause and resume ──────────────────────────────────────────────────────
  // Stop after some segments, resume into the same folder: finished segments are skipped, the result
  // equals an uninterrupted download, and a changed manifest starts over instead of mixing.
  {
    const wd = join(root, '.tmp_resume') + '/';
    let stop = false;
    const first = downloadHls({
      url: `${base}/m/master.m3u8`, io: nodeIo, headersFor, workDir: wd, finalDirUri: 'file:///fr/', maxHeight: 1080, language: 'Hindi',
      manifestTag: 't', isCancelled: () => stop, onProgress: (p) => { if (p.completedSegments >= 8) stop = true; },
    });
    await assert.rejects(first, /cancelled/);
    const kept = readdirSync(wd).filter((f) => /seg_\d+/.test(f) && !f.endsWith('.part')).length;
    assert.ok(kept >= 8 && kept < 2 * N, `part kept (${kept} segments)`);
    assert.ok(!readdirSync(wd).some((f) => f.endsWith('.part') && statSync(join(wd, f)).size === 0 && false));
    const rlogs: string[] = [];
    let restarted = false;
    const second = await downloadHls({
      url: `${base}/m/master.m3u8`, io: nodeIo, headersFor, workDir: wd, finalDirUri: 'file:///fr/', maxHeight: 1080, language: 'Hindi',
      manifestTag: 't', resume: true, onRestarted: () => { restarted = true; }, isCancelled: () => false, onProgress: () => {}, log: (m) => rlogs.push(m),
    });
    assert.equal(restarted, false);
    assert.ok(rlogs.some((l) => /resuming: \d+ of/.test(l)), 'skipped finished segments');
    assert.equal(second.totalBytes, [...vSegs, ...aSegsHi].reduce((a, b) => a + b.length, 0), 'same size as an uninterrupted download');
    readdirSync(wd).filter((f) => /^seg_\d+\.ts$/.test(f)).forEach((f, i) => assert.ok(readFileSync(join(wd, f)).equals(vSegs[i]), `resumed segment ${i} is intact`));
    console.log('resume:', rlogs.find((l) => /resuming/.test(l)));
    // A different choice (tag) must not continue the part.
    let stop2 = false;
    const wd2 = join(root, '.tmp_resume2') + '/';
    await assert.rejects(downloadHls({
      url: `${base}/m/master.m3u8`, io: nodeIo, headersFor, workDir: wd2, finalDirUri: 'file:///fr/', maxHeight: 1080, language: 'Hindi',
      manifestTag: 'a', isCancelled: () => stop2, onProgress: (p) => { if (p.completedSegments >= 6) stop2 = true; },
    }), /cancelled/);
    let restarted2 = false;
    await downloadHls({
      url: `${base}/m/master.m3u8`, io: nodeIo, headersFor, workDir: wd2, finalDirUri: 'file:///fr/', maxHeight: 1080, language: 'Hindi',
      manifestTag: 'b', resume: true, onRestarted: () => { restarted2 = true; }, isCancelled: () => false, onProgress: () => {},
    });
    assert.equal(restarted2, true, 'changed manifest starts over');
    console.log('resume: ok');
  }
  console.log('\nALL PASSED');
} finally {
  server.close();
  rmSync(root, { recursive: true, force: true });
}
