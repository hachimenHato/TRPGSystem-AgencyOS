(() => {
  'use strict';

  const BUILTIN_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '👏', '✅', '❌', '⚠️', '🔥', '👀', '🤝', '🫡', '🔺', '📌', '💡'];
  const ACTION_LABELS = {
    'message.sent': '发送消息',
    'message.recalled': '撤回消息',
    'channel.created': '创建线路',
    'channel.updated': '修改线路',
    'channel.archived': '归档线路',
    'emoji.created': '新增表情',
    'emoji.updated': '修改表情',
    'emoji.deleted': '删除表情',
    'user.nudged': '闪屏震动'
  };

  const state = {
    user: null,
    permissions: {},
    channels: [],
    users: [],
    emojis: [],
    onlineUserIds: new Set(),
    currentChannelId: null,
    messages: [],
    searchMessages: [],
    hasMoreMessages: false,
    socket: null,
    connected: false,
    ready: false,
    joinedChannelId: null,
    joinPromise: null,
    hostVisible: true,
    loadingMessages: false,
    typingUsers: new Map(),
    typingTimer: 0,
    replyTo: null,
    attachmentFile: null,
    attachmentPreviewUrl: '',
    mode: 'chat',
    editorMode: 'write',
    reactionMessageId: null,
    channelEditId: null,
    confirmResolve: null,
    logs: { page: 1, totalPages: 1 },
    soundEnabled: localStorage.getItem('triangleChat_sound') !== 'off'
  };

  const elements = {};
  const byId = id => document.getElementById(id);
  const currentChannel = () => state.channels.find(channel => channel.id === state.currentChannelId) || null;

  function iconMarkup(name) {
    return `<i data-lucide="${name}" aria-hidden="true"></i>`;
  }

  function refreshIcons(root = document) {
    if (!window.lucide?.createIcons) return;
    window.lucide.createIcons({ root, attrs: { 'aria-hidden': 'true', focusable: 'false' } });
  }

  function cacheElements() {
    [
      'chatApp', 'connectionLamp', 'connectionLabel', 'soundToggleBtn', 'rosterToggleBtn',
      'channelPane', 'newChannelBtn', 'channelFilterInput', 'channelList', 'identityAvatar',
      'identityName', 'identityMeta', 'channelName', 'channelTopic', 'channelSettingsBtn',
      'logsToggleBtn', 'searchToggleBtn', 'searchPanel', 'messageSearchInput', 'messageSearchBtn',
      'searchCloseBtn', 'searchResults', 'chatMode', 'messageWell', 'loadOlderBtn', 'messageList',
      'newMessageJump', 'typingLine', 'replyStrip', 'replyTargetName', 'replyTargetPreview',
      'replyCancelBtn', 'composer', 'messageInput', 'markdownPreview', 'mentionMenu', 'emojiPicker',
      'emojiPickerBtn', 'imagePickerBtn', 'emojiManagerBtn', 'writeTabBtn', 'previewTabBtn',
      'attachmentDraft', 'attachmentDraftImage', 'attachmentDraftName', 'attachmentDraftMeta',
      'attachmentRemoveBtn', 'composerHint', 'characterCount', 'sendMessageBtn', 'imageFileInput',
      'logsMode', 'logActionFilter', 'logSearchInput', 'logSearchBtn', 'logList', 'logPrevBtn',
      'logNextBtn', 'logPageLabel', 'rosterPane', 'onlineCount', 'rosterList', 'statusText',
      'statusChannel', 'statusClock', 'emojiManagerModal', 'emojiUploadForm', 'emojiShortcodeInput',
      'emojiFileInput', 'emojiManagerGrid', 'channelModal', 'channelDialogTitle', 'channelForm',
      'channelNameInput', 'channelTopicInput', 'archiveChannelBtn', 'confirmModal', 'confirmTitle',
      'confirmMessage', 'confirmCancelBtn', 'confirmAcceptBtn', 'imageViewerModal',
      'imageViewerTitle', 'imageViewerImage', 'reactionMenu', 'toastStack', 'alertFlash'
    ].forEach(id => { elements[id] = byId(id); });
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function formatTime(value, includeDate = false) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat('zh-CN', includeDate
      ? { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }
      : { hour: '2-digit', minute: '2-digit', hour12: false }
    ).format(date);
  }

  function formatDateLabel(value) {
    const date = new Date(value);
    const today = new Date();
    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);
    const dayKey = item => `${item.getFullYear()}-${item.getMonth()}-${item.getDate()}`;
    if (dayKey(date) === dayKey(today)) return '今天';
    if (dayKey(date) === dayKey(yesterday)) return '昨天';
    return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
  }

  function initials(user) {
    const name = String(user?.displayName || user?.username || '?').trim();
    return [...name].slice(0, 2).join('').toUpperCase();
  }

  function roleLabel(role) {
    return role === 'gm' ? '总经理' : '特工';
  }

  function fileSize(bytes) {
    const value = Number(bytes || 0);
    if (value < 1024) return `${value} B`;
    if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
    return `${(value / 1024 / 1024).toFixed(1)} MB`;
  }

  function isNearBottom() {
    const well = elements.messageWell;
    return !well || well.scrollHeight - well.scrollTop - well.clientHeight < 90;
  }

  function setStatus(message) {
    elements.statusText.textContent = message;
  }

  function showToast(message, type = 'info', duration = 3200) {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    elements.toastStack.appendChild(toast);
    window.setTimeout(() => toast.remove(), duration);
  }

  async function api(path, options = {}) {
    const response = await fetch(path, {
      credentials: 'same-origin',
      ...options,
      headers: {
        ...(options.body && !(options.body instanceof Blob) && !(options.body instanceof ArrayBuffer)
          && !BufferSourceCheck(options.body) && typeof options.body === 'string'
          ? { 'Content-Type': 'application/json' }
          : {}),
        ...(options.headers || {})
      }
    });
    const contentType = response.headers.get('content-type') || '';
    const payload = contentType.includes('application/json') ? await response.json() : null;
    if (response.status === 401) {
      window.parent.location.href = '/';
      throw new Error('登录已失效');
    }
    if (!response.ok) throw new Error(payload?.error || `通讯请求失败 (${response.status})`);
    return payload;
  }

  function BufferSourceCheck(value) {
    return value instanceof Uint8Array || value instanceof ArrayBuffer;
  }

  function postToDesktop(message) {
    if (window.parent === window) return;
    window.parent.postMessage(message, window.location.origin);
  }

  function totalUnread() {
    return state.channels.reduce((total, channel) => total + Number(channel.unreadCount || 0), 0);
  }

  function publishUnread() {
    postToDesktop({ type: 'agencyos:chat-unread', count: totalUnread() });
  }

  async function loadBootstrap({ preserveChannel = true } = {}) {
    const previousChannelId = preserveChannel ? state.currentChannelId : null;
    const data = await api('/api/chat/bootstrap');
    state.user = data.user;
    state.permissions = data.permissions || {};
    state.channels = data.channels || [];
    state.users = data.users || [];
    state.emojis = data.emojis || [];
    state.onlineUserIds = new Set((data.onlineUserIds || []).map(Number));
    state.currentChannelId = state.channels.some(channel => channel.id === previousChannelId)
      ? previousChannelId
      : (localStorage.getItem('triangleChat_channel') || state.channels[0]?.id || null);
    if (!state.channels.some(channel => channel.id === state.currentChannelId)) {
      state.currentChannelId = state.channels[0]?.id || null;
    }
    renderIdentity();
    renderChannels();
    renderRoster();
    renderEmojiManager();
    updatePermissions();
    publishUnread();
    return data;
  }

  function updatePermissions() {
    elements.newChannelBtn.hidden = !state.permissions.manageChannels;
    elements.channelSettingsBtn.hidden = !state.permissions.manageChannels || currentChannel()?.kind === 'direct' || !state.currentChannelId;
  }

  function renderIdentity() {
    const user = state.user;
    if (!user) return;
    elements.identityAvatar.textContent = initials(user);
    elements.identityAvatar.classList.toggle('gm', user.role === 'gm');
    elements.identityName.textContent = user.displayName;
    elements.identityMeta.textContent = `@${user.username} · ${roleLabel(user.role)}`;
  }

  function renderChannels() {
    const filter = elements.channelFilterInput.value.trim().toLocaleLowerCase();
    const channels = state.channels.filter(channel => !filter
      || channel.name.toLocaleLowerCase().includes(filter)
      || channel.topic.toLocaleLowerCase().includes(filter));
    const renderChannel = channel => {
      const unread = Math.min(Number(channel.unreadCount || 0), 99);
      return `
        <button type="button" class="channel-item ${channel.kind === 'direct' ? 'direct' : ''} ${channel.id === state.currentChannelId ? 'active' : ''}" data-channel-id="${escapeHtml(channel.id)}">
          <span class="channel-symbol" aria-hidden="true">${channel.kind === 'direct' ? '@' : '#'}</span>
          <span class="channel-title">${escapeHtml(channel.name)}</span>
          <span class="channel-time">${escapeHtml(formatTime(channel.lastMessageAt))}</span>
          <span class="channel-snippet">${escapeHtml(channel.lastAuthor ? `${channel.lastAuthor}：${channel.lastPreview}` : channel.topic)}</span>
          ${unread ? `<span class="unread-badge">${unread === 99 && Number(channel.unreadCount) > 99 ? '99+' : unread}</span>` : '<span></span>'}
        </button>
      `;
    };
    const publicChannels = channels.filter(channel => channel.kind !== 'direct');
    const directChannels = channels.filter(channel => channel.kind === 'direct');
    const groups = [];
    if (publicChannels.length) groups.push(`<div class="channel-group-label">机构线路 · ${publicChannels.length}</div>${publicChannels.map(renderChannel).join('')}`);
    if (directChannels.length) groups.push(`<div class="channel-group-label private">私密通讯 · ${directChannels.length}</div>${directChannels.map(renderChannel).join('')}`);
    elements.channelList.innerHTML = groups.join('') || '<div class="message-empty">没有匹配的通信线路</div>';
  }

  function renderRoster() {
    const online = state.users.filter(user => state.onlineUserIds.has(user.id));
    const offline = state.users.filter(user => !state.onlineUserIds.has(user.id));
    elements.onlineCount.textContent = String(online.length);
    const renderGroup = (title, users, isOnline) => `
      <div class="roster-section-label">${escapeHtml(title)} · ${users.length}</div>
      ${users.map(user => `
        <div class="roster-user ${isOnline ? '' : 'offline'}" data-user-id="${user.id}" data-username="${escapeHtml(user.username)}" title="双击提及 ${escapeHtml(user.displayName)}">
          <span class="roster-avatar ${user.role === 'gm' ? 'gm' : ''}">${escapeHtml(initials(user))}</span>
          <span class="roster-copy"><strong>${escapeHtml(user.displayName)}</strong><small>@${escapeHtml(user.username)} · ${roleLabel(user.role)}</small></span>
          <span class="roster-actions">
            <button type="button" class="direct-button" data-direct-user="${user.id}" title="发起私聊" aria-label="与 ${escapeHtml(user.displayName)} 私聊" ${user.id === state.user?.id ? 'disabled' : ''}>${iconMarkup('message-square')}</button>
            <button type="button" class="nudge-button" data-nudge-user="${user.id}" title="发送闪屏震动" aria-label="向 ${escapeHtml(user.displayName)} 发送闪屏震动" ${!isOnline || user.id === state.user?.id ? 'disabled' : ''}>${iconMarkup('bell-ring')}</button>
          </span>
        </div>
      `).join('')}
    `;
    elements.rosterList.innerHTML = renderGroup('在线', online, true) + renderGroup('离线', offline, false);
    refreshIcons(elements.rosterList);
  }

  function updateChannelHeader() {
    const channel = currentChannel();
    elements.channelName.textContent = channel ? `${channel.kind === 'direct' ? '@' : '#'} ${channel.name}` : '尚未选择通信线路';
    elements.channelTopic.textContent = channel?.topic || '机构通讯配置不可用';
    elements.statusChannel.textContent = `线路：${channel?.name || '未连接'}`;
    elements.channelSettingsBtn.hidden = !state.permissions.manageChannels || !channel || channel.kind === 'direct';
  }

  async function startDirectChat(userId) {
    const target = state.users.find(user => user.id === Number(userId));
    if (!target || target.id === state.user?.id) return;
    try {
      const result = await api(`/api/chat/direct/${encodeURIComponent(target.id)}`, { method: 'POST' });
      await loadBootstrap({ preserveChannel: true });
      await openChannel(result.channel.id);
      showToast(`已建立与 ${target.displayName} 的私密线路`);
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  async function connectSocket() {
    if (state.socket) state.socket.disconnect();
    state.socket = window.io({ transports: ['websocket', 'polling'] });
    const socket = state.socket;

    socket.on('connect', async () => {
      state.connected = true;
      state.ready = false;
      setConnectionState('', '正在确认通讯身份与线路');
      updateComposerState();
      try {
        const response = await emitAck('chat:ready');
        if (!response.ok) throw new Error(response.error);
        state.onlineUserIds = new Set((response.onlineUserIds || []).map(Number));
        renderRoster();
        if (state.currentChannelId) {
          await joinCurrentChannel();
          if (isNearBottom()) await markCurrentChannelRead();
        }
        state.ready = true;
        setConnectionState('online', '机构通讯网在线');
        updateComposerState();
      } catch (error) {
        showToast(error.message, 'error');
      }
    });

    socket.on('disconnect', () => {
      state.connected = false;
      state.ready = false;
      state.joinedChannelId = null;
      state.joinPromise = null;
      setConnectionState('offline', '连接中断，正在重试');
      updateComposerState();
      state.typingUsers.clear();
      renderTyping();
    });
    socket.on('connect_error', () => setConnectionState('offline', '通讯网连接失败'));
    socket.on('chat:presence', payload => {
      state.onlineUserIds = new Set((payload?.userIds || []).map(Number));
      renderRoster();
    });
    socket.on('chat:message:created', handleIncomingMessage);
    socket.on('chat:message:recalled', message => updateMessage(message));
    socket.on('chat:reaction:changed', handleReactionChanged);
    socket.on('chat:typing', handleTypingEvent);
    socket.on('chat:nudge', handleNudge);
    socket.on('chat:channels:changed', async () => {
      await loadBootstrap();
      updateChannelHeader();
      if (!state.currentChannelId && state.channels[0]) await openChannel(state.channels[0].id);
    });
    socket.on('chat:emojis:changed', async () => {
      const current = state.currentChannelId;
      await loadBootstrap();
      state.currentChannelId = current;
      renderMessages({ preserveScroll: true });
    });
  }

  function setConnectionState(kind, label) {
    elements.connectionLamp.classList.remove('online', 'offline');
    if (kind) elements.connectionLamp.classList.add(kind);
    elements.connectionLabel.textContent = label;
    setStatus(label);
  }

  function emitAck(event, payload, timeout = 10000) {
    return new Promise((resolve, reject) => {
      if (!state.socket?.connected) {
        reject(new Error('机构通讯网尚未连接'));
        return;
      }
      const args = payload === undefined ? [] : [payload];
      state.socket.timeout(timeout).emit(event, ...args, (error, response) => {
        if (error) reject(new Error('通讯请求超时'));
        else resolve(response || { ok: false, error: '通讯服务未响应' });
      });
    });
  }

  async function joinCurrentChannel() {
    if (!state.currentChannelId || !state.socket?.connected) return;
    const targetChannelId = state.currentChannelId;
    if (state.joinedChannelId === targetChannelId) return;
    if (state.joinPromise?.channelId === targetChannelId) return state.joinPromise.promise;
    const promise = (async () => {
      const response = await emitAck('chat:join', { channelId: targetChannelId });
      if (!response.ok) throw new Error(response.error);
      if (state.currentChannelId === targetChannelId) state.joinedChannelId = targetChannelId;
    })().finally(() => {
      if (state.joinPromise?.channelId === targetChannelId) state.joinPromise = null;
    });
    state.joinPromise = { channelId: targetChannelId, promise };
    return promise;
  }

  async function openChannel(channelId) {
    if (!state.channels.some(channel => channel.id === String(channelId))) return;
    sendTyping(false);
    saveDraft();
    state.currentChannelId = String(channelId);
    state.joinedChannelId = null;
    localStorage.setItem('triangleChat_channel', state.currentChannelId);
    state.replyTo = null;
    renderReplyStrip();
    state.messages = [];
    state.hasMoreMessages = false;
    renderChannels();
    updateChannelHeader();
    loadDraft();
    const joinTask = state.socket?.connected ? joinCurrentChannel() : Promise.resolve();
    await Promise.all([loadMessages(), joinTask]);
    await markCurrentChannelRead();
    if (window.innerWidth <= 680) elements.channelPane.classList.add('mobile-hidden');
  }

  async function loadMessages({ older = false } = {}) {
    if (!state.currentChannelId || state.loadingMessages) return;
    state.loadingMessages = true;
    const oldHeight = elements.messageWell.scrollHeight;
    const before = older ? state.messages[0]?.id : null;
    if (!older) elements.messageList.innerHTML = '<div class="loading-panel">正在读取加密通讯记录...</div>';
    try {
      const params = new URLSearchParams({ limit: '45' });
      if (before) params.set('before', before);
      const data = await api(`/api/chat/channels/${state.currentChannelId}/messages?${params}`);
      state.hasMoreMessages = Boolean(data.hasMore);
      state.messages = older ? [...data.messages, ...state.messages] : data.messages;
      renderMessages({ preserveScroll: older });
      if (older) elements.messageWell.scrollTop = elements.messageWell.scrollHeight - oldHeight;
      else scrollToBottom(false);
      elements.loadOlderBtn.hidden = !state.hasMoreMessages;
    } catch (error) {
      elements.messageList.innerHTML = `<div class="message-empty">${escapeHtml(error.message)}</div>`;
      showToast(error.message, 'error');
    } finally {
      state.loadingMessages = false;
    }
  }

  function normalizeMessage(message) {
    const normalized = { ...message };
    normalized.mentions = Array.isArray(normalized.mentions) ? normalized.mentions : [];
    normalized.reactions = Array.isArray(normalized.reactions) ? normalized.reactions : [];
    normalized.mentionsMe = normalized.mentions.some(item => Number(item.id) === Number(state.user?.id))
      || (Boolean(normalized.mentionsEveryone) && Number(normalized.author?.id) !== Number(state.user?.id));
    const ageMs = Date.now() - new Date(normalized.createdAt).getTime();
    normalized.canRecall = !normalized.isRecalled && (state.user?.role === 'gm'
      || (Number(normalized.author?.id) === Number(state.user?.id) && ageMs <= 5 * 60 * 1000));
    return normalized;
  }

  function upsertMessage(message) {
    const normalized = normalizeMessage(message);
    const index = state.messages.findIndex(item => item.id === normalized.id);
    if (index >= 0) state.messages[index] = normalized;
    else state.messages.push(normalized);
    state.messages.sort((a, b) => {
      const left = BigInt(a.id);
      const right = BigInt(b.id);
      return left < right ? -1 : left > right ? 1 : 0;
    });
    return normalized;
  }

  function updateMessage(message) {
    if (String(message.channelId) !== state.currentChannelId) return;
    const wasBottom = isNearBottom();
    upsertMessage(message);
    renderMessages({ preserveScroll: true });
    if (wasBottom) scrollToBottom(false);
  }

  async function handleIncomingMessage(rawMessage) {
    const message = normalizeMessage(rawMessage);
    let channel = state.channels.find(item => item.id === String(message.channelId));
    if (!channel) {
      await loadBootstrap({ preserveChannel: true }).catch(() => {});
      channel = state.channels.find(item => item.id === String(message.channelId));
    }
    const mine = Number(message.author?.id) === Number(state.user?.id);
    const activeChannel = String(message.channelId) === state.currentChannelId;
    const wasBottom = isNearBottom();

    if (channel) {
      channel.lastMessageId = message.id;
      channel.lastMessageAt = message.createdAt;
      channel.lastAuthor = message.author?.displayName || '';
      channel.lastPreview = message.preview || (message.attachment ? '[图片]' : '');
    }

    if (activeChannel) {
      upsertMessage(message);
      renderMessages({ preserveScroll: true });
      if (wasBottom || mine) {
        scrollToBottom(false);
        if (state.hostVisible) await markCurrentChannelRead();
      } else {
        elements.newMessageJump.hidden = false;
        if (!mine && channel) channel.unreadCount = Number(channel.unreadCount || 0) + 1;
      }
    } else if (!mine && channel) {
      channel.unreadCount = Number(channel.unreadCount || 0) + 1;
    }

    renderChannels();
    publishUnread();
    document.title = totalUnread() ? `(${totalUnread()}) 三角特讯` : '三角特讯';

    if (!mine && message.mentionsMe) {
      triggerAttention(`${message.author.displayName} 提及了你`, 'mention');
    } else if (!mine && (channel?.kind === 'direct' || message.channelKind === 'direct')) {
      triggerAttention(`${message.author.displayName} 发来私密通讯`, 'direct');
    } else if (!mine) {
      playTone('message');
    }
  }

  function handleReactionChanged(payload) {
    if (String(payload?.channelId) !== state.currentChannelId) return;
    const message = state.messages.find(item => item.id === String(payload.messageId));
    if (!message) return;
    message.reactions = payload.reactions || [];
    renderMessages({ preserveScroll: true });
  }

  function handleTypingEvent(payload) {
    if (String(payload?.channelId) !== state.currentChannelId || Number(payload?.user?.id) === Number(state.user?.id)) return;
    const key = String(payload.user.id);
    const existing = state.typingUsers.get(key);
    if (existing?.timer) clearTimeout(existing.timer);
    if (!payload.isTyping) {
      state.typingUsers.delete(key);
    } else {
      const timer = window.setTimeout(() => {
        state.typingUsers.delete(key);
        renderTyping();
      }, 2600);
      state.typingUsers.set(key, { user: payload.user, timer });
    }
    renderTyping();
  }

  function renderTyping() {
    const names = [...state.typingUsers.values()].map(item => item.user.displayName);
    if (!names.length) elements.typingLine.textContent = '';
    else if (names.length === 1) elements.typingLine.textContent = `${names[0]} 正在输入...`;
    else elements.typingLine.textContent = `${names.slice(0, 2).join('、')} 等 ${names.length} 人正在输入...`;
  }

  async function markCurrentChannelRead() {
    const channel = currentChannel();
    if (!channel || !state.socket?.connected || !state.hostVisible) return;
    const latestId = state.messages.at(-1)?.id || channel.lastMessageId;
    if (!latestId || latestId === '0') return;
    try {
      const response = await emitAck('chat:read', {
        channelId: channel.id,
        messageId: latestId
      });
      if (!response.ok) return;
      channel.unreadCount = 0;
      channel.lastReadMessageId = response.lastReadMessageId;
      renderChannels();
      publishUnread();
      document.title = totalUnread() ? `(${totalUnread()}) 三角特讯` : '三角特讯';
    } catch (_error) {
      // The next successful visibility or scroll event will retry read state.
    }
  }

  function renderMessages({ preserveScroll = false } = {}) {
    const well = elements.messageWell;
    const previousBottomDistance = well.scrollHeight - well.scrollTop;
    if (!state.messages.length) {
      elements.messageList.innerHTML = '<div class="message-empty">此线路暂无通讯记录<br>可以发送第一条机构消息。</div>';
      return;
    }
    let previousDate = '';
    elements.messageList.innerHTML = state.messages.map(rawMessage => {
      const message = normalizeMessage(rawMessage);
      const dateLabel = formatDateLabel(message.createdAt);
      const separator = dateLabel !== previousDate ? `<div class="date-separator"><span>${escapeHtml(dateLabel)}</span></div>` : '';
      previousDate = dateLabel;
      const mine = Number(message.author?.id) === Number(state.user?.id);
      const reply = message.reply ? `
        <div class="reply-reference" data-search-message="${escapeHtml(message.reply.id)}">
          ${escapeHtml(message.reply.authorDisplayName)}：${escapeHtml(message.reply.preview)}
        </div>` : '';
      const body = message.isRecalled
        ? `<div class="recalled-message">${escapeHtml(message.author.displayName)} 撤回了一条消息</div>`
        : `<div class="message-markdown">${message.bodyHtml || ''}</div>`;
      const attachment = message.attachment ? `
        <img class="message-image" src="${escapeHtml(message.attachment.url)}" alt="${escapeHtml(message.attachment.name)}"
             data-view-image="${escapeHtml(message.attachment.url)}" data-image-title="${escapeHtml(message.attachment.name)}"
             width="${message.attachment.width || ''}" height="${message.attachment.height || ''}" loading="lazy">` : '';
      const actions = message.isRecalled ? '' : `
        <div class="message-actions">
          <button type="button" class="message-action" data-message-action="reply" title="回复" aria-label="回复">${iconMarkup('reply')}</button>
          <button type="button" class="message-action" data-message-action="react" title="添加反应" aria-label="添加反应">${iconMarkup('smile-plus')}</button>
          ${!mine ? '<button type="button" class="message-action" data-message-action="mention" title="提及发送者" aria-label="提及发送者">@</button>' : ''}
          ${message.canRecall ? `<button type="button" class="message-action" data-message-action="recall" title="撤回消息" aria-label="撤回消息">${iconMarkup('undo-2')}</button>` : ''}
        </div>`;
      return `${separator}
        <article class="message-row ${mine ? 'mine' : ''} ${message.mentionsMe ? 'mentioned' : ''}" data-message-id="${escapeHtml(message.id)}">
          <span class="message-avatar ${message.author.role === 'gm' ? 'gm' : ''}">${escapeHtml(initials(message.author))}</span>
          <div class="message-main">
            <div class="message-meta">
              <span class="message-author ${message.author.role === 'gm' ? 'gm' : ''}">${escapeHtml(message.author.displayName)}</span>
              <span class="message-role">${roleLabel(message.author.role)}</span>
              <time class="message-time" datetime="${escapeHtml(message.createdAt)}">${escapeHtml(formatTime(message.createdAt))}</time>
            </div>
            ${reply}${body}${attachment}${renderReactions(message)}
          </div>
          ${actions}
        </article>`;
    }).join('');
    elements.messageList.querySelectorAll('.message-markdown').forEach(decorateRichContent);
    refreshIcons(elements.messageList);
    if (preserveScroll) well.scrollTop = Math.max(0, well.scrollHeight - previousBottomDistance);
  }

  function renderReactions(message) {
    if (!message.reactions?.length) return '';
    return `<div class="reaction-list">${message.reactions.map(reaction => {
      const customId = reaction.key.startsWith('custom:') ? reaction.key.slice(7) : null;
      const visual = customId
        ? `<img src="/api/chat/emojis/${escapeHtml(customId)}/image" alt="自定义表情">`
        : escapeHtml(reaction.key);
      const users = (reaction.users || []).map(user => user.displayName).join('、');
      return `<button type="button" class="reaction-chip ${reaction.reactedByMe ? 'mine' : ''}"
        data-reaction-key="${escapeHtml(reaction.key)}" title="${escapeHtml(users)}">${visual}<span>${Number(reaction.count || 0)}</span></button>`;
    }).join('')}</div>`;
  }

  function decorateRichContent(root) {
    const emojiMap = new Map(state.emojis.map(emoji => [emoji.shortcode.toLocaleLowerCase(), emoji]));
    const knownUsers = new Set(state.users.map(user => user.username.toLocaleLowerCase()));
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) {
      const parentTag = walker.currentNode.parentElement?.tagName;
      if (!['CODE', 'PRE', 'A'].includes(parentTag)) nodes.push(walker.currentNode);
    }
    const tokenPattern = /:([\p{L}\p{N}_-]{1,32}):|@([\p{L}\p{N}_.-]{1,64})/gu;
    nodes.forEach(node => {
      const source = node.nodeValue || '';
      let match;
      let cursor = 0;
      let changed = false;
      const fragment = document.createDocumentFragment();
      while ((match = tokenPattern.exec(source))) {
        const shortcode = match[1]?.toLocaleLowerCase();
        const username = match[2]?.toLocaleLowerCase();
        const emoji = shortcode ? emojiMap.get(shortcode) : null;
        const isMention = username && (knownUsers.has(username) || /^(所有人|全体|all)$/iu.test(username));
        if (!emoji && !isMention) continue;
        changed = true;
        fragment.append(source.slice(cursor, match.index));
        if (emoji) {
          const image = document.createElement('img');
          image.className = 'custom-emoji-inline';
          image.src = emoji.imageUrl;
          image.alt = `:${emoji.shortcode}:`;
          image.title = `:${emoji.shortcode}:`;
          fragment.append(image);
        } else {
          const span = document.createElement('span');
          span.className = 'mention-token';
          span.textContent = match[0];
          fragment.append(span);
        }
        cursor = match.index + match[0].length;
      }
      if (changed) {
        fragment.append(source.slice(cursor));
        node.replaceWith(fragment);
      }
    });
    if (root.querySelector('.custom-emoji-inline') && !root.textContent.trim()) {
      root.classList.add('emoji-only-message');
    }
  }

  function scrollToBottom(smooth = true) {
    elements.messageWell.scrollTo({
      top: elements.messageWell.scrollHeight,
      behavior: smooth && !window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto'
    });
    elements.newMessageJump.hidden = true;
  }

  function draftKey() {
    return state.currentChannelId ? `triangleChat_draft_${state.currentChannelId}` : '';
  }

  function saveDraft() {
    const key = draftKey();
    if (!key) return;
    const value = elements.messageInput.value;
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  }

  function loadDraft() {
    elements.messageInput.value = localStorage.getItem(draftKey()) || '';
    updateComposerState();
  }

  function updateComposerState() {
    const length = elements.messageInput.value.length;
    elements.characterCount.textContent = `${length} / 8000`;
    elements.characterCount.classList.toggle('warning', length > 7400);
    elements.sendMessageBtn.disabled = (!elements.messageInput.value.trim() && !state.attachmentFile) || !state.ready;
    saveDraft();
  }

  async function sendTyping(isTyping) {
    if (!state.socket?.connected || !state.currentChannelId) return;
    if (state.joinedChannelId !== state.currentChannelId) {
      try {
        await joinCurrentChannel();
      } catch (_error) {
        return;
      }
    }
    state.socket.emit('chat:typing', { channelId: state.currentChannelId, isTyping: Boolean(isTyping) });
    if (!isTyping && state.typingTimer) {
      clearTimeout(state.typingTimer);
      state.typingTimer = 0;
    }
  }

  function handleComposerInput() {
    updateComposerState();
    updateMentionMenu();
    sendTyping(true);
    if (state.typingTimer) clearTimeout(state.typingTimer);
    state.typingTimer = window.setTimeout(() => sendTyping(false), 1400);
    if (state.editorMode === 'preview') renderMarkdownPreview();
  }

  function updateMentionMenu() {
    const input = elements.messageInput;
    const beforeCursor = input.value.slice(0, input.selectionStart);
    const match = beforeCursor.match(/(?:^|\s)@([\p{L}\p{N}_.-]{0,32})$/u);
    if (!match) {
      elements.mentionMenu.hidden = true;
      return;
    }
    const query = match[1].toLocaleLowerCase();
    const candidates = state.users
      .filter(user => user.id !== state.user?.id)
      .filter(user => !query
        || user.username.toLocaleLowerCase().includes(query)
        || user.displayName.toLocaleLowerCase().includes(query))
      .sort((a, b) => Number(state.onlineUserIds.has(b.id)) - Number(state.onlineUserIds.has(a.id)))
      .slice(0, 8);
    const allOption = state.permissions.mentionEveryone && (!query || ['all', '全体', '所有人'].some(item => item.includes(query)))
      ? `<button type="button" class="mention-option" data-mention-name="所有人"><span class="roster-avatar gm">全</span><span><strong>@所有人</strong><small>向全部在线人员发出优先提醒</small></span></button>`
      : '';
    elements.mentionMenu.innerHTML = allOption + candidates.map(user => `
      <button type="button" class="mention-option" data-mention-name="${escapeHtml(user.username)}">
        <span class="roster-avatar ${user.role === 'gm' ? 'gm' : ''}">${escapeHtml(initials(user))}</span>
        <span><strong>${escapeHtml(user.displayName)}</strong><small>@${escapeHtml(user.username)} · ${state.onlineUserIds.has(user.id) ? '在线' : '离线'}</small></span>
      </button>`).join('');
    elements.mentionMenu.hidden = !elements.mentionMenu.innerHTML;
  }

  function insertMention(username) {
    const input = elements.messageInput;
    const before = input.value.slice(0, input.selectionStart);
    const after = input.value.slice(input.selectionEnd);
    const match = before.match(/@([\p{L}\p{N}_.-]*)$/u);
    const start = match ? input.selectionStart - match[0].length : input.selectionStart;
    const text = `@${username} `;
    input.value = `${input.value.slice(0, start)}${text}${after}`;
    input.focus();
    input.setSelectionRange(start + text.length, start + text.length);
    elements.mentionMenu.hidden = true;
    handleComposerInput();
  }

  function insertText(text) {
    const input = elements.messageInput;
    const start = input.selectionStart;
    const end = input.selectionEnd;
    input.setRangeText(text, start, end, 'end');
    input.focus();
    handleComposerInput();
  }

  function applyFormat(type) {
    const input = elements.messageInput;
    const start = input.selectionStart;
    const end = input.selectionEnd;
    const selected = input.value.slice(start, end);
    const wrappers = {
      bold: ['**', '**', '粗体文字'],
      italic: ['*', '*', '斜体文字'],
      code: ['`', '`', '代码']
    };
    if (wrappers[type]) {
      const [before, after, placeholder] = wrappers[type];
      const content = selected || placeholder;
      input.setRangeText(`${before}${content}${after}`, start, end, 'select');
      input.setSelectionRange(start + before.length, start + before.length + content.length);
    } else if (type === 'quote' || type === 'list') {
      const prefix = type === 'quote' ? '> ' : '- ';
      const content = (selected || (type === 'quote' ? '引用内容' : '列表项目'))
        .split('\n').map(line => `${prefix}${line}`).join('\n');
      input.setRangeText(content, start, end, 'select');
    }
    input.focus();
    handleComposerInput();
  }

  function setEditorMode(mode) {
    state.editorMode = mode;
    const preview = mode === 'preview';
    elements.messageInput.hidden = preview;
    elements.markdownPreview.hidden = !preview;
    elements.writeTabBtn.classList.toggle('active', !preview);
    elements.writeTabBtn.setAttribute('aria-selected', String(!preview));
    elements.previewTabBtn.classList.toggle('active', preview);
    elements.previewTabBtn.setAttribute('aria-selected', String(preview));
    if (preview) renderMarkdownPreview();
    else elements.messageInput.focus();
  }

  let previewSequence = 0;
  async function renderMarkdownPreview() {
    const sequence = ++previewSequence;
    const body = elements.messageInput.value;
    if (!body.trim()) {
      elements.markdownPreview.innerHTML = '<span class="message-empty">没有可预览内容</span>';
      return;
    }
    elements.markdownPreview.textContent = '正在生成安全预览...';
    try {
      const data = await api('/api/chat/preview', { method: 'POST', body: JSON.stringify({ body }) });
      if (sequence !== previewSequence) return;
      elements.markdownPreview.innerHTML = data.html;
      decorateRichContent(elements.markdownPreview);
    } catch (error) {
      elements.markdownPreview.textContent = error.message;
    }
  }

  function renderEmojiChoices(container, purpose) {
    container.innerHTML = `
      <div class="emoji-picker-title"><span>${purpose === 'reaction' ? '标记消息反应' : '插入表情'}</span><span>${state.emojis.length} 个机构表情</span></div>
      <div class="emoji-picker-grid">
        ${BUILTIN_EMOJIS.map(emoji => `<button type="button" class="emoji-choice" data-emoji-value="${escapeHtml(emoji)}" title="${escapeHtml(emoji)}">${escapeHtml(emoji)}</button>`).join('')}
        ${state.emojis.map(emoji => `<button type="button" class="emoji-choice" data-custom-emoji="${escapeHtml(emoji.id)}" data-shortcode="${escapeHtml(emoji.shortcode)}" title=":${escapeHtml(emoji.shortcode)}:"><img src="${escapeHtml(emoji.imageUrl)}" alt=":${escapeHtml(emoji.shortcode)}:"></button>`).join('')}
      </div>`;
    container.dataset.purpose = purpose;
  }

  function toggleEmojiPicker() {
    const shouldOpen = elements.emojiPicker.hidden;
    closePopups();
    if (!shouldOpen) return;
    renderEmojiChoices(elements.emojiPicker, 'insert');
    elements.emojiPicker.hidden = false;
  }

  function openReactionMenu(button, messageId) {
    state.reactionMessageId = messageId;
    renderEmojiChoices(elements.reactionMenu, 'reaction');
    elements.reactionMenu.hidden = false;
    const rect = button.getBoundingClientRect();
    const width = 300;
    elements.reactionMenu.style.left = `${Math.max(6, Math.min(window.innerWidth - width - 6, rect.right - width))}px`;
    elements.reactionMenu.style.top = `${Math.max(6, Math.min(window.innerHeight - 200, rect.bottom + 3))}px`;
  }

  function closePopups() {
    elements.emojiPicker.hidden = true;
    elements.mentionMenu.hidden = true;
    elements.reactionMenu.hidden = true;
    state.reactionMessageId = null;
  }

  async function toggleReaction(messageId, reactionKey) {
    try {
      const response = await emitAck('chat:reaction:toggle', { messageId, reactionKey });
      if (!response.ok) throw new Error(response.error);
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  function setAttachmentFile(file) {
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'].includes(file.type)) {
      showToast('仅支持 PNG、JPG、WebP、GIF 或 AVIF 图片', 'error');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      showToast('聊天图片不能超过 10 MB', 'error');
      return;
    }
    clearAttachment();
    state.attachmentFile = file;
    state.attachmentPreviewUrl = URL.createObjectURL(file);
    elements.attachmentDraftImage.src = state.attachmentPreviewUrl;
    elements.attachmentDraftName.textContent = file.name;
    elements.attachmentDraftMeta.textContent = `${fileSize(file.size)} · ${file.type.replace('image/', '').toUpperCase()}`;
    elements.attachmentDraft.hidden = false;
    updateComposerState();
  }

  function clearAttachment() {
    if (state.attachmentPreviewUrl) URL.revokeObjectURL(state.attachmentPreviewUrl);
    state.attachmentPreviewUrl = '';
    state.attachmentFile = null;
    elements.attachmentDraft.hidden = true;
    elements.attachmentDraftImage.removeAttribute('src');
    elements.imageFileInput.value = '';
    updateComposerState();
  }

  async function uploadAttachment(file) {
    const data = await api('/api/chat/attachments', {
      method: 'POST',
      body: await file.arrayBuffer(),
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
        'X-File-Name': encodeURIComponent(file.name)
      }
    });
    return data.attachment;
  }

  async function sendMessage() {
    const body = elements.messageInput.value.trim();
    if (!body && !state.attachmentFile) return;
    elements.sendMessageBtn.disabled = true;
    elements.composerHint.textContent = state.attachmentFile ? '正在处理并上传机构图片...' : '正在提交加密消息...';
    try {
      let attachmentId = null;
      if (state.attachmentFile) attachmentId = (await uploadAttachment(state.attachmentFile)).id;
      const response = await emitAck('chat:message:send', {
        channelId: state.currentChannelId,
        clientNonce: `chat-${state.user.id}-${crypto.randomUUID()}`,
        body,
        attachmentId,
        replyToMessageId: state.replyTo?.id || null
      }, 20000);
      if (!response.ok) throw new Error(response.error);
      elements.messageInput.value = '';
      localStorage.removeItem(draftKey());
      clearAttachment();
      state.replyTo = null;
      renderReplyStrip();
      sendTyping(false);
      setEditorMode('write');
      updateComposerState();
      elements.composerHint.textContent = '支持 Markdown 与 @用户名';
      elements.messageInput.focus();
    } catch (error) {
      showToast(error.message, 'error', 4500);
      elements.composerHint.textContent = error.message;
      updateComposerState();
    }
  }

  function renderReplyStrip() {
    elements.replyStrip.hidden = !state.replyTo;
    if (!state.replyTo) return;
    elements.replyTargetName.textContent = `回复 ${state.replyTo.author.displayName}`;
    elements.replyTargetPreview.textContent = state.replyTo.preview || '[图片]';
  }

  function handleNudge(event) {
    const name = event?.from?.displayName || '机构人员';
    triggerAttention(`${name} 向你发送了优先通讯呼叫`, 'nudge');
  }

  let audioContext = null;
  function playTone(kind = 'message') {
    if (!state.soundEnabled) return;
    try {
      audioContext ||= new (window.AudioContext || window.webkitAudioContext)();
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = 'square';
      oscillator.frequency.value = kind === 'message' ? 620 : 860;
      gain.gain.setValueAtTime(0.035, audioContext.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audioContext.currentTime + (kind === 'message' ? 0.08 : 0.18));
      oscillator.connect(gain).connect(audioContext.destination);
      oscillator.start();
      oscillator.stop(audioContext.currentTime + (kind === 'message' ? 0.08 : 0.18));
    } catch (_error) {
      // Audio is a progressive enhancement and may be blocked by browser policy.
    }
  }

  function triggerAttention(message, kind) {
    showToast(message, 'info', 5000);
    playTone('attention');
    elements.alertFlash.classList.remove('active');
    elements.chatApp.classList.remove('nudged');
    void elements.alertFlash.offsetWidth;
    elements.alertFlash.classList.add('active');
    elements.chatApp.classList.add('nudged');
    window.setTimeout(() => {
      elements.alertFlash.classList.remove('active');
      elements.chatApp.classList.remove('nudged');
    }, 750);
    postToDesktop({ type: 'agencyos:chat-alert', kind, message, channelId: state.currentChannelId });
  }

  async function runMessageSearch() {
    const query = elements.messageSearchInput.value.trim();
    if (query.length < 2) {
      elements.searchResults.innerHTML = '<div class="message-empty">请输入两个以上字符</div>';
      return;
    }
    elements.searchResults.innerHTML = '<div class="loading-panel">正在检索通讯记录...</div>';
    try {
      const data = await api(`/api/chat/channels/${state.currentChannelId}/search?q=${encodeURIComponent(query)}&limit=30`);
      state.searchMessages = data.messages;
      elements.searchResults.innerHTML = data.messages.length ? data.messages.map(message => `
        <button type="button" class="search-result" data-search-message="${escapeHtml(message.id)}">
          <span class="search-result-meta"><strong>${escapeHtml(message.author.displayName)}</strong><time>${escapeHtml(formatTime(message.createdAt, true))}</time></span>
          <span>${escapeHtml(message.preview || '[图片]')}</span>
        </button>`).join('') : '<div class="message-empty">没有匹配的通讯记录</div>';
    } catch (error) {
      elements.searchResults.innerHTML = `<div class="message-empty">${escapeHtml(error.message)}</div>`;
    }
  }

  function setReplyFromMessage(messageId) {
    const message = state.messages.find(item => item.id === String(messageId))
      || state.searchMessages.find(item => item.id === String(messageId));
    if (!message || message.isRecalled) return;
    state.replyTo = message;
    renderReplyStrip();
    setEditorMode('write');
    elements.messageInput.focus();
  }

  function logDetail(log) {
    const details = log.details || {};
    switch (log.action) {
      case 'message.sent':
        return `<span>${escapeHtml(details.preview || '[无正文]')}</span><small>${details.hasAttachment ? '包含机构图片 · ' : ''}${details.mentionedUserCount ? `提及 ${details.mentionedUserCount} 人 · ` : ''}消息 #${escapeHtml(log.messageId || '')}</small>`;
      case 'message.recalled':
        return `<span>撤回 ${escapeHtml(details.originalAuthor || '未知用户')} 的消息</span><small>${details.recalledByManager ? '由总经理执行' : '发送者自行撤回'} · 消息 #${escapeHtml(log.messageId || '')}</small>`;
      case 'channel.created':
        return `<span>建立线路“${escapeHtml(details.channelName || log.channelName)}”</span><small>${escapeHtml(details.topic || '')}</small>`;
      case 'channel.updated':
        return `<span>线路“${escapeHtml(details.before?.name || log.channelName)}”更新为“${escapeHtml(details.after?.name || log.channelName)}”</span><small>${escapeHtml(details.after?.topic || '')}</small>`;
      case 'channel.archived':
        return `<span>归档线路“${escapeHtml(details.channelName || log.channelName)}”</span>`;
      case 'emoji.created':
        return `<span>新增机构表情 :${escapeHtml(details.shortcode || '')}:</span>`;
      case 'emoji.updated':
        return `<span>表情 :${escapeHtml(details.before || '')}: 更名为 :${escapeHtml(details.after || '')}:</span>`;
      case 'emoji.deleted':
        return `<span>停用机构表情 :${escapeHtml(details.shortcode || '')}:</span>`;
      case 'user.nudged':
        return `<span>向 ${escapeHtml(details.targetDisplayName || '未知人员')} 发送闪屏震动</span>`;
      default:
        return `<span>${escapeHtml(ACTION_LABELS[log.action] || log.action)}</span>`;
    }
  }

  async function loadLogs(page = state.logs.page) {
    state.logs.page = Math.max(1, page);
    elements.logList.innerHTML = '<div class="loading-panel">正在读取机构通讯日志...</div>';
    const params = new URLSearchParams({
      page: String(state.logs.page),
      pageSize: '35'
    });
    if (elements.logActionFilter.value) params.set('action', elements.logActionFilter.value);
    if (elements.logSearchInput.value.trim()) params.set('q', elements.logSearchInput.value.trim());
    try {
      const data = await api(`/api/chat/logs?${params}`);
      state.logs.page = data.page;
      state.logs.totalPages = data.totalPages;
      elements.logList.innerHTML = data.items.length ? data.items.map(log => `
        <div class="log-entry">
          <time class="log-time">${escapeHtml(formatTime(log.createdAt, true))}</time>
          <span class="log-action">${escapeHtml(ACTION_LABELS[log.action] || log.action)}</span>
          <div class="log-detail"><strong>${escapeHtml(log.actorDisplayName)}</strong>${log.channelName ? ` · # ${escapeHtml(log.channelName)}` : ''}${logDetail(log)}</div>
        </div>`).join('') : '<div class="message-empty">当前筛选条件下没有日志</div>';
      elements.logPageLabel.textContent = `第 ${data.page} / ${data.totalPages} 页 · 共 ${data.total} 条`;
      elements.logPrevBtn.disabled = data.page <= 1;
      elements.logNextBtn.disabled = data.page >= data.totalPages;
    } catch (error) {
      elements.logList.innerHTML = `<div class="message-empty">${escapeHtml(error.message)}</div>`;
    }
  }

  function toggleLogsMode(forceMode) {
    state.mode = forceMode || (state.mode === 'chat' ? 'logs' : 'chat');
    const logs = state.mode === 'logs';
    elements.chatMode.hidden = logs;
    elements.logsMode.hidden = !logs;
    elements.logsToggleBtn.innerHTML = logs
      ? `${iconMarkup('message-square')}<span>返回会话</span>`
      : `${iconMarkup('scroll-text')}<span>通讯日志</span>`;
    refreshIcons(elements.logsToggleBtn);
    elements.searchPanel.hidden = true;
    if (logs) loadLogs(1);
  }

  function openModal(id) {
    const modal = elements[id];
    if (!modal) return;
    modal.hidden = false;
    window.setTimeout(() => modal.querySelector('input, textarea, button')?.focus(), 0);
  }

  function closeModal(id, resolveConfirm = true) {
    const modal = elements[id];
    if (!modal) return;
    modal.hidden = true;
    if (id === 'confirmModal' && state.confirmResolve && resolveConfirm) {
      const resolve = state.confirmResolve;
      state.confirmResolve = null;
      resolve(false);
    }
  }

  function askConfirm(title, message) {
    if (state.confirmResolve) state.confirmResolve(false);
    elements.confirmTitle.textContent = title;
    elements.confirmMessage.textContent = message;
    openModal('confirmModal');
    return new Promise(resolve => { state.confirmResolve = resolve; });
  }

  function finishConfirm(value) {
    const resolve = state.confirmResolve;
    state.confirmResolve = null;
    closeModal('confirmModal', false);
    resolve?.(value);
  }

  function openChannelDialog(channel = null) {
    state.channelEditId = channel?.id || null;
    elements.channelDialogTitle.textContent = channel ? '通信线路设置' : '新建通信线路';
    elements.channelNameInput.value = channel?.name || '';
    elements.channelTopicInput.value = channel?.topic || '';
    elements.archiveChannelBtn.hidden = !channel;
    openModal('channelModal');
  }

  async function saveChannel(event) {
    event.preventDefault();
    const payload = {
      name: elements.channelNameInput.value.trim(),
      topic: elements.channelTopicInput.value.trim()
    };
    if (!payload.name) return;
    try {
      if (state.channelEditId) {
        await api(`/api/chat/channels/${state.channelEditId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        showToast('通信线路设置已保存');
      } else {
        const result = await api('/api/chat/channels', { method: 'POST', body: JSON.stringify(payload) });
        state.currentChannelId = result.channel.id;
        showToast('新通信线路已建立');
      }
      closeModal('channelModal');
      await loadBootstrap();
      await openChannel(state.currentChannelId);
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  async function archiveCurrentChannel() {
    const channel = state.channels.find(item => item.id === state.channelEditId);
    if (!channel) return;
    const accepted = await askConfirm('归档通信线路', `确认归档“${channel.name}”？历史消息和审计记录会保留，但线路将不再显示。`);
    if (!accepted) return;
    try {
      await api(`/api/chat/channels/${channel.id}`, { method: 'DELETE' });
      closeModal('channelModal');
      state.currentChannelId = null;
      await loadBootstrap({ preserveChannel: false });
      if (state.currentChannelId) await openChannel(state.currentChannelId);
      showToast('通信线路已归档');
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  function renderEmojiManager() {
    if (!elements.emojiManagerGrid) return;
    elements.emojiManagerGrid.innerHTML = state.emojis.length ? state.emojis.map(emoji => `
      <article class="emoji-manager-item" data-emoji-id="${escapeHtml(emoji.id)}">
        <img src="${escapeHtml(emoji.imageUrl)}" alt=":${escapeHtml(emoji.shortcode)}:">
        <span class="emoji-manager-copy">
          ${emoji.canManage
            ? `<input type="text" class="emoji-name-edit" value="${escapeHtml(emoji.shortcode)}" maxlength="32" aria-label="表情短名称">`
            : `<strong>:${escapeHtml(emoji.shortcode)}:</strong>`}
          <small>${escapeHtml(emoji.createdByName)}</small>
        </span>
        <span class="emoji-manager-actions">
          ${emoji.canManage ? `<button type="button" data-save-emoji="${escapeHtml(emoji.id)}">${iconMarkup('save')}<span>保存</span></button><button type="button" data-delete-emoji="${escapeHtml(emoji.id)}">${iconMarkup('trash-2')}<span>删除</span></button>` : '<span>只读</span>'}
        </span>
      </article>`).join('') : '<div class="message-empty">还没有自定义表情</div>';
    refreshIcons(elements.emojiManagerGrid);
  }

  async function createEmoji(event) {
    event.preventDefault();
    const shortcode = elements.emojiShortcodeInput.value.trim();
    const file = elements.emojiFileInput.files[0];
    if (!shortcode || !file) return;
    if (file.size > 8 * 1024 * 1024) {
      showToast('自定义表情不能超过 8 MB', 'error');
      return;
    }
    try {
      await api('/api/chat/emojis', {
        method: 'POST',
        body: await file.arrayBuffer(),
        headers: {
          'Content-Type': file.type || 'application/octet-stream',
          'X-Emoji-Shortcode': encodeURIComponent(shortcode),
          'X-File-Name': encodeURIComponent(file.name)
        }
      });
      elements.emojiUploadForm.reset();
      await loadBootstrap();
      renderEmojiManager();
      showToast('自定义表情已加入机构表情库');
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  async function saveEmoji(emojiId, item) {
    const shortcode = item.querySelector('.emoji-name-edit')?.value.trim();
    if (!shortcode) return;
    try {
      await api(`/api/chat/emojis/${emojiId}`, { method: 'PUT', body: JSON.stringify({ shortcode }) });
      await loadBootstrap();
      renderEmojiManager();
      renderMessages({ preserveScroll: true });
      showToast('表情名称已保存');
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  async function deleteEmoji(emojiId) {
    const emoji = state.emojis.find(item => item.id === String(emojiId));
    if (!emoji) return;
    const accepted = await askConfirm('删除自定义表情', `确认从选择器中删除 :${emoji.shortcode}:？已发送消息中的文字不会改变。`);
    if (!accepted) return;
    try {
      await api(`/api/chat/emojis/${emojiId}`, { method: 'DELETE' });
      await loadBootstrap();
      renderEmojiManager();
      renderMessages({ preserveScroll: true });
      showToast('自定义表情已停用');
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  async function sendNudge(userId) {
    const target = state.users.find(user => user.id === Number(userId));
    try {
      const response = await emitAck('chat:nudge', { userId: Number(userId), channelId: state.currentChannelId });
      if (!response.ok) throw new Error(response.error);
      showToast(`已向 ${target?.displayName || '目标人员'} 发送优先通讯呼叫`);
      playTone('attention');
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  async function recallMessage(message) {
    const accepted = await askConfirm('撤回通讯消息', state.user.role === 'gm' && message.author.id !== state.user.id
      ? `确认以总经理权限撤回 ${message.author.displayName} 的消息？`
      : '确认撤回这条消息？撤回动作会写入通讯日志。');
    if (!accepted) return;
    try {
      const response = await emitAck('chat:message:recall', { messageId: message.id });
      if (!response.ok) throw new Error(response.error);
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  function handleMessageListClick(event) {
    const image = event.target.closest('[data-view-image]');
    if (image) {
      elements.imageViewerImage.src = image.dataset.viewImage;
      elements.imageViewerTitle.textContent = image.dataset.imageTitle || '机构图片';
      openModal('imageViewerModal');
      return;
    }
    const searchReference = event.target.closest('[data-search-message]');
    if (searchReference) {
      const target = elements.messageList.querySelector(`[data-message-id="${CSS.escape(searchReference.dataset.searchMessage)}"]`);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        target.animate([
          { outline: '2px solid #b51031', background: '#fff1f2' },
          { outline: '2px solid transparent', background: 'transparent' }
        ], { duration: 1100, easing: 'steps(5, end)' });
      }
      return;
    }
    const row = event.target.closest('[data-message-id]');
    if (!row) return;
    const message = state.messages.find(item => item.id === row.dataset.messageId);
    if (!message) return;
    const reaction = event.target.closest('[data-reaction-key]');
    if (reaction) {
      toggleReaction(message.id, reaction.dataset.reactionKey);
      return;
    }
    const action = event.target.closest('[data-message-action]');
    if (!action) return;
    if (action.dataset.messageAction === 'reply') setReplyFromMessage(message.id);
    if (action.dataset.messageAction === 'mention') insertMention(message.author.username);
    if (action.dataset.messageAction === 'react') openReactionMenu(action, message.id);
    if (action.dataset.messageAction === 'recall') recallMessage(message);
  }

  function updateSoundButton() {
    elements.soundToggleBtn.classList.toggle('active', state.soundEnabled);
    elements.soundToggleBtn.innerHTML = iconMarkup(state.soundEnabled ? 'volume-2' : 'volume-x');
    elements.soundToggleBtn.title = state.soundEnabled ? '关闭消息提示音' : '开启消息提示音';
    elements.soundToggleBtn.setAttribute('aria-label', elements.soundToggleBtn.title);
    refreshIcons(elements.soundToggleBtn);
  }

  function bindEvents() {
    elements.channelFilterInput.addEventListener('input', renderChannels);
    elements.channelList.addEventListener('click', event => {
      const item = event.target.closest('[data-channel-id]');
      if (item) openChannel(item.dataset.channelId).catch(error => showToast(error.message, 'error'));
    });
    elements.newChannelBtn.addEventListener('click', () => openChannelDialog());
    elements.channelSettingsBtn.addEventListener('click', () => openChannelDialog(currentChannel()));
    elements.channelForm.addEventListener('submit', saveChannel);
    elements.archiveChannelBtn.addEventListener('click', archiveCurrentChannel);

    elements.messageList.addEventListener('click', handleMessageListClick);
    elements.loadOlderBtn.addEventListener('click', () => loadMessages({ older: true }));
    elements.newMessageJump.addEventListener('click', () => {
      scrollToBottom();
      markCurrentChannelRead();
    });
    let readTimer = 0;
    elements.messageWell.addEventListener('scroll', () => {
      if (isNearBottom()) {
        elements.newMessageJump.hidden = true;
        clearTimeout(readTimer);
        readTimer = window.setTimeout(markCurrentChannelRead, 180);
      }
    }, { passive: true });

    elements.messageInput.addEventListener('input', handleComposerInput);
    elements.messageInput.addEventListener('keydown', event => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLocaleLowerCase() === 'b') {
        event.preventDefault();
        applyFormat('bold');
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLocaleLowerCase() === 'i') {
        event.preventDefault();
        applyFormat('italic');
        return;
      }
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        if (!elements.mentionMenu.hidden) {
          const first = elements.mentionMenu.querySelector('[data-mention-name]');
          if (first) {
            event.preventDefault();
            insertMention(first.dataset.mentionName);
            return;
          }
        }
        event.preventDefault();
        sendMessage();
      }
    });
    elements.messageInput.addEventListener('paste', event => {
      const image = [...(event.clipboardData?.files || [])].find(file => file.type.startsWith('image/'));
      if (image) {
        event.preventDefault();
        setAttachmentFile(image);
      }
    });
    elements.composer.addEventListener('dragover', event => {
      if ([...(event.dataTransfer?.items || [])].some(item => item.type.startsWith('image/'))) event.preventDefault();
    });
    elements.composer.addEventListener('drop', event => {
      const image = [...(event.dataTransfer?.files || [])].find(file => file.type.startsWith('image/'));
      if (image) {
        event.preventDefault();
        setAttachmentFile(image);
      }
    });
    document.querySelectorAll('[data-format]').forEach(button => {
      button.addEventListener('click', () => applyFormat(button.dataset.format));
    });
    elements.writeTabBtn.addEventListener('click', () => setEditorMode('write'));
    elements.previewTabBtn.addEventListener('click', () => setEditorMode('preview'));
    elements.emojiPickerBtn.addEventListener('click', toggleEmojiPicker);
    elements.imagePickerBtn.addEventListener('click', () => elements.imageFileInput.click());
    elements.imageFileInput.addEventListener('change', () => setAttachmentFile(elements.imageFileInput.files[0]));
    elements.attachmentRemoveBtn.addEventListener('click', clearAttachment);
    elements.sendMessageBtn.addEventListener('click', sendMessage);
    elements.replyCancelBtn.addEventListener('click', () => {
      state.replyTo = null;
      renderReplyStrip();
    });
    elements.mentionMenu.addEventListener('click', event => {
      const option = event.target.closest('[data-mention-name]');
      if (option) insertMention(option.dataset.mentionName);
    });
    elements.emojiPicker.addEventListener('click', event => {
      const choice = event.target.closest('.emoji-choice');
      if (!choice) return;
      insertText(choice.dataset.emojiValue || `:${choice.dataset.shortcode}:`);
      closePopups();
    });
    elements.reactionMenu.addEventListener('click', event => {
      const choice = event.target.closest('.emoji-choice');
      if (!choice || !state.reactionMessageId) return;
      const key = choice.dataset.emojiValue || `custom:${choice.dataset.customEmoji}`;
      toggleReaction(state.reactionMessageId, key);
      closePopups();
    });

    elements.rosterList.addEventListener('dblclick', event => {
      const user = event.target.closest('[data-username]');
      if (user) insertMention(user.dataset.username);
    });
    elements.rosterList.addEventListener('click', event => {
      const directButton = event.target.closest('[data-direct-user]');
      if (directButton && !directButton.disabled) {
        startDirectChat(directButton.dataset.directUser);
        return;
      }
      const button = event.target.closest('[data-nudge-user]');
      if (button && !button.disabled) sendNudge(button.dataset.nudgeUser);
    });
    elements.rosterToggleBtn.addEventListener('click', () => elements.rosterPane.classList.toggle('collapsed'));
    elements.soundToggleBtn.addEventListener('click', () => {
      state.soundEnabled = !state.soundEnabled;
      localStorage.setItem('triangleChat_sound', state.soundEnabled ? 'on' : 'off');
      updateSoundButton();
      if (state.soundEnabled) playTone('message');
    });

    elements.searchToggleBtn.addEventListener('click', () => {
      const opening = elements.searchPanel.hidden;
      elements.searchPanel.hidden = !opening;
      if (opening) elements.messageSearchInput.focus();
    });
    elements.searchCloseBtn.addEventListener('click', () => { elements.searchPanel.hidden = true; });
    elements.messageSearchBtn.addEventListener('click', runMessageSearch);
    elements.messageSearchInput.addEventListener('keydown', event => {
      if (event.key === 'Enter') runMessageSearch();
    });
    elements.searchResults.addEventListener('click', event => {
      const result = event.target.closest('[data-search-message]');
      if (!result) return;
      setReplyFromMessage(result.dataset.searchMessage);
      elements.searchPanel.hidden = true;
      showToast('已将检索结果设为回复目标');
    });

    elements.logsToggleBtn.addEventListener('click', () => toggleLogsMode());
    elements.logSearchBtn.addEventListener('click', () => loadLogs(1));
    elements.logActionFilter.addEventListener('change', () => loadLogs(1));
    elements.logSearchInput.addEventListener('keydown', event => {
      if (event.key === 'Enter') loadLogs(1);
    });
    elements.logPrevBtn.addEventListener('click', () => loadLogs(state.logs.page - 1));
    elements.logNextBtn.addEventListener('click', () => loadLogs(state.logs.page + 1));

    elements.emojiManagerBtn.addEventListener('click', () => {
      renderEmojiManager();
      openModal('emojiManagerModal');
    });
    elements.emojiUploadForm.addEventListener('submit', createEmoji);
    elements.emojiManagerGrid.addEventListener('click', event => {
      const item = event.target.closest('[data-emoji-id]');
      if (!item) return;
      const save = event.target.closest('[data-save-emoji]');
      const remove = event.target.closest('[data-delete-emoji]');
      if (save) saveEmoji(save.dataset.saveEmoji, item);
      if (remove) deleteEmoji(remove.dataset.deleteEmoji);
    });

    document.querySelectorAll('[data-close-modal]').forEach(button => {
      button.addEventListener('click', () => closeModal(button.dataset.closeModal));
    });
    document.querySelectorAll('.modal-layer').forEach(layer => {
      layer.addEventListener('pointerdown', event => {
        if (event.target === layer) closeModal(layer.id);
      });
    });
    elements.confirmCancelBtn.addEventListener('click', () => finishConfirm(false));
    elements.confirmAcceptBtn.addEventListener('click', () => finishConfirm(true));
    document.addEventListener('pointerdown', event => {
      if (!event.target.closest('.emoji-picker, #emojiPickerBtn, .reaction-menu, [data-message-action="react"], .mention-menu')) closePopups();
    });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      closePopups();
      const openModalElement = [...document.querySelectorAll('.modal-layer:not([hidden])')].at(-1);
      if (openModalElement) closeModal(openModalElement.id);
      else if (!elements.searchPanel.hidden) elements.searchPanel.hidden = true;
    });

    document.querySelector('.conversation-header').addEventListener('click', event => {
      if (window.innerWidth <= 680 && event.clientX < 42 && !event.target.closest('button')) {
        elements.channelPane.classList.toggle('mobile-hidden');
      }
    });
    window.addEventListener('message', event => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type === 'agencyos:window-visibility') {
        state.hostVisible = Boolean(event.data.visible);
        if (state.hostVisible && isNearBottom()) markCurrentChannelRead();
      }
      if (event.data?.type === 'agencyos:chat-open-channel' && event.data.channelId) {
        const channelId = String(event.data.channelId);
        const openRequestedChannel = async () => {
          if (!state.channels.some(channel => channel.id === channelId)) await loadBootstrap({ preserveChannel: true });
          if (state.channels.some(channel => channel.id === channelId)) await openChannel(channelId);
        };
        openRequestedChannel().catch(error => showToast(error.message, 'error'));
      }
    });
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && state.hostVisible && isNearBottom()) markCurrentChannelRead();
    });
    window.addEventListener('beforeunload', () => {
      sendTyping(false);
      state.socket?.disconnect();
    });
  }

  function updateClock() {
    elements.statusClock.textContent = new Intl.DateTimeFormat('zh-CN', {
      hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
    }).format(new Date());
  }

  async function initialize() {
    cacheElements();
    bindEvents();
    updateClock();
    window.setInterval(updateClock, 1000);
    updateSoundButton();
    refreshIcons(document);
    if (window.innerWidth <= 980) elements.rosterPane.classList.add('collapsed');
    try {
      await loadBootstrap({ preserveChannel: false });
      connectSocket();
      if (state.currentChannelId) await openChannel(state.currentChannelId);
      else elements.messageList.innerHTML = '<div class="message-empty">没有可用通信线路，请联系总经理。</div>';
      elements.chatApp.setAttribute('aria-busy', 'false');
      setStatus('身份确认完成，通讯目录已加载');
      updateComposerState();
    } catch (error) {
      elements.chatApp.setAttribute('aria-busy', 'false');
      elements.messageList.innerHTML = `<div class="message-empty">${escapeHtml(error.message)}</div>`;
      setConnectionState('offline', '通讯服务不可用');
      showToast(error.message, 'error', 6000);
    }
  }

  initialize();
})();
