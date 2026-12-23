import React from 'react';
import { HiddenWebJobsHost } from './movies/HiddenWebJobs';

/**
 * App-wide home of the hidden pages that capture streams (see HiddenWebJobs).
 *
 * Downloads sniff provider pages through those jobs. This used to be a separate single-WebView
 * sniffer with weaker hooks (it missed streams that hls.js loads from a worker, such as VidFast's),
 * and the job host was only mounted while the download sheet or the player was on screen. Both
 * meant a batch download found the first episode (taken from the sheet) and then sat on "Finding
 * a stream" for every later one. Mounted once at the root, this host is always there, and being
 * the oldest host it is the one that renders the pages.
 */
export default function StreamSnifferRoot() {
  return <HiddenWebJobsHost />;
}
