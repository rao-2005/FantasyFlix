#!/usr/bin/env node
/**
 * fix-portable-update.js
 * 
 * Creates a latest-portable.yml on the GitHub release that points to 
 * FantasyFlix-Portable.exe so electron-updater on portable installs 
 * can auto-update without breaking NSIS updates.
 *
 * Usage: GH_TOKEN=ghp_xxx node scripts/fix-portable-update.js
 */

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const https = require('https')

const TOKEN = process.env.GH_TOKEN
const OWNER = 'rao-2005'
const REPO  = 'FantasyFlix-Releases'
const VERSION = require('../package.json').version
const TAG   = `v${VERSION}`
const PORTABLE_PATH = path.join(__dirname, '..', 'release', 'FantasyFlix-Portable.exe')

if (!TOKEN) {
  console.error('Error: GH_TOKEN environment variable not set.')
  console.error('Usage: export GH_TOKEN=ghp_xxx && node scripts/fix-portable-update.js')
  process.exit(1)
}

function apiRequest(method, urlPath, body, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const bodyBuf = body ? (Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body))) : null
    const opts = {
      hostname: urlPath.startsWith('/uploads') ? 'uploads.github.com' : 'api.github.com',
      path: urlPath.startsWith('/uploads') ? urlPath.replace('/uploads', '') : urlPath,
      method,
      headers: {
        'Authorization': `token ${TOKEN}`,
        'User-Agent': 'FantasyFlix-Build',
        'Accept': 'application/vnd.github.v3+json',
        ...extraHeaders,
        ...(bodyBuf ? { 'Content-Length': bodyBuf.length } : {}),
      }
    }
    const req = https.request(opts, res => {
      const chunks = []
      res.on('data', c => chunks.push(c))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString()
        try { resolve({ status: res.statusCode, body: JSON.parse(text) }) }
        catch { resolve({ status: res.statusCode, body: text }) }
      })
    })
    req.on('error', reject)
    if (bodyBuf) req.write(bodyBuf)
    req.end()
  })
}

async function main() {
  // 1. Read portable exe and compute SHA512
  console.log('Reading portable exe...')
  if (!fs.existsSync(PORTABLE_PATH)) {
    console.error(`Not found: ${PORTABLE_PATH}`)
    console.error('Run npm run build:win first.')
    process.exit(1)
  }
  const exeBuffer = fs.readFileSync(PORTABLE_PATH)
  const sha512 = crypto.createHash('sha512').update(exeBuffer).digest('base64')
  const size = exeBuffer.length
  console.log(`  Size: ${(size / 1024 / 1024).toFixed(1)} MB`)
  console.log(`  SHA512: ${sha512.substring(0, 20)}...`)

  // 2. Get the release ID
  console.log(`\nFetching release ${TAG}...`)
  const rel = await apiRequest('GET', `/repos/${OWNER}/${REPO}/releases/tags/${TAG}`)
  if (!rel.body.id) {
    console.error('Release not found:', rel.body.message)
    process.exit(1)
  }
  const releaseId = rel.body.id
  console.log(`  Release ID: ${releaseId}`)

  // 3. Delete old latest-portable.yml asset
  console.log('\nRemoving old latest-portable.yml...')
  const assets = await apiRequest('GET', `/repos/${OWNER}/${REPO}/releases/${releaseId}/assets`)
  const oldAsset = assets.body.find(a => a.name === 'latest-portable.yml')
  if (oldAsset) {
    await apiRequest('DELETE', `/repos/${OWNER}/${REPO}/releases/assets/${oldAsset.id}`)
    console.log('  Deleted old latest-portable.yml')
  } else {
    console.log('  No existing latest-portable.yml found')
  }

  // 4. Generate new latest-portable.yml pointing to portable
  const ymlContent = `version: ${VERSION}
files:
  - url: FantasyFlix-Portable.exe
    sha512: ${sha512}
    size: ${size}
path: FantasyFlix-Portable.exe
sha512: ${sha512}
releaseDate: '${new Date().toISOString()}'
`
  console.log('\nGenerated latest-portable.yml:')
  console.log(ymlContent)

  // 5. Upload new latest-portable.yml
  console.log('Uploading new latest-portable.yml...')
  const uploadPath = `/uploads/repos/${OWNER}/${REPO}/releases/${releaseId}/assets?name=latest-portable.yml`
  const upload = await apiRequest(
    'POST',
    uploadPath,
    Buffer.from(ymlContent),
    { 'Content-Type': 'application/x-yaml' }
  )
  if (upload.status === 201) {
    console.log(`  ✓ Uploaded successfully (${upload.body.size} bytes)`)
  } else {
    console.error('  Upload failed:', upload.status, upload.body)
    process.exit(1)
  }

  // 6. Publish the release (draft → public) so electron-updater can see it.
  //    electron-updater uses the unauthenticated GitHub API which returns 404
  //    for draft releases — this is the most common cause of "No releases found".
  console.log('\nPublishing release (draft → public)...')
  const pub = await apiRequest(
    'PATCH',
    `/repos/${OWNER}/${REPO}/releases/${releaseId}`,
    { draft: false }
  )
  if (pub.status === 200 && !pub.body.draft) {
    console.log(`  ✓ Release v${VERSION} is now public`)
    console.log('\nDone! The portable app will now auto-update correctly.')
    console.log('Restart your Windows FantasyFlix and check Settings → Check for Updates.')
  } else {
    console.error('  Failed to publish release:', pub.status, pub.body?.message)
  }
}

main().catch(err => {
  console.error('Fatal:', err)
  process.exit(1)
})
