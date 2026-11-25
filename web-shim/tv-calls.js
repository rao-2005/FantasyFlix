/*
 * FantasyFlix TV — watch-party call shim.
 *
 * The renderer's CallManager (utils/callManager.ts) was written for desktop:
 * it calls getUserMedia({video}) for the camera toggle and getUserMedia({audio})
 * for voice chat. Most TVs / TV boxes have NO camera (and often no usable mic),
 * so on TV we must degrade gracefully instead of throwing a permission prompt
 * for hardware that does not exist.
 *
 * What this does (no renderer edits):
 *  1. Wraps navigator.mediaDevices.getUserMedia IN PLACE (CallManager keeps a
 *     reference to the same object, so patching the method is enough):
 *       - video-only request, no camera  -> reject NotFoundError immediately
 *         (the renderer shows "Could not access camera"; no CAMERA prompt)
 *       - audio+video request, no camera -> silently downgrade to audio-only
 *       - audio requests pass straight through (the native host grants
 *         RECORD_AUDIO via WebChromeClient.onPermissionRequest)
 *  2. Hides the camera toggle button when the device has no camera
 *     (CallPanel gives it title="Turn camera on|off" / "Video is limited…").
 *
 * Everything else about calls already works in the WebView:
 *  - signalling is Firestore REST (fetch)        -> fine
 *  - remote audio plays through <video autoPlay> -> allowed because the host
 *    sets mediaPlaybackRequiresUserGesture=false
 *  - RTCPeerConnection + STUN                    -> native Chromium WebRTC
 */
(function () {
  'use strict';

  var md = navigator.mediaDevices;
  if (!md || typeof md.getUserMedia !== 'function' || md.__flixTvPatched) return;
  md.__flixTvPatched = true;

  var native = window.FlixNative;

  // ── Camera presence ────────────────────────────────────────────────────────
  // Native PackageManager answer is authoritative; enumerateDevices() can come
  // back empty before any permission was granted, so it is only a fallback.
  function hasCamera() {
    try {
      if (native && typeof native.hasCamera === 'function') {
        return Promise.resolve(!!native.hasCamera());
      }
    } catch (e) { /* fall through */ }
    if (typeof md.enumerateDevices !== 'function') return Promise.resolve(true);
    return md.enumerateDevices().then(function (list) {
      return list.some(function (d) { return d.kind === 'videoinput'; });
    }).catch(function () { return true; });
  }

  // Reflect camera availability on <html> so CSS can hide the toggle.
  var cameraKnown = null;
  function publishCameraState() {
    hasCamera().then(function (has) {
      cameraKnown = has;
      try { document.documentElement.setAttribute('data-has-camera', has ? 'true' : 'false'); } catch (e) {}
    });
  }
  publishCameraState();

  var style = document.createElement('style');
  style.textContent =
    // CallPanel's camera toggle — hide when there is no camera on this device.
    'html[data-has-camera="false"] button[title^="Turn camera"],' +
    'html[data-has-camera="false"] button[title^="Video is limited"]{display:none !important;}';
  (document.head || document.documentElement).appendChild(style);

  function notFound(msg) {
    try { return new DOMException(msg, 'NotFoundError'); }
    catch (e) { var err = new Error(msg); err.name = 'NotFoundError'; return err; }
  }

  // ── getUserMedia wrapper ───────────────────────────────────────────────────
  var origGUM = md.getUserMedia.bind(md);

  md.getUserMedia = function (constraints) {
    constraints = constraints || {};
    var wantVideo = !!constraints.video;
    if (!wantVideo) return origGUM(constraints);   // audio-only: untouched

    return hasCamera().then(function (has) {
      if (has) return origGUM(constraints);

      if (!constraints.audio) {
        // Camera-only request on a camera-less device.
        return Promise.reject(notFound('No camera available on this device'));
      }
      // Audio + video: keep the call working with audio only.
      var audioOnly = {};
      for (var k in constraints) {
        if (Object.prototype.hasOwnProperty.call(constraints, k)) audioOnly[k] = constraints[k];
      }
      audioOnly.video = false;
      return origGUM(audioOnly);
    });
  };

  // Keep enumerateDevices honest for any UI that lists inputs: never advertise
  // a camera the device does not have (some WebViews return a placeholder).
  if (typeof md.enumerateDevices === 'function') {
    var origEnum = md.enumerateDevices.bind(md);
    md.enumerateDevices = function () {
      return origEnum().then(function (list) {
        if (cameraKnown === false) {
          return list.filter(function (d) { return d.kind !== 'videoinput'; });
        }
        return list;
      });
    };
  }

  // Devices can change (USB camera/mic); refresh the flag when they do.
  try { md.addEventListener('devicechange', publishCameraState); } catch (e) {}
})();
