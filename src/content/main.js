'use strict';

(function (root) {
  const ns = root.YCNC;
  if (!ns || !ns.constants || !ns.storage || !ns.cache || !ns.fetcher || !ns.chat) {
    return;
  }

  const { FETCH, STORAGE_KEYS, MESSAGES } = ns.constants;
  const { storage, cache: cacheModule, fetcher: fetcherModule, chat: chatModule } = ns;

  function sendRuntimeMessage(message) {
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) {
      return Promise.resolve(null);
    }

    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          if (chrome.runtime && chrome.runtime.lastError) {
            resolve(null);
            return;
          }
          resolve(response || null);
        });
      } catch {
        resolve(null);
      }
    });
  }

  function init() {
    if (!window.location.href.includes('live_chat')) {
      return;
    }

    // On studio.youtube.com, fetching www.youtube.com directly is blocked by CORS,
    // so delegate network requests to the background service worker.
    const isCrossOrigin = window.location.origin !== FETCH.YOUTUBE_ORIGIN;

    const cache = cacheModule.createChannelNameCache();
    const fetcher = fetcherModule.createChannelNameFetcher({
      cache,
      remoteFetchChannelName: isCrossOrigin
        ? (handle) =>
            sendRuntimeMessage({ type: MESSAGES.FETCH_CHANNEL_NAME, handle }).then(
              (res) => (res && res.channelName) || null
            )
        : null,
    });
    const controller = chatModule.createChatController({
      cache,
      fetcher,
      resolveVideoOwner: (videoId) =>
        sendRuntimeMessage({ type: MESSAGES.RESOLVE_VIDEO_OWNER, videoId }).then(
          (res) => (res && res.channelHandle) || null
        ),
    });

    // Clean up legacy localStorage entries from v1 and expired chrome.storage cache entries
    cacheModule.cleanupLegacyLocalStorage();
    cache.cleanupExpired();

    // Load initial settings directly in the ISOLATED world (no bridge race condition)
    Promise.all([storage.getEnabled(), storage.getTargetHandles()])
      .then(([enabled, handles]) => {
        controller.setEnabled(enabled);
        controller.setAllowedHandles(handles);
      })
      .catch((err) => {
        console.warn('[YCNC] Failed to load settings:', err);
        controller.setEnabled(true);
        controller.setAllowedHandles([]);
      });

    // React to settings updates and external cache clears (e.g. from popup/options page)
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== 'local') return;

        if (Object.prototype.hasOwnProperty.call(changes, STORAGE_KEYS.ENABLED)) {
          controller.setEnabled(changes[STORAGE_KEYS.ENABLED].newValue !== false);
        }

        if (Object.prototype.hasOwnProperty.call(changes, STORAGE_KEYS.TARGET_HANDLES)) {
          const nextHandles = changes[STORAGE_KEYS.TARGET_HANDLES].newValue;
          controller.setAllowedHandles(Array.isArray(nextHandles) ? nextHandles : []);
        }

        if (Object.prototype.hasOwnProperty.call(changes, STORAGE_KEYS.CACHE_CLEARED_AT)) {
          cache.clearMemory();
          fetcher.reset();
        }
      });
    }

    // Answer context queries from the toolbar popup (resolving ?v=<videoId> on Studio/popout chat)
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener((request, _sender, sendResponse) => {
        if (request && request.type === MESSAGES.GET_CONTEXT) {
          const immediateHandle = controller.getCurrentChannelHandle();
          if (immediateHandle) {
            sendResponse({
              channelHandle: immediateHandle,
              isActive: controller.canConvertNow(),
            });
            return false;
          }

          controller.ensureChannelHandleResolved().then(
            (channelHandle) => {
              sendResponse({
                channelHandle,
                isActive: controller.canConvertNow(),
              });
            },
            () => {
              sendResponse({
                channelHandle: null,
                isActive: controller.canConvertNow(),
              });
            }
          );
          return true;
        }
        return false;
      });
    }

    controller.start();

    window.addEventListener('pagehide', () => {
      controller.stop();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
