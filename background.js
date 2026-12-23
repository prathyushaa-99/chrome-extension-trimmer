// Background service worker for YT Clip Trimmer

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get({ panelEnabled: true, savedClips: {} }, (data) => {
    chrome.storage.local.set(data);
  });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'DOWNLOAD_FILE' && message.url) {
    chrome.downloads.download(
      {
        url: message.url,
        filename: message.filename || 'youtube-clip.webm',
        saveAs: true
      },
      (downloadId) => {
        if (chrome.runtime.lastError) {
          sendResponse({ ok: false, error: chrome.runtime.lastError.message });
        } else {
          sendResponse({ ok: true, downloadId });
        }
      }
    );
    return true; // keep message channel open for async response
  }

  if (message?.type === 'GET_TAB_STATE') {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs[0];
      if (!tab?.id) {
        sendResponse({ ok: false, error: 'No active tab' });
        return;
      }
      chrome.tabs.sendMessage(tab.id, { type: 'YCT_GET_STATUS' }, (resp) => {
        if (chrome.runtime.lastError || !resp) {
          sendResponse({ ok: false, isYouTubeWatch: false });
        } else {
          sendResponse({ ok: true, ...resp });
        }
      });
    });
    return true;
  }

  return false;
});
