'use strict';
/*
 * Remote kill switch: reads the same Firestore document as Android TV's KillSwitch.kt and desktop's
 * electron/killSwitch.ts. Fails OPEN: no network, no document, or `enabled` not strictly true -> null.
 * Remembering the kill and showing the screen is the page's job (web-shim/webos-boot.js), because
 * localStorage goes away with an uninstall, as Android's preferences do.
 */
var http = require('./http');

var PROJECT_ID = 'audio-midas';
var API_KEY = 'AIzaSyBKv9a70P9TAaK2TVuPdNL2elHx-lwP6Uk';
var DOC_URL = 'https://firestore.googleapis.com/v1/projects/' + PROJECT_ID + '/databases/(default)/documents/config/killSwitch?key=' + API_KEY;

/** Firestore REST document text -> "corrupt" | "delete" when enabled, null otherwise. */
function parse(text) {
  try {
    var f = JSON.parse(text).fields;
    if (!f || !f.enabled || f.enabled.booleanValue !== true) return null;
    return f.mode && f.mode.stringValue === 'delete' ? 'delete' : 'corrupt';
  } catch (e) { return null; }
}

/** cb("corrupt" | "delete" | null) */
function check(cb, url) {
  http.fetch(url || DOC_URL, { timeout: 3500, maxBytes: 1024 * 1024 }, function (err, r) {
    if (err || r.status < 200 || r.status > 299) return cb(null);
    cb(parse(r.body.toString('utf8')));
  });
}

module.exports = { check: check, parse: parse };
