import { create } from 'zustand';

export type SniffedStream = {
  url: string;
  kind: 'hls' | 'mp4';
  headers?: Record<string, string>;
};

interface ExtractorState {
  targetUrl: string | null;
  /** Origin of the embed page — used by downloadService for Referer headers */
  pageOrigin: string | null;
  resolvePromise: ((streams: SniffedStream[]) => void) | null;
  rejectPromise: ((reason: any) => void) | null;
  extractStream: (url: string) => Promise<SniffedStream[]>;
  onStreamsFound: (streams: SniffedStream[]) => void;
  onError: (error: Error) => void;
  clearTarget: () => void;
}

export const useStreamExtractorStore = create<ExtractorState>((set, get) => ({
  targetUrl: null,
  pageOrigin: null,
  resolvePromise: null,
  rejectPromise: null,

  extractStream: (url: string) => {
    return new Promise<SniffedStream[]>((resolve, reject) => {
      // If an extraction is already in progress, reject it
      const currentReject = get().rejectPromise;
      if (currentReject) {
        currentReject(new Error('Extraction cancelled by new request'));
      }

      console.log('[StreamExtractor] Starting extraction for:', url);

      set({
        targetUrl: url,
        pageOrigin: null,
        resolvePromise: resolve,
        rejectPromise: reject,
      });

      // Auto-timeout after 60s — provider pages can be slow to load + init JS
      // (ad-heavy pages easily take 40-50s behind interstitial countdowns).
      // downloadService retries once on timeout, so worst case is ~2 min before
      // surfacing an error — beats failing on slow-but-working providers.
      setTimeout(() => {
        const state = get();
        if (state.targetUrl === url && state.rejectPromise) {
          console.warn('[StreamExtractor] Timed out for:', url);
          state.rejectPromise(new Error('Extraction timed out — the provider may be slow or blocking extraction. Try a different provider.'));
          state.clearTarget();
        }
      }, 60000);
    });
  },

  onStreamsFound: (streams) => {
    const { resolvePromise } = get();
    if (resolvePromise) {
      console.log('[StreamExtractor] Resolved with', streams.length, 'streams');
      resolvePromise(streams);
    }
    get().clearTarget();
  },

  onError: (error) => {
    const { rejectPromise } = get();
    if (rejectPromise) {
      console.error('[StreamExtractor] Error:', error.message);
      rejectPromise(error);
    }
    get().clearTarget();
  },

  clearTarget: () => {
    set({
      targetUrl: null,
      pageOrigin: null,
      resolvePromise: null,
      rejectPromise: null,
    });
  }
}));

// Convenience export for service usage
export const extractStream = useStreamExtractorStore.getState().extractStream;
