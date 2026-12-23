(() => {
  'use strict';

  const activeSection = document.getElementById('active-section');
  const inactiveSection = document.getElementById('inactive-section');
  const videoTitle = document.getElementById('video-title');
  const statStart = document.getElementById('stat-start');
  const statEnd = document.getElementById('stat-end');
  const statClip = document.getElementById('stat-clip');
  const toggleBtn = document.getElementById('toggle-panel-btn');
  const setStartBtn = document.getElementById('set-start-btn');
  const setEndBtn = document.getElementById('set-end-btn');
  const openYtBtn = document.getElementById('open-yt-btn');
  const totalClipsBadge = document.getElementById('total-clips-badge');
  const recentClipsEl = document.getElementById('recent-clips');

  let currentTabId = null;
  let panelEnabled = true;

  function formatTime(sec) {
    const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${pad(h)}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
  }

  function renderStatus(status) {
    if (!status || !status.isYouTubeWatch) {
      activeSection.classList.add('hidden');
      inactiveSection.classList.remove('hidden');
      return;
    }

    activeSection.classList.remove('hidden');
    inactiveSection.classList.add('hidden');
    videoTitle.textContent = status.title || 'YouTube Video';
    statStart.textContent = formatTime(status.startTime);
    statEnd.textContent = formatTime(status.endTime);
    statClip.textContent = formatTime(Math.max(0, status.endTime - status.startTime));

    panelEnabled = Boolean(status.panelEnabled);
    toggleBtn.textContent = panelEnabled ? 'Hide Side Panel' : 'Show Side Panel';
  }

  function sendToTab(msg) {
    return new Promise((resolve) => {
      if (!currentTabId) {
        resolve(null);
        return;
      }
      chrome.tabs.sendMessage(currentTabId, msg, (resp) => {
        if (chrome.runtime.lastError) resolve(null);
        else resolve(resp);
      });
    });
  }

  async function refreshTabStatus() {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs[0];
    if (!tab?.id) return;
    currentTabId = tab.id;
    const status = await sendToTab({ type: 'YCT_GET_STATUS' });
    renderStatus(status);
  }

  function loadRecentClips() {
    chrome.storage.local.get({ savedClips: {} }, ({ savedClips }) => {
      const items = [];
      for (const [videoId, entry] of Object.entries(savedClips || {})) {
        for (const clip of entry?.clips || []) {
          items.push({ videoId, title: entry.title || 'YouTube Video', ...clip });
        }
      }
      items.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

      totalClipsBadge.textContent = String(items.length);
      recentClipsEl.textContent = '';

      if (items.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'empty-small';
        empty.textContent = 'No saved clips yet.';
        recentClipsEl.appendChild(empty);
        return;
      }

      for (const item of items.slice(0, 6)) {
        const link = document.createElement('div');
        link.className = 'clip-link';

        const meta = document.createElement('div');
        meta.className = 'clip-meta';

        const name = document.createElement('div');
        name.className = 'clip-name';
        name.textContent = item.label;

        const sub = document.createElement('div');
        sub.className = 'clip-sub';
        sub.textContent = `${formatTime(item.start)} → ${formatTime(item.end)}`;

        meta.appendChild(name);
        meta.appendChild(sub);
        link.appendChild(meta);

        link.addEventListener('click', () => {
          chrome.tabs.create({
            url: `https://www.youtube.com/watch?v=${item.videoId}&t=${item.start}s`
          });
        });

        recentClipsEl.appendChild(link);
      }
    });
  }

  toggleBtn.addEventListener('click', async () => {
    const resp = await sendToTab({ type: 'YCT_TOGGLE_PANEL', enabled: !panelEnabled });
    if (resp) {
      panelEnabled = resp.panelEnabled;
      toggleBtn.textContent = panelEnabled ? 'Hide Side Panel' : 'Show Side Panel';
    }
  });

  setStartBtn.addEventListener('click', async () => {
    await sendToTab({ type: 'YCT_SET_START_NOW' });
    refreshTabStatus();
  });

  setEndBtn.addEventListener('click', async () => {
    await sendToTab({ type: 'YCT_SET_END_NOW' });
    refreshTabStatus();
  });

  openYtBtn.addEventListener('click', () => {
    chrome.tabs.create({ url: 'https://www.youtube.com' });
  });

  refreshTabStatus();
  loadRecentClips();
})();
