'use strict';

(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) {
    const constants = require('../shared/constants');
    const handle = require('../shared/handle');
    const fetcher = require('../content/fetcher');
    module.exports = factory(constants, handle, fetcher);
  } else {
    if (typeof importScripts === 'function') {
      importScripts('../shared/constants.js', '../shared/handle.js', '../content/fetcher.js');
    }
    root.YCNC = root.YCNC || {};
    const workerApi = factory(root.YCNC.constants, root.YCNC.handle, root.YCNC.fetcher);
    root.YCNC.serviceWorker = workerApi;

    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
        return workerApi.handleRuntimeMessage(request, sendResponse);
      });
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (constants, handleUtils, fetcher) {
  const { FETCH, MESSAGES } = constants;
  const VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{6,20}$/;

  async function fetchWithTimeout(url, fetchImpl, timeoutMs) {
    let controller = null;
    let timerId = null;

    if (typeof AbortController !== 'undefined' && timeoutMs > 0) {
      controller = new AbortController();
      timerId = setTimeout(() => controller.abort(), timeoutMs);
    }

    try {
      const init = controller ? { signal: controller.signal } : undefined;
      return await fetchImpl(url, init);
    } finally {
      if (timerId !== null) {
        clearTimeout(timerId);
      }
    }
  }

  async function fetchChannelName(handle, options = {}) {
    const fetchImpl = options.fetchImpl || ((url, init) => fetch(url, init));
    const timeoutMs = options.timeoutMs ?? FETCH.TIMEOUT_MS;
    const origin = options.origin || FETCH.YOUTUBE_ORIGIN;

    const url = handleUtils.buildChannelUrl(handle, origin);
    if (!url) return null;

    try {
      const response = await fetchWithTimeout(url, fetchImpl, timeoutMs);
      if (!response || !response.ok) return null;
      const html = await response.text();
      return fetcher.extractChannelNameFromHtml(html);
    } catch (err) {
      console.warn(`[YCNC] Background fetch failed for ${handle}:`, err);
      return null;
    }
  }

  async function resolveVideoOwnerHandle(videoId, options = {}) {
    if (typeof videoId !== 'string' || !VIDEO_ID_REGEX.test(videoId)) {
      return null;
    }

    const fetchImpl = options.fetchImpl || ((url, init) => fetch(url, init));
    const timeoutMs = options.timeoutMs ?? FETCH.TIMEOUT_MS;
    const origin = options.origin || FETCH.YOUTUBE_ORIGIN;

    // 1. Fast path: lightweight oEmbed JSON (works for public streams)
    try {
      const watchUrl = `${origin}/watch?v=${encodeURIComponent(videoId)}`;
      const oembedUrl = `${origin}/oembed?url=${encodeURIComponent(watchUrl)}&format=json`;
      const oembedRes = await fetchWithTimeout(oembedUrl, fetchImpl, timeoutMs);
      if (oembedRes && oembedRes.ok) {
        const data = await oembedRes.json();
        const parsed = handleUtils.parseHandleInput(data && data.author_url);
        if (parsed) return parsed;
      }
    } catch {
      // Fall through to watch page HTML fallback (needed for unlisted/private Studio streams)
    }

    // 2. Fallback: watch page HTML (works for unlisted/private streams when signed in)
    try {
      const watchUrl = `${origin}/watch?v=${encodeURIComponent(videoId)}`;
      const watchRes = await fetchWithTimeout(watchUrl, fetchImpl, timeoutMs);
      if (!watchRes || !watchRes.ok) return null;
      const html = await watchRes.text();
      return fetcher.extractOwnerHandleFromWatchHtml(html);
    } catch (err) {
      console.warn(`[YCNC] Failed to resolve video owner for ${videoId}:`, err);
      return null;
    }
  }

  function handleRuntimeMessage(request, sendResponse, options = {}) {
    if (!request || typeof request !== 'object') return false;

    if (request.type === MESSAGES.FETCH_CHANNEL_NAME) {
      fetchChannelName(request.handle, options).then(
        (channelName) => sendResponse({ channelName }),
        () => sendResponse({ channelName: null })
      );
      return true;
    }

    if (request.type === MESSAGES.RESOLVE_VIDEO_OWNER) {
      resolveVideoOwnerHandle(request.videoId, options).then(
        (channelHandle) => sendResponse({ channelHandle }),
        () => sendResponse({ channelHandle: null })
      );
      return true;
    }

    return false;
  }

  return Object.freeze({
    fetchChannelName,
    resolveVideoOwnerHandle,
    handleRuntimeMessage,
  });
});
