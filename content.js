(() => {
  'use strict';

  if (window.__yctInitialized) return;
  window.__yctInitialized = true;

  const state = {
    videoId: null,
    videoEl: null,
    duration: 0,
    startTime: 0,
    endTime: 60,
    panelEnabled: true,
    isFloating: false,
    isCollapsed: false,
    loopEnabled: false,
    previewActive: false,
    isRecording: false,
    savedClips: {},
    dragging: null, // 'start' | 'end' | 'range' | null
    dragOriginX: 0,
    dragOriginStart: 0,
    dragOriginEnd: 0,
    panelDrag: null,
    lastUrl: location.href,
    toastTimer: null,
    recorder: null,
    recordedChunks: [],
    recordCancel: false,
    recordTimer: null,
    recordPausedForAd: false,
    adResumeAt: 0,
    lastMainVideoTime: 0
  };

  let panel = null;
  let fab = null;
  let els = {};
  let videoEventsAttachedTo = null;

  // ---------- Utility Helpers ----------

  function isAdPlaying() {
    const player =
      document.querySelector('#movie_player') ||
      document.querySelector('.html5-video-player');
    if (!player) return false;
    return (
      player.classList.contains('ad-showing') ||
      player.classList.contains('ad-interrupting')
    );
  }

  function getVideoIdFromUrl(url = location.href) {
    try {
      const u = new URL(url);
      if (u.hostname.includes('youtube.com')) {
        if (u.pathname === '/watch') return u.searchParams.get('v');
        const shortsMatch = u.pathname.match(/^\/shorts\/([a-zA-Z0-9_-]{6,})/);
        if (shortsMatch) return shortsMatch[1];
      }
    } catch (_) {
      // ignore invalid URL
    }
    return null;
  }

  function getVideoTitle() {
    const h1 =
      document.querySelector('ytd-watch-metadata h1 yt-formatted-string') ||
      document.querySelector('h1.ytd-video-primary-info-renderer') ||
      document.querySelector('h1');
    const raw = (h1?.textContent || document.title || 'youtube-clip')
      .replace(/\s*-\s*YouTube$/i, '')
      .trim();
    return raw || 'youtube-clip';
  }

  function sanitizeFilename(name) {
    return name
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
      .replace(/\s+/g, '_')
      .slice(0, 60) || 'youtube_clip';
  }

  function formatTime(sec, forceHours = false) {
    const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const rem = s % 60;
    const pad = (n) => String(n).padStart(2, '0');
    if (hrs > 0 || forceHours) {
      return `${pad(hrs)}:${pad(mins)}:${pad(rem)}`;
    }
    return `${pad(mins)}:${pad(rem)}`;
  }

  function formatFileTime(sec) {
    return formatTime(sec, true).replace(/:/g, '-');
  }

  function parseTime(str) {
    if (typeof str !== 'string') return NaN;
    const cleaned = str.trim();
    if (!cleaned) return NaN;
    if (/^\d+(\.\d+)?$/.test(cleaned)) {
      return parseFloat(cleaned);
    }
    const parts = cleaned.split(':').map((p) => Number(p.trim()));
    if (parts.some((n) => Number.isNaN(n) || n < 0)) return NaN;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return NaN;
  }

  function clamp(val, min, max) {
    return Math.min(Math.max(val, min), max);
  }

  function showToast(msg, isOk = true, durationMs = 2800) {
    if (!els.toast) return;
    els.toast.textContent = msg;
    els.toast.classList.toggle('yct-ok', isOk);
    els.toast.classList.remove('yct-hidden');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      if (els.toast) els.toast.classList.add('yct-hidden');
    }, durationMs);
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    }
  }

  function buildYtDlpCommand() {
    const startStr = formatTime(state.startTime, true);
    const endStr = formatTime(state.endTime, true);
    const url = state.videoId
      ? `https://www.youtube.com/watch?v=${state.videoId}`
      : location.href;
    const base = sanitizeFilename(getVideoTitle());
    const outName = `${base}_${formatFileTime(state.startTime)}_to_${formatFileTime(state.endTime)}.mp4`;
    return `yt-dlp --download-sections "*${startStr}-${endStr}" -f "bv*+ba/b" --merge-output-format mp4 "${url}" -o "${outName}"`;
  }

  // ---------- Storage ----------

  function loadStorage() {
    return new Promise((resolve) => {
      chrome.storage.local.get({ panelEnabled: true, savedClips: {} }, (res) => {
        state.panelEnabled = res.panelEnabled !== false;
        state.savedClips = res.savedClips || {};
        resolve();
      });
    });
  }

  function savePanelEnabled(enabled) {
    state.panelEnabled = enabled;
    chrome.storage.local.set({ panelEnabled: enabled });
  }

  function persistClips() {
    chrome.storage.local.set({ savedClips: state.savedClips });
  }

  // ---------- DOM Creation ----------

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'className') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k === 'dataset') Object.assign(node.dataset, v);
      else node.setAttribute(k, v);
    }
    for (const child of children) {
      if (child) node.appendChild(child);
    }
    return node;
  }

  function buildUI() {
    if (panel) return;

    // Header
    const floatBtn = el('button', {
      className: 'yct-icon-btn',
      title: 'Dock / Float panel beside video',
      text: '⧉'
    });
    const collapseBtn = el('button', {
      className: 'yct-icon-btn',
      title: 'Collapse / Expand',
      text: '–'
    });
    const closeBtn = el('button', {
      className: 'yct-icon-btn',
      title: 'Hide panel',
      text: '×'
    });

    const header = el('div', { className: 'yct-header' }, [
      el('div', { className: 'yct-brand' }, [
        el('span', { className: 'yct-brand-dot', text: '✂' }),
        el('span', { text: 'YT Clip Trimmer' })
      ]),
      el('div', { className: 'yct-header-actions' }, [floatBtn, collapseBtn, closeBtn])
    ]);

    // Video Meta
    const currentReadout = el('span', {
      className: 'yct-current-readout',
      text: '00:00 / 00:00'
    });
    const durationPill = el('span', {
      className: 'yct-duration-pill',
      text: 'Clip: 00:00'
    });
    const videoMeta = el('div', { className: 'yct-video-meta' }, [
      currentReadout,
      durationPill
    ]);

    // Timeline Slider
    const selectedBar = el('div', { className: 'yct-timeline-selected' });
    const playhead = el('div', { className: 'yct-timeline-playhead' });
    const handleStart = el('div', {
      className: 'yct-handle',
      title: 'Drag to adjust start time'
    });
    const handleEnd = el('div', {
      className: 'yct-handle',
      title: 'Drag to adjust end time'
    });
    const track = el('div', { className: 'yct-timeline-track' }, [
      selectedBar,
      playhead,
      handleStart,
      handleEnd
    ]);
    const timeline = el('div', { className: 'yct-timeline' }, [track]);
    const labelStart = el('span', { text: '00:00' });
    const labelMid = el('span', { text: 'Select range' });
    const labelEnd = el('span', { text: '00:00' });
    const timelineLabels = el('div', { className: 'yct-timeline-labels' }, [
      labelStart,
      labelMid,
      labelEnd
    ]);
    const timelineWrap = el('div', { className: 'yct-timeline-wrap' }, [
      timeline,
      timelineLabels
    ]);

    // Time Inputs
    const startNowBtn = el('button', {
      className: 'yct-set-now',
      title: 'Set Start to current playback time',
      text: 'Use Current'
    });
    const startMinusBtn = el('button', { className: 'yct-step-btn', text: '−' });
    const startPlusBtn = el('button', { className: 'yct-step-btn', text: '+' });
    const startInput = el('input', {
      type: 'text',
      className: 'yct-time-input',
      value: '00:00',
      'aria-label': 'Start time'
    });

    const endNowBtn = el('button', {
      className: 'yct-set-now',
      title: 'Set End to current playback time',
      text: 'Use Current'
    });
    const endMinusBtn = el('button', { className: 'yct-step-btn', text: '−' });
    const endPlusBtn = el('button', { className: 'yct-step-btn', text: '+' });
    const endInput = el('input', {
      type: 'text',
      className: 'yct-time-input',
      value: '01:00',
      'aria-label': 'End time'
    });

    const timeGrid = el('div', { className: 'yct-time-grid' }, [
      el('div', { className: 'yct-time-card' }, [
        el('div', { className: 'yct-time-card-head' }, [
          el('span', { text: 'Start Time' }),
          startNowBtn
        ]),
        el('div', { className: 'yct-time-input-row' }, [
          startMinusBtn,
          startInput,
          startPlusBtn
        ])
      ]),
      el('div', { className: 'yct-time-card' }, [
        el('div', { className: 'yct-time-card-head' }, [
          el('span', { text: 'End Time' }),
          endNowBtn
        ]),
        el('div', { className: 'yct-time-input-row' }, [
          endMinusBtn,
          endInput,
          endPlusBtn
        ])
      ])
    ]);

    // Preview & Loop
    const previewBtn = el('button', {
      className: 'yct-btn',
      text: '▶ Preview Clip'
    });
    const loopBtn = el('button', {
      className: 'yct-btn',
      text: '↻ Loop: Off'
    });
    const previewRow = el('div', { className: 'yct-row' }, [previewBtn, loopBtn]);

    // Download / Record section
    const recordBtn = el('button', {
      className: 'yct-btn yct-btn-primary',
      text: '⬇ Record & Download Clip'
    });
    const progressLabel = el('span', { text: 'Recording 00:00 / 00:00' });
    const progressFill = el('div', { className: 'yct-progress-fill' });
    const stopSaveBtn = el('button', {
      className: 'yct-btn yct-btn-sm yct-btn-primary',
      text: 'Stop & Save'
    });
    const cancelRecBtn = el('button', {
      className: 'yct-btn yct-btn-sm',
      text: 'Cancel'
    });
    const progressBox = el('div', { className: 'yct-progress-box yct-hidden' }, [
      el('div', { className: 'yct-progress-top' }, [
        el('span', {}, [
          el('span', { className: 'yct-rec-dot' }),
          progressLabel
        ])
      ]),
      el('div', { className: 'yct-progress-track' }, [progressFill]),
      el('div', { className: 'yct-row' }, [stopSaveBtn, cancelRecBtn])
    ]);

    const cmdPreview = el('div', { className: 'yct-cmd-preview', text: '' });
    const copyCmdBtn = el('button', {
      className: 'yct-btn yct-btn-sm',
      text: '📋 Copy HD Command (yt-dlp)'
    });
    const copyLinkBtn = el('button', {
      className: 'yct-btn yct-btn-sm',
      text: '🔗 Copy Link at Start'
    });

    const downloadSection = el('div', { className: 'yct-section' }, [
      el('div', { className: 'yct-section-title' }, [
        el('span', { text: 'Download Only Selected Part' })
      ]),
      recordBtn,
      progressBox,
      cmdPreview,
      el('div', { className: 'yct-row' }, [copyCmdBtn, copyLinkBtn]),
      el('div', {
        className: 'yct-helper-text',
        text: 'Tip: Record captures in-browser as .webm in real time. For instant HD .mp4 without downloading the full video, paste the yt-dlp command in your terminal.'
      })
    ]);

    // Saved Clips section
    const clipLabelInput = el('input', {
      type: 'text',
      className: 'yct-text-input',
      placeholder: 'Label this clip (e.g. Best part)...',
      maxlength: '60'
    });
    const saveClipBtn = el('button', {
      className: 'yct-btn yct-btn-sm',
      text: 'Save',
      style: 'flex: 0 0 auto;'
    });
    const clipsCount = el('span', { text: '0 saved' });
    const clipsList = el('div', { className: 'yct-clips-list' });

    const savedSection = el('div', { className: 'yct-section' }, [
      el('div', { className: 'yct-section-title' }, [
        el('span', { text: 'Saved Clips' }),
        clipsCount
      ]),
      el('div', { className: 'yct-save-row' }, [clipLabelInput, saveClipBtn]),
      clipsList
    ]);

    // Toast
    const toast = el('div', { className: 'yct-toast yct-hidden', text: '' });

    const body = el('div', { className: 'yct-body' }, [
      videoMeta,
      timelineWrap,
      timeGrid,
      previewRow,
      downloadSection,
      savedSection,
      toast
    ]);

    panel = el('div', { id: 'yct-panel' }, [header, body]);

    // Floating toggle button (visible when panel is hidden on a watch page)
    fab = el('button', {
      id: 'yct-fab',
      className: 'yct-hidden',
      title: 'Open YT Clip Trimmer beside video'
    }, [
      el('span', { text: '✂' }),
      el('span', { text: 'Clip Video' })
    ]);

    els = {
      header,
      body,
      floatBtn,
      collapseBtn,
      closeBtn,
      currentReadout,
      durationPill,
      timeline,
      track,
      selectedBar,
      playhead,
      handleStart,
      handleEnd,
      labelStart,
      labelMid,
      labelEnd,
      startNowBtn,
      startMinusBtn,
      startPlusBtn,
      startInput,
      endNowBtn,
      endMinusBtn,
      endPlusBtn,
      endInput,
      previewBtn,
      loopBtn,
      recordBtn,
      progressBox,
      progressLabel,
      progressFill,
      stopSaveBtn,
      cancelRecBtn,
      cmdPreview,
      copyCmdBtn,
      copyLinkBtn,
      clipLabelInput,
      saveClipBtn,
      clipsCount,
      clipsList,
      toast
    };

    bindEvents();
    document.body.appendChild(fab);
    mountPanel();
  }

  function mountPanel() {
    if (!panel) return;
    if (!state.videoId) {
      panel.classList.add('yct-hidden');
      fab?.classList.add('yct-hidden');
      return;
    }

    if (state.isFloating) {
      panel.classList.add('yct-floating');
      if (panel.parentElement !== document.body) {
        document.body.appendChild(panel);
      }
      els.floatBtn.title = 'Dock beside video';
    } else {
      const secondary =
        document.querySelector('#secondary-inner') ||
        document.querySelector('#secondary');
      if (secondary && secondary.offsetParent !== null) {
        panel.classList.remove('yct-floating');
        panel.style.left = '';
        panel.style.top = '';
        panel.style.right = '';
        if (panel.parentElement !== secondary || secondary.firstElementChild !== panel) {
          secondary.prepend(panel);
        }
        els.floatBtn.title = 'Float panel over page';
      } else {
        // Theater mode or narrow viewport — float gracefully
        panel.classList.add('yct-floating');
        if (panel.parentElement !== document.body) {
          document.body.appendChild(panel);
        }
      }
    }

    panel.classList.toggle('yct-hidden', !state.panelEnabled);
    fab?.classList.toggle('yct-hidden', state.panelEnabled);
  }

  // ---------- Event Binding ----------

  function bindEvents() {
    // FAB open
    fab.addEventListener('click', () => {
      savePanelEnabled(true);
      mountPanel();
      updateUI();
    });

    // Header actions
    els.closeBtn.addEventListener('click', () => {
      savePanelEnabled(false);
      mountPanel();
    });

    els.collapseBtn.addEventListener('click', () => {
      state.isCollapsed = !state.isCollapsed;
      els.body.classList.toggle('yct-collapsed', state.isCollapsed);
      els.collapseBtn.textContent = state.isCollapsed ? '+' : '–';
    });

    els.floatBtn.addEventListener('click', () => {
      state.isFloating = !state.isFloating;
      mountPanel();
    });

    // Dragging floating panel by header
    els.header.addEventListener('mousedown', (e) => {
      if (!panel.classList.contains('yct-floating')) return;
      if (e.target.closest('button')) return;
      const rect = panel.getBoundingClientRect();
      state.panelDrag = {
        offsetX: e.clientX - rect.left,
        offsetY: e.clientY - rect.top
      };
      e.preventDefault();
    });

    // Timeline dragging
    const getSecFromClientX = (clientX) => {
      const rect = els.track.getBoundingClientRect();
      if (!rect.width || !state.duration) return 0;
      const pct = clamp((clientX - rect.left) / rect.width, 0, 1);
      return pct * state.duration;
    };

    els.handleStart.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      state.dragging = 'start';
      els.handleStart.classList.add('yct-dragging');
      els.handleStart.setPointerCapture(e.pointerId);
    });

    els.handleEnd.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      state.dragging = 'end';
      els.handleEnd.classList.add('yct-dragging');
      els.handleEnd.setPointerCapture(e.pointerId);
    });

    els.selectedBar.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      state.dragging = 'range';
      state.dragOriginX = e.clientX;
      state.dragOriginStart = state.startTime;
      state.dragOriginEnd = state.endTime;
      els.selectedBar.setPointerCapture(e.pointerId);
    });

    els.timeline.addEventListener('pointerdown', (e) => {
      if (e.target === els.handleStart || e.target === els.handleEnd || e.target === els.selectedBar) {
        return;
      }
      if (!state.videoEl || !state.duration) return;
      const t = getSecFromClientX(e.clientX);
      state.videoEl.currentTime = t;
      updateUI();
    });

    window.addEventListener('pointermove', (e) => {
      if (state.panelDrag) {
        const left = clamp(e.clientX - state.panelDrag.offsetX, 8, window.innerWidth - panel.offsetWidth - 8);
        const top = clamp(e.clientY - state.panelDrag.offsetY, 8, window.innerHeight - 60);
        panel.style.left = `${left}px`;
        panel.style.top = `${top}px`;
        panel.style.right = 'auto';
        return;
      }
      if (!state.dragging || !state.duration) return;

      if (state.dragging === 'start') {
        const t = getSecFromClientX(e.clientX);
        state.startTime = clamp(Math.floor(t), 0, Math.max(0, state.endTime - 1));
        if (state.videoEl) state.videoEl.currentTime = state.startTime;
      } else if (state.dragging === 'end') {
        const t = getSecFromClientX(e.clientX);
        state.endTime = clamp(Math.ceil(t), Math.min(state.duration, state.startTime + 1), state.duration);
        if (state.videoEl) state.videoEl.currentTime = state.endTime;
      } else if (state.dragging === 'range') {
        const rect = els.track.getBoundingClientRect();
        if (!rect.width) return;
        const deltaSec = ((e.clientX - state.dragOriginX) / rect.width) * state.duration;
        const span = state.dragOriginEnd - state.dragOriginStart;
        const newStart = clamp(state.dragOriginStart + deltaSec, 0, Math.max(0, state.duration - span));
        state.startTime = Math.floor(newStart);
        state.endTime = Math.min(state.duration, Math.floor(newStart + span));
      }
      updateUI();
    });

    window.addEventListener('pointerup', () => {
      state.panelDrag = null;
      if (state.dragging) {
        els.handleStart.classList.remove('yct-dragging');
        els.handleEnd.classList.remove('yct-dragging');
        state.dragging = null;
      }
    });

    // Start & End controls
    els.startNowBtn.addEventListener('click', () => {
      if (!state.videoEl) return;
      const cur = Math.floor(state.videoEl.currentTime);
      state.startTime = clamp(cur, 0, Math.max(0, state.duration - 1));
      if (state.endTime <= state.startTime) {
        state.endTime = Math.min(state.duration, state.startTime + 15);
      }
      updateUI();
      showToast(`Start set to ${formatTime(state.startTime)}`);
    });

    els.endNowBtn.addEventListener('click', () => {
      if (!state.videoEl) return;
      const cur = Math.ceil(state.videoEl.currentTime);
      state.endTime = clamp(cur, 1, state.duration || cur);
      if (state.startTime >= state.endTime) {
        state.startTime = Math.max(0, state.endTime - 15);
      }
      updateUI();
      showToast(`End set to ${formatTime(state.endTime)}`);
    });

    els.startMinusBtn.addEventListener('click', () => adjustStart(-1));
    els.startPlusBtn.addEventListener('click', () => adjustStart(1));
    els.endMinusBtn.addEventListener('click', () => adjustEnd(-1));
    els.endPlusBtn.addEventListener('click', () => adjustEnd(1));

    els.startInput.addEventListener('change', () => {
      const val = parseTime(els.startInput.value);
      if (Number.isNaN(val)) {
        els.startInput.value = formatTime(state.startTime, state.duration >= 3600);
        showToast('Invalid time format. Use MM:SS or HH:MM:SS', false);
        return;
      }
      state.startTime = clamp(Math.floor(val), 0, Math.max(0, state.endTime - 1));
      updateUI();
    });

    els.endInput.addEventListener('change', () => {
      const val = parseTime(els.endInput.value);
      if (Number.isNaN(val)) {
        els.endInput.value = formatTime(state.endTime, state.duration >= 3600);
        showToast('Invalid time format. Use MM:SS or HH:MM:SS', false);
        return;
      }
      state.endTime = clamp(Math.floor(val), Math.min(state.duration, state.startTime + 1), state.duration || val);
      updateUI();
    });

    // Preview & Loop
    els.previewBtn.addEventListener('click', () => {
      if (!state.videoEl) return;
      state.previewActive = true;
      state.videoEl.currentTime = state.startTime;
      state.videoEl.play().catch(() => {});
      showToast(`Playing ${formatTime(state.startTime)} → ${formatTime(state.endTime)}`);
    });

    els.loopBtn.addEventListener('click', () => {
      state.loopEnabled = !state.loopEnabled;
      els.loopBtn.textContent = state.loopEnabled ? '↻ Loop: On' : '↻ Loop: Off';
      els.loopBtn.classList.toggle('yct-btn-active', state.loopEnabled);
      if (state.loopEnabled && state.videoEl) {
        if (state.videoEl.currentTime < state.startTime || state.videoEl.currentTime >= state.endTime) {
          state.videoEl.currentTime = state.startTime;
        }
        state.previewActive = true;
      }
    });

    // Record & Download
    els.recordBtn.addEventListener('click', startRecording);
    els.stopSaveBtn.addEventListener('click', () => stopRecording(true));
    els.cancelRecBtn.addEventListener('click', () => stopRecording(false));

    // Copy yt-dlp & link
    els.copyCmdBtn.addEventListener('click', async () => {
      const cmd = buildYtDlpCommand();
      const ok = await copyText(cmd);
      showToast(ok ? 'yt-dlp command copied! Run it in your terminal.' : 'Could not copy command', ok);
    });

    els.copyLinkBtn.addEventListener('click', async () => {
      const sec = Math.floor(state.startTime);
      const link = state.videoId
        ? `https://www.youtube.com/watch?v=${state.videoId}&t=${sec}s`
        : location.href;
      const ok = await copyText(link);
      showToast(ok ? `Timestamp link copied (${formatTime(sec)})` : 'Could not copy link', ok);
    });

    // Save Clip
    els.saveClipBtn.addEventListener('click', () => {
      if (!state.videoId) return;
      const label = els.clipLabelInput.value.trim() || `Clip ${formatTime(state.startTime)}–${formatTime(state.endTime)}`;
      if (!state.savedClips[state.videoId]) {
        state.savedClips[state.videoId] = {
          title: getVideoTitle(),
          clips: []
        };
      }
      state.savedClips[state.videoId].title = getVideoTitle();
      state.savedClips[state.videoId].clips.unshift({
        id: `${Date.now()}`,
        label,
        start: Math.floor(state.startTime),
        end: Math.floor(state.endTime),
        createdAt: new Date().toISOString()
      });
      els.clipLabelInput.value = '';
      persistClips();
      renderSavedClips();
      showToast('Clip saved!');
    });

    els.clipLabelInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') els.saveClipBtn.click();
    });
  }

  function adjustStart(delta) {
    state.startTime = clamp(Math.floor(state.startTime + delta), 0, Math.max(0, state.endTime - 1));
    updateUI();
  }

  function adjustEnd(delta) {
    const max = state.duration || state.endTime + 10;
    state.endTime = clamp(Math.floor(state.endTime + delta), Math.min(max, state.startTime + 1), max);
    updateUI();
  }

  // ---------- UI Updates ----------

  function updateUI() {
    if (!panel || !els.startInput) return;

    const dur = Math.max(0, state.duration);
    const cur = state.videoEl ? state.videoEl.currentTime : 0;
    const useHrs = dur >= 3600;
    const clipLen = Math.max(0, state.endTime - state.startTime);

    els.currentReadout.textContent = `${formatTime(cur, useHrs)} / ${formatTime(dur, useHrs)}`;
    els.durationPill.textContent = `Clip: ${formatTime(clipLen, clipLen >= 3600)}`;

    if (document.activeElement !== els.startInput) {
      els.startInput.value = formatTime(state.startTime, useHrs);
    }
    if (document.activeElement !== els.endInput) {
      els.endInput.value = formatTime(state.endTime, useHrs);
    }

    els.labelStart.textContent = formatTime(0, useHrs);
    els.labelMid.textContent = `${formatTime(state.startTime, useHrs)} → ${formatTime(state.endTime, useHrs)}`;
    els.labelEnd.textContent = formatTime(dur, useHrs);

    const startPct = dur > 0 ? clamp((state.startTime / dur) * 100, 0, 100) : 0;
    const endPct = dur > 0 ? clamp((state.endTime / dur) * 100, 0, 100) : 100;
    const playPct = dur > 0 ? clamp((cur / dur) * 100, 0, 100) : 0;

    els.handleStart.style.left = `${startPct}%`;
    els.handleEnd.style.left = `${endPct}%`;
    els.selectedBar.style.left = `${startPct}%`;
    els.selectedBar.style.width = `${Math.max(0, endPct - startPct)}%`;
    els.playhead.style.left = `${playPct}%`;

    els.cmdPreview.textContent = buildYtDlpCommand();
  }

  function renderSavedClips() {
    if (!els.clipsList) return;
    els.clipsList.textContent = '';
    const entry = state.videoId ? state.savedClips[state.videoId] : null;
    const clips = entry?.clips || [];
    els.clipsCount.textContent = `${clips.length} saved`;

    if (clips.length === 0) {
      els.clipsList.appendChild(
        el('div', {
          className: 'yct-helper-text',
          text: 'No clips saved for this video yet.'
        })
      );
      return;
    }

    const useHrs = state.duration >= 3600;
    for (const clip of clips) {
      const delBtn = el('button', {
        className: 'yct-clip-del',
        title: 'Delete saved clip',
        text: '🗑'
      });
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        entry.clips = entry.clips.filter((c) => c.id !== clip.id);
        persistClips();
        renderSavedClips();
      });

      const item = el('div', { className: 'yct-clip-item' }, [
        el('div', { className: 'yct-clip-info' }, [
          el('div', { className: 'yct-clip-label', text: clip.label }),
          el('div', {
            className: 'yct-clip-range',
            text: `${formatTime(clip.start, useHrs)} → ${formatTime(clip.end, useHrs)} (${formatTime(clip.end - clip.start)})`
          })
        ]),
        delBtn
      ]);

      item.addEventListener('click', () => {
        state.startTime = clamp(clip.start, 0, Math.max(0, state.duration - 1));
        state.endTime = clamp(clip.end, Math.min(state.duration, state.startTime + 1), state.duration || clip.end);
        if (state.videoEl) {
          state.videoEl.currentTime = state.startTime;
          state.previewActive = true;
        }
        updateUI();
        showToast(`Loaded "${clip.label}"`);
      });

      els.clipsList.appendChild(item);
    }
  }

  // ---------- In-Browser Clip Recorder ----------

  function pickSupportedMimeType() {
    const candidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9',
      'video/webm'
    ];
    for (const type of candidates) {
      if (window.MediaRecorder && MediaRecorder.isTypeSupported(type)) {
        return type;
      }
    }
    return '';
  }

  async function startRecording() {
    if (state.isRecording) return;
    if (!state.videoEl) {
      showToast('No video element found on this page.', false);
      return;
    }

    const captureFn = state.videoEl.captureStream || state.videoEl.mozCaptureStream;
    if (typeof captureFn !== 'function') {
      showToast('Browser does not support captureStream(). Use the yt-dlp command below.', false, 4500);
      return;
    }

    const start = state.startTime;
    const end = state.endTime;
    const totalLen = Math.max(1, end - start);

    // Jump to start and ensure playing
    try {
      state.videoEl.currentTime = start;
      await waitForSeek(state.videoEl, 2500);
      await state.videoEl.play();
    } catch (_) {
      showToast('Click Play on the video first, then press Record.', false, 3500);
      return;
    }

    let stream;
    try {
      stream = captureFn.call(state.videoEl);
    } catch (err) {
      showToast('Could not capture this video (DRM/CORS). Use the yt-dlp HD command below.', false, 5000);
      return;
    }

    if (!stream || stream.getTracks().length === 0) {
      showToast('No media tracks available to capture. Use the yt-dlp HD command below.', false, 5000);
      return;
    }

    const mimeType = pickSupportedMimeType();
    let recorder;
    try {
      recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
    } catch (_) {
      showToast('MediaRecorder failed on this stream. Use the yt-dlp HD command below.', false, 4500);
      return;
    }

    state.isRecording = true;
    state.recordCancel = false;
    state.recordedChunks = [];
    state.recorder = recorder;
    state.recordPausedForAd = false;
    state.adResumeAt = 0;
    state.lastMainVideoTime = start;

    els.recordBtn.classList.add('yct-hidden');
    els.progressBox.classList.remove('yct-hidden');
    els.progressFill.style.width = '0%';
    els.progressLabel.textContent = `Recording 00:00 / ${formatTime(totalLen)}`;

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        state.recordedChunks.push(e.data);
      }
    };

    recorder.onstop = () => {
      clearInterval(state.recordTimer);
      state.recordTimer = null;
      state.isRecording = false;
      state.recordPausedForAd = false;
      state.adResumeAt = 0;
      els.progressBox.classList.add('yct-hidden');
      els.recordBtn.classList.remove('yct-hidden');

      if (state.recordCancel || state.recordedChunks.length === 0) {
        state.recordedChunks = [];
        showToast('Recording cancelled.', false);
        return;
      }

      const blob = new Blob(state.recordedChunks, { type: mimeType || 'video/webm' });
      state.recordedChunks = [];
      const blobUrl = URL.createObjectURL(blob);
      const base = sanitizeFilename(getVideoTitle());
      const filename = `${base}_${formatFileTime(start)}_to_${formatFileTime(end)}.webm`;

      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);

      showToast(`Clip downloaded: ${filename}`, true, 4000);
    };

    recorder.start(500);
    // If an ad is already playing right when Record is clicked, pause immediately
    if (isAdPlaying()) {
      state.recordPausedForAd = true;
      try {
        if (recorder.state === 'recording') recorder.pause();
      } catch (_) {}
      els.progressLabel.textContent = `Paused (Ad playing) • ${formatTime(0)} / ${formatTime(totalLen)}`;
      showToast('Ad detected — recording paused until the ad finishes.', true, 3500);
    } else {
      showToast('Recording started! Keep this tab open until done.', true, 3000);
    }

    state.recordTimer = setInterval(() => {
      if (!state.isRecording) return;

      // Refresh reference in case YouTube swapped the video element
      const liveVideo =
        document.querySelector('video.html5-main-video') ||
        document.querySelector('video') ||
        state.videoEl;
      if (liveVideo && liveVideo !== state.videoEl) {
        state.videoEl = liveVideo;
        attachVideoEvents(liveVideo);
      }
      if (!state.videoEl) return;

      const adNow = isAdPlaying();

      if (adNow) {
        // Pause recording while an ad is playing so no ad video/audio is captured
        if (!state.recordPausedForAd) {
          state.recordPausedForAd = true;
          state.adResumeAt = 0;
          try {
            if (state.recorder && state.recorder.state === 'recording') {
              state.recorder.pause();
            }
          } catch (_) {}
          showToast('Ad detected — recording paused (will resume after ad).', true, 3200);
        }
        const savedElapsed = Math.max(0, state.lastMainVideoTime - start);
        const savedPct = clamp((savedElapsed / totalLen) * 100, 0, 100);
        els.progressFill.style.width = `${savedPct}%`;
        els.progressLabel.textContent = `Paused (Ad playing) • ${formatTime(savedElapsed)} / ${formatTime(totalLen)}`;
        return;
      }

      if (state.recordPausedForAd) {
        // Wait briefly for YouTube to finish restoring the main video after the ad ends
        if (!state.adResumeAt) {
          state.adResumeAt = Date.now() + 500;
          els.progressLabel.textContent = `Resuming video after ad...`;
          return;
        }
        if (Date.now() < state.adResumeAt || state.videoEl.readyState < 2) {
          return;
        }
        // Resume playback if YouTube left the video paused after the ad
        if (state.videoEl.paused) {
          state.videoEl.play().catch(() => {});
        }
        try {
          if (state.recorder && state.recorder.state === 'paused') {
            state.recorder.resume();
          }
        } catch (_) {}
        state.recordPausedForAd = false;
        state.adResumeAt = 0;
        showToast('Ad finished — recording resumed!', true, 2800);
      }

      // Normal recording progress (main video only)
      const curTime = state.videoEl.currentTime;
      if (Number.isFinite(curTime)) {
        state.lastMainVideoTime = curTime;
      }
      const elapsed = Math.max(0, state.lastMainVideoTime - start);
      const pct = clamp((elapsed / totalLen) * 100, 0, 100);
      els.progressFill.style.width = `${pct}%`;
      els.progressLabel.textContent = `Recording ${formatTime(elapsed)} / ${formatTime(totalLen)}`;

      const reachedEnd = curTime >= end;
      const mainVideoEnded =
        state.videoEl.ended &&
        state.duration > 0 &&
        state.lastMainVideoTime >= state.duration - 2;

      if (reachedEnd || mainVideoEnded) {
        state.videoEl.pause();
        stopRecording(true);
      }
    }, 200);
  }

  function stopRecording(save) {
    if (!state.isRecording) return;
    state.recordCancel = !save;
    try {
      if (state.recorder && state.recorder.state !== 'inactive') {
        state.recorder.stop();
      }
    } catch (_) {
      state.isRecording = false;
    }
  }

  function waitForSeek(video, timeoutMs = 2000) {
    return new Promise((resolve) => {
      if (!video.seeking) {
        resolve();
        return;
      }
      const timer = setTimeout(() => {
        video.removeEventListener('seeked', onSeeked);
        resolve();
      }, timeoutMs);
      function onSeeked() {
        clearTimeout(timer);
        resolve();
      }
      video.addEventListener('seeked', onSeeked, { once: true });
    });
  }

  // ---------- Video Binding & Navigation ----------

  function attachVideoEvents(video) {
    if (!video || video === videoEventsAttachedTo) return;
    videoEventsAttachedTo = video;

    const onLoadedMeta = () => {
      if (isAdPlaying()) return;
      if (Number.isFinite(video.duration) && video.duration > 0) {
        state.duration = video.duration;
        if (state.endTime <= 0 || state.endTime > state.duration) {
          state.endTime = Math.min(state.duration, 60);
        }
        updateUI();
        renderSavedClips();
      }
    };

    const onTimeUpdate = () => {
      if (state.videoEl !== video) return;
      if (isAdPlaying()) return;
      if (Number.isFinite(video.duration) && video.duration > 0 && state.duration !== video.duration) {
        state.duration = video.duration;
      }

      if (!state.isRecording && (state.loopEnabled || state.previewActive)) {
        if (video.currentTime >= state.endTime) {
          if (state.loopEnabled) {
            video.currentTime = state.startTime;
            video.play().catch(() => {});
          } else {
            video.pause();
            state.previewActive = false;
          }
        }
      }
      updateUI();
    };

    video.addEventListener('loadedmetadata', onLoadedMeta);
    video.addEventListener('durationchange', onLoadedMeta);
    video.addEventListener('timeupdate', onTimeUpdate);
    video.addEventListener('seeked', updateUI);
  }

  function syncWithPage() {
    const newVideoId = getVideoIdFromUrl();
    const videoEl = document.querySelector('video.html5-main-video') || document.querySelector('video');

    if (!newVideoId) {
      if (state.isRecording) stopRecording(false);
      state.videoId = null;
      mountPanel();
      return;
    }

    const videoChanged = newVideoId !== state.videoId;
    state.videoId = newVideoId;
    state.videoEl = videoEl;

    if (videoEl) {
      attachVideoEvents(videoEl);
      if (Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
        state.duration = videoEl.duration;
      }
    }

    if (videoChanged) {
      if (state.isRecording) stopRecording(false);
      state.previewActive = false;
      state.loopEnabled = false;
      state.startTime = 0;
      state.endTime = state.duration > 0 ? Math.min(state.duration, 60) : 60;
      if (els.loopBtn) {
        els.loopBtn.textContent = '↻ Loop: Off';
        els.loopBtn.classList.remove('yct-btn-active');
      }
    }

    buildUI();
    mountPanel();
    updateUI();
    renderSavedClips();
  }

  // ---------- Extension Message Listener ----------

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === 'YCT_GET_STATUS') {
      const entry = state.videoId ? state.savedClips[state.videoId] : null;
      sendResponse({
        isYouTubeWatch: Boolean(state.videoId),
        videoId: state.videoId,
        title: state.videoId ? getVideoTitle() : '',
        panelEnabled: state.panelEnabled,
        startTime: state.startTime,
        endTime: state.endTime,
        duration: state.duration,
        savedCount: entry?.clips?.length || 0
      });
      return true;
    }

    if (message?.type === 'YCT_TOGGLE_PANEL') {
      const next = typeof message.enabled === 'boolean' ? message.enabled : !state.panelEnabled;
      savePanelEnabled(next);
      buildUI();
      mountPanel();
      updateUI();
      sendResponse({ ok: true, panelEnabled: state.panelEnabled });
      return true;
    }

    if (message?.type === 'YCT_SET_START_NOW' && state.videoEl) {
      state.startTime = clamp(Math.floor(state.videoEl.currentTime), 0, Math.max(0, state.duration - 1));
      updateUI();
      sendResponse({ ok: true, startTime: state.startTime });
      return true;
    }

    if (message?.type === 'YCT_SET_END_NOW' && state.videoEl) {
      state.endTime = clamp(Math.ceil(state.videoEl.currentTime), 1, state.duration || Math.ceil(state.videoEl.currentTime));
      updateUI();
      sendResponse({ ok: true, endTime: state.endTime });
      return true;
    }

    return false;
  });

  // ---------- Init ----------

  async function init() {
    await loadStorage();
    buildUI();
    syncWithPage();

    window.addEventListener('yt-navigate-finish', () => {
      setTimeout(syncWithPage, 300);
      setTimeout(syncWithPage, 1200);
    });

    window.addEventListener('yt-page-data-updated', () => {
      setTimeout(syncWithPage, 400);
    });

    // Fallback watcher for SPA transitions / sidebar late mount
    setInterval(() => {
      if (location.href !== state.lastUrl) {
        state.lastUrl = location.href;
        syncWithPage();
      } else if (state.videoId) {
        const currentVideo = document.querySelector('video.html5-main-video') || document.querySelector('video');
        if (currentVideo && currentVideo !== state.videoEl) {
          state.videoEl = currentVideo;
          attachVideoEvents(currentVideo);
        }
        if (panel && !state.isFloating && panel.parentElement === document.body) {
          const sec = document.querySelector('#secondary-inner') || document.querySelector('#secondary');
          if (sec && sec.offsetParent !== null) {
            mountPanel();
          }
        }
      }
    }, 1000);
  }

  init();
})();
