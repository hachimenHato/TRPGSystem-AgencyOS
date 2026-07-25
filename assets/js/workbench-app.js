(function initAgencyWorkbench(global) {
  'use strict';

  const AGENT_SELECTION_LIMIT = 4;
  const MAIL_PAGE_SIZE = 12;
  const LIFECYCLE_LABELS = {
    active: '现役',
    resting: '休整',
    retired: '退役',
    dead: '死亡',
    pending: '待定',
    contained: '收容'
  };
  const MISSION_TYPE_LABELS = {
    anomaly_recovery: '异常体回收',
    cleanup: '清扫行动',
    market_disruption: '市场破坏',
    other: '其他'
  };
  const AGENCY_TITLES = [
    '见习生',
    '专员',
    '高级专员',
    '助理总监',
    '总监',
    '地区总监',
    '副总裁',
    '高级副总裁',
    '执行副总裁',
    '主席'
  ];
  const AGENCY_RATINGS = [
    '评级良好',
    '有待改进',
    '亟待改进',
    '那个员工',
    '独自午餐',
    '被动攻击的目标',
    '未被邀请参加派对',
    '我们曾对你寄予厚望',
    '尚有改变的时间',
    '请不要这么做'
  ];
  const ARC_TRACK_HELP = {
    职能: '标记职能轨道可提高资质保证上限；获得任务 MVP 时可额外标记一格。',
    现实: '标记现实轨道可提升一段关系的连结；未获 MVP 且未进入察看期时也可提升连结。',
    异常: '标记异常轨道时选择练习或为人所知；进入察看期时可额外标记一格。'
  };
  const state = {
    user: null,
    statuses: null,
    arcReference: null,
    careerReference: null,
    manualConfig: null,
    items: [],
    currentMission: null,
    missionReports: [],
    mail: [],
    siphonAccess: { visible: false, bypassPassword: false },
    selectedAgents: new Set(),
    openDossierTabs: new Map(),
    selectedMissionId: '',
    selectedMailId: '',
    mailPage: 1,
    mailFilter: '',
    loading: false
  };

  function byId(id) {
    return document.getElementById(id);
  }

  function asText(value) {
    if (value == null) return '';
    if (typeof value === 'string') return value.trim();
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    return '';
  }

  function asNumber(value, fallback = 0) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }

  function clamp(value, minimum, maximum) {
    return Math.min(maximum, Math.max(minimum, Math.trunc(asNumber(value))));
  }

  function asList(value) {
    if (Array.isArray(value)) return value;
    if (typeof value !== 'string') return [];
    return value.split(/[、/；;,\n]+/).map(item => item.trim()).filter(Boolean);
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function sanitizeArchiveHtml(value) {
    const source = asText(value);
    if (!source) return '';
    const template = document.createElement('template');
    template.innerHTML = source;
    const allowedTags = new Set([
      'DIV', 'SPAN', 'P', 'STRONG', 'B', 'EM', 'I', 'BR',
      'UL', 'OL', 'LI', 'H1', 'H2', 'H3', 'H4', 'HR'
    ]);
    const allowedClasses = new Set([
      'ta-report-header',
      'ta-report-logo',
      'ta-report-doc-type',
      'ta-report-meta',
      'ta-report-section',
      'ta-report-section-title',
      'ta-report-body',
      'ta-report-note',
      'ta-report-divider',
      'bullet',
      'redacted'
    ]);

    function cleanNode(node) {
      if (node.nodeType === Node.TEXT_NODE) return document.createTextNode(node.textContent || '');
      if (node.nodeType !== Node.ELEMENT_NODE) return document.createDocumentFragment();

      const children = [...node.childNodes].map(cleanNode);
      if (!allowedTags.has(node.tagName)) {
        const fragment = document.createDocumentFragment();
        children.forEach(child => fragment.append(child));
        return fragment;
      }

      const clean = document.createElement(node.tagName.toLowerCase());
      const classes = [...node.classList].filter(className => allowedClasses.has(className));
      if (classes.length) clean.className = classes.join(' ');
      children.forEach(child => clean.append(child));
      return clean;
    }

    const result = document.createElement('div');
    [...template.content.childNodes].forEach(node => result.append(cleanNode(node)));
    return result.innerHTML;
  }

  function safeImageUrl(value) {
    const text = asText(value);
    if (!text) return '';
    if (/^(?:https?:|data:image\/|\/)/i.test(text)) return text;
    return '';
  }

  function profileImageUrl(record) {
    return safeImageUrl(
      record?.profilePic
      || record?.profileImage
      || record?.avatarUrl
      || record?.avatar
      || record?.imageUrl
      || record?.头像
    );
  }

  function initials(value, fallback = 'TA') {
    const text = asText(value);
    if (!text) return fallback;
    return [...text].slice(0, 2).join('').toUpperCase();
  }

  function namedText(value, fallbackName = '') {
    if (value && typeof value === 'object') {
      return {
        name: asText(value.name || value.名称) || fallbackName,
        description: asText(value.description ?? value.text ?? value.说明)
      };
    }
    const text = asText(value);
    return { name: fallbackName || text, description: text };
  }

  function lifecycle(agent) {
    return asText(agent?.lifecycleStatus) || (agent?.disabled ? 'contained' : 'active');
  }

  function isContained(agent) {
    return lifecycle(agent) === 'contained' || Boolean(agent?.disabled);
  }

  function visibleAgents() {
    const agents = Array.isArray(state.statuses?.agents) ? state.statuses.agents : [];
    return state.user?.role === 'gm' ? agents : agents.filter(agent => !isContained(agent));
  }

  function ownedAgent(agent) {
    return state.user?.role === 'player'
      && state.user?.agentId
      && String(agent?.id) === String(state.user.agentId);
  }

  function findReference(group, choice) {
    const key = asText(choice);
    if (!key) return null;
    return asList(state.arcReference?.[group]).find(entry => (
      asText(entry?.id) === key
      || asText(entry?.name) === key
      || asText(entry?.choice) === key
    )) || null;
  }

  function arcData(agent, group) {
    return agent?.arc?.[group] && typeof agent.arc[group] === 'object' ? agent.arc[group] : {};
  }

  function arcReference(agent, group) {
    return findReference(group, arcData(agent, group).choice);
  }

  function agencyTitle(agent) {
    const titles = asList(state.careerReference?.agencyTitles).length
      ? asList(state.careerReference.agencyTitles)
      : AGENCY_TITLES;
    const marked = clamp(agent?.wallTracks?.职能?.marked, 0, 30);
    const index = marked <= 1 ? 0 : Math.min(1 + Math.floor((marked - 2) / 3), titles.length - 1);
    return asText(titles[index]) || '未定职级';
  }

  function agencyRating(agent) {
    const marked = clamp(agent?.wallTracks?.异常?.marked, 0, 30);
    const index = marked <= 1 ? 0 : Math.min(1 + Math.floor((marked - 2) / 3), AGENCY_RATINGS.length - 1);
    return AGENCY_RATINGS[index] || '—';
  }

  function formatDate(value) {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return asText(value).slice(0, 10) || '—';
    return date.toLocaleDateString('zh-CN', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    });
  }

  function formatDateTime(value) {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return asText(value);
    return date.toLocaleString('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function descriptionHtml(value) {
    return escapeHtml(asText(value) || '暂无说明')
      .replace(/\n/g, '<br>')
      .replace(/成功时/g, '<span class="arc-outcome-label">成功时</span>')
      .replace(/失败时/g, '<span class="arc-outcome-label">失败时</span>');
  }

  async function fetchResource(path) {
    return global.AgencyOS.api(path);
  }

  function setStatus(message, kind = '') {
    const element = byId('workbenchStatusLine');
    if (!element) return;
    element.textContent = message;
    element.dataset.kind = kind;
  }

  async function loadAll() {
    if (!state.user || state.loading) return;
    state.loading = true;
    setStatus('正在同步机构档案…');
    try {
      const [
        statuses,
        arcReferenceData,
        careerReferenceData,
        manualConfig,
        items,
        currentMissionPayload,
        reports,
        mail,
        siphonAccess
      ] = await Promise.all([
        fetchResource('/api/statuses'),
        fetchResource('/api/arc-reference').catch(() => ({ 异常: [], 现实: [], 职能: [] })),
        fetchResource('/api/data/career-reference').catch(() => ({})),
        fetchResource('/api/manual/config').catch(() => ({ trackTagSlots: {} })),
        fetchResource('/api/items').catch(() => []),
        fetchResource('/api/current-mission').catch(() => ({ mission: null })),
        fetchResource('/api/missions').catch(() => ({ missions: [] })),
        fetchResource('/api/in-mail').catch(() => ({ emails: [] })),
        fetchResource('/api/siphon/access').catch(() => ({ visible: state.user?.role === 'gm', bypassPassword: false }))
      ]);
      state.statuses = statuses || { agency: {}, gm: {}, agents: [] };
      state.arcReference = arcReferenceData || {};
      state.careerReference = careerReferenceData || {};
      state.manualConfig = manualConfig || { trackTagSlots: {} };
      state.items = Array.isArray(items) ? items : asList(items?.items);
      state.currentMission = currentMissionPayload?.mission || null;
      state.missionReports = asList(reports?.missions);
      state.mail = normalizeMail(mail);
      state.siphonAccess = siphonAccess || { visible: false, bypassPassword: false };
      reconcileSelection(true);
      renderAll();
      await global.AgencyDiceController?.loadHistory?.();
      setStatus(`档案同步完成 · ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`);
    } catch (error) {
      setStatus(error.message || '机构档案加载失败', 'error');
      byId('agentCardRow').innerHTML = `<div class="workbench-empty">${escapeHtml(error.message || '机构档案加载失败')}</div>`;
    } finally {
      state.loading = false;
    }
  }

  function normalizeMail(payload) {
    if (Array.isArray(payload)) return payload;
    if (Array.isArray(payload?.emails)) return payload.emails;
    if (payload?.email && typeof payload.email === 'object') return [payload.email];
    return [];
  }

  function reconcileSelection(selectOwned = false) {
    const agents = visibleAgents();
    const validIds = new Set(agents.map(agent => String(agent.id)));
    [...state.selectedAgents].forEach(id => {
      if (!validIds.has(String(id))) state.selectedAgents.delete(id);
    });
    if (selectOwned && state.user?.role === 'player' && state.user.agentId && validIds.has(String(state.user.agentId))) {
      state.selectedAgents.clear();
      state.selectedAgents.add(String(state.user.agentId));
    }
  }

  function renderAll() {
    renderSession();
    renderMissionSummary();
    renderAgencySidebar();
    renderAgentPicker();
    renderAgents();
    renderMailBadge();
    renderMailApp();
    renderSiphonButton();
    renderCommendationApp();
    renderChaosApp();
  }

  function renderSession() {
    const name = byId('sessionUserName');
    const role = byId('sessionUserRole');
    const avatar = byId('sessionUserAvatar');
    if (name) name.textContent = asText(state.user?.displayName || state.user?.username) || '未登录';
    if (role) role.textContent = state.user?.role === 'gm' ? '总经理' : '特工';
    if (avatar) {
      const image = profileImageUrl(state.user);
      avatar.innerHTML = image
        ? `<img src="${escapeHtml(image)}" alt="">`
        : `<span>${escapeHtml(initials(state.user?.displayName || state.user?.username, '?'))}</span>`;
    }
  }

  function renderMissionSummary() {
    const mission = state.currentMission || {};
    const name = byId('currentMissionName');
    const code = byId('currentMissionCode');
    const date = byId('currentMissionDate');
    const detail = byId('currentMissionPopover');
    if (name) name.textContent = asText(mission.name) || '暂无当前任务';
    if (code) code.textContent = asText(mission.code) || 'UNASSIGNED';
    if (date) date.textContent = `计划日期：${formatDate(mission.plannedDate)}`;
    if (!detail) return;
    const optional = mission.optionalTotal > 0
      ? `完成 ${clamp(mission.optionalCompleted, 0, 999)} / ${clamp(mission.optionalTotal, 0, 999)} 个可选目标 · 奖励 +${asNumber(mission.optionalReward)} 嘉奖`
      : '未配置可选目标';
    const rows = [
      ['当前任务', asText(mission.name) || '—'],
      ['任务代号', asText(mission.code) || '—'],
      ['类型', MISSION_TYPE_LABELS[mission.type] || '其他'],
      ['计划日期', formatDate(mission.plannedDate)],
      ['主要目标', asText(mission.primaryObjective) || '—'],
      ['可选目标', optional]
    ];
    detail.innerHTML = `<div class="workbench-mission-detail-grid">${rows.map(([label, value]) => (
      `<span>${escapeHtml(label)}</span><span>${escapeHtml(value)}</span>`
    )).join('')}</div>`;
  }

  function renderAgencySidebar() {
    const agency = state.statuses?.agency || {};
    const gm = state.statuses?.gm || {};
    const metrics = [
      ['混沌值', agency.混沌值 ?? state.currentMission?.chaos ?? '—'],
      ['散逸端', agency.散逸端 ?? state.currentMission?.looseEnds ?? '—'],
      ['现实稳定度', agency.现实稳定度 ?? '—'],
      ['分部名', agency.分部名 || agency.branchName || '—']
    ];
    if (byId('agencyMetrics')) {
      byId('agencyMetrics').innerHTML = metrics.map(([label, value]) => (
        `<span>${escapeHtml(label)}</span><span>${escapeHtml(value)}</span>`
      )).join('');
    }
    if (byId('gmSummary')) {
      const gmImage = profileImageUrl(gm);
      byId('gmSummary').innerHTML = `
        <span class="gm-summary-avatar">
          ${gmImage
            ? `<img src="${escapeHtml(gmImage)}" alt="">`
            : `<span>${escapeHtml(initials(gm.name || gm.姓名, 'GM'))}</span>`}
        </span>
        <span class="gm-summary-copy">
          <strong>${escapeHtml(gm.name || gm.姓名 || '未配置')}</strong>
          <small>${escapeHtml(gm.aka || gm.AKA || 'GENERAL MANAGER')}</small>
        </span>
      `;
    }
    const news = asList(state.statuses?.news || state.statuses?.机构动态 || agency.news);
    if (byId('agencyNewsList')) {
      byId('agencyNewsList').innerHTML = news.length
        ? news.map(item => {
            const text = typeof item === 'object'
              ? asText(item.content || item.text || item.title)
              : asText(item);
            const date = typeof item === 'object'
              ? formatDate(item.date || item.createdAt || item.created_at || item.updatedAt)
              : '';
            return `
              <div class="agency-news-item">
                ${date && date !== '—' ? `<time>${escapeHtml(date)}</time>` : ''}
                <span>${escapeHtml(text)}</span>
              </div>
            `;
          }).join('')
        : '<div class="agency-news-item">暂无机构动态</div>';
    }
  }

  function renderAgentPicker() {
    const menu = byId('agentPickerMenu');
    const count = byId('agentPickerCount');
    const label = byId('agentPickerLabel');
    if (!menu) return;
    const agents = visibleAgents();
    menu.innerHTML = agents.map(agent => {
      const id = String(agent.id);
      const selected = state.selectedAgents.has(id);
      const disabled = !selected && state.selectedAgents.size >= AGENT_SELECTION_LIMIT;
      return `
        <label class="agent-picker-option">
          <input type="checkbox" data-agent-id="${escapeHtml(id)}" ${selected ? 'checked' : ''} ${disabled ? 'disabled' : ''}>
          <span>${escapeHtml(agent.name || '未命名特工')}${agent.aka ? ` · ${escapeHtml(agent.aka)}` : ''}</span>
          ${ownedAgent(agent) ? '<b class="owned-agent-mark">【我】</b>' : ''}
        </label>
      `;
    }).join('');
    menu.querySelectorAll('[data-agent-id]').forEach(input => {
      input.addEventListener('change', () => {
        const id = String(input.dataset.agentId);
        if (input.checked) {
          if (state.selectedAgents.size < AGENT_SELECTION_LIMIT) state.selectedAgents.add(id);
        } else {
          state.selectedAgents.delete(id);
        }
        renderAgentPicker();
        renderAgents();
      });
    });
    if (count) count.textContent = state.selectedAgents.size ? `${state.selectedAgents.size} / ${AGENT_SELECTION_LIMIT}` : '全部';
    if (label) {
      const selected = agents.filter(agent => state.selectedAgents.has(String(agent.id)));
      label.textContent = selected.length === 1
        ? `${selected[0].name || '未命名'}${ownedAgent(selected[0]) ? '【我】' : ''}`
        : selected.length > 1
          ? `已选择 ${selected.length} 名特工`
          : '选择特工';
    }
  }

  function renderAgents() {
    const row = byId('agentCardRow');
    if (!row) return;
    const selected = visibleAgents().filter(agent => state.selectedAgents.has(String(agent.id)));
    if (!selected.length) {
      row.innerHTML = `
        <div class="workbench-empty workbench-tech-idle">
          <div class="workbench-idle-visual" aria-hidden="true">
            <svg class="workbench-idle-sigil" viewBox="0 0 240 240" focusable="false">
              <g class="workbench-idle-axes">
                <line x1="120" y1="120" x2="120" y2="28"></line>
                <line x1="120" y1="120" x2="120" y2="28" transform="rotate(120 120 120)"></line>
                <line x1="120" y1="120" x2="120" y2="28" transform="rotate(240 120 120)"></line>
              </g>
              <g class="workbench-idle-rings">
                <polygon class="workbench-idle-ring ring-outer" points="120,20 206.603,170 33.397,170"></polygon>
                <polygon class="workbench-idle-ring ring-middle" points="120,50 180.622,155 59.378,155"></polygon>
                <polygon class="workbench-idle-ring ring-inner" points="120,78 156.373,141 83.627,141"></polygon>
              </g>
              <g class="workbench-idle-nodes">
                <polygon class="workbench-idle-node node-one" points="120,10 129,25.588 111,25.588"></polygon>
                <polygon class="workbench-idle-node node-two" points="120,10 129,25.588 111,25.588" transform="rotate(120 120 120)"></polygon>
                <polygon class="workbench-idle-node node-three" points="120,10 129,25.588 111,25.588" transform="rotate(240 120 120)"></polygon>
              </g>
              <polygon class="workbench-idle-core" points="120,92 144.249,134 95.751,134"></polygon>
              <polygon class="workbench-idle-scan" points="120,20 206.603,170 33.397,170"></polygon>
            </svg>
          </div>
          <div class="workbench-idle-copy">
            <strong>等待调阅特工档案</strong>
            <p>PERSONNEL ARCHIVE CHANNEL / STANDBY</p>
            <span>身份索引已同步 · 认知滤网在线 · 可同时调阅 ${AGENT_SELECTION_LIMIT} 份档案</span>
          </div>
        </div>
      `;
      return;
    }
    row.innerHTML = selected.map(renderAgentDossier).join('');
    row.querySelectorAll('[data-agent-tab]').forEach(button => {
      button.addEventListener('click', () => {
        const dossier = button.closest('[data-agent-dossier]');
        const id = dossier?.dataset.agentDossier;
        const tab = button.dataset.agentTab;
        if (!dossier || !id || !tab) return;
        state.openDossierTabs.set(id, tab);
        dossier.querySelectorAll('[data-agent-tab]').forEach(item => item.classList.toggle('active', item.dataset.agentTab === tab));
        dossier.querySelectorAll('[data-agent-panel]').forEach(panel => { panel.hidden = panel.dataset.agentPanel !== tab; });
      });
    });
  }

  function renderAgentDossier(agent) {
    const id = String(agent.id);
    const activeTab = state.openDossierTabs.get(id) || 'overview';
    const tabs = [
      ['overview', '档案'],
      ['arc', '异常/现实/职能'],
      ['tracks', '轨道'],
      ['onboarding', '问卷']
    ];
    const image = profileImageUrl(agent);
    return `
      <article class="agent-dossier" data-agent-dossier="${escapeHtml(id)}">
        <header class="agent-dossier-header">
          <span class="agent-profile">
            ${image
              ? `<img src="${escapeHtml(image)}" alt="${escapeHtml(agent.name || '特工头像')}">`
              : `<span>${escapeHtml(initials(agent.name, 'TA'))}</span>`}
          </span>
          <span class="agent-dossier-identity">
            <strong class="agent-dossier-name">${escapeHtml(agent.name || '未命名特工')}${ownedAgent(agent) ? '【我】' : ''}</strong>
            <span class="agent-dossier-aka">${escapeHtml(agent.aka || agent.pronouns || agent.人称代词 || 'AGENT FILE')}</span>
            <span class="agent-arc-stripe">
              ${arcBadge('异常', arcData(agent, '异常').choice)}
              ${arcBadge('现实', arcData(agent, '现实').choice)}
              ${arcBadge('职能', arcData(agent, '职能').choice)}
            </span>
          </span>
          ${renderAgentMechanismBadges(agent)}
        </header>
        <div class="agent-dossier-status">
          ${statusCell('机构头衔', agencyTitle(agent))}
          ${statusCell('机构评级', agencyRating(agent))}
          ${statusCell('状态', LIFECYCLE_LABELS[lifecycle(agent)] || '待定')}
          ${statusCell('过载', clamp(agent.过载, 0, 999), 'agent-overload')}
          ${statusCell('嘉奖', clamp(agent.嘉奖, 0, 999))}
          ${statusCell('申诫', clamp(agent.申诫, 0, 999))}
          ${statusCell('MVP', clamp(agent.mvp ?? agent.MVP, 0, 999))}
          ${statusCell('察看期', clamp(agent.察看期, 0, 999))}
        </div>
        <nav class="agent-dossier-tabs">
          ${tabs.map(([key, label]) => `<button type="button" class="agent-dossier-tab${activeTab === key ? ' active' : ''}" data-agent-tab="${key}">${label}</button>`).join('')}
        </nav>
        <div class="agent-dossier-content">
          <section data-agent-panel="overview" ${activeTab === 'overview' ? '' : 'hidden'}>${renderAgentOverview(agent)}</section>
          <section data-agent-panel="arc" ${activeTab === 'arc' ? '' : 'hidden'}>${renderAgentArc(agent)}</section>
          <section data-agent-panel="tracks" ${activeTab === 'tracks' ? '' : 'hidden'}>${renderAgentTracks(agent)}</section>
          <section data-agent-panel="onboarding" ${activeTab === 'onboarding' ? '' : 'hidden'}>${renderAgentOnboarding(agent)}</section>
        </div>
      </article>
    `;
  }

  function arcBadge(group, value) {
    return `<span class="agent-arc-badge arc-${group}"><b>${escapeHtml(group)}</b><span>${escapeHtml(asText(value) || '未配置')}</span></span>`;
  }

  function renderAgentMechanismBadges(agent) {
    const badges = [];
    if (agent.flag || agent.redFlag || agent.红旗) {
      badges.push('<span class="agent-mechanism-badge badge-flag" title="红旗"><i></i><b>红旗</b></span>');
    }
    if (agent.socks || agent.sock || agent.袜子) {
      badges.push('<span class="agent-mechanism-badge badge-socks" title="袜子"><i></i><b>袜子</b></span>');
    }
    return badges.length ? `<span class="agent-mechanism-badges">${badges.join('')}</span>` : '';
  }

  function statusCell(label, value, className = '') {
    return `<div><span>${escapeHtml(label)}</span><strong class="${className}">${escapeHtml(value ?? '—')}</strong></div>`;
  }

  function renderAgentOverview(agent) {
    const rows = [
      ['姓名', agent.name || '—'],
      ['代号', agent.aka || '—'],
      ['称谓代词', agent.pronouns || agent.人称代词 || '—'],
      ['档案编号', agent.id || '—'],
      ['生命周期', LIFECYCLE_LABELS[lifecycle(agent)] || '待定'],
      ['总经理额外授权', asList(agent.manualUnlockTags).join('、') || '—'],
      ['已解锁高墙标记', asList(agent.unlockedHighWallTags).join('、') || '—']
    ];
    const stats = [...new Set([
      ...Object.keys(agent.qa || {}),
      ...Object.keys(agent.qaCurrent || {})
    ])];
    return `
      ${section('身份记录', `<div class="agent-info-grid">${rows.map(([label, value]) => `<span>${escapeHtml(label)}</span><span>${escapeHtml(value)}</span>`).join('')}</div>`)}
      ${section('QA 资源表', renderQaTable(agent, stats))}
      ${section('三角档案', `
        <div class="agent-info-grid">
          <span>异常</span><span>${escapeHtml(arcData(agent, '异常').choice || '—')}</span>
          <span>现实</span><span>${escapeHtml(arcData(agent, '现实').choice || '—')}</span>
          <span>职能</span><span>${escapeHtml(arcData(agent, '职能').choice || '—')}</span>
        </div>
      `)}
      ${section('申领物', renderInventory(agent))}
    `;
  }

  function renderQaTable(agent, stats) {
    if (!stats.length) return '<div>暂无 QA 资质数据</div>';
    return `
      <table class="qa-table">
        <thead><tr><th>资质</th><th>当前</th><th>上限</th></tr></thead>
        <tbody>
          ${stats.map(stat => {
            const maximum = clamp(agent.qa?.[stat], 0, 99);
            const current = clamp(agent.qaCurrent?.[stat] ?? maximum, 0, maximum);
            return `<tr><td>${escapeHtml(stat)}</td><td>${current}</td><td>${maximum}</td></tr>`;
          }).join('')}
        </tbody>
      </table>
      <div class="agent-info-grid" style="margin-top:5px"><span>剩余点数</span><span>${clamp(agent.qaPoints ?? agent.totalGrowthPoints, 0, 999)}</span></div>
    `;
  }

  function section(title, body) {
    return `<section class="agent-section"><div class="agent-section-title">${escapeHtml(title)}</div><div class="agent-section-body">${body}</div></section>`;
  }

  function renderAgentArc(agent) {
    return [
      section(`异常 · ${asText(arcData(agent, '异常').choice) || '未配置'}`, renderAnomaly(agent)),
      section(`现实 · ${asText(arcData(agent, '现实').choice) || '未配置'}`, renderReality(agent)),
      section(`职能 · ${asText(arcData(agent, '职能').choice) || '未配置'}`, renderCompetency(agent))
    ].join('');
  }

  function renderAnomaly(agent) {
    const arc = arcData(agent, '异常');
    const reference = arcReference(agent, '异常') || {};
    const stored = asList(arc.abilities);
    const referenceAbilities = asList(reference.abilities);
    const abilities = stored.length ? stored : referenceAbilities;
    if (!abilities.length) return '<div>暂无异常能力记录</div>';
    return abilities.map((entry, index) => {
      const value = typeof entry === 'string' ? { name: entry } : entry || {};
      const fallback = referenceAbilities.find(item => asText(item?.name) === asText(value.name)) || referenceAbilities[index] || {};
      const ability = { ...fallback, ...value };
      const known = ability.wellKnown || {};
      return `
        <details class="arc-summary">
          <summary>${escapeHtml(ability.name || `能力 ${index + 1}`)}${ability.已练习 ? ' · 已练习' : ''}</summary>
          <div class="arc-summary-copy">${descriptionHtml(ability.description || ability.text)}</div>
          <div class="well-known-row">
            <span>为人所知 A</span>${knownBoxes(known.a)}
            <span>B</span>${knownBoxes(known.b)}
          </div>
        </details>
      `;
    }).join('');
  }

  function knownBoxes(value) {
    const count = clamp(value, 0, 3);
    return Array.from({ length: 3 }, (_, index) => `<span class="well-known-box${index < count ? ' is-filled' : ''}"></span>`).join('');
  }

  function renderReality(agent) {
    const arc = arcData(agent, '现实');
    const reference = arcReference(agent, '现实') || {};
    const trigger = namedText(arc.现实触发器 || reference.现实触发器, '现实触发器');
    const relief = namedText(arc.过载解除 || reference.过载解除, '过载解除');
    const relationships = asList(arc.关系);
    return `
      ${namedFeature(trigger)}
      ${namedFeature(relief)}
      <div class="reality-split-record">
        <div class="reality-split-head"><strong>割裂进度</strong><span>${clamp(arc.割裂进度, 0, 4)} / 4</span></div>
        ${renderCellProgress(arc.割裂进度, 4, 'reality-split-track', true)}
        <div class="reality-source"><span>对象源头</span><strong>${escapeHtml(arc.对象源头 || '—')}</strong></div>
      </div>
      ${relationships.length ? relationships.map((entry, index) => {
        const relationship = typeof entry === 'string' ? { name: entry } : entry || {};
        const link = clamp(relationship.closeness ?? relationship.link, 0, 9);
        return `
          <div class="relationship-row">
            <strong>${escapeHtml(relationship.name || relationship.person || `关系人 ${index + 1}`)}</strong>
            ${relationship.actor ? `<div>关系人：${escapeHtml(relationship.actor)}</div>` : ''}
            ${relationship.description ? `<div>${escapeHtml(relationship.description)}</div>` : ''}
            <div class="relationship-link"><span>连结 ${link} / 9</span>${renderCellProgress(link, 9, 'relationship-link-track')}</div>
            ${relationship.benefitActive && relationship.benefit
              ? `<div><b>收益名称：</b>${escapeHtml(relationship.benefit)}</div>`
              : ''}
            ${relationship.benefitActive && (relationship.benefitDescription || relationship.bonus)
              ? `<div><b>收益描述：</b>${escapeHtml(relationship.benefitDescription || relationship.bonus)}</div>`
              : ''}
          </div>
        `;
      }).join('') : '<div>暂无人际关系记录</div>'}
    `;
  }

  function renderCellProgress(value, maximum, className = '', terminal = false) {
    const count = clamp(value, 0, maximum);
    const cells = Array.from({ length: maximum }, (_, index) => (
      `<span class="progress-cell${index < count ? ' filled' : ''}${index === 2 && index < count && terminal ? ' warning' : ''}">${index + 1}</span>`
    )).join('<i class="progress-connector"></i>');
    return `<div class="cell-progress ${className}"><i class="progress-start"></i><i class="progress-connector"></i>${cells}${terminal ? `<i class="progress-connector"></i><i class="progress-terminal${count >= maximum ? ' failed' : ''}">×</i>` : ''}</div>`;
  }

  function namedFeature(value) {
    if (!value.name && !value.description) return '';
    return `
      <details class="arc-summary" open>
        <summary>${escapeHtml(value.name || '未命名条目')}</summary>
        <div class="arc-summary-copy">${descriptionHtml(value.description)}</div>
      </details>
    `;
  }

  function renderCompetency(agent) {
    const arc = arcData(agent, '职能');
    const reference = arcReference(agent, '职能') || {};
    const directive = namedText(arc.首要指令 || reference.首要指令, '首要指令');
    const permitted = asList(arc.许可行为).length ? asList(arc.许可行为) : asList(reference.许可行为);
    const initial = arc.初始申领物 || reference.初始申领物;
    return `
      ${namedFeature(directive)}
      <details class="arc-summary" open>
        <summary>许可行为</summary>
        <div class="arc-summary-copy">${permitted.length ? permitted.map(item => `• ${escapeHtml(asText(item))}`).join('<br>') : '暂无许可行为记录'}</div>
      </details>
      <details class="arc-summary" open>
        <summary>初始申领物</summary>
        <div class="arc-summary-copy">${initial ? renderSingleItem(initial) : '无'}</div>
      </details>
    `;
  }

  function resolveItem(raw) {
    const snapshot = typeof raw === 'string' ? { name: raw } : { ...(raw || {}) };
    const name = asText(snapshot.name || snapshot.名称);
    const catalogId = asText(snapshot.catalogItemId || snapshot.itemId);
    const catalog = state.items.find(item => (
      (catalogId && String(item.id) === catalogId)
      || (name && asText(item.name) === name)
    ));
    return catalog ? { ...catalog, ...snapshot, name: name || catalog.name } : { ...snapshot, name };
  }

  function renderSingleItem(raw) {
    const item = resolveItem(raw);
    const image = safeImageUrl(item.imageUrl);
    return `
      <div class="inventory-row">
        ${image ? `<img src="${escapeHtml(image)}" alt="${escapeHtml(item.imageAlt || item.name || '申领物')}">` : ''}
        <strong>${escapeHtml(item.name || '未命名申领物')}</strong>
        ${item.sourceAttribution ? `<div>来源归属：${escapeHtml(item.sourceAttribution)}</div>` : ''}
        ${item.description ? `<div>${escapeHtml(item.description)}</div>` : ''}
        ${item.notes ? `<div>机构备注：${escapeHtml(item.notes)}</div>` : ''}
      </div>
    `;
  }

  function renderInventory(agent) {
    const initial = arcData(agent, '职能').初始申领物 || arcReference(agent, '职能')?.初始申领物;
    const items = [...asList(agent.申领物 || agent.inventory)];
    const initialName = namedText(initial).name;
    if (initial && !items.some(item => namedText(item).name === initialName)) items.unshift(initial);
    return items.length ? items.map(renderSingleItem).join('') : '<div>当前档案无申领物记录</div>';
  }

  function renderAgentTracks(agent) {
    const groups = ['职能', '现实', '异常'];
    return section('高墙记录轨道', groups.map(group => {
      const track = agent.wallTracks?.[group] || {};
      const marked = clamp(track.marked, 0, 30);
      const struck = clamp(track.struck, 0, 30);
      const tags = state.manualConfig?.trackTagSlots?.[group] || {};
      return `
        <div class="arc-track arc-track-${group}">
          <div class="arc-track-head"><span>${group}</span><span>${marked} 标记 / ${struck} 划除</span></div>
          <p class="arc-track-help">${ARC_TRACK_HELP[group]}</p>
          <div class="arc-track-cells" role="img" aria-label="${group}轨道，标记 ${marked}，划除 ${struck}">
            ${Array.from({ length: 30 }, (_, index) => {
              const classes = ['arc-track-cell'];
              if (index < marked) classes.push('filled');
              if (index >= 30 - struck) classes.push('struck');
              return `<span class="arc-track-node"><span class="${classes.join(' ')}" title="${group} 第 ${index + 1} 格${tags[index] ? ` · ${tags[index]}` : ''}">${escapeHtml(tags[index] || '')}</span>${index < 29 ? '<i class="arc-track-connector"></i>' : ''}</span>`;
            }).join('')}
          </div>
        </div>
      `;
    }).join(''));
  }

  function renderAgentOnboarding(agent) {
    const onboarding = agent.入职问卷 && typeof agent.入职问卷 === 'object' ? agent.入职问卷 : {};
    const ignoredKeys = new Set(['realityQuestions']);
    const labels = {
      badgeName: '姓名',
      badgePronouns: '称谓代词',
      anomalyContact: '异常接触记录',
      agencyFound: '机构接触记录',
      manifestation: '能力显化',
      coffee: '饮品偏好',
      workHistory: '工作经历',
      officeSkills: '办公技能',
      teamValue: '团队价值',
      emergencyContact: '紧急联系人',
      emergencyRelation: '联系人关系',
      salary: '年薪',
      supplement: '补充说明'
    };
    const rows = Object.entries(onboarding)
      .filter(([key, value]) => !ignoredKeys.has(key) && (typeof value === 'string' || typeof value === 'number'))
      .map(([key, value]) => [labels[key] || key, value]);
    asList(onboarding.realityQuestions).forEach((entry, index) => {
      if (entry && typeof entry === 'object') {
        rows.push([asText(entry.question) || `现实问题 ${index + 1}`, asText(entry.answer) || '—']);
      }
    });
    if (!rows.length) {
      rows.push(['姓名', agent.name || '—'], ['称谓代词', agent.pronouns || agent.人称代词 || '—']);
    }
    return section('入职问卷', rows.map(([label, value]) => `
      <div class="questionnaire-row"><strong>${escapeHtml(label)}</strong><span>${escapeHtml(value || '—')}</span></div>
    `).join(''));
  }

  function renderSiphonButton() {
    const button = byId('siphonButton');
    if (!button) return;
    button.hidden = !state.siphonAccess?.visible;
    button.disabled = !state.siphonAccess?.visible;
  }

  function renderMailBadge() {
    const unread = state.mail.filter(message => !(message.read || message.isRead || message.readAt)).length;
    const badge = byId('desktopMailBadge');
    if (!badge) return;
    badge.textContent = String(unread);
    badge.hidden = unread === 0;
  }

  function filteredMail() {
    const needle = state.mailFilter.toLocaleLowerCase('zh-CN');
    if (!needle) return state.mail;
    return state.mail.filter(message => (
      asText(message.title || message.subject).toLocaleLowerCase('zh-CN').includes(needle)
      || asText(message.content || message.body).toLocaleLowerCase('zh-CN').includes(needle)
    ));
  }

  function renderMailApp() {
    const list = byId('mailList');
    const detail = byId('mailDetail');
    const pageLabel = byId('mailPageLabel');
    if (!list || !detail) return;
    const messages = filteredMail();
    const pages = Math.max(1, Math.ceil(messages.length / MAIL_PAGE_SIZE));
    state.mailPage = Math.min(pages, Math.max(1, state.mailPage));
    const start = (state.mailPage - 1) * MAIL_PAGE_SIZE;
    const page = messages.slice(start, start + MAIL_PAGE_SIZE);
    if (!state.selectedMailId && page[0]) state.selectedMailId = String(page[0].id);
    list.innerHTML = page.length ? page.map(message => {
      const id = String(message.id);
      const unread = !(message.read || message.isRead || message.readAt);
      return `
        <button type="button" class="mail-list-item${unread ? ' unread' : ''}${state.selectedMailId === id ? ' active' : ''}" data-mail-id="${escapeHtml(id)}">
          <strong>${escapeHtml(message.title || message.subject || '机构邮件')}</strong>
          <span>${escapeHtml(asText(message.content || message.body).replace(/\s+/g, ' ').slice(0, 70))}</span>
          <time>${escapeHtml(formatDateTime(message.createdAt || message.date))}</time>
        </button>
      `;
    }).join('') : '<div class="mail-detail-empty">没有匹配的邮件</div>';
    list.querySelectorAll('[data-mail-id]').forEach(button => {
      button.addEventListener('click', () => openMail(button.dataset.mailId));
    });
    if (pageLabel) pageLabel.textContent = `${state.mailPage} / ${pages}`;
    const selected = state.mail.find(message => String(message.id) === state.selectedMailId);
    if (!selected) {
      detail.innerHTML = '<div class="mail-detail-empty">请选择一封机构邮件</div>';
      return;
    }
    detail.innerHTML = `
      <header class="mail-message-header">
        <h2>${escapeHtml(selected.title || selected.subject || '机构邮件')}</h2>
        <p>发件人：${escapeHtml(selected.sender || selected.from || '机构系统')} · ${escapeHtml(formatDateTime(selected.createdAt || selected.date))}</p>
      </header>
      <div class="mail-message-content">${escapeHtml(selected.content || selected.body || '')}</div>
    `;
  }

  async function openMail(id) {
    state.selectedMailId = String(id || '');
    const message = state.mail.find(item => String(item.id) === state.selectedMailId);
    if (message && !(message.read || message.isRead || message.readAt)) {
      try {
        await global.AgencyOS.api(`/api/in-mail/${encodeURIComponent(message.id)}/read`, { method: 'POST' });
        message.read = true;
        message.isRead = true;
        message.readAt = new Date().toISOString();
      } catch (_error) {}
    }
    renderMailBadge();
    renderMailApp();
  }

  function missionLooseEnds(mission) {
    return asList(mission.looseEnds || mission.散逸端);
  }

  function missionObjectives(mission) {
    return asList(mission.optionalObjectives || mission.可选目标);
  }

  function renderMissionArchive() {
    const list = byId('missionArchiveList');
    const view = byId('missionReportView');
    if (!list || !view) return;
    if (!state.selectedMissionId && state.missionReports[0]) state.selectedMissionId = String(state.missionReports[0].id);
    list.innerHTML = state.missionReports.length ? state.missionReports.map((mission, index) => `
      <button type="button" class="mission-archive-item${state.selectedMissionId === String(mission.id) ? ' active' : ''}" data-mission-id="${escapeHtml(mission.id)}">
        <span class="mission-archive-index">${String(index + 1).padStart(2, '0')}</span>
        <span class="mission-archive-item-copy">
          <strong>${escapeHtml(mission.代号 || '未命名任务')}</strong>
          <small>${escapeHtml(formatDate(mission.date))}</small>
        </span>
        <span class="mission-archive-status">${escapeHtml(mission.异常状态 || '状态未录入')}</span>
      </button>
    `).join('') : '<div class="workbench-empty">暂无任务报告</div>';
    list.querySelectorAll('[data-mission-id]').forEach(button => {
      button.addEventListener('click', () => {
        state.selectedMissionId = String(button.dataset.missionId);
        renderMissionArchive();
      });
    });
    const mission = state.missionReports.find(item => String(item.id) === state.selectedMissionId);
    if (!mission) {
      view.innerHTML = '<div class="workbench-empty">请选择一份任务报告</div>';
      return;
    }
    const status = mission.异常状态 || asList(mission.statusFlags)[0] || '状态未录入';
    const otherStatus = mission.statusOther || mission.其他状态;
    const participants = splitParticipants(mission.参与者);
    const looseEnds = missionLooseEnds(mission);
    const objectives = missionObjectives(mission);
    const reward = asNumber(mission.rewardPoints ?? mission.奖励点数, 0);
    const detailed = Boolean(mission.detailed || mission.详尽填写);
    const knownKeys = new Set([
      'id', 'date', '代号', '异常状态', 'statusFlags', '异常状态选项', 'statusOther', '其他状态',
      'chaosPool', '混沌池', '习性', '行为', '焦点', '领域', '参与者', '察看期', 'MVP', '最终评级',
      'rewardPoints', '奖励点数', 'detailed', '详尽填写', 'rewardNotes', '奖励说明',
      'looseEnds', '散逸端', 'optionalObjectives', '可选目标', 'createdAt', 'updatedAt'
    ]);
    const extraRows = Object.entries(mission)
      .filter(([key, value]) => !knownKeys.has(key) && value != null && value !== '' && !Array.isArray(value) && typeof value !== 'object')
      .map(([key, value]) => [key, value]);
    view.innerHTML = `
      <header class="mission-report-hero">
        <span class="mission-report-mark" aria-hidden="true"></span>
        <span class="mission-report-heading">
          <small>TRIANGLE AGENCY / OPERATION REPORT</small>
          <h2>${escapeHtml(mission.代号 || '任务报告')}</h2>
          <span>${escapeHtml(formatDate(mission.date))}</span>
        </span>
        <span class="mission-report-status-block">
          <b>${escapeHtml(status)}</b>
          ${otherStatus ? `<small>${escapeHtml(otherStatus)}</small>` : ''}
        </span>
      </header>

      <div class="mission-report-readouts">
        ${missionReadout('混沌池', mission.chaosPool || mission.混沌池 || '—', 'red')}
        ${missionReadout('焦点', mission.焦点 || '—', 'blue')}
        ${missionReadout('领域', mission.领域 || '—', 'gold')}
        ${missionReadout('最终评级', mission.最终评级 || '—')}
        ${missionReadout('报告奖励', `${reward} 嘉奖${detailed ? ' · 详尽报告' : ''}`, 'red')}
      </div>

      ${missionSection('异常分析与行动参数', 'ANOMALY ANALYSIS', `
        <div class="mission-analysis-copy">${descriptionHtml(mission.习性 || mission.行为 || '暂无分析记录')}</div>
      `, 'anomaly')}

      ${missionSection('参与者', 'ASSIGNED PERSONNEL', `
        <div class="mission-participant-list">
          ${participants.length
            ? participants.map(person => `<span>${escapeHtml(person)}</span>`).join('')
            : '<span class="empty">未记录参与者</span>'}
        </div>
        <div class="mission-participant-awards">
          ${missionReadout('察看期', mission.察看期 || '—', 'gold')}
          ${missionReadout('MVP', mission.MVP || '—', 'blue')}
        </div>
      `, 'participants')}

      <div class="mission-report-groups">
        ${missionCollection('散逸端', 'LOOSE ENDS', looseEnds, (item, index) => {
          if (typeof item === 'string') return {
            title: item,
            meta: `记录 ${String(index + 1).padStart(2, '0')}`,
            copy: ''
          };
          return {
            title: item.name || item.名称 || `散逸端 ${index + 1}`,
            meta: item.count != null || item.数量 != null ? `数量 ${item.count ?? item.数量}` : `记录 ${String(index + 1).padStart(2, '0')}`,
            copy: item.notes || item.备注 || ''
          };
        }, 'loose-ends')}
        ${missionCollection('可选目标', 'OPTIONAL OBJECTIVES', objectives, (item, index) => {
          if (typeof item === 'string') return {
            title: item,
            meta: `目标 ${String(index + 1).padStart(2, '0')}`,
            copy: ''
          };
          return {
            title: item.target || item.目标 || `可选目标 ${index + 1}`,
            meta: item.reward != null || item.奖励 != null ? `奖励 ${item.reward ?? item.奖励} 嘉奖` : `目标 ${String(index + 1).padStart(2, '0')}`,
            copy: item.agents || item.执行特工 || item.参与者 || ''
          };
        }, 'objectives')}
      </div>

      ${missionSection('奖励说明', 'REWARD NOTES', `
        <div class="mission-analysis-copy">${descriptionHtml(mission.rewardNotes || mission.奖励说明 || '暂无奖励说明')}</div>
      `, 'rewards')}

      ${extraRows.length ? missionSection('补充档案字段', 'ADDITIONAL FIELDS', `
        <div class="mission-report-grid">${extraRows.map(([label, value]) => `<div>${escapeHtml(label)}</div><div>${escapeHtml(value)}</div>`).join('')}</div>
      `, 'additional') : ''}
    `;
  }

  function splitParticipants(value) {
    return asText(value)
      .split(/[、,，]+/)
      .map(item => item.trim())
      .filter(Boolean);
  }

  function missionReadout(label, value, tone = '') {
    return `
      <span class="mission-readout ${tone}">
        <small>${escapeHtml(label)}</small>
        <strong>${escapeHtml(value)}</strong>
      </span>
    `;
  }

  function missionSection(title, code, body, className = '') {
    return `
      <section class="mission-report-section ${className}">
        <header><span>${escapeHtml(title)}</span><small>${escapeHtml(code)}</small></header>
        <div class="mission-report-section-body">${body}</div>
      </section>
    `;
  }

  function missionCollection(title, code, values, formatter, className = '') {
    return `
      <section class="mission-report-group ${className}">
        <header><span>${escapeHtml(title)}</span><small>${escapeHtml(code)}</small></header>
        ${values.length
          ? `<div class="mission-report-entry-list">${values.map((item, index) => {
              const entry = formatter(item, index);
              return `
                <article class="mission-report-entry">
                  <span class="mission-report-entry-index">${String(index + 1).padStart(2, '0')}</span>
                  <span>
                    <strong>${escapeHtml(entry.title || '未命名条目')}</strong>
                    ${entry.copy ? `<p>${escapeHtml(entry.copy)}</p>` : ''}
                  </span>
                  <small>${escapeHtml(entry.meta || '')}</small>
                </article>
              `;
            }).join('')}</div>`
          : '<div class="mission-report-empty">无记录</div>'}
      </section>
    `;
  }

  function showDialog(id) {
    byId(id)?.classList.add('open');
  }

  function hideDialog(id) {
    byId(id)?.classList.remove('open');
  }

  function renderCommendationApp() {
    const container = byId('commendationApp');
    if (!container || state.user?.role !== 'gm' || !state.statuses) return;
    const scroll = container.scrollTop;
    const agents = Array.isArray(state.statuses.agents) ? state.statuses.agents : [];
    container.innerHTML = `
      <header class="utility-app-header">
        <span class="agency-mark" aria-hidden="true"></span>
        <span><small>PERSONNEL EVALUATION</small><strong>三角机构</strong></span>
        <output>${agents.length} 名特工</output>
      </header>
      <div class="utility-agent-list">
        ${agents.map(agent => {
          const profileImage = profileImageUrl(agent);
          return `
            <article class="utility-agent-card" data-utility-agent="${escapeHtml(agent.id)}">
              <header class="utility-agent-identity">
                <span class="utility-agent-avatar">
                  ${profileImage ? `<img src="${escapeHtml(profileImage)}" alt="">` : `<span>${escapeHtml(initials(agent.name))}</span>`}
                </span>
                <span>
                  <small>${escapeHtml(agent.aka || '无代号')}</small>
                  <strong>${escapeHtml(agent.name || '未命名特工')}</strong>
                  <em>${escapeHtml(agencyTitle(agent))} / ${escapeHtml(LIFECYCLE_LABELS[lifecycle(agent)] || '待定')}</em>
                </span>
              </header>
              <div class="utility-agent-metrics">
                ${utilityStepper(agent, '嘉奖', '嘉奖', 'commendation')}
                ${utilityStepper(agent, '申诫', '申诫', 'reprimand')}
                ${utilityStepper(agent, '过载', '过载', 'overload')}
              </div>
            </article>
          `;
        }).join('')}
        ${agents.length ? '' : '<div class="utility-empty">当前没有可评级的特工档案。</div>'}
      </div>
    `;
    container.scrollTop = scroll;
    container.querySelectorAll('[data-agent-field][data-delta]').forEach(button => {
      button.addEventListener('click', () => updateAgentMetric(
        button.dataset.agentId,
        button.dataset.agentField,
        asNumber(button.dataset.delta)
      ));
    });
  }

  function utilityStepper(agent, field, label, tone = '') {
    const value = clamp(agent[field], 0, 999);
    return `
      <div class="utility-stepper ${escapeHtml(tone)}" title="${escapeHtml(label)}">
        <span><small>${escapeHtml(label)}</small><output>${value}</output></span>
        <span class="utility-stepper-controls">
          <button type="button" class="os-button" data-agent-id="${escapeHtml(agent.id)}" data-agent-field="${escapeHtml(field)}" data-delta="-1" ${value <= 0 ? 'disabled' : ''} aria-label="减少${escapeHtml(label)}">−</button>
          <button type="button" class="os-button" data-agent-id="${escapeHtml(agent.id)}" data-agent-field="${escapeHtml(field)}" data-delta="1" aria-label="增加${escapeHtml(label)}">+</button>
        </span>
      </div>
    `;
  }

  async function updateAgentMetric(agentId, field, delta) {
    const agent = state.statuses?.agents?.find(item => String(item.id) === String(agentId));
    if (!agent) return;
    const nextValue = Math.max(0, clamp(agent[field], 0, 999) + delta);
    try {
      const payload = await global.AgencyOS.api(`/api/agents/${encodeURIComponent(agentId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ [field]: nextValue })
      });
      Object.assign(agent, payload.agent || { [field]: nextValue });
      renderCommendationApp();
      renderAgents();
    } catch (error) {
      global.AgencyOS.toast('保存失败', error.message, { kind: 'error' });
    }
  }

  function renderChaosApp() {
    const container = byId('chaosApp');
    if (!container || state.user?.role !== 'gm') return;
    const mission = state.currentMission || {};
    container.innerHTML = `
      <header class="utility-app-header chaos-header">
        <span class="agency-mark" aria-hidden="true"></span>
        <span><small>MISSION ANOMALY CONTROL</small><strong>三角机构</strong></span>
        <output>${escapeHtml(mission.code || 'UNASSIGNED')}</output>
      </header>
      <section class="chaos-mission-card">
        <span class="chaos-mission-index">CURRENT</span>
        <div><small>当前任务</small><strong>${escapeHtml(mission.name || '尚未指定任务')}</strong></div>
        <div><small>任务代号</small><span>${escapeHtml(mission.code || '—')}</span></div>
        <div><small>计划日期</small><span>${escapeHtml(formatDate(mission.plannedDate))}</span></div>
      </section>
      <div class="chaos-metric-list">
        ${chaosMetric('混沌', 'chaos', mission.chaos, 'chaos')}
        ${chaosMetric('散逸端', 'looseEnds', mission.looseEnds, 'loose')}
        ${chaosMetric('现实变更失败', 'realityChangeFailures', mission.realityChangeFailures, 'reality')}
      </div>
    `;
    container.querySelectorAll('[data-mission-metric][data-delta]').forEach(button => {
      button.addEventListener('click', () => updateMissionMetric(
        button.dataset.missionMetric,
        asNumber(button.dataset.delta)
      ));
    });
  }

  function chaosMetric(label, field, value, tone) {
    const count = clamp(value, 0, 9999);
    return `
      <article class="chaos-metric ${escapeHtml(tone)}">
        <header><span>${escapeHtml(label)}</span><output>${count}</output></header>
        <div class="chaos-meter" aria-hidden="true">${Array.from({ length: 12 }, (_, index) => `<i class="${index < Math.min(12, count) ? 'filled' : ''}"></i>`).join('')}</div>
        <div class="utility-stepper-controls">
          <button type="button" class="os-button" data-mission-metric="${field}" data-delta="-1" ${count <= 0 ? 'disabled' : ''} aria-label="减少${escapeHtml(label)}">−</button>
          <button type="button" class="os-button" data-mission-metric="${field}" data-delta="1" aria-label="增加${escapeHtml(label)}">+</button>
        </div>
      </article>
    `;
  }

  async function updateMissionMetric(field, delta) {
    const current = state.currentMission || {};
    const mission = { ...current, [field]: Math.max(0, clamp(current[field], 0, 9999) + delta) };
    try {
      const payload = await global.AgencyOS.api('/api/current-mission', {
        method: 'PUT',
        body: JSON.stringify({ mission })
      });
      state.currentMission = payload.mission || mission;
      renderMissionSummary();
      renderAgencySidebar();
      renderChaosApp();
    } catch (error) {
      global.AgencyOS.toast('保存失败', error.message, { kind: 'error' });
    }
  }

  async function refreshStatuses() {
    state.statuses = await fetchResource('/api/statuses');
    reconcileSelection(false);
    renderAgencySidebar();
    renderAgentPicker();
    renderAgents();
    renderCommendationApp();
  }

  async function refreshCurrentMission() {
    const payload = await fetchResource('/api/current-mission');
    state.currentMission = payload.mission || null;
    renderMissionSummary();
    renderAgencySidebar();
    renderChaosApp();
  }

  async function refreshMail() {
    state.mail = normalizeMail(await fetchResource('/api/in-mail'));
    renderMailBadge();
    renderMailApp();
  }

  async function refreshReports() {
    state.missionReports = asList((await fetchResource('/api/missions')).missions);
    renderMissionArchive();
  }

  async function handleDataChanged(event) {
    if (!state.user) return;
    const resource = asText(event?.resource);
    try {
      if (resource === 'statuses' || event?.file === 'statuses.json') {
        await refreshStatuses();
        document.querySelector('#careerWindow iframe')?.contentWindow?.postMessage({
          type: 'agencyData:changed',
          resource: 'statuses',
          file: 'statuses.json'
        }, global.location.origin);
      } else if (resource === 'currentMission') {
        await refreshCurrentMission();
      } else if (resource === 'items') {
        state.items = await fetchResource('/api/items');
        renderAgents();
      } else if (resource === 'inMail') {
        await refreshMail();
      } else if (resource === 'mission') {
        await refreshReports();
      }
    } catch (error) {
      console.warn('Workbench live refresh failed:', error);
    }
  }

  async function openSiphon() {
    if (!state.siphonAccess?.visible) return;
    const passwordRow = byId('siphonPasswordRow');
    const content = byId('siphonContent');
    const error = byId('siphonError');
    if (passwordRow) passwordRow.hidden = Boolean(state.siphonAccess.bypassPassword);
    if (content) content.innerHTML = '<div class="workbench-empty">正在建立受限连接…</div>';
    if (error) error.textContent = '';
    showDialog('siphonDialogLayer');
    if (state.siphonAccess.bypassPassword) await loadSiphon('');
  }

  async function loadSiphon(code) {
    const content = byId('siphonContent');
    const error = byId('siphonError');
    try {
      const payload = await global.AgencyOS.api('/api/data/siphon', {
        headers: code ? { 'X-Agency-Siphon-Code': code } : {}
      });
      const items = asList(payload?.items);
      if (content) {
        content.innerHTML = items.length ? items.map(item => `
          <details class="arc-summary" open>
            <summary>${escapeHtml(item.name || '未命名条目')} · ${escapeHtml(item.price != null ? `${item.price} ${item.priceUnit || '申诫'}` : '—')}</summary>
            <div class="arc-summary-copy">${escapeHtml(item.description || '')}</div>
          </details>
        `).join('') : '<div class="workbench-empty">暂无可用条目</div>';
      }
      if (byId('siphonPasswordRow')) byId('siphonPasswordRow').hidden = true;
    } catch (loadError) {
      if (content) content.innerHTML = '';
      if (error) error.textContent = loadError.message || '访问被拒绝';
    }
  }

  function setupEvents() {
    const trigger = byId('agentPickerTrigger');
    const menu = byId('agentPickerMenu');
    trigger?.addEventListener('click', event => {
      event.stopPropagation();
      const open = !menu?.classList.contains('open');
      menu?.classList.toggle('open', open);
      trigger.setAttribute('aria-expanded', String(open));
    });
    document.addEventListener('click', event => {
      if (event.target.closest('.agent-picker')) return;
      menu?.classList.remove('open');
      trigger?.setAttribute('aria-expanded', 'false');
    });

    byId('missionArchiveButton')?.addEventListener('click', () => {
      renderMissionArchive();
      showDialog('missionArchiveLayer');
    });
    byId('siphonButton')?.addEventListener('click', openSiphon);
    byId('siphonConnectButton')?.addEventListener('click', () => {
      loadSiphon(asText(byId('siphonPassword')?.value).toUpperCase());
    });
    byId('gmLoreButton')?.addEventListener('click', () => {
      const content = byId('gmLoreContent');
      const lore = asText(state.statuses?.gm?.lore);
      if (content) {
        content.innerHTML = lore
          ? sanitizeArchiveHtml(lore)
          : '<div class="workbench-empty">暂无公开档案内容</div>';
      }
      showDialog('gmLoreLayer');
    });

    document.querySelectorAll('[data-dialog-close]').forEach(button => {
      button.addEventListener('click', () => hideDialog(button.dataset.dialogClose));
    });

    byId('mailSearchInput')?.addEventListener('input', event => {
      state.mailFilter = event.target.value;
      state.mailPage = 1;
      renderMailApp();
    });
    byId('mailPrevButton')?.addEventListener('click', () => {
      state.mailPage = Math.max(1, state.mailPage - 1);
      renderMailApp();
    });
    byId('mailNextButton')?.addEventListener('click', () => {
      state.mailPage += 1;
      renderMailApp();
    });

    global.addEventListener('agencyos:session-ready', event => {
      state.user = event.detail.user;
      global.AgencyDiceController?.attach?.({
        user: state.user,
        api: global.AgencyOS.api,
        toast: global.AgencyOS.toast
      });
      loadAll();
    });
    global.addEventListener('agencyos:session-cleared', () => {
      state.user = null;
      state.statuses = null;
      state.selectedAgents.clear();
    });
    global.addEventListener('agencyos:workbench-opened', event => {
      if (state.user && event.detail.refresh) loadAll();
    });
    global.addEventListener('agencyos:mail-opened', () => refreshMail().catch(() => {}));
    global.addEventListener('agencyos:commendation-opened', () => refreshStatuses().catch(() => {}));
    global.addEventListener('agencyos:chaos-opened', () => refreshCurrentMission().catch(() => {}));
    global.addEventListener('agencyos:data-changed', event => handleDataChanged(event.detail));
  }

  setupEvents();

  global.AgencyWorkbench = {
    load: loadAll,
    refreshStatuses,
    refreshCurrentMission,
    refreshMail,
    refreshReports
  };
})(window);
