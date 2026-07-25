(function initAgencyOSDesktop(global) {
  'use strict';

  const TOKEN_KEY = 'agencyOS_auth_token';
  const ALLOWED_LAUNCHES = new Set([
    'gmAdminWindow',
    'careerWindow',
    'manualWindow',
    'actionBoardWindow',
    'triangleChatWindow',
    'requisitionWindow',
    'attendanceWindow',
    'mailWindow',
    'scheduleWindow'
  ]);
  const GM_ONLY_LAUNCHES = new Set([
    'gmAdminWindow',
    'commendationWindow',
    'chaosWindow',
    'scheduleWindow'
  ]);

  const state = {
    token: '',
    user: null,
    socket: null,
    zIndex: 40,
    booted: false,
    chatUnread: 0,
    chatUnreadTimer: 0,
    toastLayoutObserver: null,
    toastStateObserver: null
  };

  function byId(id) {
    return document.getElementById(id);
  }

  function emit(name, detail = {}) {
    global.dispatchEvent(new CustomEvent(name, { detail }));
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
    let payload = null;
    if (contentType.includes('application/json')) {
      payload = await response.json();
    } else {
      const text = await response.text();
      if (text.trim().startsWith('<!DOCTYPE') || text.trim().startsWith('<html')) {
        throw new Error(`服务器返回了页面而不是数据 (${response.status})`);
      }
      payload = text ? { message: text } : {};
    }
    if (!response.ok) {
      const error = new Error(payload?.error || payload?.message || `请求失败 (${response.status})`);
      error.status = response.status;
      throw error;
    }
    return payload;
  }

  function roleLabel(user = state.user) {
    return user?.role === 'gm' ? '总经理' : '特工';
  }

  function displayName(user = state.user) {
    return String(user?.displayName || user?.username || '未登录');
  }

  function setScreen(name) {
    const map = {
      boot: byId('bootScreen'),
      login: byId('authScreen'),
      welcome: byId('welcomeScreen'),
      desktop: byId('desktopShell')
    };
    Object.entries(map).forEach(([key, element]) => {
      if (!element) return;
      if (key === 'desktop') {
        element.hidden = key !== name;
      } else {
        element.classList.toggle('hidden', key !== name);
      }
    });
    document.body.classList.toggle('auth-locked', name !== 'desktop');
  }

  function updateClock() {
    const clock = byId('desktopClock');
    if (!clock) return;
    clock.textContent = new Date().toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
  }

  function visibleDesktopIcons() {
    return [...document.querySelectorAll('.desktop-icon')].filter(icon => !icon.hidden);
  }

  function fitDesktopIcons() {
    const icons = byId('desktopIcons');
    const shell = byId('desktopShell');
    if (!icons || !shell || shell.hidden) return;
    const styles = getComputedStyle(icons);
    const rowHeight = Number.parseFloat(styles.getPropertyValue('--desktop-icon-row-height')) || 84;
    const rowGap = Number.parseFloat(styles.getPropertyValue('--desktop-icon-row-gap')) || 8;
    const rows = Math.max(1, Math.floor((icons.clientHeight + rowGap) / (rowHeight + rowGap)));
    const count = Math.max(1, visibleDesktopIcons().length);
    const usedRows = Math.min(rows, count);
    icons.style.setProperty('--desktop-icon-rows', String(usedRows));
    const columns = Math.ceil(count / usedRows);
    shell.style.setProperty('--desktop-launcher-clearance', `${18 + columns * 102}px`);
  }

  function getWindowTitle(win) {
    return win?.querySelector('.desktop-window-title')?.textContent?.trim() || win?.id || '窗口';
  }

  function openWindows() {
    return [...document.querySelectorAll('[data-window]')]
      .filter(win => win.dataset.open === 'true');
  }

  function renderTaskbar() {
    const taskbar = byId('desktopTaskbarWindows');
    if (!taskbar) return;
    taskbar.replaceChildren(...openWindows().map(win => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'desktop-taskbar-button';
      button.classList.toggle('active', win.classList.contains('active') && !win.classList.contains('minimized'));
      button.classList.toggle('attention', win.classList.contains('attention'));
      button.textContent = getWindowTitle(win);
      button.title = getWindowTitle(win);
      button.addEventListener('click', () => toggleTaskbarWindow(win.id));
      return button;
    }));
  }

  function notifyIframeVisibility(activeWindow) {
    const chatFrame = document.querySelector('#triangleChatWindow iframe');
    if (chatFrame?.contentWindow) {
      chatFrame.contentWindow.postMessage({
        type: 'agencyos:window-visibility',
        visible: activeWindow?.id === 'triangleChatWindow'
      }, global.location.origin);
    }
  }

  function focusWindow(win) {
    if (!win || win.hidden) return;
    document.querySelectorAll('[data-window].active').forEach(item => item.classList.remove('active'));
    win.classList.remove('minimized', 'attention');
    win.classList.add('active');
    win.style.zIndex = String(++state.zIndex);
    notifyIframeVisibility(win);
    renderTaskbar();
  }

  function refreshUrl(path) {
    const url = new URL(path, global.location.origin);
    url.searchParams.set('_windowRefresh', String(Date.now()));
    return `${url.pathname}${url.search}${url.hash}`;
  }

  function openWindow(id, options = {}) {
    const win = byId(id);
    if (!win) return false;
    if ((win.dataset.gmOnly === 'true' || GM_ONLY_LAUNCHES.has(id)) && state.user?.role !== 'gm') {
      return false;
    }
    const wasOpen = win.dataset.open === 'true';
    win.hidden = false;
    win.dataset.open = 'true';
    const frame = win.querySelector('iframe[data-src]');
    if (frame) {
      if (!frame.getAttribute('src') || (!wasOpen && options.refresh !== false)) {
        frame.src = refreshUrl(frame.dataset.src);
      }
    } else if (id === 'workbenchWindow') {
      emit('agencyos:workbench-opened', { refresh: !wasOpen || options.refresh !== false });
    } else if (id === 'mailWindow') {
      emit('agencyos:mail-opened', { refresh: true });
    } else if (id === 'commendationWindow') {
      emit('agencyos:commendation-opened', { refresh: true });
    } else if (id === 'chaosWindow') {
      emit('agencyos:chaos-opened', { refresh: true });
    }
    focusWindow(win);
    return true;
  }

  function nextVisibleWindow(excluded) {
    return openWindows()
      .filter(win => win !== excluded && !win.classList.contains('minimized'))
      .sort((left, right) => Number(right.style.zIndex || 0) - Number(left.style.zIndex || 0))[0] || null;
  }

  function closeWindow(win) {
    if (!win) return;
    const wasActive = win.classList.contains('active');
    win.dataset.open = 'false';
    win.hidden = true;
    win.classList.remove('active', 'minimized', 'maximized', 'attention');
    const frame = win.querySelector('iframe[data-src]');
    if (frame) frame.removeAttribute('src');
    if (wasActive) {
      const next = nextVisibleWindow(win);
      if (next) focusWindow(next);
      else notifyIframeVisibility(null);
    }
    renderTaskbar();
  }

  function minimizeWindow(win) {
    if (!win) return;
    const wasActive = win.classList.contains('active');
    win.classList.remove('active');
    win.classList.add('minimized');
    win.dataset.open = 'true';
    if (wasActive) {
      const next = nextVisibleWindow(win);
      if (next) focusWindow(next);
      else notifyIframeVisibility(null);
    }
    renderTaskbar();
  }

  function toggleMaximizeWindow(win) {
    if (!win) return;
    win.classList.toggle('maximized');
    focusWindow(win);
  }

  function toggleTaskbarWindow(id) {
    const win = byId(id);
    if (!win) return;
    if (win.classList.contains('active') && !win.classList.contains('minimized')) {
      minimizeWindow(win);
    } else {
      openWindow(id, { refresh: false });
    }
  }

  function bindWindowDrag(win) {
    const handle = win.querySelector('[data-window-drag]');
    if (!handle) return;
    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0 || win.classList.contains('maximized') || event.target.closest('[data-window-control]')) return;
      const initial = win.getBoundingClientRect();
      const startX = event.clientX;
      const startY = event.clientY;
      let left = initial.left;
      let top = initial.top;
      let frame = 0;

      const draw = () => {
        frame = 0;
        win.style.left = `${left}px`;
        win.style.top = `${top}px`;
      };
      const move = moveEvent => {
        left = Math.max(-initial.width + 160, Math.min(global.innerWidth - 160, initial.left + moveEvent.clientX - startX));
        top = Math.max(0, Math.min(global.innerHeight - 64, initial.top + moveEvent.clientY - startY));
        if (!frame) frame = global.requestAnimationFrame(draw);
      };
      const finish = () => {
        if (frame) global.cancelAnimationFrame(frame);
        draw();
        win.classList.remove('dragging');
        global.removeEventListener('pointermove', move);
        global.removeEventListener('pointerup', finish);
        global.removeEventListener('pointercancel', finish);
        try {
          handle.releasePointerCapture(event.pointerId);
        } catch (_error) {}
      };

      focusWindow(win);
      win.classList.add('dragging');
      try {
        handle.setPointerCapture(event.pointerId);
      } catch (_error) {}
      global.addEventListener('pointermove', move);
      global.addEventListener('pointerup', finish);
      global.addEventListener('pointercancel', finish);
    });
  }

  function setupWindows() {
    document.querySelectorAll('.desktop-icon[data-window-target], .desktop-start-menu-apps [data-window-target]')
      .forEach(button => {
        button.addEventListener('click', () => {
          openWindow(button.dataset.windowTarget);
          closeStartMenu();
        });
      });

    document.querySelectorAll('[data-window]').forEach(win => {
      win.dataset.open = 'false';
      win.addEventListener('pointerdown', () => focusWindow(win));
      win.querySelector('[data-window-close]')?.addEventListener('click', event => {
        event.stopPropagation();
        closeWindow(win);
      });
      win.querySelector('[data-window-minimize]')?.addEventListener('click', event => {
        event.stopPropagation();
        minimizeWindow(win);
      });
      win.querySelector('[data-window-maximize]')?.addEventListener('click', event => {
        event.stopPropagation();
        toggleMaximizeWindow(win);
      });
      bindWindowDrag(win);
    });
  }

  function closeStartMenu() {
    byId('desktopStartMenu')?.classList.remove('open');
    byId('desktopStartBtn')?.classList.remove('active');
  }

  function setupStartMenu() {
    const button = byId('desktopStartBtn');
    const menu = byId('desktopStartMenu');
    button?.addEventListener('click', event => {
      event.stopPropagation();
      menu?.classList.toggle('open');
      button.classList.toggle('active', menu?.classList.contains('open'));
    });
    document.addEventListener('click', event => {
      if (!menu?.classList.contains('open')) return;
      if (menu.contains(event.target) || button?.contains(event.target)) return;
      closeStartMenu();
    });
    byId('startLogoutBtn')?.addEventListener('click', () => {
      closeStartMenu();
      logout();
    });
  }

  async function loadPublicConfig() {
    try {
      const config = await api('/api/public-config');
      const sourceLink = byId('startSourceLink');
      if (!sourceLink || !config?.sourceCodeUrl) return;
      sourceLink.href = config.sourceCodeUrl;
      sourceLink.hidden = false;
    } catch (error) {
      console.warn('Unable to load public source configuration:', error.message);
    }
  }

  function updateRoleVisibility() {
    const isGm = state.user?.role === 'gm';
    document.querySelectorAll('.gm-desktop-entry, [data-gm-only-launch]')
      .forEach(element => { element.hidden = !isGm; });
    document.querySelectorAll('[data-window][data-gm-only="true"]').forEach(win => {
      if (!isGm && win.dataset.open === 'true') closeWindow(win);
    });
    const name = displayName();
    const role = roleLabel();
    if (byId('startMenuUserName')) byId('startMenuUserName').textContent = name;
    if (byId('startMenuUserMeta')) byId('startMenuUserMeta').textContent = `@${state.user?.username || ''} · ${role}权限`;
    if (byId('sessionUserName')) byId('sessionUserName').textContent = name;
    if (byId('sessionUserRole')) byId('sessionUserRole').textContent = role;
    global.requestAnimationFrame(fitDesktopIcons);
  }

  function saveSession(token, user) {
    state.token = String(token || '');
    state.user = user || null;
    if (state.token) localStorage.setItem(TOKEN_KEY, state.token);
    else localStorage.removeItem(TOKEN_KEY);
  }

  function resetSession() {
    state.socket?.disconnect();
    state.socket = null;
    saveSession('', null);
    global.AgencyAnomalyQuestions?.reset();
    global.AgencyMusicPlayer?.detach?.();
    document.querySelectorAll('[data-window]').forEach(win => {
      win.dataset.open = 'false';
      win.hidden = true;
      win.classList.remove('active', 'minimized', 'maximized', 'attention');
      win.querySelector('iframe[data-src]')?.removeAttribute('src');
    });
    renderTaskbar();
    emit('agencyos:session-cleared');
  }

  function showLogin(errorMessage = '') {
    resetSession();
    setScreen('login');
    const error = byId('loginError');
    const password = byId('loginPassword');
    if (error) error.textContent = errorMessage;
    if (password) password.value = '';
    global.setTimeout(() => byId('loginUsername')?.focus(), 0);
  }

  async function logout() {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch (_error) {}
    showLogin();
  }

  function requestedWindow() {
    const parameters = new URLSearchParams(global.location.search);
    const legacy = parameters.get('gmEditor') === '1' ? 'gmAdminWindow' : '';
    const requested = parameters.get('launch') || legacy;
    if (parameters.has('launch') || parameters.has('gmEditor')) {
      history.replaceState(null, '', '/');
    }
    if (!ALLOWED_LAUNCHES.has(requested)) return '';
    if (GM_ONLY_LAUNCHES.has(requested) && state.user?.role !== 'gm') return '';
    return requested;
  }

  async function refreshChatUnread(delay = 0) {
    global.clearTimeout(state.chatUnreadTimer);
    state.chatUnreadTimer = global.setTimeout(async () => {
      try {
        const payload = await api('/api/chat/bootstrap');
        setChatUnread(payload?.unreadTotal);
      } catch (_error) {}
    }, delay);
  }

  function setChatUnread(value) {
    state.chatUnread = Math.max(0, Number(value) || 0);
    const badge = byId('desktopChatBadge');
    if (!badge) return;
    badge.textContent = String(state.chatUnread);
    badge.hidden = state.chatUnread === 0;
  }

  function updateToastOffset() {
    const stack = byId('desktopToastStack');
    const player = byId('desktopMusicPlayer');
    if (!stack) return;
    let bottom = 58;
    if (player && !player.hidden) {
      const panel = byId('musicPlayerPanel');
      const target = panel && !panel.hidden ? panel : byId('musicDockToggle');
      const rect = target?.getBoundingClientRect();
      if (rect && rect.height > 0) bottom = Math.max(bottom, global.innerHeight - rect.top + 10);
    }
    stack.style.bottom = `${bottom}px`;
  }

  function observeToastOffset() {
    const player = byId('desktopMusicPlayer');
    if (!player || state.toastLayoutObserver) return;
    state.toastLayoutObserver = new ResizeObserver(updateToastOffset);
    state.toastLayoutObserver.observe(player);
    state.toastStateObserver = new MutationObserver(updateToastOffset);
    state.toastStateObserver.observe(player, {
      attributes: true,
      childList: true,
      subtree: true,
      attributeFilter: ['hidden', 'class', 'style', 'aria-expanded']
    });
    global.addEventListener('resize', updateToastOffset, { passive: true });
  }

  function toast(title, message, options = {}) {
    const stack = byId('desktopToastStack');
    if (!stack) return;
    const item = document.createElement('article');
    item.className = 'desktop-toast';
    const mark = document.createElement('span');
    mark.className = 'desktop-toast-mark';
    mark.textContent = options.kind === 'error' ? '!' : options.kind === 'chat' ? '@' : '△';
    const copy = document.createElement('span');
    copy.className = 'desktop-toast-copy';
    const heading = document.createElement('strong');
    heading.textContent = String(title || '机构通知');
    const body = document.createElement('span');
    body.textContent = String(message || '');
    copy.append(heading, body);
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'desktop-toast-close';
    close.setAttribute('aria-label', '关闭通知');
    close.textContent = '×';
    close.addEventListener('click', event => {
      event.stopPropagation();
      item.remove();
    });
    item.append(mark, copy, close);
    if (typeof options.action === 'function') {
      item.style.cursor = 'pointer';
      item.addEventListener('click', options.action);
    }
    stack.prepend(item);
    while (stack.children.length > 5) stack.lastElementChild?.remove();
    global.setTimeout(() => item.remove(), options.sticky ? 60000 : 9000);
    updateToastOffset();
  }

  function openChatChannel(channelId) {
    openWindow('triangleChatWindow');
    const frame = document.querySelector('#triangleChatWindow iframe');
    const post = () => frame?.contentWindow?.postMessage({
      type: 'agencyos:chat-open-channel',
      channelId
    }, global.location.origin);
    global.setTimeout(post, 140);
  }

  function showChatNotice(title, message, channelId, kind = 'chat') {
    toast(title, message, {
      kind: 'chat',
      sticky: kind === 'nudge',
      action: () => openChatChannel(channelId)
    });
  }

  function postAttendanceMessage(message) {
    const frame = document.querySelector('#attendanceWindow iframe');
    if (!frame?.contentWindow) return;
    frame.contentWindow.postMessage(message, global.location.origin);
  }

  function openAttendancePrompt(payload) {
    openWindow('attendanceWindow');
    global.setTimeout(() => postAttendanceMessage({
      type: 'agencyos:attendance-prompt',
      payload
    }), 120);
  }

  function connectSocket() {
    if (state.socket || typeof global.io !== 'function') return;
    state.socket = global.io({ auth: { token: state.token } });
    const socket = state.socket;

    global.AgencyMusicPlayer?.attach({
      user: state.user,
      token: state.token,
      socket
    });

    socket.on('connect', () => {
      socket.emit('chat:ready', response => {
        if (response?.ok) setChatUnread(response.unreadTotal);
      });
      socket.emit('attendance:ready', { surface: 'desktop' }, response => {
        if (!response?.ok) console.warn('Attendance connection failed:', response?.error);
      });
    });

    socket.on('agencyData:changed', event => emit('agencyos:data-changed', event || {}));
    socket.on('agencyDice:rolled', roll => emit('agencyos:dice-rolled', { roll }));
    socket.on('agencyDice:intervened', payload => emit('agencyos:dice-intervened', payload || {}));
    socket.on('agencyDice:historyCleared', payload => emit('agencyos:dice-history-cleared', payload || {}));

    socket.on('chat:message:created', message => {
      refreshChatUnread(80);
      if (Number(message?.author?.id) === Number(state.user?.id)) return;
      const mentioned = Boolean(message?.mentionsEveryone)
        || (Array.isArray(message?.mentions) && message.mentions.some(user => Number(user.id) === Number(state.user?.id)));
      const direct = message?.channelKind === 'direct';
      if (!mentioned && !direct) return;
      const author = message?.author?.displayName || '机构人员';
      showChatNotice(
        direct && !mentioned ? `${author} 发来私密通讯` : `${author} 提及了你`,
        message?.preview || (message?.attachment ? '[图片]' : '收到一条新消息'),
        message?.channelId,
        direct ? 'direct' : 'mention'
      );
    });
    socket.on('chat:message:recalled', () => refreshChatUnread(80));
    socket.on('chat:channels:changed', () => refreshChatUnread(80));
    socket.on('chat:nudge', event => {
      openChatChannel(event?.channelId);
      showChatNotice(
        '优先通讯呼叫',
        `${event?.from?.displayName || '机构人员'} 向你发送了闪屏震动`,
        event?.channelId,
        'nudge'
      );
    });

    socket.on('attendance:prompt', openAttendancePrompt);
    socket.on('attendance:changed', payload => postAttendanceMessage({
      type: 'agencyos:attendance-changed',
      payload
    }));
    socket.on('attendance:settingsChanged', payload => postAttendanceMessage({
      type: 'agencyos:attendance-changed',
      payload
    }));

    socket.on('anomalyQuestion:opened', payload => global.AgencyAnomalyQuestions?.handleOpened(payload));
    socket.on('anomalyQuestion:resolved', payload => global.AgencyAnomalyQuestions?.handleResolved(payload));
    socket.on('anomalyQuestion:unlocked', payload => global.AgencyAnomalyQuestions?.handleUnlocked(payload));
    socket.on('connect_error', error => {
      console.warn('AgencyOS realtime connection failed:', error.message);
    });
  }

  async function enterDesktop() {
    setScreen('welcome');
    if (byId('welcomeMessage')) byId('welcomeMessage').textContent = `欢迎回来，${displayName()}`;
    await (global.AgencyOSSystemSequence?.playWelcome({
      screen: byId('welcomeScreen'),
      message: byId('welcomeMessage'),
      code: byId('welcomeCode'),
      user: state.user
    }) || Promise.resolve());
    setScreen('desktop');
    updateRoleVisibility();
    connectSocket();
    global.AgencyAnomalyQuestions?.attach({ token: state.token });
    emit('agencyos:session-ready', {
      token: state.token,
      user: state.user,
      socket: state.socket
    });
    openWindow('workbenchWindow', { refresh: true });
    const requested = requestedWindow();
    if (requested) openWindow(requested);
    if (state.user?.role === 'player' && !state.user?.agentId) openWindow('careerWindow');
    observeToastOffset();
    refreshChatUnread(0);
    global.requestAnimationFrame(fitDesktopIcons);
  }

  async function handleLogin(event) {
    event.preventDefault();
    const button = byId('loginSubmitBtn');
    const error = byId('loginError');
    if (error) error.textContent = '';
    if (button) button.disabled = true;
    try {
      const payload = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          username: byId('loginUsername')?.value.trim(),
          password: byId('loginPassword')?.value || ''
        })
      });
      saveSession(payload.token, payload.user);
      await enterDesktop();
    } catch (loginError) {
      if (error) error.textContent = loginError.message || '登录失败';
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function restoreSession() {
    state.token = localStorage.getItem(TOKEN_KEY) || '';
    if (!state.token) {
      showLogin();
      return;
    }
    try {
      const payload = await api('/api/auth/session');
      if (!payload?.user) throw new Error('登录已过期');
      state.user = payload.user;
      await enterDesktop();
    } catch (_error) {
      showLogin('登录已过期，请重新登录');
    }
  }

  async function start() {
    if (state.booted) return;
    state.booted = true;
    setupWindows();
    setupStartMenu();
    loadPublicConfig();
    updateClock();
    global.setInterval(updateClock, 30000);
    global.addEventListener('resize', fitDesktopIcons, { passive: true });
    byId('loginForm')?.addEventListener('submit', handleLogin);
    setScreen('boot');
    await (global.AgencyOSSystemSequence?.playBoot({
      code: byId('bootCode'),
      bar: byId('bootProgressBar'),
      progressText: byId('bootProgressText'),
      stageLabel: byId('bootStageLabel'),
      packetValue: byId('bootPacketValue')
    }) || Promise.resolve());
    await restoreSession();
  }

  global.AgencyOS = {
    api,
    emit,
    openWindow,
    closeWindow: id => closeWindow(typeof id === 'string' ? byId(id) : id),
    focusWindow: id => focusWindow(typeof id === 'string' ? byId(id) : id),
    get token() {
      return state.token;
    },
    get user() {
      return state.user;
    },
    get socket() {
      return state.socket;
    },
    roleLabel,
    toast,
    setChatUnread
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})(window);
