(() => {
  'use strict';

  const PAGE_SIZE = 10;
  const state = {
    user: null,
    token: '',
    socket: null,
    tracks: [],
    playback: null,
    limits: {},
    howl: null,
    soundId: null,
    loadedTrackId: null,
    duration: 0,
    durationReportKey: '',
    pendingSeek: null,
    localVolume: 0.7,
    localMuted: false,
    audioInitialized: false,
    page: 1,
    pendingDeleteId: null,
    volumeTimer: 0,
    syncTimer: 0,
    progressTimer: 0,
    socketHandlers: null,
    initialized: false
  };

  const elements = {};
  const ids = [
    'desktopMusicPlayer', 'musicDockToggle', 'musicDockTitle', 'musicDockStatus', 'musicLevelBars',
    'musicPlayerPanel', 'musicCollapseBtn', 'musicNetworkLabel', 'musicRecordVisual', 'musicNowKicker',
    'musicNowTitle', 'musicNowSource', 'musicSeekInput', 'musicElapsedLabel', 'musicPlaybackLabel',
    'musicDurationLabel', 'musicTransport', 'musicPreviousBtn', 'musicPlayPauseBtn', 'musicStopBtn',
    'musicNextBtn', 'musicMuteBtn', 'musicVolumeInput', 'musicVolumeLabel', 'musicPlayerNotice',
    'musicLibraryPanel', 'musicLibraryCount', 'musicLibraryPageLabel', 'musicAddUrlBtn', 'musicUploadBtn',
    'musicImportBtn', 'musicScanBtn', 'musicUrlForm', 'musicUrlTitleInput', 'musicUrlInput',
    'musicEditForm', 'musicEditIdInput', 'musicEditTitleInput', 'musicEditUrlLabel', 'musicEditUrlInput',
    'musicEditOrderInput', 'musicTrackList', 'musicLibraryPrevBtn', 'musicLibraryNextBtn',
    'musicLibraryRangeLabel', 'musicConfirmLayer', 'musicConfirmMessage', 'musicConfirmCancelBtn',
    'musicConfirmDeleteBtn', 'musicUploadInput', 'musicImportInput'
  ];

  function cacheElements() {
    ids.forEach(id => { elements[id] = document.getElementById(id); });
  }

  function refreshIcons(root = document) {
    if (!window.lucide?.createIcons) return;
    window.lucide.createIcons({
      root,
      attrs: { 'aria-hidden': 'true', focusable: 'false' }
    });
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function formatTime(seconds) {
    const value = Math.max(0, Number(seconds) || 0);
    const minutes = Math.floor(value / 60);
    const remainder = Math.floor(value % 60);
    return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
  }

  function formatFileSize(bytes) {
    const value = Number(bytes || 0);
    if (!value) return '远程流';
    if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
    return `${(value / 1024 / 1024).toFixed(1)} MB`;
  }

  function currentTrack() {
    const trackId = state.playback?.trackId;
    return state.tracks.find(track => track.id === String(trackId)) || state.playback?.track || null;
  }

  function isGm() {
    return state.user?.role === 'gm';
  }

  function setNotice(message, type = '') {
    if (!elements.musicPlayerNotice) return;
    elements.musicPlayerNotice.textContent = message;
    elements.musicPlayerNotice.classList.toggle('error', type === 'error');
  }

  async function api(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (state.token) headers.Authorization = `Bearer ${state.token}`;
    if (options.body && typeof options.body === 'string' && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    const response = await fetch(path, {
      credentials: 'same-origin',
      cache: 'no-store',
      ...options,
      headers
    });
    const contentType = response.headers.get('content-type') || '';
    const payload = contentType.includes('application/json') ? await response.json() : null;
    if (!response.ok) throw new Error(payload?.error || `音乐服务请求失败 (${response.status})`);
    return payload;
  }

  function targetPosition(playback = state.playback) {
    if (!playback) return 0;
    const latency = playback.status === 'playing' && playback.serverTime
      ? Math.max(0, (Date.now() - Number(playback.serverTime)) / 1000)
      : 0;
    const position = Math.max(0, Number(playback.position || 0) + latency);
    const duration = knownDuration();
    return duration > 0 ? Math.min(duration, position) : position;
  }

  function knownDuration(track = currentTrack()) {
    return Math.max(0, Number(state.duration || track?.durationSeconds || 0));
  }

  function applyLocalAudioSettings() {
    if (!state.howl) return;
    state.howl.volume(state.localVolume);
    state.howl.mute(state.localMuted);
  }

  function unloadHowl() {
    if (state.howl) {
      try { state.howl.unload(); } catch (_error) {}
    }
    state.howl = null;
    state.soundId = null;
    state.loadedTrackId = null;
    state.duration = 0;
    state.durationReportKey = '';
    state.pendingSeek = null;
  }

  async function reportDuration(trackId, duration) {
    const key = `${trackId}:${Number(duration).toFixed(1)}`;
    if (!trackId || state.durationReportKey === key) return;
    state.durationReportKey = key;
    try {
      const result = await api(`/api/music/tracks/${encodeURIComponent(trackId)}/metadata`, {
        method: 'POST',
        body: JSON.stringify({ durationSeconds: duration })
      });
      const track = state.tracks.find(item => item.id === String(trackId));
      if (track) track.durationSeconds = Number(result.track?.durationSeconds || duration);
      if (result.playbackReset && result.state) applyPlayback(result.state, { initial: false });
      renderLibrary();
      renderProgress();
    } catch (error) {
      state.durationReportKey = '';
      setNotice(`无法读取音轨时长：${error.message}`, 'error');
    }
  }

  function ensureHowl(track) {
    if (!track || typeof window.Howl !== 'function') return null;
    if (state.howl && state.loadedTrackId === track.id) return state.howl;
    unloadHowl();
    state.loadedTrackId = track.id;
    state.duration = Math.max(0, Number(track.durationSeconds || 0));
    state.howl = new window.Howl({
      src: [track.streamUrl],
      format: [track.format || 'mp3'],
      html5: true,
      preload: true,
      volume: state.localVolume,
      mute: state.localMuted,
      onload() {
        state.duration = Number(state.howl?.duration() || 0);
        if (state.duration > 0) reportDuration(track.id, state.duration);
        renderProgress();
        setNotice(state.playback?.status === 'playing' ? '播放器同步完成。' : '音轨已就绪。');
        syncHowlToPlayback();
      },
      onloaderror(_id, error) {
        setNotice(`音轨读取失败：${String(error || '格式或地址不可用')}`, 'error');
      },
      onplayerror() {
        setNotice('浏览器暂未开放声音，请点击播放器后重试。', 'error');
        state.howl?.once('unlock', () => syncHowlToPlayback());
      },
      onplay(id) {
        state.soundId = id;
        if (state.pendingSeek != null) {
          try { state.howl?.seek(state.pendingSeek, id); } catch (_error) {}
          state.pendingSeek = null;
        }
        setNotice('正在接收总经理公共播放器。');
      },
      onend() {
        if (isGm() && state.playback?.status === 'playing') {
          sendControl('ended', { trackId: state.loadedTrackId }).catch(() => {});
        }
      }
    });
    return state.howl;
  }

  function syncHowlToPlayback() {
    const playback = state.playback;
    const track = currentTrack();
    if (!playback || !track) {
      unloadHowl();
      renderPlayer();
      return;
    }
    const howl = ensureHowl(track);
    if (!howl) {
      setNotice('Howler 音频组件未加载。', 'error');
      return;
    }
    applyLocalAudioSettings();
    const expected = targetPosition(playback);
    if (typeof howl.state === 'function' && howl.state() !== 'loaded') {
      if (howl.state() === 'unloaded') howl.load();
      renderPlayer();
      return;
    }
    if (playback.status === 'playing') {
      if (!howl.playing()) {
        state.pendingSeek = expected;
        try { howl.seek(expected); } catch (_error) {}
        state.soundId = howl.play();
      } else {
        const actual = Number(howl.seek(state.soundId) || 0);
        if (Math.abs(actual - expected) > 1.15) howl.seek(expected, state.soundId);
      }
    } else if (playback.status === 'paused') {
      if (howl.playing()) howl.pause(state.soundId);
      try { howl.seek(expected, state.soundId); } catch (_error) {}
    } else {
      howl.stop();
    }
    renderPlayer();
  }

  function applyPlayback(payload, options = {}) {
    const playback = payload?.state || payload;
    if (!playback) return;
    state.playback = playback;
    if (options.initial || payload?.forceAudioSettings) {
      state.localVolume = Math.max(0, Math.min(1, Number(playback.volume ?? 0.7)));
      state.localMuted = Boolean(playback.muted);
      state.audioInitialized = true;
    }
    syncHowlToPlayback();
    renderLibrary();
  }

  function playbackLabel() {
    if (!state.playback?.trackId) return '无公共音轨';
    if (state.playback.status === 'playing') return '公共声道播放中';
    if (state.playback.status === 'paused') return '公共声道已暂停';
    return '公共声道已停止';
  }

  function renderPlayer() {
    if (!elements.desktopMusicPlayer) return;
    const track = currentTrack();
    const playing = state.playback?.status === 'playing' && Boolean(track);
    elements.desktopMusicPlayer.classList.toggle('playing', playing);
    elements.desktopMusicPlayer.classList.toggle('gm', isGm());
    elements.musicTransport.hidden = !isGm();
    elements.musicLibraryPanel.hidden = !isGm();
    elements.musicSeekInput.disabled = !isGm() || !track;
    elements.musicNowKicker.textContent = isGm() ? '总经理公共声道' : '当前公共声道';
    elements.musicNowTitle.textContent = track?.title || '未选择音乐';
    elements.musicDockTitle.textContent = track?.title || '播放器待命';
    elements.musicNowSource.textContent = track
      ? `${track.sourceType === 'file' ? '机构服务器文件' : '授权 URL 音源'} · ${track.format.toUpperCase()}`
      : '等待总经理配置播放列表';
    elements.musicDockStatus.textContent = state.localMuted
      ? 'MUTED · 点击展开'
      : `${playing ? 'ON AIR' : 'STANDBY'} · 点击展开`;
    elements.musicPlaybackLabel.textContent = playbackLabel();
    elements.musicVolumeInput.value = String(Math.round(state.localVolume * 100));
    elements.musicVolumeLabel.textContent = `${Math.round(state.localVolume * 100)}%`;
    elements.musicMuteBtn.title = state.localMuted ? '取消静音' : '静音';
    elements.musicMuteBtn.setAttribute('aria-label', state.localMuted ? '取消静音' : '静音');
    elements.musicMuteBtn.innerHTML = `<i data-lucide="${state.localMuted ? 'volume-x' : 'volume-2'}"></i>`;
    const playIcon = state.playback?.status === 'playing' ? 'pause' : 'play';
    elements.musicPlayPauseBtn.innerHTML = `<i data-lucide="${playIcon}"></i>`;
    elements.musicPlayPauseBtn.title = playIcon === 'pause' ? '暂停' : '播放';
    elements.musicPlayPauseBtn.setAttribute('aria-label', elements.musicPlayPauseBtn.title);
    refreshIcons(elements.musicPlayerPanel);
    renderProgress();
  }

  function renderProgress() {
    if (!elements.musicSeekInput) return;
    const rawActual = state.howl?.playing()
      ? Number(state.howl.seek(state.soundId) || 0)
      : targetPosition();
    const duration = Math.max(0, Number(knownDuration() || state.howl?.duration() || 0));
    const actual = duration > 0 ? Math.min(duration, rawActual) : rawActual;
    const ratio = duration > 0 ? Math.min(1, actual / duration) : 0;
    if (!elements.musicSeekInput.matches(':active')) {
      elements.musicSeekInput.value = String(Math.round(ratio * 1000));
    }
    elements.musicElapsedLabel.textContent = formatTime(actual);
    elements.musicDurationLabel.textContent = duration > 0 ? formatTime(duration) : '--:--';
  }

  function setExpanded(expanded) {
    elements.desktopMusicPlayer.classList.toggle('expanded', expanded);
    elements.musicPlayerPanel.hidden = !expanded;
    elements.musicDockToggle.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    if (expanded && isGm()) renderLibrary();
    refreshIcons(elements.desktopMusicPlayer);
  }

  function renderLibrary() {
    if (!isGm()) return;
    const totalPages = Math.max(1, Math.ceil(state.tracks.length / PAGE_SIZE));
    state.page = Math.min(Math.max(1, state.page), totalPages);
    const start = (state.page - 1) * PAGE_SIZE;
    const items = state.tracks.slice(start, start + PAGE_SIZE);
    elements.musicLibraryCount.textContent = `${state.tracks.length} 条曲目`;
    elements.musicLibraryPageLabel.textContent = `${state.page} / ${totalPages}`;
    elements.musicLibraryRangeLabel.textContent = state.tracks.length
      ? `${start + 1} - ${start + items.length} / ${state.tracks.length}`
      : '0 - 0';
    elements.musicLibraryPrevBtn.disabled = state.page <= 1;
    elements.musicLibraryNextBtn.disabled = state.page >= totalPages;
    elements.musicTrackList.innerHTML = items.length ? items.map((track, index) => `
      <article class="music-track-row ${track.id === String(state.playback?.trackId) ? 'active' : ''}" data-music-track-id="${escapeHtml(track.id)}">
        <span class="music-track-index">${String(start + index + 1).padStart(2, '0')}</span>
        <span class="music-track-copy">
          <strong title="${escapeHtml(track.title)}">${escapeHtml(track.title)}</strong>
          <small>${track.sourceType === 'file' ? '服务器文件' : 'URL 音源'} · ${escapeHtml(track.format.toUpperCase())} · ${escapeHtml(formatFileSize(track.byteSize))}</small>
        </span>
        <span class="music-track-actions">
          <button type="button" class="music-icon-button" data-music-action="play" title="播放此曲" aria-label="播放 ${escapeHtml(track.title)}"><i data-lucide="play"></i></button>
          <button type="button" class="music-icon-button" data-music-action="edit" title="修改条目" aria-label="修改 ${escapeHtml(track.title)}"><i data-lucide="pencil"></i></button>
          <button type="button" class="music-icon-button" data-music-action="delete" title="实际删除" aria-label="删除 ${escapeHtml(track.title)}"><i data-lucide="trash-2"></i></button>
        </span>
      </article>
    `).join('') : '<div class="music-track-empty">播放列表为空<br>可添加 URL、批量上传文件，或扫描服务器目录。</div>';
    refreshIcons(elements.musicTrackList);
  }

  function applyLibrary(tracks) {
    state.tracks = Array.isArray(tracks) ? tracks : [];
    if (state.playback?.trackId) {
      state.playback.track = state.tracks.find(track => track.id === String(state.playback.trackId)) || state.playback.track;
    }
    renderLibrary();
    renderPlayer();
  }

  function bindSocket(socket) {
    if (!socket) return;
    const handlers = {
      connect: () => {
        elements.musicNetworkLabel.textContent = '播放器在线';
        requestSocketState(!state.audioInitialized);
      },
      disconnect: () => {
        elements.musicNetworkLabel.textContent = '播放器连接中断';
        setNotice('正在重新连接播放器...', 'error');
      },
      state: payload => applyPlayback(payload, { initial: false }),
      library: payload => applyLibrary(payload?.tracks || [])
    };
    state.socketHandlers = handlers;
    socket.on('connect', handlers.connect);
    socket.on('disconnect', handlers.disconnect);
    socket.on('music:state', handlers.state);
    socket.on('music:library:changed', handlers.library);
    if (socket.connected) handlers.connect();
  }

  function unbindSocket() {
    const socket = state.socket;
    const handlers = state.socketHandlers;
    if (socket && handlers) {
      socket.off('connect', handlers.connect);
      socket.off('disconnect', handlers.disconnect);
      socket.off('music:state', handlers.state);
      socket.off('music:library:changed', handlers.library);
    }
    state.socketHandlers = null;
  }

  function requestSocketState(initial = false) {
    if (!state.socket?.connected) return;
    state.socket.timeout(10000).emit('music:ready', (error, response) => {
      if (error || !response?.ok) {
        setNotice(response?.error || '播放器同步超时', 'error');
        return;
      }
      applyLibrary(response.tracks || []);
      state.limits = response.limits || state.limits;
      applyPlayback(response.state, { initial });
      elements.musicNetworkLabel.textContent = '播放器在线';
    });
  }

  function sendControl(command, payload = {}) {
    if (!isGm()) return Promise.reject(new Error('仅总经理可控制公共播放器'));
    return api('/api/music/control', {
      method: 'POST',
      body: JSON.stringify({ command, ...payload })
    }).then(response => {
      if (response.state) applyPlayback(response, { initial: false });
      return response;
    }).catch(error => {
      setNotice(error.message || '播放器控制指令失败', 'error');
      throw error;
    });
  }

  async function loadBootstrap() {
    const data = await api('/api/music/bootstrap');
    state.limits = data.limits || {};
    applyLibrary(data.tracks || []);
    applyPlayback(data.state, { initial: !state.audioInitialized });
    elements.musicNetworkLabel.textContent = '播放器在线';
  }

  function openOnlyForm(formId) {
    [elements.musicUrlForm, elements.musicEditForm].forEach(form => {
      if (form) form.hidden = form.id !== formId;
    });
    refreshIcons(elements.musicPlayerPanel);
  }

  function closeForm(formId) {
    const form = document.getElementById(formId);
    if (form) form.hidden = true;
  }

  function beginEdit(track) {
    elements.musicEditIdInput.value = track.id;
    elements.musicEditTitleInput.value = track.title;
    elements.musicEditOrderInput.value = String(track.sortOrder || 0);
    elements.musicEditUrlLabel.hidden = track.sourceType !== 'url';
    elements.musicEditUrlInput.value = track.sourceUrl || '';
    openOnlyForm('musicEditForm');
    elements.musicEditTitleInput.focus();
  }

  function askDelete(track) {
    state.pendingDeleteId = track.id;
    elements.musicConfirmMessage.textContent = track.sourceType === 'file'
      ? `确认删除“${track.title}”？服务器音乐目录中的对应文件会被实际删除，此操作无法撤销。`
      : `确认删除 URL 音乐“${track.title}”？此操作无法撤销。`;
    elements.musicConfirmLayer.hidden = false;
  }

  async function deletePendingTrack() {
    const trackId = state.pendingDeleteId;
    if (!trackId) return;
    elements.musicConfirmDeleteBtn.disabled = true;
    try {
      await api(`/api/music/tracks/${encodeURIComponent(trackId)}`, { method: 'DELETE' });
      state.pendingDeleteId = null;
      elements.musicConfirmLayer.hidden = true;
      setNotice('音乐条目及对应文件已删除。');
      await loadBootstrap();
    } catch (error) {
      setNotice(error.message, 'error');
    } finally {
      elements.musicConfirmDeleteBtn.disabled = false;
    }
  }

  async function uploadFiles(files) {
    const list = [...files];
    if (!list.length) return;
    const max = Number(state.limits.maxFileBytes || 0);
    const tooLarge = list.find(file => max && file.size > max);
    if (tooLarge) {
      setNotice(`${tooLarge.name} 超过单文件上传上限。`, 'error');
      return;
    }
    elements.musicUploadBtn.disabled = true;
    try {
      let uploaded = 0;
      for (let offset = 0; offset < list.length; offset += 64) {
        const batch = list.slice(offset, offset + 64);
        const form = new FormData();
        batch.forEach(file => form.append('files', file, file.name));
        setNotice(`正在上传 ${offset + 1}-${offset + batch.length} / ${list.length}...`);
        const result = await api('/api/music/tracks/upload', { method: 'POST', body: form });
        uploaded += Number(result.count || batch.length);
      }
      setNotice(`已将 ${uploaded} 个本地音乐文件加入播放列表。`);
      await loadBootstrap();
    } catch (error) {
      setNotice(error.message, 'error');
    } finally {
      elements.musicUploadBtn.disabled = false;
      elements.musicUploadInput.value = '';
    }
  }

  async function importJson(file) {
    if (!file) return;
    elements.musicImportBtn.disabled = true;
    try {
      const parsed = JSON.parse(await file.text());
      const tracks = Array.isArray(parsed) ? parsed : parsed?.tracks;
      if (!Array.isArray(tracks)) throw new Error('JSON 须为数组，或包含 tracks 数组');
      const result = await api('/api/music/tracks/import', {
        method: 'POST',
        body: JSON.stringify({ tracks })
      });
      setNotice(`已导入 ${result.count || tracks.length} 条 URL 音乐。`);
      await loadBootstrap();
    } catch (error) {
      setNotice(`JSON 导入失败：${error.message}`, 'error');
    } finally {
      elements.musicImportBtn.disabled = false;
      elements.musicImportInput.value = '';
    }
  }

  function bindEvents() {
    elements.musicDockToggle.addEventListener('click', () => setExpanded(true));
    elements.musicCollapseBtn.addEventListener('click', () => setExpanded(false));
    elements.musicPreviousBtn.addEventListener('click', () => sendControl('previous').catch(() => {}));
    elements.musicNextBtn.addEventListener('click', () => sendControl('next').catch(() => {}));
    elements.musicStopBtn.addEventListener('click', () => sendControl('stop').catch(() => {}));
    elements.musicPlayPauseBtn.addEventListener('click', () => {
      sendControl(state.playback?.status === 'playing' ? 'pause' : 'play').catch(() => {});
    });
    elements.musicSeekInput.addEventListener('change', () => {
      if (!isGm() || !state.duration) return;
      sendControl('seek', { position: state.duration * Number(elements.musicSeekInput.value) / 1000 }).catch(() => {});
    });
    elements.musicVolumeInput.addEventListener('input', () => {
      state.localVolume = Number(elements.musicVolumeInput.value) / 100;
      applyLocalAudioSettings();
      renderPlayer();
      if (isGm()) {
        clearTimeout(state.volumeTimer);
        state.volumeTimer = window.setTimeout(() => {
          sendControl('volume', { volume: state.localVolume }).catch(() => {});
        }, 180);
      }
    });
    elements.musicMuteBtn.addEventListener('click', () => {
      state.localMuted = !state.localMuted;
      applyLocalAudioSettings();
      renderPlayer();
      if (isGm()) sendControl('mute', { muted: state.localMuted }).catch(() => {});
    });

    elements.musicLibraryPrevBtn.addEventListener('click', () => {
      state.page -= 1;
      renderLibrary();
    });
    elements.musicLibraryNextBtn.addEventListener('click', () => {
      state.page += 1;
      renderLibrary();
    });
    elements.musicTrackList.addEventListener('click', event => {
      const row = event.target.closest('[data-music-track-id]');
      const action = event.target.closest('[data-music-action]')?.dataset.musicAction;
      if (!row || !action) return;
      const track = state.tracks.find(item => item.id === row.dataset.musicTrackId);
      if (!track) return;
      if (action === 'play') sendControl('play', { trackId: track.id }).catch(() => {});
      if (action === 'edit') beginEdit(track);
      if (action === 'delete') askDelete(track);
    });

    elements.musicAddUrlBtn.addEventListener('click', () => {
      openOnlyForm('musicUrlForm');
      elements.musicUrlTitleInput.focus();
    });
    elements.musicUploadBtn.addEventListener('click', () => elements.musicUploadInput.click());
    elements.musicImportBtn.addEventListener('click', () => elements.musicImportInput.click());
    elements.musicScanBtn.addEventListener('click', async () => {
      elements.musicScanBtn.disabled = true;
      try {
        const result = await api('/api/music/scan', { method: 'POST' });
        setNotice(`服务器目录扫描完成：识别 ${result.scannedFiles || 0} 个音乐文件。`);
        applyLibrary(result.tracks || []);
      } catch (error) {
        setNotice(error.message, 'error');
      } finally {
        elements.musicScanBtn.disabled = false;
      }
    });
    elements.musicUploadInput.addEventListener('change', () => uploadFiles(elements.musicUploadInput.files));
    elements.musicImportInput.addEventListener('change', () => importJson(elements.musicImportInput.files[0]));

    elements.musicUrlForm.addEventListener('submit', async event => {
      event.preventDefault();
      const submit = event.submitter;
      if (submit) submit.disabled = true;
      try {
        await api('/api/music/tracks/url', {
          method: 'POST',
          body: JSON.stringify({ title: elements.musicUrlTitleInput.value, url: elements.musicUrlInput.value })
        });
        elements.musicUrlForm.reset();
        closeForm('musicUrlForm');
        setNotice('URL 音乐已加入播放列表。');
        await loadBootstrap();
      } catch (error) {
        setNotice(error.message, 'error');
      } finally {
        if (submit) submit.disabled = false;
      }
    });

    elements.musicEditForm.addEventListener('submit', async event => {
      event.preventDefault();
      const id = elements.musicEditIdInput.value;
      const track = state.tracks.find(item => item.id === id);
      if (!track) return;
      const payload = {
        title: elements.musicEditTitleInput.value,
        sortOrder: Number(elements.musicEditOrderInput.value || 0)
      };
      if (track.sourceType === 'url') payload.url = elements.musicEditUrlInput.value;
      const submit = event.submitter;
      if (submit) submit.disabled = true;
      try {
        await api(`/api/music/tracks/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
        closeForm('musicEditForm');
        setNotice('音乐条目已更新。');
        await loadBootstrap();
      } catch (error) {
        setNotice(error.message, 'error');
      } finally {
        if (submit) submit.disabled = false;
      }
    });

    document.querySelectorAll('[data-music-form-close]').forEach(button => {
      button.addEventListener('click', () => closeForm(button.dataset.musicFormClose));
    });
    elements.musicConfirmCancelBtn.addEventListener('click', () => {
      state.pendingDeleteId = null;
      elements.musicConfirmLayer.hidden = true;
    });
    elements.musicConfirmDeleteBtn.addEventListener('click', deletePendingTrack);
    document.addEventListener('pointerdown', () => {
      if (state.playback?.status === 'playing' && state.howl && !state.howl.playing()) syncHowlToPlayback();
    }, { passive: true });
  }

  function initialize() {
    if (state.initialized) return;
    cacheElements();
    if (!elements.desktopMusicPlayer) return;
    bindEvents();
    refreshIcons(elements.desktopMusicPlayer);
    state.progressTimer = window.setInterval(renderProgress, 300);
    state.syncTimer = window.setInterval(() => {
      if (state.socket?.connected) requestSocketState(false);
    }, 15_000);
    state.initialized = true;
  }

  async function attach(options = {}) {
    initialize();
    if (!elements.desktopMusicPlayer) return;
    const socketChanged = state.socket !== options.socket;
    if (socketChanged) unbindSocket();
    state.user = options.user || null;
    state.token = options.token || '';
    state.socket = options.socket || null;
    state.localVolume = 0.7;
    state.localMuted = false;
    state.audioInitialized = false;
    state.durationReportKey = '';
    state.pendingSeek = null;
    elements.desktopMusicPlayer.hidden = false;
    elements.desktopMusicPlayer.classList.toggle('gm', isGm());
    elements.musicTransport.hidden = !isGm();
    elements.musicLibraryPanel.hidden = !isGm();
    if (socketChanged) bindSocket(state.socket);
    renderPlayer();
    try {
      await loadBootstrap();
      setNotice(isGm() ? '总经理公共播放器控制已就绪。' : '公共播放器已同步，本地音量会在刷新后重置。');
    } catch (error) {
      setNotice(error.message, 'error');
    }
  }

  function detach() {
    if (!state.initialized) return;
    unbindSocket();
    clearTimeout(state.volumeTimer);
    unloadHowl();
    state.user = null;
    state.token = '';
    state.socket = null;
    state.tracks = [];
    state.playback = null;
    state.audioInitialized = false;
    state.page = 1;
    state.pendingDeleteId = null;
    elements.musicConfirmLayer.hidden = true;
    setExpanded(false);
    elements.desktopMusicPlayer.hidden = true;
  }

  window.AgencyMusicPlayer = { attach, detach, refresh: loadBootstrap };
})();
