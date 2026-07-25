export const QA_QUALITIES = Object.freeze([
  '专注',
  '共情',
  '气场',
  '欺瞒',
  '主动',
  '专业',
  '活力',
  '坚毅',
  '诡秘'
]);

export const ARC_GROUPS = Object.freeze(['异常', '现实', '职能']);

export const AGENCY_TITLES = Object.freeze([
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
]);

export const AGENCY_RATINGS = Object.freeze([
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
]);

export const LIFECYCLE_OPTIONS = Object.freeze([
  ['active', '现役'],
  ['resting', '休整'],
  ['retired', '退役'],
  ['dead', '死亡'],
  ['pending', '待定'],
  ['contained', '收容']
]);

const PATH_LABELS = Object.freeze({
  name: '姓名',
  aka: '代号',
  pronouns: '人称代词',
  人称代词: '人称代词',
  lifecycleStatus: '特工状态',
  disabled: '禁用状态',
  机构头衔: '机构头衔',
  agencyTitle: '机构头衔',
  机构评级: '机构评级',
  agencyRating: '机构评级',
  嘉奖: '嘉奖',
  申诫: '申诫',
  过载: '过载',
  mvp: 'MVP',
  察看期: '察看期',
  qa: 'QA 上限',
  qaCurrent: 'QA 当前值',
  qaPoints: 'QA 剩余点数',
  arc: 'ARC',
  choice: '选择',
  abilities: '异常能力',
  已练习: '已练习',
  wellKnown: '为人所知',
  a: '选项 A',
  b: '选项 B',
  割裂进度: '割裂进度',
  对象源头: '现实对象源头',
  关系: '人际关系',
  现实触发器: '现实触发器',
  过载解除: '过载解除',
  首要指令: '首要指令',
  许可行为: '许可行为',
  初始申领物: '初始申领物',
  wallTracks: '高墙轨道',
  marked: '已标记',
  struck: '已划除',
  customTracks: '自定义轨道',
  申领物: '申领物',
  入职问卷: '入职问卷',
  badgeName: '证件姓名',
  badgePronouns: '证件称谓代词',
  anomalyContact: '异常体接触经过',
  agencyFound: '机构接触经过',
  manifestation: '能力显化形式',
  coffee: '咖啡偏好',
  workHistory: '过往工作经历',
  officeSkills: '办公软件熟练度',
  teamValue: '团队协作价值',
  emergencyContact: '紧急联系人',
  emergencyRelation: '紧急联系人关系',
  salary: '年薪',
  supplement: '补充说明',
  realityChoice: '现实选择',
  realityQuestions: '现实专项问卷',
  qualificationAnswers: '职能资质问卷',
  qualificationQuestions: '职能资质问卷',
  question: '问题',
  answer: '回答',
  completedAt: '完成时间',
  manualUnlockTags: '额外手册权限',
  unlockedHighWallTags: '已解锁高墙标记'
});

export function clone(value) {
  if (value == null) return value;
  return typeof structuredClone === 'function'
    ? structuredClone(value)
    : JSON.parse(JSON.stringify(value));
}

export function asText(value) {
  if (value == null) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

export function asNumber(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function asList(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return [];
  return value
    .split(/[、,，/；;\n]+/)
    .map(entry => entry.trim())
    .filter(Boolean);
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function escapeAttribute(value) {
  return escapeHtml(value).replaceAll('`', '&#96;');
}

export function pathAttribute(path) {
  return escapeAttribute(JSON.stringify(path));
}

export function getPath(target, path) {
  return path.reduce((value, key) => value?.[key], target);
}

export function setPath(target, path, value) {
  let cursor = target;
  path.forEach((key, index) => {
    if (index === path.length - 1) {
      cursor[key] = value;
      return;
    }
    const nextKey = path[index + 1];
    if (!cursor[key] || typeof cursor[key] !== 'object') {
      cursor[key] = Number.isInteger(nextKey) ? [] : {};
    }
    cursor = cursor[key];
  });
}

export function normalizeTrack(value) {
  const source = value && typeof value === 'object' ? value : {};
  return {
    marked: Math.max(0, Math.trunc(asNumber(source.marked))),
    struck: Math.max(0, Math.trunc(asNumber(source.struck)))
  };
}

export function agencyTitle(agent = {}) {
  const marked = Math.max(0, Math.trunc(asNumber(agent.wallTracks?.职能?.marked)));
  const index = marked <= 1 ? 0 : Math.min(AGENCY_TITLES.length - 1, 1 + Math.floor((marked - 2) / 3));
  return AGENCY_TITLES[index];
}

export function agencyRating(agent = {}) {
  const marked = Math.max(0, Math.trunc(asNumber(agent.wallTracks?.异常?.marked)));
  const index = marked <= 1 ? 0 : Math.min(AGENCY_RATINGS.length - 1, 1 + Math.floor((marked - 2) / 3));
  return AGENCY_RATINGS[index];
}

export function normalizeAgent(source = {}) {
  const agent = clone(source) || {};
  agent.id = asText(agent.id);
  agent.name = asText(agent.name) || '未命名特工';
  agent.aka = asText(agent.aka);
  agent.pronouns = asText(agent.pronouns || agent.人称代词);
  agent.人称代词 = agent.pronouns;
  agent.profilePic = asText(agent.profilePic || agent.avatar || agent.头像);
  agent.flag = Boolean(agent.flag ?? agent.红旗);
  agent.socks = Boolean(agent.socks ?? agent.袜子);
  agent.lifecycleStatus = asText(agent.lifecycleStatus) || (agent.disabled ? 'contained' : 'active');
  agent.disabled = agent.lifecycleStatus === 'contained';
  agent.qa = agent.qa && typeof agent.qa === 'object' ? agent.qa : {};
  agent.qaCurrent = agent.qaCurrent && typeof agent.qaCurrent === 'object' ? agent.qaCurrent : {};
  agent.arc = agent.arc && typeof agent.arc === 'object' ? agent.arc : {};
  ARC_GROUPS.forEach(group => {
    if (!agent.arc[group] || typeof agent.arc[group] !== 'object') agent.arc[group] = {};
  });
  if (!Array.isArray(agent.arc.异常.abilities)) agent.arc.异常.abilities = [];
  if (!Array.isArray(agent.arc.现实.关系)) agent.arc.现实.关系 = [];
  agent.arc.职能.许可行为 = asList(agent.arc.职能.许可行为);
  agent.wallTracks = agent.wallTracks && typeof agent.wallTracks === 'object' ? agent.wallTracks : {};
  ARC_GROUPS.forEach(group => {
    agent.wallTracks[group] = normalizeTrack(agent.wallTracks[group]);
  });
  agent.customTracks = Array.isArray(agent.customTracks) ? agent.customTracks : [];
  agent.申领物 = Array.isArray(agent.申领物) ? agent.申领物 : [];
  agent.入职问卷 = agent.入职问卷 && typeof agent.入职问卷 === 'object' ? agent.入职问卷 : {};
  agent.manualUnlockTags = [...new Set(asList(agent.manualUnlockTags).map(tag => asText(tag).toUpperCase()).filter(Boolean))];
  agent.unlockedHighWallTags = asList(agent.unlockedHighWallTags);
  agent.机构头衔 = agencyTitle(agent);
  agent.agencyTitle = agent.机构头衔;
  agent.机构评级 = agencyRating(agent);
  agent.agencyRating = agent.机构评级;
  return agent;
}

export function lifecycleLabel(status) {
  return LIFECYCLE_OPTIONS.find(([value]) => value === status)?.[1] || '待定';
}

export function newReport() {
  const date = new Date().toISOString().slice(0, 10);
  return {
    id: '',
    date,
    异常状态: '',
    statusFlags: [],
    其他状态: '',
    混沌池: '',
    代号: '',
    行为: '',
    焦点: '',
    领域: '',
    参与者: '',
    察看期: '',
    MVP: '',
    最终评级: '',
    散逸端: [],
    可选目标: [],
    详尽填写: false,
    奖励点数: 3,
    奖励说明: ''
  };
}

export function normalizeReport(source = {}) {
  const report = { ...newReport(), ...clone(source) };
  report.异常状态 = asText(report.异常状态 || report.statusFlags?.[0]);
  report.statusFlags = report.异常状态 ? [report.异常状态] : [];
  report.散逸端 = Array.isArray(report.散逸端 || report.looseEnds)
    ? clone(report.散逸端 || report.looseEnds)
    : [];
  report.可选目标 = Array.isArray(report.可选目标 || report.optionalObjectives)
    ? clone(report.可选目标 || report.optionalObjectives)
    : [];
  report.详尽填写 = Boolean(report.详尽填写 ?? report.detailed);
  return report;
}

export function reportPayload(report) {
  const anomalyStatus = asText(report.异常状态);
  return {
    ...clone(report),
    statusFlags: anomalyStatus ? [anomalyStatus] : [],
    异常状态选项: anomalyStatus ? [anomalyStatus] : [],
    looseEnds: clone(report.散逸端 || []),
    optionalObjectives: clone(report.可选目标 || []),
    detailed: Boolean(report.详尽填写),
    rewardPoints: Math.max(0, Math.trunc(asNumber(report.奖励点数, report.详尽填写 ? 6 : 3))),
    rewardNotes: asText(report.奖励说明)
  };
}

export function namedText(value, fallback = '') {
  if (value && typeof value === 'object') {
    return {
      name: asText(value.name) || fallback,
      description: asText(value.description ?? value.text)
    };
  }
  const text = asText(value);
  return { name: fallback || text, description: text };
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .filter(key => !['updatedAt', 'createdAt'].includes(key))
        .map(key => [key, stableValue(value[key])])
    );
  }
  return value;
}

function valuesEqual(left, right) {
  return JSON.stringify(stableValue(left)) === JSON.stringify(stableValue(right));
}

function isSimple(value) {
  return value == null || ['string', 'number', 'boolean'].includes(typeof value);
}

export function humanPath(path) {
  return path
    .filter(key => key !== 'id')
    .map(key => {
      if (Number.isInteger(key)) return `第 ${key + 1} 项`;
      return PATH_LABELS[key] || String(key);
    })
    .join(' / ');
}

export function displayValue(value) {
  if (value == null || value === '') return '（空）';
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (Array.isArray(value) && value.every(isSimple)) return value.map(displayValue).join('、') || '（空）';
  if (typeof value === 'object') {
    const named = namedText(value);
    if (named.name || named.description) return [named.name, named.description].filter(Boolean).join('：');
  }
  return String(value);
}

export function diffAgent(current, pending) {
  const rows = [];

  function walk(left, right, path) {
    if (valuesEqual(left, right)) return;
    if (isSimple(left) && isSimple(right)) {
      rows.push({ path, oldValue: left, newValue: right });
      return;
    }
    if (Array.isArray(left) || Array.isArray(right)) {
      const before = Array.isArray(left) ? left : [];
      const after = Array.isArray(right) ? right : [];
      const max = Math.max(before.length, after.length);
      for (let index = 0; index < max; index += 1) {
        walk(before[index], after[index], [...path, index]);
      }
      return;
    }
    if ((left && typeof left === 'object') || (right && typeof right === 'object')) {
      const before = left && typeof left === 'object' ? left : {};
      const after = right && typeof right === 'object' ? right : {};
      const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])]
        .filter(key => !['updatedAt', 'createdAt'].includes(key))
        .sort((a, b) => a.localeCompare(b, 'zh-CN'));
      keys.forEach(key => walk(before[key], after[key], [...path, key]));
      return;
    }
    rows.push({ path, oldValue: left, newValue: right });
  }

  walk(current || {}, pending || {}, []);
  return rows.filter(row => row.path.length > 0 && row.path[0] !== 'id');
}

export function referenceOptions(reference, group) {
  return (Array.isArray(reference?.[group]) ? reference[group] : [])
    .map(entry => ({
      value: asText(entry?.id || entry?.name),
      label: asText(entry?.name || entry?.id)
    }))
    .filter(entry => entry.value);
}
