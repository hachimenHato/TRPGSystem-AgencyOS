import { loadAdminData, request, socketAuth } from './admin-api.js';
import {
  ARC_GROUPS,
  agencyRating,
  agencyTitle,
  asList,
  asNumber,
  asText,
  clone,
  diffAgent,
  displayValue,
  escapeAttribute,
  escapeHtml,
  getPath,
  humanPath,
  lifecycleLabel,
  newReport,
  normalizeAgent,
  normalizeReport,
  reportPayload,
  setPath
} from './admin-model.js';
import { renderAgentEditor } from './admin-agent-editor.js';

const MAIL_PAGE_SIZE = 10;
const CHAOS_EFFECT_REFERENCE = [
  {
    cost: 1,
    effect: '扭曲',
    description: '让一个凡俗目标、物件或地点发生轻微但明确的现实偏移。变化通常不会直接造成致命后果。',
    example: '门锁自行扣死、监控被切换到录制状态、花朵改变颜色，或目标身上的衣物被替换。'
  },
  {
    cost: 2,
    effect: '腐化',
    description: '令凡俗对象产生危险、恶意或显著异常的变化，并可能立刻改变现场风险。',
    example: '门后变成深坑、录像开始播放目标死亡的画面、植物长出眼睛，或衣物变为活体组织。'
  },
  {
    cost: 3,
    effect: '现实触发器',
    description: '触发一名特工的现实条件。总经理应按该现实的具体条目处理后续影响。',
    example: '工作职责突然被要求履行、公众身份引来关注，或某段被照料的关系立刻提出需求。'
  },
  {
    cost: 4,
    effect: '显化',
    description: '生成一个与当前焦点或领域相符的次级异常，并使用次级异常表确定其类型。',
    example: '盗窃型异常偷走门禁卡，诱惑型异常吸引目击者，或囚禁型异常封闭撤离路线。'
  },
  {
    cost: 5,
    effect: '吸引',
    description: '将与焦点、领域或现场关系有关的凡俗人物和事件吸引到异常附近。',
    example: '公交临时改道经过现场、记者主动调查、警戒人员擅离岗位，或亲属突然来访。'
  },
  {
    cost: 6,
    effect: '扩张',
    description: '扩大异常领域覆盖的空间尺度；具体范围由当前焦点和场景共同决定。',
    example: '从单间办公室扩展到整栋楼，再蔓延到街区，严重时可影响整座城市。'
  },
  {
    cost: 7,
    effect: '双重',
    description: '同时生成两个次级异常。两者可以是同类，也可以承担不同的现场作用。',
    example: '诱惑型异常牵制人群，同时由囚禁型异常封锁目标；或两只暴力型异常协同追击。'
  },
  {
    cost: 9,
    effect: '三重',
    description: '同时生成三个次级异常，足以迅速重塑现场节奏并制造多线威胁。',
    example: '扰乱型异常提高混沌压力，冒充型异常混入队伍，暴力型异常负责正面追击。'
  },
  {
    cost: 10,
    effect: '杀死',
    description: '使一个凡俗生命直接死亡；普通防护和常规医疗手段无法阻止该结果。',
    example: '目标心脏骤停、结构突然坍塌形成致命事故，或一连串巧合导致不可逆死亡。'
  },
  {
    cost: 30,
    effect: '压倒',
    description: '彻底压倒一个异常生命或异常存在。此结果不受普通防御和常规阻拦影响。',
    example: '异常体的核心结构被直接终结、失去继续显化的条件，或被从当前现实层面抹除。'
  }
];
const SECONDARY_ANOMALY_REFERENCE = [
  {
    type: '暴力型',
    threat: 2,
    stability: 1,
    description: '寄宿在能移动或造成伤害的实体中，出现后会主动攻击附近目标。',
    example: '勒紧目标的绳索、追击人的石块、会自行开合的剪刀。',
    ability: '可直接伤害凡俗目标；在现场会持续迫使特工投入行动进行防御或控制。'
  },
  {
    type: '诱惑型',
    threat: 0,
    stability: 2,
    description: '以视觉、声音、气味或心理吸引力让目标难以移开注意。',
    example: '无法拒绝的舞者、令人沉迷的食物或歌曲、具有催眠感的完美对称。',
    ability: '能够控制或牵制凡俗人物；特工在失败时也可能被其短暂控制。'
  },
  {
    type: '囚禁型',
    threat: 0,
    stability: 3,
    description: '改变现实或超现实空间，把目标困在一个边界明确的区域内。',
    example: '会收紧的活体牢笼、无法离开的扑克牌房间、吞入目标的巨兽。',
    ability: '能够立即困住凡俗人物；对特工也可形成有效拘束，不必等待额外失败。'
  },
  {
    type: '盗窃型',
    threat: 1,
    stability: 2,
    description: '专门夺走现场重要物品，常以快速、顽皮且难以抓住的形态出现。',
    example: '偷走证件的纸片人、卷走钥匙的手影、抱走证物的小型人偶。',
    ability: '会自动取得一件关键物品；追踪它和找回赃物通常能提供新的现场线索。'
  },
  {
    type: '冒充型',
    threat: 1,
    stability: 2,
    description: '模仿一名特定凡俗人物的外形、声音与部分行为。',
    example: '伪装成同事、目击者、安保人员或某位特工熟悉的关系人。',
    ability: '在身份被揭穿前会持续制造散逸端；较聪明的个体会利用权限主动渗透。'
  },
  {
    type: '扰乱型',
    threat: 1,
    stability: 1,
    description: '通常伪装成不起眼的凡俗物件，并放大附近异常造成的混沌。',
    example: '一盏始终闪烁的灯、一台播放杂音的收音机、一枚无法关闭的警报器。',
    ability: '每个仍在现场的扰乱型异常都会增加混沌压力；被粗暴摧毁时可能产生爆发。'
  }
];

const state = {
  user: null,
  statuses: { agency: {}, gm: {}, agents: [] },
  arcReference: {},
  currentMission: null,
  reports: [],
  mail: [],
  users: [],
  approvals: [],
  manualTags: [],
  manualConfig: {},
  activeSection: 'overview',
  selectedAgentId: null,
  agentDraft: null,
  agentDirty: false,
  selectedReportId: null,
  reportDraft: newReport(),
  reportDirty: false,
  selectedMailId: null,
  mailDraft: { title: '', content: '' },
  mailDirty: false,
  mailPage: 1,
  selectedUserId: null,
  socket: null,
  questionContext: null,
  toastTimer: 0,
  overviewDirty: false,
  arcSwitching: false
};

const byId = id => document.getElementById(id);

function setStatus(message) {
  byId('statusMessage').textContent = message;
}

function toast(message, type = 'success') {
  const element = byId('toast');
  window.clearTimeout(state.toastTimer);
  element.textContent = message;
  element.className = `toast visible ${type}`;
  state.toastTimer = window.setTimeout(() => {
    element.className = 'toast';
  }, 3200);
}

function showFatal(error) {
  const message = error?.message || '管理后台无法载入';
  byId('workspace').innerHTML = `
    <div class="empty-state">
      <span class="agency-mark" aria-hidden="true"></span>
      <strong>访问被中止</strong>
      <p>${escapeHtml(message)}</p>
    </div>
  `;
  byId('connectionLamp').className = 'status-lamp error';
  byId('connectionText').textContent = '机构网络访问失败';
  setStatus(message);
}

function updateClock() {
  byId('systemClock').textContent = new Date().toLocaleTimeString('zh-CN', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

function confirmation(title, message) {
  const dialog = byId('confirmDialog');
  byId('confirmTitle').textContent = title;
  byId('confirmMessage').textContent = message;
  dialog.returnValue = 'cancel';
  dialog.showModal();
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true });
  });
}

function setRecordSummary() {
  const counts = {
    overview: state.statuses.agency?.news?.length || 0,
    agents: state.statuses.agents.length,
    approvals: state.approvals.length,
    reports: state.reports.length,
    mail: state.mail.length,
    users: state.users.length
  };
  byId('recordSummary').textContent = `${counts[state.activeSection] || 0} 条记录`;
}

function renderNavCounts() {
  byId('agentNavCount').textContent = String(state.statuses.agents.length);
  byId('reportNavCount').textContent = String(state.reports.length);
  byId('mailNavCount').textContent = String(state.mail.length);
  byId('userNavCount').textContent = String(state.users.length);
  const approvalCount = byId('approvalNavCount');
  approvalCount.textContent = String(state.approvals.length);
  approvalCount.hidden = state.approvals.length === 0;
  setRecordSummary();
}

function switchSection(section) {
  if (!byId(`section-${section}`)) return;
  state.activeSection = section;
  document.querySelectorAll('[data-section]').forEach(button => {
    button.classList.toggle('active', button.dataset.section === section);
  });
  document.querySelectorAll('[data-workspace]').forEach(panel => {
    panel.classList.toggle('active', panel.dataset.workspace === section);
  });
  setRecordSummary();
  if (section === 'approvals') {
    const container = byId('approvalList');
    if (container) {
      container.innerHTML = '<div class="empty-state compact"><strong>正在查询审批队列…</strong><p>从机构数据库读取最新提交。</p></div>';
    }
    refreshApprovals().catch(error => {
      toast(error.message || '审批队列读取失败', 'error');
      if (container) {
        container.innerHTML = '<div class="empty-state compact"><strong>审批队列读取失败</strong><p>请检查数据库连接后重试。</p></div>';
      }
    });
  }
}

function numberValue(id, fallback = 0) {
  return Math.trunc(asNumber(byId(id).value, fallback));
}

function renderOverview() {
  const agency = state.statuses.agency || {};
  const gm = state.statuses.gm || {};
  const mission = state.currentMission || {};
  byId('branchName').value = asText(agency.分部名 || agency.branchName);
  byId('agencyChaos').value = String(asNumber(agency.混沌值));
  byId('agencyLooseEnds').value = String(asNumber(agency.散逸端));
  byId('agencyRealityStability').value = asText(agency.现实稳定度);
  byId('gmName').value = asText(gm.name);
  byId('gmAka').value = asText(gm.aka);
  byId('gmProfilePic').value = asText(gm.profilePic || gm.profileImage || gm.avatarUrl);
  byId('gmLore').value = asText(gm.lore);
  byId('missionName').value = asText(mission.name);
  byId('missionCode').value = asText(mission.code);
  byId('missionType').value = asText(mission.type) || 'other';
  byId('missionDate').value = asText(mission.plannedDate).slice(0, 10);
  byId('missionObjective').value = asText(mission.primaryObjective);
  byId('missionOptionalCompleted').value = String(asNumber(mission.optionalCompleted));
  byId('missionOptionalTotal').value = String(asNumber(mission.optionalTotal));
  byId('missionOptionalReward').value = String(asNumber(mission.optionalReward));
  byId('missionChaos').value = String(asNumber(mission.chaos));
  byId('missionLooseEnds').value = String(asNumber(mission.looseEnds));
  byId('missionRealityFailures').value = String(asNumber(mission.realityChangeFailures));
  renderNews();
  state.overviewDirty = false;
}

function renderNews() {
  const news = Array.isArray(state.statuses.agency?.news) ? state.statuses.agency.news : [];
  byId('newsList').innerHTML = news.length
    ? news.map((entry, index) => `
        <div class="record-item">
          <small>${escapeHtml(entry?.date || '未标日期')}</small>
          <p>${escapeHtml(entry?.text || '')}</p>
          <button class="classic-button small danger" type="button" data-news-delete="${index}">删除</button>
        </div>
      `).join('')
    : '<div class="empty-state"><strong>暂无机构动态</strong></div>';
}

async function saveStatuses(successMessage) {
  await request('/api/statuses', {
    method: 'PUT',
    body: state.statuses
  });
  state.overviewDirty = false;
  toast(successMessage);
  setStatus(successMessage);
  renderNavCounts();
}

async function saveAgency() {
  state.statuses.agency = state.statuses.agency || {};
  state.statuses.agency.分部名 = byId('branchName').value.trim();
  state.statuses.agency.branchName = state.statuses.agency.分部名;
  state.statuses.agency.混沌值 = Math.max(0, numberValue('agencyChaos'));
  state.statuses.agency.散逸端 = Math.max(0, numberValue('agencyLooseEnds'));
  state.statuses.agency.现实稳定度 = byId('agencyRealityStability').value.trim();
  await saveStatuses('机构状态已保存');
}

async function saveGm() {
  state.statuses.gm = state.statuses.gm || {};
  state.statuses.gm.name = byId('gmName').value.trim();
  state.statuses.gm.aka = byId('gmAka').value.trim();
  state.statuses.gm.profilePic = byId('gmProfilePic').value.trim();
  state.statuses.gm.lore = byId('gmLore').value.trim();
  await saveStatuses('总经理档案已保存');
}

function renderReferenceDialogs() {
  byId('chaosEffectTable').innerHTML = `
    <div class="reference-table-head chaos">
      <span>代价</span><span>效果</span><span>说明</span><span>示例</span>
    </div>
    ${CHAOS_EFFECT_REFERENCE.map(entry => `
      <div class="reference-table-row chaos">
        <strong class="reference-cost">${entry.cost}</strong>
        <strong class="reference-effect">${escapeHtml(entry.effect)}</strong>
        <span>${escapeHtml(entry.description)}</span>
        <span class="reference-example">${escapeHtml(entry.example)}</span>
      </div>
    `).join('')}
  `;
  byId('secondaryAnomalyTable').innerHTML = `
    <div class="reference-table-head anomaly">
      <span>类别</span><span>威胁</span><span>稳定性</span><span>描述</span><span>示例</span><span>关键能力</span>
    </div>
    ${SECONDARY_ANOMALY_REFERENCE.map(entry => `
      <div class="reference-table-row anomaly">
        <strong>${escapeHtml(entry.type)}</strong>
        <span class="reference-number">${entry.threat}</span>
        <span class="reference-number">${entry.stability}</span>
        <span>${escapeHtml(entry.description)}</span>
        <span class="reference-example">${escapeHtml(entry.example)}</span>
        <span>${escapeHtml(entry.ability)}</span>
      </div>
    `).join('')}
  `;
}

async function saveCurrentMission() {
  const mission = {
    ...(state.currentMission || {}),
    name: byId('missionName').value.trim(),
    code: byId('missionCode').value.trim(),
    type: byId('missionType').value,
    plannedDate: byId('missionDate').value,
    primaryObjective: byId('missionObjective').value.trim(),
    optionalCompleted: Math.max(0, numberValue('missionOptionalCompleted')),
    optionalTotal: Math.max(0, numberValue('missionOptionalTotal')),
    optionalReward: numberValue('missionOptionalReward'),
    chaos: Math.max(0, numberValue('missionChaos')),
    looseEnds: Math.max(0, numberValue('missionLooseEnds')),
    realityChangeFailures: Math.max(0, numberValue('missionRealityFailures'))
  };
  const result = await request('/api/current-mission', {
    method: 'PUT',
    body: { mission }
  });
  state.currentMission = result.mission;
  state.overviewDirty = false;
  renderOverview();
  toast('当前任务已保存');
}

async function addNews() {
  const text = byId('newsInput').value.trim();
  if (!text) {
    toast('请输入机构动态内容', 'error');
    return;
  }
  state.statuses.agency = state.statuses.agency || {};
  state.statuses.agency.news = Array.isArray(state.statuses.agency.news)
    ? state.statuses.agency.news
    : [];
  state.statuses.agency.news.unshift({
    date: new Date().toISOString().slice(0, 10),
    text
  });
  byId('newsInput').value = '';
  renderNews();
  await saveStatuses('机构动态已发布');
}

async function deleteNews(index) {
  const accepted = await confirmation('删除机构动态', '确认删除这条机构动态？此操作无法撤销。');
  if (!accepted) return;
  state.statuses.agency.news.splice(index, 1);
  renderNews();
  await saveStatuses('机构动态已删除');
}

function secureDie(sides) {
  const range = 0x100000000;
  const limit = range - (range % sides);
  const sample = new Uint32Array(1);
  do {
    crypto.getRandomValues(sample);
  } while (sample[0] >= limit);
  return (sample[0] % sides) + 1;
}

function rollPrivateDie(sides) {
  const value = secureDie(sides);
  byId('privateDiceResult').innerHTML = `
    <span>D${sides} · ${escapeHtml(new Date().toLocaleTimeString('zh-CN', { hour12: false }))}</span>
    <strong>${value}</strong>
  `;
  localStorage.setItem('agencyOS_gm_private_die', JSON.stringify({ sides, value, at: Date.now() }));
}

function restorePrivateDie() {
  try {
    const saved = JSON.parse(localStorage.getItem('agencyOS_gm_private_die') || 'null');
    if (!saved?.sides || !saved?.value) return;
    byId('privateDiceResult').innerHTML = `
      <span>上次 D${escapeHtml(saved.sides)}</span>
      <strong>${escapeHtml(saved.value)}</strong>
    `;
  } catch {
    localStorage.removeItem('agencyOS_gm_private_die');
  }
}

function currentAgent() {
  return state.statuses.agents.find(agent => String(agent.id) === String(state.selectedAgentId)) || null;
}

function renderAgentList() {
  const query = byId('agentSearch').value.trim().toLowerCase();
  const agents = state.statuses.agents.filter(agent => {
    const haystack = [
      agent.name,
      agent.aka,
      lifecycleLabel(agent.lifecycleStatus),
      agencyTitle(agent),
      agencyRating(agent)
    ].join(' ').toLowerCase();
    return !query || haystack.includes(query);
  });
  byId('agentList').innerHTML = agents.length
    ? agents.map(agent => `
        <button class="record-item ${String(agent.id) === String(state.selectedAgentId) ? 'active' : ''}" type="button" data-agent-id="${escapeAttribute(agent.id)}">
          <span class="record-item-head">
            <strong>${escapeHtml(agent.name)}</strong>
            <span class="status-chip ${escapeAttribute(agent.lifecycleStatus)}">${escapeHtml(lifecycleLabel(agent.lifecycleStatus))}</span>
          </span>
          <p>${escapeHtml(agent.aka || '无代号')} · ${escapeHtml(agencyTitle(agent))}</p>
        </button>
      `).join('')
    : '<div class="empty-state"><strong>没有匹配档案</strong></div>';
}

function renderSelectedAgent() {
  byId('saveAgentButton').disabled = !state.agentDraft;
  byId('deleteAgentButton').disabled = !state.agentDraft;
  byId('agentEditor').innerHTML = state.agentDraft
    ? renderAgentEditor(
        state.agentDraft,
        state.arcReference,
        state.manualTags,
        state.manualConfig?.trackTagSlots || {}
      )
    : '<div class="empty-state"><span class="agency-mark" aria-hidden="true"></span><strong>尚未选择特工</strong><p>从左侧档案索引中选择一名特工。</p></div>';
}

function selectAgentNow(id) {
  state.selectedAgentId = id;
  const agent = currentAgent();
  state.agentDraft = agent ? normalizeAgent(agent) : null;
  state.agentDirty = false;
  renderAgentList();
  renderSelectedAgent();
  byId('agentEditor').scrollTop = 0;
}

async function selectAgent(id) {
  if (String(id) === String(state.selectedAgentId)) return;
  if (state.agentDirty) {
    const accepted = await confirmation('放弃未保存修改', '当前特工档案有未保存修改，是否放弃并切换？');
    if (!accepted) return;
  }
  selectAgentNow(id);
}

async function createAgent() {
  if (state.agentDirty) {
    const accepted = await confirmation('放弃未保存修改', '创建新特工会放弃当前未保存修改，是否继续？');
    if (!accepted) return;
  }
  const result = await request('/api/agents', {
    method: 'POST',
    body: { agent: { name: '未命名特工', aka: '' } }
  });
  const agent = normalizeAgent(result.agent);
  state.statuses.agents.push(agent);
  renderNavCounts();
  selectAgentNow(agent.id);
  toast('已创建新特工，请完善档案后保存');
}

async function saveAgent() {
  if (!state.agentDraft) return;
  state.agentDraft.人称代词 = state.agentDraft.pronouns;
  state.agentDraft.disabled = state.agentDraft.lifecycleStatus === 'contained';
  state.agentDraft.机构头衔 = agencyTitle(state.agentDraft);
  state.agentDraft.agencyTitle = state.agentDraft.机构头衔;
  state.agentDraft.机构评级 = agencyRating(state.agentDraft);
  state.agentDraft.agencyRating = state.agentDraft.机构评级;
  const result = await request(`/api/agents/${encodeURIComponent(state.agentDraft.id)}`, {
    method: 'PATCH',
    body: { agent: state.agentDraft }
  });
  const agent = normalizeAgent(result.agent);
  const index = state.statuses.agents.findIndex(entry => String(entry.id) === String(agent.id));
  if (index >= 0) state.statuses.agents[index] = agent;
  state.agentDraft = clone(agent);
  state.agentDirty = false;
  renderAgentList();
  renderSelectedAgent();
  toast('特工档案已保存');
}

async function deleteAgent() {
  if (!state.agentDraft) return;
  const accepted = await confirmation(
    '删除特工',
    `确认永久删除特工“${state.agentDraft.name}”？绑定该特工的玩家会在下次刷新时解除绑定。`
  );
  if (!accepted) return;
  const id = state.agentDraft.id;
  await request(`/api/agents/${encodeURIComponent(id)}`, { method: 'DELETE' });
  state.statuses.agents = state.statuses.agents.filter(agent => String(agent.id) !== String(id));
  state.users = (await request('/api/users')).users || [];
  state.selectedAgentId = null;
  state.agentDraft = null;
  state.agentDirty = false;
  renderAgentList();
  renderSelectedAgent();
  renderUsers();
  renderNavCounts();
  toast('特工档案已删除');
}

function inputValue(element) {
  const type = element.dataset.valueType;
  if (type === 'boolean') return element.checked;
  if (type === 'number') return asNumber(element.value);
  if (type === 'list-lines') {
    return element.value.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
  }
  if (type === 'tag-list') {
    return [...new Set(element.value
      .split(/[、,，;；\s]+/)
      .map(value => value.trim().toUpperCase())
      .filter(Boolean))];
  }
  return element.value;
}

function updateBoundAgentMeters(element) {
  if (element.matches('[data-link-value]')) {
    const value = Math.max(0, Math.min(9, Math.trunc(asNumber(element.value))));
    element.closest('.field')?.querySelectorAll('[data-link-cell]').forEach(cell => {
      cell.classList.toggle('filled', Number(cell.dataset.linkCell) <= value);
    });
  }

  if (element.matches('[data-track-value]')) {
    const row = element.closest('.track-row');
    const marked = Math.max(0, Math.min(30, Math.trunc(asNumber(
      row?.querySelector('[data-track-value="marked"]')?.value
    ))));
    const struck = Math.max(0, Math.min(30, Math.trunc(asNumber(
      row?.querySelector('[data-track-value="struck"]')?.value
    ))));
    row?.querySelectorAll('[data-track-cell]').forEach(cell => {
      const number = Number(cell.dataset.trackCell);
      cell.classList.toggle('marked', number <= marked);
      cell.classList.toggle('struck', number > 30 - struck);
    });
  }
}

function findArcReference(group, selected) {
  const key = asText(selected);
  return (Array.isArray(state.arcReference?.[group]) ? state.arcReference[group] : [])
    .find(entry => asText(entry?.id || entry?.name) === key || asText(entry?.name) === key) || null;
}

function referenceName(value) {
  if (typeof value === 'string') return asText(value);
  return asText(value?.name || value?.title || value?.id);
}

function mergedReferenceAbilities(currentArc, previousReference, nextReference) {
  const current = Array.isArray(currentArc?.abilities) ? currentArc.abilities : [];
  const previousNames = new Set(
    (Array.isArray(previousReference?.abilities) ? previousReference.abilities : [])
      .map(referenceName)
      .filter(Boolean)
  );
  const custom = current.filter(ability => {
    const name = referenceName(ability);
    return !name || !previousNames.has(name);
  });
  const standard = (Array.isArray(nextReference?.abilities) ? nextReference.abilities : []).map(ability => {
    const existing = current.find(entry => referenceName(entry) === referenceName(ability));
    return {
      ...clone(ability),
      已练习: Boolean(existing?.已练习),
      wellKnown: clone(existing?.wellKnown || { a: 0, b: 0 })
    };
  });
  const standardNames = new Set(standard.map(referenceName));
  return [...standard, ...custom.filter(ability => !standardNames.has(referenceName(ability)))];
}

function applyArcSelection(group, previousChoice, selected) {
  if (!state.agentDraft) return;
  const nextReference = findArcReference(group, selected);
  const previousReference = findArcReference(group, previousChoice);
  const currentArc = state.agentDraft.arc[group] || {};

  if (group === '异常') {
    state.agentDraft.arc.异常 = {
      ...currentArc,
      choice: selected,
      abilities: mergedReferenceAbilities(currentArc, previousReference, nextReference)
    };
    return;
  }

  if (group === '现实') {
    state.agentDraft.arc.现实 = {
      ...currentArc,
      choice: selected,
      现实触发器: clone(nextReference?.现实触发器 || {}),
      过载解除: clone(nextReference?.过载解除 || {}),
      关系: Array.isArray(currentArc.关系) ? currentArc.关系 : [],
      割裂进度: asNumber(currentArc.割裂进度),
      对象源头: asText(currentArc.对象源头)
    };
    return;
  }

  if (group === '职能') {
    const previousItemName = referenceName(previousReference?.初始申领物);
    const nextItem = clone(nextReference?.初始申领物 || {});
    const nextItemName = referenceName(nextItem);
    const inventory = (Array.isArray(state.agentDraft.申领物) ? state.agentDraft.申领物 : [])
      .filter(item => !previousItemName || referenceName(item) !== previousItemName);
    if (nextItemName && !inventory.some(item => referenceName(item) === nextItemName)) inventory.unshift(nextItem);
    state.agentDraft.申领物 = inventory;
    state.agentDraft.arc.职能 = {
      ...currentArc,
      choice: selected,
      首要指令: clone(nextReference?.首要指令 || {}),
      许可行为: clone(asList(nextReference?.许可行为)),
      初始申领物: nextItem
    };
  }
}

async function changeArcChoice(element) {
  if (!state.agentDraft || state.arcSwitching) return;
  const group = element.dataset.arcChoice;
  const previousChoice = asText(state.agentDraft.arc?.[group]?.choice);
  const selected = asText(element.value);
  if (selected === previousChoice) return;

  state.arcSwitching = true;
  element.value = previousChoice;
  try {
    const accepted = await confirmation(
      `切换${group}档案`,
      `将“${previousChoice || '未选择'}”切换为“${selected || '未选择'}”？标准${group}内容会同步替换，自定义能力、人际关系和其他扩展内容会保留。`
    );
    if (!accepted) return;
    applyArcSelection(group, previousChoice, selected);
    state.agentDirty = true;
    renderSelectedAgent();
    renderAgentList();
    setStatus(`特工档案“${state.agentDraft.name}”有未保存修改`);
  } finally {
    state.arcSwitching = false;
  }
}

function updateDerivedAgentReadouts() {
  if (!state.agentDraft) return;
  const title = byId('agentEditor').querySelector('[data-derived-title]');
  const rating = byId('agentEditor').querySelector('[data-derived-rating]');
  if (title) title.textContent = agencyTitle(state.agentDraft);
  if (rating) rating.textContent = agencyRating(state.agentDraft);
}

function handleAgentInput(event) {
  const element = event.target.closest('[data-bind-path]');
  if (!element || !state.agentDraft) return;
  if (element.dataset.arcChoice) {
    void changeArcChoice(element);
    return;
  }
  const path = JSON.parse(element.dataset.bindPath);
  let value = inputValue(element);
  if (element.matches('[data-link-value]')) value = Math.max(0, Math.min(9, Math.trunc(asNumber(value))));
  if (element.matches('[data-track-value]')) value = Math.max(0, Math.min(30, Math.trunc(asNumber(value))));
  if (typeof value === 'number' && String(value) !== element.value && element.type === 'number') {
    element.value = String(value);
  }
  setPath(state.agentDraft, path, value);
  if (path.length === 1 && path[0] === 'lifecycleStatus') {
    state.agentDraft.disabled = element.value === 'contained';
  }
  if (path.length === 1 && path[0] === 'pronouns') {
    state.agentDraft.人称代词 = element.value;
  }
  updateBoundAgentMeters(element);
  updateDerivedAgentReadouts();
  state.agentDirty = true;
  setStatus(`特工档案“${state.agentDraft.name}”有未保存修改`);
}

function rerenderAgentAfterMutation() {
  state.agentDirty = true;
  renderSelectedAgent();
}

function handleAgentAction(button) {
  if (!state.agentDraft) return;
  const action = button.dataset.agentAction;
  const index = Number(button.dataset.index);
  if (action === 'add-ability') {
    state.agentDraft.arc.异常.abilities.push({
      name: '',
      description: '',
      已练习: false,
      wellKnown: { a: 0, b: 0 }
    });
  } else if (action === 'remove-ability') {
    state.agentDraft.arc.异常.abilities.splice(index, 1);
  } else if (action === 'add-relationship') {
    state.agentDraft.arc.现实.关系.push({
      id: crypto.randomUUID(),
      name: '',
      actor: '',
      description: '',
      benefit: '',
      benefitDescription: '',
      benefitActive: false,
      closeness: 0
    });
  } else if (action === 'remove-relationship') {
    state.agentDraft.arc.现实.关系.splice(index, 1);
  } else if (action === 'add-inventory') {
    state.agentDraft.申领物.push({ name: '', description: '' });
  } else if (action === 'remove-inventory') {
    state.agentDraft.申领物.splice(index, 1);
  } else if (action === 'add-custom-track') {
    state.agentDraft.customTracks.push({ id: crypto.randomUUID(), name: '', marked: 0, struck: 0 });
  } else if (action === 'remove-custom-track') {
    state.agentDraft.customTracks.splice(index, 1);
  } else if (action === 'add-manual-tag') {
    const selectElement = byId('agentEditor').querySelector('[data-manual-tag-select]');
    const tag = asText(selectElement?.value).toUpperCase();
    if (!tag || state.agentDraft.manualUnlockTags.includes(tag)) return;
    state.agentDraft.manualUnlockTags.push(tag);
  } else if (action === 'remove-manual-tag') {
    const tag = asText(button.dataset.tag).toUpperCase();
    const tagIndex = state.agentDraft.manualUnlockTags.findIndex(value => asText(value).toUpperCase() === tag);
    if (tagIndex >= 0) state.agentDraft.manualUnlockTags.splice(tagIndex, 1);
  } else if (action === 'launch-question') {
    openQuestionDialog(index);
    return;
  } else {
    return;
  }
  rerenderAgentAfterMutation();
}

async function openQuestionDialog(abilityIndex) {
  if (!state.agentDraft) return;
  try {
    const payload = await request(
      `/api/anomaly-questions/template?agentId=${encodeURIComponent(state.agentDraft.id)}&abilityIndex=${abilityIndex}`
    );
    state.questionContext = {
      agentId: state.agentDraft.id,
      abilityIndex,
      templateId: payload.template?.id || ''
    };
    byId('questionTarget').textContent = `目标特工：${payload.agent?.name || state.agentDraft.name} · 能力：${payload.abilityName || abilityIndex + 1}`;
    byId('questionText').value = payload.template?.question || '';
    byId('questionAnswerA').value = payload.template?.answerA || '';
    byId('questionAnswerB').value = payload.template?.answerB || '';
    byId('questionTagA').value = payload.template?.tagA || '';
    byId('questionTagB').value = payload.template?.tagB || '';
    const hasActivePoll = Boolean(payload.activePoll);
    byId('questionWarning').hidden = !hasActivePoll;
    byId('questionWarning').textContent = hasActivePoll
      ? '此特工已有正在进行的问答，必须等待本轮问答结束。'
      : '';
    byId('questionSendButton').disabled = hasActivePoll;
    byId('questionDialog').showModal();
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function sendQuestion(event) {
  event.preventDefault();
  if (!state.questionContext || byId('questionSendButton').disabled) return;
  const body = {
    ...state.questionContext,
    question: byId('questionText').value.trim(),
    answerA: byId('questionAnswerA').value.trim(),
    answerB: byId('questionAnswerB').value.trim(),
    tagA: byId('questionTagA').value.trim().toUpperCase(),
    tagB: byId('questionTagB').value.trim().toUpperCase()
  };
  if (!body.question || !body.answerA || !body.answerB || !body.tagA || !body.tagB) {
    toast('问题、两个答案和两个高墙标记均不能为空', 'error');
    return;
  }
  byId('questionSendButton').disabled = true;
  try {
    await request('/api/anomaly-questions/polls', { method: 'POST', body });
    byId('questionDialog').close();
    toast('异常问答已发送');
  } catch (error) {
    byId('questionSendButton').disabled = false;
    toast(error.message, 'error');
  }
}

function renderApprovals() {
  const container = byId('approvalList');
  container.innerHTML = state.approvals.length
    ? state.approvals.map(requestEntry => {
        const rows = diffAgent(requestEntry.currentPayload, requestEntry.payload);
        return `
          <article class="approval-card">
            <header>
              <div>
                <strong>${escapeHtml(requestEntry.agentName || requestEntry.agentAka || '未知特工')}</strong>
                <small>提交人：${escapeHtml(requestEntry.requestedByDisplayName || requestEntry.requestedByUsername || '未知用户')} · ${escapeHtml(formatDateTime(requestEntry.updatedAt))}</small>
              </div>
              <span class="tag-chip">${rows.length} 项变更</span>
            </header>
            <div class="approval-body">
              ${rows.length ? `
                <div class="diff-list">
                  ${rows.map(row => `
                    <div class="diff-row">
                      <div class="diff-label">${escapeHtml(humanPath(row.path))}</div>
                      <div class="diff-value old">${escapeHtml(displayValue(row.oldValue))}</div>
                      <div class="diff-arrow">→</div>
                      <div class="diff-value new">${escapeHtml(displayValue(row.newValue))}</div>
                    </div>
                  `).join('')}
                </div>
              ` : '<p class="section-help">没有检测到字段差异，此记录会在下次数据读取时自动清理。</p>'}
            </div>
            <footer class="approval-actions">
              <button class="classic-button danger" type="button" data-approval-action="reject" data-id="${escapeAttribute(requestEntry.id)}">拒绝</button>
              <button class="classic-button primary" type="button" data-approval-action="approve" data-id="${escapeAttribute(requestEntry.id)}" ${rows.length ? '' : 'disabled'}>批准变更</button>
            </footer>
          </article>
        `;
      }).join('')
    : '<div class="empty-state"><span class="agency-mark" aria-hidden="true"></span><strong>没有待审批内容</strong><p>职业生涯提交的有效变更会显示在这里。</p></div>';
  renderNavCounts();
}

async function handleApproval(action, id) {
  const entry = state.approvals.find(item => String(item.id) === String(id));
  if (!entry) return;
  const accepted = await confirmation(
    action === 'approve' ? '批准职业生涯变更' : '拒绝职业生涯变更',
    action === 'approve'
      ? `确认将“${entry.agentName || '该特工'}”的待审批内容写入实际档案？`
      : `确认拒绝并删除“${entry.agentName || '该特工'}”的待审批内容？`
  );
  if (!accepted) return;
  if (action === 'approve') {
    await request(`/api/agent-approvals/${encodeURIComponent(id)}/approve`, { method: 'POST' });
  } else {
    await request(`/api/agent-approvals/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }
  await Promise.all([refreshApprovals(), refreshStatuses()]);
  toast(action === 'approve' ? '审批已通过' : '审批已拒绝');
}

function formatDateTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return asText(value) || '未知时间';
  return date.toLocaleString('zh-CN', { hour12: false });
}

function renderReportList() {
  const query = byId('reportSearch').value.trim().toLowerCase();
  const reports = state.reports.filter(report => {
    const haystack = [report.代号, report.date, report.异常状态, report.参与者].join(' ').toLowerCase();
    return !query || haystack.includes(query);
  });
  byId('reportList').innerHTML = reports.length
    ? reports.map(report => `
        <button class="record-item ${String(report.id) === String(state.selectedReportId) ? 'active' : ''}" type="button" data-report-id="${escapeAttribute(report.id)}">
          <span class="record-item-head"><strong>${escapeHtml(report.代号 || '未命名任务')}</strong><small>${escapeHtml(report.date || '')}</small></span>
          <p>${escapeHtml(report.异常状态 || '异常状态未填写')} · ${escapeHtml(report.最终评级 || '未评级')}</p>
        </button>
      `).join('')
    : '<div class="empty-state"><strong>暂无任务报告</strong></div>';
  byId('deleteReportButton').disabled = !state.selectedReportId;
}

function setInput(id, value) {
  byId(id).value = value ?? '';
}

function renderReportEditor() {
  const report = state.reportDraft;
  const statusSelect = byId('reportAnomalyStatus');
  statusSelect.querySelectorAll('option[data-runtime-status]').forEach(option => option.remove());
  const currentStatus = String(report.异常状态 || '');
  if (currentStatus && !Array.from(statusSelect.options).some(option => option.value === currentStatus)) {
    const option = document.createElement('option');
    option.value = currentStatus;
    option.textContent = currentStatus;
    option.dataset.runtimeStatus = 'true';
    statusSelect.append(option);
  }
  setInput('reportDate', report.date);
  setInput('reportCodename', report.代号);
  setInput('reportAnomalyStatus', report.异常状态);
  setInput('reportStatusOther', report.其他状态 || report.statusOther);
  setInput('reportChaosPool', report.混沌池 || report.chaosPool);
  setInput('reportFinalRating', report.最终评级);
  setInput('reportBehavior', report.行为 || report.习性);
  setInput('reportFocus', report.焦点);
  setInput('reportDomain', report.领域);
  setInput('reportParticipants', report.参与者);
  setInput('reportProbation', report.察看期);
  setInput('reportMvp', report.MVP);
  byId('reportDetailed').checked = Boolean(report.详尽填写);
  setInput('reportRewardPoints', report.奖励点数);
  setInput('reportRewardNotes', report.奖励说明);
  renderLooseEndRows();
  renderObjectiveRows();
}

function renderLooseEndRows() {
  const rows = state.reportDraft.散逸端 || [];
  byId('looseEndRows').innerHTML = rows.length
    ? rows.map((entry, index) => `
        <div class="table-row">
          <label><span>名称</span><input value="${escapeAttribute(entry.name || entry.名称 || '')}" data-report-array="散逸端" data-index="${index}" data-key="name"></label>
          <label><span>数量</span><input value="${escapeAttribute(entry.count ?? entry.数量 ?? '')}" data-report-array="散逸端" data-index="${index}" data-key="count"></label>
          <label><span>备注</span><input value="${escapeAttribute(entry.notes || entry.备注 || '')}" data-report-array="散逸端" data-index="${index}" data-key="notes"></label>
          <button class="classic-button small danger" type="button" data-report-remove="散逸端" data-index="${index}">删除</button>
        </div>
      `).join('')
    : '<p class="section-help">没有散逸端记录。</p>';
}

function renderObjectiveRows() {
  const rows = state.reportDraft.可选目标 || [];
  byId('objectiveRows').innerHTML = rows.length
    ? rows.map((entry, index) => `
        <div class="table-row objective-row">
          <label><span>目标</span><input value="${escapeAttribute(entry.target || entry.目标 || '')}" data-report-array="可选目标" data-index="${index}" data-key="target"></label>
          <label><span>奖励</span><input value="${escapeAttribute(entry.reward || entry.奖励 || '')}" data-report-array="可选目标" data-index="${index}" data-key="reward"></label>
          <label><span>执行特工</span><input value="${escapeAttribute(entry.agents || entry.执行特工 || '')}" data-report-array="可选目标" data-index="${index}" data-key="agents"></label>
          <button class="classic-button small danger" type="button" data-report-remove="可选目标" data-index="${index}">删除</button>
        </div>
      `).join('')
    : '<p class="section-help">没有可选目标记录。</p>';
}

function collectReportForm() {
  const report = state.reportDraft;
  report.date = byId('reportDate').value;
  report.代号 = byId('reportCodename').value.trim();
  report.异常状态 = byId('reportAnomalyStatus').value;
  report.其他状态 = byId('reportStatusOther').value.trim();
  report.混沌池 = byId('reportChaosPool').value.trim();
  report.最终评级 = byId('reportFinalRating').value.trim();
  report.行为 = byId('reportBehavior').value.trim();
  report.习性 = report.行为;
  report.焦点 = byId('reportFocus').value.trim();
  report.领域 = byId('reportDomain').value.trim();
  report.参与者 = byId('reportParticipants').value.trim();
  report.察看期 = byId('reportProbation').value.trim();
  report.MVP = byId('reportMvp').value.trim();
  report.详尽填写 = byId('reportDetailed').checked;
  report.奖励点数 = Math.max(0, numberValue('reportRewardPoints', report.详尽填写 ? 6 : 3));
  report.奖励说明 = byId('reportRewardNotes').value.trim();
  return report;
}

function newReportEditor() {
  state.selectedReportId = null;
  state.reportDraft = newReport();
  state.reportDirty = false;
  renderReportList();
  renderReportEditor();
  byId('reportCodename').focus();
}

async function selectReport(id) {
  if (String(id) === String(state.selectedReportId)) return;
  if (state.reportDirty) {
    const accepted = await confirmation('放弃未保存修改', '当前任务报告有未保存修改，是否放弃并切换？');
    if (!accepted) return;
  }
  const report = state.reports.find(entry => String(entry.id) === String(id));
  if (!report) return;
  state.selectedReportId = report.id;
  state.reportDraft = normalizeReport(report);
  state.reportDirty = false;
  renderReportList();
  renderReportEditor();
  document.querySelector('.report-editor').scrollTop = 0;
}

async function saveReport() {
  const payload = reportPayload(collectReportForm());
  const result = state.selectedReportId
    ? await request(`/api/missions/${encodeURIComponent(state.selectedReportId)}`, { method: 'PUT', body: payload })
    : await request('/api/missions', { method: 'POST', body: payload });
  const saved = normalizeReport(result.mission);
  const index = state.reports.findIndex(entry => String(entry.id) === String(saved.id));
  if (index >= 0) state.reports[index] = saved;
  else state.reports.unshift(saved);
  state.selectedReportId = saved.id;
  state.reportDraft = clone(saved);
  state.reportDirty = false;
  renderReportList();
  renderReportEditor();
  renderNavCounts();
  toast('任务报告已保存');
}

async function deleteReport() {
  if (!state.selectedReportId) return;
  const accepted = await confirmation('删除任务报告', '确认永久删除当前任务报告？');
  if (!accepted) return;
  await request(`/api/missions/${encodeURIComponent(state.selectedReportId)}`, { method: 'DELETE' });
  state.reports = state.reports.filter(entry => String(entry.id) !== String(state.selectedReportId));
  newReportEditor();
  renderNavCounts();
  toast('任务报告已删除');
}

function renderMailList() {
  const query = byId('mailSearch').value.trim().toLowerCase();
  const filtered = state.mail.filter(mail => {
    const haystack = [mail.title, mail.content].join(' ').toLowerCase();
    return !query || haystack.includes(query);
  });
  const pages = Math.max(1, Math.ceil(filtered.length / MAIL_PAGE_SIZE));
  state.mailPage = Math.min(Math.max(1, state.mailPage), pages);
  const start = (state.mailPage - 1) * MAIL_PAGE_SIZE;
  const page = filtered.slice(start, start + MAIL_PAGE_SIZE);
  byId('mailList').innerHTML = page.length
    ? page.map(mail => `
        <button class="record-item ${String(mail.id) === String(state.selectedMailId) ? 'active' : ''}" type="button" data-mail-id="${escapeAttribute(mail.id)}">
          <span class="record-item-head"><strong>${escapeHtml(mail.title || '无标题邮件')}</strong><small>${escapeHtml(formatDateTime(mail.updatedAt || mail.createdAt))}</small></span>
          <p>${escapeHtml(asText(mail.content).replace(/\s+/g, ' '))}</p>
        </button>
      `).join('')
    : '<div class="empty-state"><strong>暂无邮件</strong></div>';
  byId('mailPageLabel').textContent = `${state.mailPage} / ${pages}`;
  byId('mailPreviousButton').disabled = state.mailPage <= 1;
  byId('mailNextButton').disabled = state.mailPage >= pages;
  byId('deleteMailButton').disabled = !state.selectedMailId;
}

function renderMailEditor() {
  byId('mailEditorTitle').textContent = state.selectedMailId ? '编辑邮件' : '创建邮件';
  byId('mailTitle').value = state.mailDraft.title || '';
  byId('mailContent').value = state.mailDraft.content || '';
}

function newMailEditor() {
  state.selectedMailId = null;
  state.mailDraft = { title: '', content: '' };
  state.mailDirty = false;
  renderMailList();
  renderMailEditor();
  byId('mailTitle').focus();
}

async function selectMail(id) {
  if (String(id) === String(state.selectedMailId)) return;
  if (state.mailDirty) {
    const accepted = await confirmation('放弃未保存修改', '当前邮件有未保存修改，是否放弃并切换？');
    if (!accepted) return;
  }
  const mail = state.mail.find(entry => String(entry.id) === String(id));
  if (!mail) return;
  state.selectedMailId = mail.id;
  state.mailDraft = clone(mail);
  state.mailDirty = false;
  renderMailList();
  renderMailEditor();
}

async function saveMail() {
  const body = {
    ...state.mailDraft,
    title: byId('mailTitle').value.trim(),
    content: byId('mailContent').value.trim()
  };
  if (!body.title) {
    toast('邮件标题不能为空', 'error');
    return;
  }
  const result = state.selectedMailId
    ? await request(`/api/in-mail/${encodeURIComponent(state.selectedMailId)}`, { method: 'PUT', body })
    : await request('/api/in-mail', { method: 'POST', body });
  const saved = result.email;
  const index = state.mail.findIndex(entry => String(entry.id) === String(saved.id));
  if (index >= 0) state.mail[index] = saved;
  else state.mail.unshift(saved);
  state.selectedMailId = saved.id;
  state.mailDraft = clone(saved);
  state.mailDirty = false;
  state.mailPage = 1;
  renderMailList();
  renderMailEditor();
  renderNavCounts();
  toast('机构邮件已保存');
}

async function deleteMail() {
  if (!state.selectedMailId) return;
  const accepted = await confirmation('删除机构邮件', '确认永久删除当前邮件？');
  if (!accepted) return;
  await request(`/api/in-mail/${encodeURIComponent(state.selectedMailId)}`, { method: 'DELETE' });
  state.mail = state.mail.filter(entry => String(entry.id) !== String(state.selectedMailId));
  newMailEditor();
  renderNavCounts();
  toast('机构邮件已删除');
}

function availableAgentOptions(selectedUserId) {
  const occupied = new Set(
    state.users
      .filter(user => String(user.id) !== String(selectedUserId) && user.agentId)
      .map(user => String(user.agentId))
  );
  return state.statuses.agents.filter(agent => {
    if (agent.lifecycleStatus === 'contained' || agent.disabled) return false;
    return !occupied.has(String(agent.id));
  });
}

function renderUserList() {
  const query = byId('userSearch').value.trim().toLowerCase();
  const users = state.users.filter(user => {
    const haystack = [user.username, user.displayName, user.role].join(' ').toLowerCase();
    return !query || haystack.includes(query);
  });
  byId('userList').innerHTML = users.length
    ? users.map(user => `
        <button class="record-item ${String(user.id) === String(state.selectedUserId) ? 'active' : ''}" type="button" data-user-id="${escapeAttribute(user.id)}">
          <span class="record-item-head">
            <strong>${escapeHtml(user.displayName || user.username)}</strong>
            <span class="status-chip ${user.role === 'gm' ? 'contained' : 'active'}">${user.role === 'gm' ? '总经理' : '特工'}</span>
          </span>
          <p>@${escapeHtml(user.username)} · ${escapeHtml(agentName(user.agentId) || '未绑定特工')}</p>
        </button>
      `).join('')
    : '<div class="empty-state"><strong>暂无用户</strong></div>';
}

function agentName(agentId) {
  return state.statuses.agents.find(agent => String(agent.id) === String(agentId))?.name || '';
}

function fillAgentSelect(selectedAgentId = '') {
  const select = byId('userAgent');
  const options = availableAgentOptions(state.selectedUserId);
  select.innerHTML = `
    <option value="">未绑定</option>
    ${options.map(agent => `
      <option value="${escapeAttribute(agent.id)}" ${String(agent.id) === String(selectedAgentId) ? 'selected' : ''}>${escapeHtml(agent.name)}${agent.aka ? ` / ${escapeHtml(agent.aka)}` : ''}</option>
    `).join('')}
  `;
}

function renderUserEditor() {
  const user = state.users.find(entry => String(entry.id) === String(state.selectedUserId)) || null;
  byId('userEditorTitle').textContent = user ? `编辑用户：${user.displayName || user.username}` : '创建账号';
  byId('userUsername').value = user?.username || '';
  byId('userDisplayName').value = user?.displayName || '';
  byId('userRole').value = user?.role || 'player';
  byId('userPassword').value = '';
  fillAgentSelect(user?.agentId || '');
  const isGm = byId('userRole').value === 'gm';
  byId('userAgentField').hidden = isGm;
  byId('deleteUserButton').disabled = !user || String(user.id) === String(state.user?.id);
  byId('cancelUserEditButton').hidden = !user;
}

function renderUsers() {
  renderUserList();
  renderUserEditor();
}

function selectUser(id) {
  state.selectedUserId = id;
  renderUsers();
}

function cancelUserEdit() {
  state.selectedUserId = null;
  renderUsers();
  byId('userUsername').focus();
}

async function saveUser() {
  const creating = !state.selectedUserId;
  const body = {
    username: byId('userUsername').value.trim(),
    displayName: byId('userDisplayName').value.trim(),
    role: byId('userRole').value,
    password: byId('userPassword').value,
    agentId: byId('userRole').value === 'player' ? byId('userAgent').value : ''
  };
  if (!body.username || (creating && !body.password)) {
    toast(creating ? '新账号必须填写用户名和密码' : '用户名不能为空', 'error');
    return;
  }
  const result = creating
    ? await request('/api/users', { method: 'POST', body })
    : await request(`/api/users/${encodeURIComponent(state.selectedUserId)}`, { method: 'PUT', body });
  const saved = result.user;
  const index = state.users.findIndex(entry => String(entry.id) === String(saved.id));
  if (index >= 0) state.users[index] = saved;
  else state.users.push(saved);
  state.selectedUserId = saved.id;
  renderUsers();
  renderNavCounts();
  toast(creating ? '用户账号已创建' : '用户账号已保存');
}

async function deleteUser() {
  const user = state.users.find(entry => String(entry.id) === String(state.selectedUserId));
  if (!user) return;
  const accepted = await confirmation('删除用户', `确认永久删除用户“${user.displayName || user.username}”？`);
  if (!accepted) return;
  await request(`/api/users/${encodeURIComponent(user.id)}`, { method: 'DELETE' });
  state.users = state.users.filter(entry => String(entry.id) !== String(user.id));
  state.selectedUserId = null;
  renderUsers();
  renderNavCounts();
  toast('用户账号已删除');
}

async function refreshStatuses() {
  const latest = await request('/api/statuses');
  const localDraft = state.agentDirty ? state.agentDraft : null;
  state.statuses = {
    ...latest,
    agency: latest.agency || {},
    gm: latest.gm || {},
    agents: (latest.agents || []).map(normalizeAgent)
  };
  if (localDraft && state.statuses.agents.some(agent => String(agent.id) === String(localDraft.id))) {
    state.agentDraft = localDraft;
  } else if (state.selectedAgentId) {
    state.agentDraft = normalizeAgent(currentAgent());
    state.agentDirty = false;
  }
  renderAgentList();
  renderSelectedAgent();
  renderUsers();
  if (!state.overviewDirty) renderOverview();
  renderNavCounts();
}

async function refreshCurrentMission() {
  const result = await request('/api/current-mission');
  state.currentMission = result.mission || null;
  if (!state.overviewDirty) renderOverview();
}

async function refreshReports() {
  const result = await request('/api/missions');
  state.reports = (result.missions || []).map(normalizeReport);
  if (!state.reportDirty && state.selectedReportId) {
    const selected = state.reports.find(entry => String(entry.id) === String(state.selectedReportId));
    if (selected) state.reportDraft = clone(selected);
  }
  renderReportList();
  if (!state.reportDirty) renderReportEditor();
  renderNavCounts();
}

async function refreshMail() {
  const result = await request('/api/in-mail');
  state.mail = result.emails || [];
  if (!state.mailDirty && state.selectedMailId) {
    const selected = state.mail.find(entry => String(entry.id) === String(state.selectedMailId));
    if (selected) state.mailDraft = clone(selected);
  }
  renderMailList();
  if (!state.mailDirty) renderMailEditor();
  renderNavCounts();
}

async function refreshApprovals() {
  const button = byId('approvalRefreshButton');
  if (button) button.disabled = true;
  try {
    const result = await request('/api/agent-approvals');
    state.approvals = result.requests || [];
    renderApprovals();
    const syncState = byId('approvalSyncState');
    if (syncState) {
      syncState.textContent = `最近查询 ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`;
    }
  } finally {
    if (button) button.disabled = false;
  }
}

function populateManualTags() {
  byId('manualTagOptions').innerHTML = state.manualTags
    .map(entry => `<option value="${escapeAttribute(entry.tag)}">${escapeHtml(entry.tag)}</option>`)
    .join('');
}

function renderAll() {
  byId('gmIdentity').textContent = `${state.user.displayName || state.user.username} / 总经理`;
  renderOverview();
  renderAgentList();
  if (state.statuses.agents.length && !state.selectedAgentId) {
    selectAgentNow(state.statuses.agents[0].id);
  } else {
    renderSelectedAgent();
  }
  renderApprovals();
  renderReportList();
  renderReportEditor();
  renderMailList();
  renderMailEditor();
  renderUsers();
  populateManualTags();
  renderNavCounts();
  restorePrivateDie();
}

function connectSocket() {
  if (state.socket || typeof window.io !== 'function') return;
  state.socket = window.io({ auth: socketAuth() });
  state.socket.on('connect', () => {
    byId('connectionLamp').className = 'status-lamp online';
    byId('connectionText').textContent = '机构网络在线';
  });
  state.socket.on('disconnect', () => {
    byId('connectionLamp').className = 'status-lamp error';
    byId('connectionText').textContent = '实时同步已断开';
  });
  state.socket.on('agencyData:changed', async event => {
    try {
      if (event?.resource === 'statuses') {
        await Promise.all([refreshStatuses(), refreshApprovals()]);
      } else if (event?.resource === 'approvals') {
        await refreshApprovals();
      } else if (event?.resource === 'currentMission') {
        await refreshCurrentMission();
      } else if (event?.resource === 'mission') {
        await refreshReports();
      } else if (event?.resource === 'inMail') {
        await refreshMail();
      }
      setStatus(`已同步 ${event?.resource || '机构'} 数据`);
    } catch (error) {
      console.warn('GM live refresh failed:', error);
    }
  });
}

async function reloadAll() {
  byId('reloadButton').disabled = true;
  setStatus('正在从机构数据库载入最新记录');
  try {
    const data = await loadAdminData();
    Object.assign(state, data);
    state.statuses = {
      ...data.statuses,
      agency: data.statuses?.agency || {},
      gm: data.statuses?.gm || {},
      agents: (data.statuses?.agents || []).map(normalizeAgent)
    };
    state.reports = data.reports.map(normalizeReport);
    state.agentDirty = false;
    state.reportDirty = false;
    state.mailDirty = false;
    const selectedAgentExists = state.statuses.agents.some(agent => String(agent.id) === String(state.selectedAgentId));
    if (!selectedAgentExists) {
      state.selectedAgentId = null;
      state.agentDraft = null;
    }
    renderAll();
    connectSocket();
    byId('connectionLamp').className = 'status-lamp online';
    byId('connectionText').textContent = '机构网络在线';
    setStatus('管理后台数据已载入');
  } catch (error) {
    showFatal(error);
  } finally {
    byId('reloadButton').disabled = false;
  }
}

function handleErrors(operation) {
  return async (...args) => {
    try {
      await operation(...args);
    } catch (error) {
      console.error(error);
      toast(error.message || '操作失败', 'error');
      setStatus(error.message || '操作失败');
    }
  };
}

function bindEvents() {
  document.querySelector('.section-nav').addEventListener('click', event => {
    const button = event.target.closest('[data-section]');
    if (button) switchSection(button.dataset.section);
  });

  byId('reloadButton').addEventListener('click', handleErrors(reloadAll));
  byId('saveAgencyButton').addEventListener('click', handleErrors(saveAgency));
  byId('saveGmButton').addEventListener('click', handleErrors(saveGm));
  byId('saveMissionButton').addEventListener('click', handleErrors(saveCurrentMission));
  byId('addNewsButton').addEventListener('click', handleErrors(addNews));
  byId('newsInput').addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      handleErrors(addNews)();
    }
  });
  byId('newsList').addEventListener('click', event => {
    const button = event.target.closest('[data-news-delete]');
    if (button) handleErrors(deleteNews)(Number(button.dataset.newsDelete));
  });
  byId('privateDiceButtons').addEventListener('click', event => {
    const button = event.target.closest('[data-private-die]');
    if (button) rollPrivateDie(Number(button.dataset.privateDie));
  });
  byId('chaosEffectButton').addEventListener('click', () => byId('chaosEffectDialog').showModal());
  byId('secondaryAnomalyButton').addEventListener('click', () => byId('secondaryAnomalyDialog').showModal());

  byId('section-overview').addEventListener('input', event => {
    if (event.target.matches('input, textarea, select')) state.overviewDirty = true;
  });

  byId('agentSearch').addEventListener('input', renderAgentList);
  byId('agentList').addEventListener('click', event => {
    const button = event.target.closest('[data-agent-id]');
    if (button) handleErrors(selectAgent)(button.dataset.agentId);
  });
  byId('createAgentButton').addEventListener('click', handleErrors(createAgent));
  byId('saveAgentButton').addEventListener('click', handleErrors(saveAgent));
  byId('deleteAgentButton').addEventListener('click', handleErrors(deleteAgent));
  byId('agentEditor').addEventListener('input', handleAgentInput);
  byId('agentEditor').addEventListener('change', handleAgentInput);
  byId('agentEditor').addEventListener('click', event => {
    const button = event.target.closest('[data-agent-action]');
    if (button) handleAgentAction(button);
  });

  byId('questionCloseButton').addEventListener('click', () => byId('questionDialog').close());
  byId('questionCancelButton').addEventListener('click', () => byId('questionDialog').close());
  byId('questionForm').addEventListener('submit', handleErrors(sendQuestion));

  byId('approvalList').addEventListener('click', event => {
    const button = event.target.closest('[data-approval-action]');
    if (button) handleErrors(handleApproval)(button.dataset.approvalAction, button.dataset.id);
  });
  byId('approvalRefreshButton')?.addEventListener('click', handleErrors(refreshApprovals));

  byId('reportSearch').addEventListener('input', renderReportList);
  byId('reportList').addEventListener('click', event => {
    const button = event.target.closest('[data-report-id]');
    if (button) handleErrors(selectReport)(button.dataset.reportId);
  });
  byId('newReportButton').addEventListener('click', () => {
    if (!state.reportDirty) {
      newReportEditor();
      return;
    }
    confirmation('放弃未保存修改', '当前任务报告有未保存修改，是否放弃并新建？')
      .then(accepted => {
        if (accepted) newReportEditor();
      });
  });
  byId('saveReportButton').addEventListener('click', handleErrors(saveReport));
  byId('deleteReportButton').addEventListener('click', handleErrors(deleteReport));
  document.querySelector('.report-editor').addEventListener('input', event => {
    state.reportDirty = true;
    const arrayInput = event.target.closest('[data-report-array]');
    if (arrayInput) {
      const array = state.reportDraft[arrayInput.dataset.reportArray];
      array[Number(arrayInput.dataset.index)][arrayInput.dataset.key] = arrayInput.value;
    }
  });
  byId('reportDetailed').addEventListener('change', event => {
    const current = numberValue('reportRewardPoints', 3);
    if ([3, 6].includes(current)) byId('reportRewardPoints').value = event.target.checked ? '6' : '3';
  });
  byId('addLooseEndButton').addEventListener('click', () => {
    state.reportDraft.散逸端.push({ name: '', count: '', notes: '' });
    state.reportDirty = true;
    renderLooseEndRows();
  });
  byId('addObjectiveButton').addEventListener('click', () => {
    state.reportDraft.可选目标.push({ target: '', reward: '', agents: '' });
    state.reportDirty = true;
    renderObjectiveRows();
  });
  document.querySelector('.report-editor').addEventListener('click', event => {
    const button = event.target.closest('[data-report-remove]');
    if (!button) return;
    state.reportDraft[button.dataset.reportRemove].splice(Number(button.dataset.index), 1);
    state.reportDirty = true;
    if (button.dataset.reportRemove === '散逸端') renderLooseEndRows();
    else renderObjectiveRows();
  });

  byId('mailSearch').addEventListener('input', () => {
    state.mailPage = 1;
    renderMailList();
  });
  byId('mailList').addEventListener('click', event => {
    const button = event.target.closest('[data-mail-id]');
    if (button) handleErrors(selectMail)(button.dataset.mailId);
  });
  byId('newMailButton').addEventListener('click', () => {
    if (!state.mailDirty) {
      newMailEditor();
      return;
    }
    confirmation('放弃未保存修改', '当前邮件有未保存修改，是否放弃并创建邮件？')
      .then(accepted => {
        if (accepted) newMailEditor();
      });
  });
  byId('saveMailButton').addEventListener('click', handleErrors(saveMail));
  byId('deleteMailButton').addEventListener('click', handleErrors(deleteMail));
  byId('mailTitle').addEventListener('input', () => { state.mailDirty = true; });
  byId('mailContent').addEventListener('input', () => { state.mailDirty = true; });
  byId('mailPreviousButton').addEventListener('click', () => {
    state.mailPage -= 1;
    renderMailList();
  });
  byId('mailNextButton').addEventListener('click', () => {
    state.mailPage += 1;
    renderMailList();
  });

  byId('userSearch').addEventListener('input', renderUserList);
  byId('userList').addEventListener('click', event => {
    const button = event.target.closest('[data-user-id]');
    if (button) selectUser(button.dataset.userId);
  });
  byId('saveUserButton').addEventListener('click', handleErrors(saveUser));
  byId('deleteUserButton').addEventListener('click', handleErrors(deleteUser));
  byId('cancelUserEditButton').addEventListener('click', cancelUserEdit);
  byId('userRole').addEventListener('change', event => {
    byId('userAgentField').hidden = event.target.value === 'gm';
  });
}

bindEvents();
renderReferenceDialogs();
updateClock();
window.setInterval(updateClock, 1000);
reloadAll();
