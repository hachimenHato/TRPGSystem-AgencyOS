(function () {
  'use strict';

  const AUTH_TOKEN_KEY = 'agencyOS_auth_token';
  const state = {
    token: localStorage.getItem(AUTH_TOKEN_KEY) || '',
    month: currentMonthKey(),
    page: 1,
    pageSize: 12,
    data: null,
    socket: null,
    loading: false,
    refreshTimer: null,
    confirmResolve: null
  };

  const elements = {};

  function currentMonthKey() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  }

  function localDateKey(value = new Date()) {
    const date = value instanceof Date ? value : new Date(value);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatDate(value, options = {}) {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleDateString('zh-CN', {
      year: options.short ? undefined : 'numeric',
      month: '2-digit',
      day: '2-digit'
    });
  }

  function formatTime(value, includeSeconds = false) {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleTimeString('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      second: includeSeconds ? '2-digit' : undefined,
      hour12: false
    });
  }

  function formatDuration(totalSeconds, compact = false) {
    const seconds = Math.max(0, Number(totalSeconds) || 0);
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    if (compact) return hours ? `${hours}h ${minutes}m` : `${minutes}m`;
    return `${hours} 小时 ${String(minutes).padStart(2, '0')} 分`;
  }

  function formatLate(totalSeconds) {
    const seconds = Math.max(0, Number(totalSeconds) || 0);
    if (!seconds) return '未迟到';
    const minutes = Math.max(1, Math.ceil(seconds / 60));
    return `迟到 ${minutes} 分钟`;
  }

  function statusInfo(status) {
    const map = {
      prechecked: { label: '已提前打卡', className: 'prechecked' },
      expected: { label: '未打卡', className: 'expected' },
      present: { label: '正常出勤', className: 'present' },
      late: { label: '迟到', className: 'late' },
      absent: { label: '旷工', className: 'absent' }
    };
    return map[status] || map.expected;
  }

  async function apiRequest(path, options = {}) {
    const headers = { Accept: 'application/json', ...(options.headers || {}) };
    if (state.token) headers.Authorization = `Bearer ${state.token}`;
    if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    const response = await fetch(path, { ...options, headers, credentials: 'same-origin' });
    const text = await response.text();
    let payload = {};
    try {
      payload = text ? JSON.parse(text) : {};
    } catch (_error) {
      payload = { error: '考勤接口返回了无法识别的内容' };
    }
    if (!response.ok) {
      const error = new Error(payload.error || `请求失败：${response.status}`);
      error.code = payload.code || 'REQUEST_FAILED';
      error.status = response.status;
      if (response.status === 401) window.top.location.href = '/';
      throw error;
    }
    return payload;
  }

  function cacheElements() {
    [
      'attendanceMain', 'liveDate', 'liveClock', 'attendanceUser', 'terminalState',
      'statusKicker', 'statusHeadline', 'statusDescription', 'clockMetadata',
      'checkInButton', 'checkInCaption', 'checkOutButton', 'checkOutCaption',
      'gmCommandStrip', 'gmCommandSummary', 'remindButton', 'settingsButton',
      'todayCounter', 'todayBody', 'statisticsMonth', 'statGrid', 'workChart',
      'calendarMonthLabel', 'calendarGrid', 'historyCount', 'historyHead', 'historyBody',
      'historyPageLabel', 'previousPageButton', 'nextPageButton', 'previousMonthButton',
      'nextMonthButton', 'promptDialog', 'promptTitle', 'promptMessage', 'promptMeta',
      'promptCheckInButton', 'settingsDialog', 'settingsForm', 'remindersEnabledInput',
      'initialDelayInput', 'repeatIntervalInput', 'confirmDialog', 'confirmMessage',
      'confirmCancelButton', 'confirmAcceptButton', 'toastRegion'
    ].forEach(id => { elements[id] = document.getElementById(id); });
  }

  function updateLiveClock() {
    const now = new Date();
    elements.liveDate.textContent = now.toLocaleDateString('zh-CN', {
      year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short'
    });
    elements.liveClock.textContent = now.toLocaleTimeString('zh-CN', { hour12: false });
    updateActionHighlights();
  }

  function showToast(message, kind = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast ${kind === 'error' ? 'error' : ''}`;
    toast.textContent = message;
    elements.toastRegion.appendChild(toast);
    window.setTimeout(() => toast.remove(), kind === 'error' ? 6000 : 3600);
  }

  function renderIcons() {
    window.lucide?.createIcons({ attrs: { 'stroke-width': 1.8 } });
  }

  async function loadData({ quiet = false } = {}) {
    if (state.loading) return;
    state.loading = true;
    const scrollTop = elements.attendanceMain?.scrollTop || 0;
    if (!quiet) elements.terminalState.textContent = 'SYNCING';
    try {
      state.data = await apiRequest(
        `/api/attendance/bootstrap?month=${encodeURIComponent(state.month)}&page=${state.page}&pageSize=${state.pageSize}`
      );
      render();
      if (quiet && elements.attendanceMain) elements.attendanceMain.scrollTop = scrollTop;
      elements.terminalState.textContent = 'ONLINE';
    } catch (error) {
      elements.terminalState.textContent = 'ERROR';
      showToast(error.message, 'error');
    } finally {
      state.loading = false;
    }
  }

  function scheduleRefresh(delay = 120) {
    clearTimeout(state.refreshTimer);
    state.refreshTimer = window.setTimeout(() => loadData({ quiet: true }), delay);
  }

  function render() {
    if (!state.data) return;
    const roleLabel = state.data.user.role === 'gm' ? '总经理' : '特工';
    elements.attendanceUser.textContent = `${state.data.user.displayName} · ${roleLabel}`;
    renderClockConsole();
    renderToday();
    renderStatistics();
    renderCalendar();
    renderHistory();
    renderIcons();
    updateActionHighlights();
  }

  function renderClockConsole() {
    const current = state.data.current;
    const session = current.session;
    const record = current.record;
    const isGm = current.role === 'gm';
    elements.gmCommandStrip.hidden = !isGm;
    elements.checkInButton.disabled = !current.canCheckIn;
    elements.checkOutButton.disabled = !current.canCheckOut;

    let kicker = 'AGENCY ATTENDANCE';
    let headline = '等待考勤状态';
    let description = '尚未找到可用的考勤信息。';
    let checkInCaption = '当前不可用';
    let checkOutCaption = '当前不可用';

    if (isGm) {
      if (session) {
        kicker = session.endedAt ? 'DAILY BASELINE RECORDED' : 'DAILY BASELINE ACTIVE';
        headline = session.endedAt ? '今日打卡基线已结算' : '今日打卡基线已启用';
        description = session.endedAt
          ? '结束时间已经记录。再次下班打卡会用更晚的时间更新结束基线，并重新结算今日唯一工时记录。'
          : '今日起始时间已经记录。下班打卡会建立结束基线，并把仍未登记上班卡的特工记为旷工。';
        checkInCaption = '今日起始基线已记录';
        checkOutCaption = session.endedAt ? '更新今日结束基线' : '记录今日结束基线';
      } else {
        kicker = 'GENERAL MANAGER READY';
        headline = '今日尚未设立打卡基线';
        description = '上班打卡将记录今日唯一的起始基线，并接纳今天已经提前登记的特工。';
        checkInCaption = '设立今日打卡基线';
        checkOutCaption = '尚无今日打卡基线';
      }
    } else if (current.needsBinding) {
      kicker = 'AGENT BINDING REQUIRED';
      headline = '尚未绑定可用特工';
      description = '请先返回主系统完成特工绑定，之后才能参与考勤。';
    } else if (current.checkInMode === 'makeup') {
      kicker = 'ATTENDANCE EXCEPTION';
      headline = '今日考勤记录为旷工';
      description = '总经理已经记录结束基线，但没有找到你的上班卡。现在补卡会改记为迟到；补卡后仍可登记下班卡。';
      checkInCaption = '补录上班卡';
      checkOutCaption = '请先补录上班卡';
    } else if (current.checkInMode === 'prechecked') {
      kicker = 'PRE-CHECK RECORDED';
      headline = '已提前完成上班打卡';
      description = '系统正在等待总经理设立今日基线。基线建立后，这条记录会自动归入今日考勤并记为正常出勤。';
      checkInCaption = '提前打卡已记录';
      checkOutCaption = '等待总经理设立基线';
    } else if (current.checkInMode === 'precheck') {
      kicker = 'READY FOR DAILY BASELINE';
      headline = '可以提前登记今日出勤';
      description = '总经理尚未设立今日基线。现在打上班卡可在基线建立时自动归入今日考勤。';
      checkInCaption = '提前登记出勤';
      checkOutCaption = '等待总经理设立基线';
    } else if (session && !record?.checkInAt) {
      kicker = 'CHECK-IN REQUIRED';
      headline = '今日基线已设立，你尚未打卡';
      description = '现在打卡将按总经理起始基线计算迟到。自动提醒会在打卡成功后停止。';
      checkInCaption = '立即打卡（将记迟到）';
      checkOutCaption = '请先完成上班打卡';
    } else if (record?.checkInAt && !record?.checkOutAt) {
      const status = statusInfo(record.status);
      kicker = record.status === 'late' ? 'LATE ATTENDANCE' : 'ATTENDANCE ACTIVE';
      headline = `${status.label} · 已在岗`;
      description = '你的最早上班卡已记录。满 30 分钟后，下班打卡按钮会高亮；可重复打下班卡更新最晚时间。';
      checkInCaption = '上班卡已记录';
      checkOutCaption = '完成个人下班打卡';
    } else if (record?.checkOutAt) {
      kicker = 'ATTENDANCE COMPLETE';
      headline = '今日工时已经记录';
      description = `当前工时为 ${formatDuration(record.workSeconds)}。再次下班打卡会更新最晚时间，仍只保留一条今日工时记录。`;
      checkInCaption = '上班卡已完成';
      checkOutCaption = '更新最晚下班卡';
    }

    elements.statusKicker.textContent = kicker;
    elements.statusHeadline.textContent = headline;
    elements.statusDescription.textContent = description;
    elements.checkInCaption.textContent = checkInCaption;
    elements.checkOutCaption.textContent = checkOutCaption;

    const metadata = [];
    if (session?.startedAt) metadata.push(`起始基线 ${formatDate(session.startedAt)} ${formatTime(session.startedAt)}`);
    if (session?.endedAt) metadata.push(`结束基线 ${formatDate(session.endedAt)} ${formatTime(session.endedAt)}`);
    if (record?.checkInAt) metadata.push(`最早上班卡 ${formatTime(record.checkInAt, true)}`);
    if (record?.checkOutAt) metadata.push(`最晚下班卡 ${formatTime(record.checkOutAt, true)}`);
    if (record?.status === 'late') metadata.push(formatLate(record.lateSeconds));
    if (session?.isOpen) metadata.push(`基线已持续 ${formatDuration(session.durationSeconds, true)}`);
    elements.clockMetadata.innerHTML = metadata.length
      ? metadata.map(item => `<span>${escapeHtml(item)}</span>`).join('')
      : '<span>今日尚未设立打卡基线</span>';
  }

  function updateActionHighlights() {
    if (!state.data) return;
    const current = state.data.current;
    const today = localDateKey();
    const todayCalendar = state.data.history?.calendar?.find(entry => entry.date === today);
    const lacksTodayRecord = current.checkInMode === 'makeup'
      || current.checkInMode === 'session'
      || !todayCalendar;
    elements.checkInButton.classList.toggle('attention', Boolean(current.canCheckIn && lacksTodayRecord));

    const reference = current.role === 'gm'
      ? current.session?.startedAt
      : current.record?.checkInAt;
    const elapsed = reference ? (Date.now() - new Date(reference).getTime()) / 1000 : 0;
    elements.checkOutButton.classList.toggle('attention', Boolean(current.canCheckOut && elapsed >= 1800));
  }

  function renderToday() {
    const current = state.data.current;
    if (current.role === 'gm') renderGmToday();
    else renderPlayerToday();
  }

  function renderGmToday() {
    const today = state.data.today || { agents: [] };
    const agents = Array.isArray(today.agents) ? today.agents : [];
    const checkedCount = agents.filter(agent => agent.checkedIn).length;
    const onlineCount = agents.filter(agent => agent.online).length;
    elements.todayCounter.textContent = `${checkedCount} / ${agents.length}`;
    elements.gmCommandSummary.textContent = `在线 ${onlineCount} 人 · 已打卡 ${checkedCount} 人 · 待处理 ${Math.max(0, agents.length - checkedCount)} 人`;
    elements.remindButton.disabled = !today.session || agents.every(agent => agent.checkedIn || !agent.online);
    if (!agents.length) {
      elements.todayBody.innerHTML = '<div class="empty-state">暂无绑定且可用的特工账号</div>';
      return;
    }
    elements.todayBody.innerHTML = `<div class="agent-attendance-grid">${agents.map(agent => {
      const record = agent.record;
      const info = statusInfo(record?.status);
      const classes = ['agent-attendance'];
      if (agent.checkedIn) classes.push('checked');
      if (record?.status === 'absent') classes.push('absent');
      const meta = agent.checkedIn
        ? `${formatTime(record.checkInAt)}${record.status === 'late' ? ` · ${formatLate(record.lateSeconds)}` : ''}`
        : (record?.status === 'absent' ? '结束基线已记录，仍未打卡' : '等待上班打卡');
      return `
        <article class="${classes.join(' ')}">
          <div class="agent-avatar">${escapeHtml((agent.agentName || agent.displayName || '?').slice(0, 1))}<i class="online-indicator ${agent.online ? 'online' : ''}"></i></div>
          <div class="agent-attendance-copy">
            <strong title="${escapeHtml(agent.agentName)}">${escapeHtml(agent.agentName)}</strong>
            <small>${escapeHtml(meta)}</small>
            <span class="status-label ${info.className}">${escapeHtml(info.label)}</span>
          </div>
        </article>`;
    }).join('')}</div>`;
  }

  function renderPlayerToday() {
    const current = state.data.current;
    elements.todayCounter.textContent = current.record?.checkInAt ? '已记录' : '待打卡';
    if (current.needsBinding) {
      elements.todayBody.innerHTML = '<div class="empty-state">当前账号没有可用的绑定特工，无法建立考勤记录。</div>';
      return;
    }
    const session = current.session;
    const record = current.record;
    const status = statusInfo(record?.status);
    const rows = [
      { icon: 'flag', label: '起始基线', value: session?.startedAt ? `${formatDate(session.startedAt)} ${formatTime(session.startedAt, true)}` : '等待总经理打卡' },
      { icon: 'log-in', label: '我的上班卡', value: record?.checkInAt ? `${formatDate(record.checkInAt)} ${formatTime(record.checkInAt, true)}` : '尚未记录' },
      { icon: 'log-out', label: '我的下班卡', value: record?.checkOutAt ? `${formatDate(record.checkOutAt)} ${formatTime(record.checkOutAt, true)}` : '尚未记录' },
      { icon: 'badge-check', label: '考勤结果', value: record ? `${status.label}${record.status === 'late' ? ` · ${formatLate(record.lateSeconds)}` : ''}` : '等待基线' }
    ];
    elements.todayBody.innerHTML = `<div class="personal-timeline">${rows.map(row => `
      <div class="timeline-row">
        <i data-lucide="${row.icon}" aria-hidden="true"></i>
        <strong>${escapeHtml(row.label)}</strong>
        <span>${escapeHtml(row.value)}</span>
      </div>`).join('')}</div>`;
  }

  function renderStatistics() {
    const history = state.data.history;
    const stats = history.stats || {};
    elements.statisticsMonth.textContent = history.month;
    const isGm = history.role === 'gm';
    const attendanceRate = isGm && stats.expectedCount
      ? `${Math.round((stats.checkedCount / stats.expectedCount) * 100)}%`
      : null;
    const cells = isGm ? [
      ['工作日数', stats.sessionCount || 0],
      ['机构工时', formatDuration(stats.workSeconds, true)],
      ['打卡率', attendanceRate || '—'],
      ['异常记录', (stats.lateCount || 0) + (stats.absentCount || 0)]
    ] : [
      ['出勤日数', stats.sessionCount || 0],
      ['个人工时', formatDuration(stats.workSeconds, true)],
      ['正常出勤', stats.presentCount || 0],
      ['迟到 / 旷工', `${stats.lateCount || 0} / ${stats.absentCount || 0}`]
    ];
    elements.statGrid.innerHTML = cells.map(([label, value]) => `
      <div class="stat-cell"><span>${escapeHtml(label)}</span><strong title="${escapeHtml(value)}">${escapeHtml(value)}</strong></div>
    `).join('');

    const chart = Array.isArray(history.chart) ? history.chart : [];
    if (!chart.length) {
      elements.workChart.innerHTML = '<div class="empty-chart">本月暂无工时数据</div>';
      return;
    }
    const max = Math.max(...chart.map(item => Number(item.workSeconds) || 0), 1);
    elements.workChart.innerHTML = chart.map(item => {
      const height = Math.max(3, Math.round(((Number(item.workSeconds) || 0) / max) * 72));
      const dateLabel = String(item.date || '').slice(5).replace('-', '/');
      return `<div class="chart-column" title="${escapeHtml(item.date)} · ${escapeHtml(formatDuration(item.workSeconds))}">
        <div class="chart-bar" style="height:${height}px"><span>${escapeHtml(formatDuration(item.workSeconds, true))}</span></div>
        <small>${escapeHtml(dateLabel)}</small>
      </div>`;
    }).join('');
  }

  function renderCalendar() {
    const history = state.data.history;
    const [year, month] = history.month.split('-').map(Number);
    const firstDay = new Date(year, month - 1, 1).getDay();
    const offset = (firstDay + 6) % 7;
    const days = new Date(year, month, 0).getDate();
    const byDate = new Map((history.calendar || []).map(entry => [entry.date, entry]));
    elements.calendarMonthLabel.textContent = `${year} 年 ${String(month).padStart(2, '0')} 月`;
    const cells = [];
    for (let index = 0; index < offset; index += 1) cells.push('<div class="calendar-day outside" aria-hidden="true"></div>');
    for (let day = 1; day <= days; day += 1) {
      const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const entry = byDate.get(date);
      const classes = ['calendar-day'];
      if (date === localDateKey()) classes.push('today');
      if (entry) classes.push('has-record');
      if (entry?.lateCount) classes.push('has-late');
      if (entry?.absentCount) classes.push('has-absent');
      const details = entry
        ? `<span>${entry.sessionCount || 1} 条记录</span><span>${escapeHtml(formatDuration(entry.workSeconds, true))}</span>`
        : '';
      cells.push(`<div class="${classes.join(' ')}" title="${entry ? escapeHtml(`${entry.sessionCount || 1} 条记录，${formatDuration(entry.workSeconds)}`) : ''}">
        <span class="calendar-day-number">${day}</span><span class="calendar-day-data">${details}</span>
      </div>`);
    }
    while (cells.length % 7) cells.push('<div class="calendar-day outside" aria-hidden="true"></div>');
    elements.calendarGrid.innerHTML = cells.join('');
  }

  function renderHistory() {
    const history = state.data.history;
    const isGm = history.role === 'gm';
    elements.historyCount.textContent = `${history.pagination.total} 条`;
    elements.historyPageLabel.textContent = `第 ${history.pagination.page} / ${history.pagination.pages} 页`;
    elements.previousPageButton.disabled = history.pagination.page <= 1;
    elements.nextPageButton.disabled = history.pagination.page >= history.pagination.pages;
    elements.historyHead.innerHTML = isGm
      ? '<tr><th>日期</th><th>基线时段</th><th>总时长</th><th>已打卡</th><th>迟到</th><th>旷工</th></tr>'
      : '<tr><th>日期</th><th>结果</th><th>上班卡</th><th>下班卡</th><th>工时</th><th>迟到</th></tr>';
    if (!history.entries.length) {
      elements.historyBody.innerHTML = '<tr class="empty-row"><td colspan="6">本月暂无考勤记录</td></tr>';
      return;
    }
    elements.historyBody.innerHTML = history.entries.map(entry => {
      const session = entry.session;
      if (isGm) {
        return `<tr>
          <td>${escapeHtml(session.sessionDate)}</td>
          <td>${escapeHtml(`${formatTime(session.startedAt)} - ${session.endedAt ? formatTime(session.endedAt) : '进行中'}`)}</td>
          <td>${escapeHtml(formatDuration(session.durationSeconds, true))}</td>
          <td>${entry.checkedCount} / ${entry.expectedCount}</td>
          <td>${entry.lateCount}</td>
          <td>${entry.absentCount}</td>
        </tr>`;
      }
      const record = entry.record;
      const info = statusInfo(record.status);
      return `<tr>
        <td>${escapeHtml(session.sessionDate)}</td>
        <td><span class="status-label ${info.className}">${escapeHtml(info.label)}</span></td>
        <td>${escapeHtml(formatTime(record.checkInAt, true))}</td>
        <td>${escapeHtml(formatTime(record.checkOutAt, true))}</td>
        <td>${escapeHtml(formatDuration(record.workSeconds, true))}</td>
        <td>${record.status === 'late' ? escapeHtml(formatLate(record.lateSeconds)) : '—'}</td>
      </tr>`;
    }).join('');
  }

  async function performCheck(kind, { skipConfirm = false } = {}) {
    if (state.loading) return;
    const isGmCheckout = kind === 'out' && state.data?.user?.role === 'gm';
    if (isGmCheckout && !skipConfirm) {
      const accepted = await askConfirm('下班打卡会记录或更新今日结束基线，并把仍未登记上班卡的特工记为旷工。之后仍可再次打下班卡更新结束时间。确认继续吗？');
      if (!accepted) return;
    }
    elements.checkInButton.disabled = true;
    elements.checkOutButton.disabled = true;
    try {
      const result = await apiRequest(`/api/attendance/check-${kind === 'in' ? 'in' : 'out'}`, {
        method: 'POST',
        body: '{}'
      });
      if (kind === 'in') {
        const messages = {
          precheck: '提前上班卡已记录，等待总经理开场。',
          session: result.record?.status === 'late' ? '上班卡已记录，本次出勤记为迟到。' : '上班卡已记录。',
          makeup: '补卡已记录，本次状态由旷工调整为迟到。'
        };
        showToast(messages[result.mode] || (state.data.user.role === 'gm' ? '今日打卡基线已经设立。' : '打卡成功。'));
      } else {
        showToast(state.data.user.role === 'gm' ? '今日结束基线已经更新，考勤已重新结算。' : '最晚下班卡已更新。');
      }
      elements.promptDialog.close();
      await loadData({ quiet: true });
    } catch (error) {
      showToast(error.message, 'error');
      renderClockConsole();
      updateActionHighlights();
    }
  }

  function askConfirm(message) {
    if (state.confirmResolve) state.confirmResolve(false);
    elements.confirmMessage.textContent = message;
    elements.confirmDialog.showModal();
    return new Promise(resolve => { state.confirmResolve = resolve; });
  }

  function settleConfirm(value) {
    if (!state.confirmResolve) return;
    const resolve = state.confirmResolve;
    state.confirmResolve = null;
    elements.confirmDialog.close();
    resolve(value);
  }

  function showAttendancePrompt(payload = {}) {
    elements.promptTitle.textContent = payload.kind === 'baseline-ended' ? '结束基线后仍缺少打卡' : '今日打卡基线已设立';
    elements.promptMessage.textContent = payload.message || '你尚未完成上班打卡，请立即处理。';
    elements.promptMeta.textContent = payload.manual
      ? `${payload.sentBy?.displayName || '总经理'} · 手动提醒`
      : '机构考勤服务器 · 自动提醒';
    if (!elements.promptDialog.open) elements.promptDialog.showModal();
  }

  async function remindOnlinePlayers() {
    elements.remindButton.disabled = true;
    try {
      const result = await apiRequest('/api/attendance/remind', { method: 'POST', body: '{}' });
      showToast(`已向 ${result.remindedCount} 名在线未打卡特工发送提醒。`);
    } catch (error) {
      showToast(error.message, 'error');
    } finally {
      elements.remindButton.disabled = false;
    }
  }

  function openSettings() {
    const settings = state.data.current.settings;
    elements.remindersEnabledInput.checked = Boolean(settings.remindersEnabled);
    elements.initialDelayInput.value = settings.initialPromptDelaySeconds;
    elements.repeatIntervalInput.value = (settings.repeatIntervalSeconds / 60).toFixed(settings.repeatIntervalSeconds % 60 ? 1 : 0);
    elements.settingsDialog.showModal();
  }

  async function saveSettings(event) {
    event.preventDefault();
    try {
      const payload = {
        remindersEnabled: elements.remindersEnabledInput.checked,
        initialPromptDelaySeconds: Number(elements.initialDelayInput.value),
        repeatIntervalSeconds: Math.round(Number(elements.repeatIntervalInput.value) * 60)
      };
      await apiRequest('/api/attendance/settings', { method: 'PUT', body: JSON.stringify(payload) });
      elements.settingsDialog.close();
      showToast('自动提醒设置已保存。');
      await loadData({ quiet: true });
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  function shiftMonth(offset) {
    const [year, month] = state.month.split('-').map(Number);
    const date = new Date(year, month - 1 + offset, 1);
    state.month = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    state.page = 1;
    loadData();
  }

  function connectSocket() {
    if (typeof window.io !== 'function' || state.socket) return;
    state.socket = window.io({ auth: { token: state.token } });
    state.socket.on('connect', () => {
      state.socket.emit('attendance:ready', { surface: 'app' }, response => {
        if (!response?.ok) console.warn('Attendance socket ready failed:', response?.error);
      });
    });
    state.socket.on('attendance:changed', () => scheduleRefresh(80));
    state.socket.on('attendance:onlineChanged', () => {
      if (state.data?.user?.role === 'gm') scheduleRefresh(120);
    });
    state.socket.on('attendance:settingsChanged', () => scheduleRefresh(80));
    state.socket.on('connect_error', error => console.warn('Attendance socket connection failed:', error.message));
  }

  function bindEvents() {
    elements.checkInButton.addEventListener('click', () => performCheck('in'));
    elements.checkOutButton.addEventListener('click', () => performCheck('out'));
    elements.promptCheckInButton.addEventListener('click', () => performCheck('in'));
    elements.remindButton.addEventListener('click', remindOnlinePlayers);
    elements.settingsButton.addEventListener('click', openSettings);
    elements.settingsForm.addEventListener('submit', saveSettings);
    elements.previousMonthButton.addEventListener('click', () => shiftMonth(-1));
    elements.nextMonthButton.addEventListener('click', () => shiftMonth(1));
    elements.previousPageButton.addEventListener('click', () => {
      state.page = Math.max(1, state.page - 1);
      loadData();
    });
    elements.nextPageButton.addEventListener('click', () => {
      state.page += 1;
      loadData();
    });
    elements.confirmCancelButton.addEventListener('click', () => settleConfirm(false));
    elements.confirmAcceptButton.addEventListener('click', () => settleConfirm(true));
    document.querySelectorAll('[data-dialog-close]').forEach(button => {
      button.addEventListener('click', () => document.getElementById(button.dataset.dialogClose)?.close());
    });
    window.addEventListener('message', event => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type === 'agencyos:attendance-prompt') showAttendancePrompt(event.data.payload || {});
      if (event.data?.type === 'agencyos:attendance-changed') scheduleRefresh(50);
    });
    window.addEventListener('beforeunload', () => state.socket?.disconnect());
  }

  async function initialize() {
    cacheElements();
    bindEvents();
    updateLiveClock();
    window.setInterval(updateLiveClock, 1000);
    renderIcons();
    connectSocket();
    await loadData();
  }

  document.addEventListener('DOMContentLoaded', initialize);
})();
