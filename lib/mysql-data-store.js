const crypto = require('crypto');
const fs = require('fs').promises;
const path = require('path');
const {
  applyTableAndColumnComments,
  ensureColumn
} = require('./mysql-schema-utils');
const {
  CLAIM_CONDITION_TYPES,
  DEFAULT_SOURCE_ATTRIBUTION,
  formatClaimCondition,
  inferCatalogDefaults,
  normalizeConditionType,
  normalizeRequiredRank
} = require('./requisitions/requisition-model');

function makeId(prefix) {
  return `${prefix}-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
}

function shortHash(value) {
  return crypto.createHash('sha1').update(String(value || '')).digest('hex').slice(0, 10);
}

function slugPart(value) {
  return String(value || '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function isStableItemId(value) {
  return /^item-[a-z0-9][a-z0-9-]*$/i.test(String(value || ''));
}

function makeStableItemId(item = {}) {
  if (isStableItemId(item.id)) return String(item.id).trim();
  const source = item.name || item.id || makeId('item');
  const slug = slugPart(source);
  const hash = shortHash(source);
  return slug ? `item-${slug}-${hash}` : `item-${hash}`;
}

function makeUniqueItems(items) {
  const used = new Set();
  return items.map(rawItem => {
    const item = normalizeItem(rawItem);
    const base = item.id;
    let id = base;
    let suffix = 2;
    while (used.has(id)) {
      const suffixText = `-${suffix++}`;
      id = `${base.slice(0, Math.max(1, 128 - suffixText.length))}${suffixText}`;
    }
    used.add(id);
    return { ...item, id };
  });
}

function makeAgentMirrorId(agent = {}, index = 0) {
  const data = agent && typeof agent === 'object' ? agent : {};
  const source = String(data.id || '').trim();
  if (/^agent-[a-z0-9][a-z0-9-]*$/i.test(source)) return source;
  const basis = source || data.name || data.aka || `agent-${index + 1}`;
  const slug = slugPart(basis);
  const hash = shortHash(basis);
  return slug ? `agent-${slug}-${hash}` : `agent-${hash}`;
}

const AGENT_LIFECYCLE_STATUSES = new Set(['active', 'resting', 'retired', 'dead', 'pending', 'contained']);
const AGENT_STATUS_ALIASES = {
  '现役': 'active',
  '休整': 'resting',
  '退役': 'retired',
  '死亡': 'dead',
  '待定': 'pending',
  '收容': 'contained',
  'disabled': 'contained'
};

function normalizeManualUnlockTags(value) {
  const tags = Array.isArray(value) ? value : normalizeStringArray(value);
  return [...new Set(tags
    .map(tag => String(tag || '').trim().toUpperCase())
    .filter(tag => /^[A-Z](?:[1-9]|1\d)$/.test(tag)))]
    .sort((left, right) => left.localeCompare(right, 'en', { numeric: true }));
}

function normalizeAgentLifecycle(agent = {}) {
  const source = agent && typeof agent === 'object' ? agent : {};
  const requested = String(source.lifecycleStatus || source.agentStatus || '').trim();
  const lifecycleStatus = AGENT_LIFECYCLE_STATUSES.has(requested)
    ? requested
    : (AGENT_STATUS_ALIASES[requested] || (source.disabled ? 'contained' : 'active'));
  return {
    ...source,
    lifecycleStatus,
    disabled: lifecycleStatus === 'contained',
    manualUnlockTags: normalizeManualUnlockTags(source.manualUnlockTags),
    unlockedHighWallTags: normalizeManualUnlockTags(source.unlockedHighWallTags)
  };
}

function normalizeAgentMirror(agent = {}, index = 0) {
  const data = normalizeAgentLifecycle(agent);
  const sourceId = String(data.id || '').trim();
  const name = String(data.name || sourceId || `Agent ${index + 1}`).trim();
  return {
    id: makeAgentMirrorId(data, index),
    sourceId: sourceId || null,
    name,
    aka: String(data.aka || '').trim() || null,
    disabled: Boolean(data.disabled),
    payload: data,
    sortOrder: index
  };
}

function parsePayload(value, fallback) {
  if (value == null) return fallback;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch (err) {
      return fallback;
    }
  }
  return value;
}

function formatDate(value) {
  if (!value) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function formatDateTime(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

async function readJsonFile(filePath, fallback) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw err;
  }
}

function normalizeMission(mission = {}) {
  const statusFlags = normalizeStringArray(mission.statusFlags || mission.异常状态选项 || mission.异常体状态);
  const looseEnds = normalizeLooseEnds(mission.looseEnds || mission.散逸端);
  const optionalObjectives = normalizeOptionalObjectives(mission.optionalObjectives || mission.可选目标);
  const detailed = Boolean(mission.detailed ?? mission.详尽填写);
  const behavior = mission.习性 || mission.行为 || mission.behavior || '';
  return {
    id: String(mission.id || makeId('mission')),
    date: mission.date || new Date().toISOString().slice(0, 10),
    异常状态: mission.异常状态 || statusFlags[0] || '',
    异常状态选项: statusFlags,
    statusFlags,
    其他状态: mission.其他状态 || mission.statusOther || '',
    statusOther: mission.statusOther || mission.其他状态 || '',
    混沌池: mission.混沌池 || mission.chaosPool || '',
    chaosPool: mission.chaosPool || mission.混沌池 || '',
    代号: mission.代号 || '',
    行为: behavior,
    习性: behavior,
    焦点: mission.焦点 || '',
    领域: mission.领域 || '',
    参与者: mission.参与者 || '',
    察看期: mission.察看期 || '',
    MVP: mission.MVP || '',
    最终评级: mission.最终评级 || '',
    散逸端: looseEnds,
    looseEnds,
    可选目标: optionalObjectives,
    optionalObjectives,
    详尽填写: detailed,
    detailed,
    奖励点数: normalizeNumber(mission.奖励点数 ?? mission.rewardPoints, detailed ? 6 : 3),
    rewardPoints: normalizeNumber(mission.rewardPoints ?? mission.奖励点数, detailed ? 6 : 3),
    奖励说明: mission.奖励说明 || mission.rewardNotes || ''
  };
}

function normalizeNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function normalizeStringArray(value) {
  if (Array.isArray(value)) return value.map(item => String(item || '').trim()).filter(Boolean);
  if (typeof value === 'string' && value.trim()) {
    return value.split(/[、,，/;\n]+/).map(item => item.trim()).filter(Boolean);
  }
  return [];
}

function normalizeLooseEnds(value) {
  if (!Array.isArray(value)) return [];
  return value.map(item => ({
    name: String(item?.name || item?.名称 || '').trim(),
    count: String(item?.count ?? item?.数量 ?? '').trim(),
    notes: String(item?.notes || item?.备注 || '').trim()
  })).filter(item => item.name || item.count || item.notes);
}

function normalizeOptionalObjectives(value) {
  if (!Array.isArray(value)) return [];
  return value.map(item => ({
    target: String(item?.target || item?.目标 || '').trim(),
    reward: String(item?.reward || item?.奖励 || '').trim(),
    agents: String(item?.agents || item?.执行特工 || '').trim()
  })).filter(item => item.target || item.reward || item.agents);
}

function normalizeItem(item = {}) {
  const name = String(item.name || '').trim();
  const catalogDefaults = inferCatalogDefaults(name, item);
  const claimConditionType = normalizeConditionType(catalogDefaults.claimConditionType);
  const requiredRank = claimConditionType === CLAIM_CONDITION_TYPES.RANK
    ? normalizeRequiredRank(catalogDefaults.requiredRank)
    : null;
  const rawAvailable = item.isAvailable ?? item.is_available;
  const isAvailable = rawAvailable == null
    ? true
    : (typeof rawAvailable === 'string'
      ? !['0', 'false', 'off', 'no'].includes(rawAvailable.toLowerCase())
      : Boolean(rawAvailable));
  const hasImage = Boolean(item.hasImage ?? item.has_image);
  const imageVersion = item.imageVersion ?? item.image_version;
  return {
    id: makeStableItemId({ ...item, name }),
    name,
    price: Math.max(0, typeof item.price === 'number' ? item.price : (parseInt(item.price, 10) || 0)),
    description: String(item.description || '').trim(),
    category: String(item.category || '常规装备').trim() || '常规装备',
    sourceAttribution: String(catalogDefaults.sourceAttribution || DEFAULT_SOURCE_ATTRIBUTION).trim(),
    claimConditionType,
    requiredRank,
    claimConditions: formatClaimCondition(claimConditionType, requiredRank),
    notes: String(item.notes || '').trim(),
    isAvailable,
    sortOrder: Math.max(0, parseInt(item.sortOrder ?? item.sort_order, 10) || 0),
    imageAlt: String(item.imageAlt ?? item.image_alt ?? '').trim(),
    hasImage,
    imageWidth: Number(item.imageWidth ?? item.image_width) || null,
    imageHeight: Number(item.imageHeight ?? item.image_height) || null,
    imageByteSize: Number(item.imageByteSize ?? item.image_byte_size) || null,
    imageUrl: hasImage
      ? `/api/requisitions/items/${encodeURIComponent(item.id || makeStableItemId({ ...item, name }))}/image${imageVersion ? `?v=${Math.trunc(Number(imageVersion))}` : ''}`
      : null
  };
}

function normalizeEmail(email = {}) {
  return {
    id: String(email.id || makeId('mail')),
    title: String(email.title || '').trim(),
    content: String(email.content || '').trim(),
    createdAt: email.createdAt || new Date().toISOString(),
    updatedAt: email.updatedAt || email.createdAt || new Date().toISOString(),
    readAt: email.readAt || null,
    unread: Boolean(email.unread)
  };
}

function normalizeMailData(data) {
  if (Array.isArray(data?.emails)) {
    return { emails: data.emails.map(normalizeEmail).filter(email => email.title || email.content) };
  }
  if (data?.email && typeof data.email === 'object') {
    return { emails: [normalizeEmail(data.email)] };
  }
  return { emails: [] };
}

function normalizeMissionNote(note = {}) {
  return {
    id: String(note.id || makeId('note')),
    title: String(note.title || note.name || '未命名任务笔记').trim(),
    content: String(note.content || '').trim(),
    createdAt: note.createdAt || new Date().toISOString(),
    updatedAt: note.updatedAt || note.createdAt || new Date().toISOString()
  };
}

function normalizeStatusesDocument(data = {}) {
  const source = data && typeof data === 'object' ? data : {};
  const agency = source.agency && typeof source.agency === 'object' ? { ...source.agency } : {};
  const gm = source.gm && typeof source.gm === 'object' ? { ...source.gm } : {};
  if (!agency.分部名) agency.分部名 = agency.branchName || '悉尼';
  return {
    ...source,
    agency,
    gm,
    agents: Array.isArray(source.agents) ? source.agents.map(normalizeAgentLifecycle) : []
  };
}

const CURRENT_MISSION_TYPES = new Set(['anomaly_recovery', 'cleanup', 'market_disruption', 'other']);

function normalizeCurrentMission(mission = {}) {
  const source = mission && typeof mission === 'object' ? mission : {};
  const type = CURRENT_MISSION_TYPES.has(source.type) ? source.type : 'other';
  return {
    id: 'current',
    name: String(source.name || '').trim(),
    code: String(source.code || '').trim(),
    type,
    plannedDate: formatDate(source.plannedDate),
    primaryObjective: String(source.primaryObjective || '').trim(),
    optionalCompleted: Math.max(0, Math.trunc(normalizeNumber(source.optionalCompleted))),
    optionalTotal: Math.max(0, Math.trunc(normalizeNumber(source.optionalTotal))),
    optionalReward: Math.trunc(normalizeNumber(source.optionalReward)),
    chaos: Math.max(0, Math.trunc(normalizeNumber(source.chaos))),
    looseEnds: Math.max(0, Math.trunc(normalizeNumber(source.looseEnds))),
    realityChangeFailures: Math.max(0, Math.trunc(normalizeNumber(source.realityChangeFailures))),
    updatedAt: formatDateTime(source.updatedAt)
  };
}

function normalizeArcReferenceDocument(data = {}) {
  return data && typeof data === 'object' ? JSON.parse(JSON.stringify(data)) : {};
}

function normalizeApprovalArray(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string' && value.trim()) return value.split(/[\/\n、；;]+/).map(item => item.trim()).filter(Boolean);
  return [];
}

function normalizeApprovalNumber(value, fallback = 0) {
  const next = Number(value ?? fallback);
  return Number.isFinite(next) ? next : fallback;
}

function normalizeApprovalText(value) {
  return String(value ?? '').trim();
}

function normalizeApprovalNumberRecord(record = {}) {
  return Object.fromEntries(Object.entries(record || {})
    .map(([key, value]) => [key, normalizeApprovalNumber(value)])
    .filter(([, value]) => value !== 0));
}

function stableApprovalValue(value) {
  if (Array.isArray(value)) return value.map(stableApprovalValue);
  if (value && typeof value === 'object') {
    return Object.keys(value).sort().reduce((acc, key) => {
      if (key === 'customTracks') return acc;
      acc[key] = stableApprovalValue(value[key]);
      return acc;
    }, {});
  }
  return value ?? null;
}

function approvalComparableAgent(agent = {}) {
  const source = agent && typeof agent === 'object' ? agent : {};
  const arc = source.arc || {};
  return {
    identity: {
      name: normalizeApprovalText(source.name),
      aka: normalizeApprovalText(source.aka),
      pronouns: normalizeApprovalText(source.pronouns || source.人称代词),
      title: normalizeApprovalText(source.机构头衔),
      rating: normalizeApprovalText(source.机构评级)
    },
    arc: {
      anomaly: normalizeApprovalText(arc.异常?.choice),
      reality: normalizeApprovalText(arc.现实?.choice),
      competency: normalizeApprovalText(arc.职能?.choice)
    },
    status: {
      overload: normalizeApprovalNumber(source.过载),
      commendations: normalizeApprovalNumber(source.嘉奖),
      reprimands: normalizeApprovalNumber(source.申诫),
      mvp: normalizeApprovalNumber(source.mvp ?? source.任务MVP),
      probation: normalizeApprovalNumber(source.察看期),
      qaPoints: normalizeApprovalNumber(source.qaPoints ?? source.totalGrowthPoints)
    },
    qa: normalizeApprovalNumberRecord(source.qa),
    anomaly: {
      abilities: normalizeApprovalArray(arc.异常?.abilities)
    },
    reality: {
      trigger: arc.现实?.现实触发器 || null,
      relief: arc.现实?.过载解除 || null,
      exposure: normalizeApprovalNumber(arc.现实?.割裂进度),
      source: normalizeApprovalText(arc.现实?.对象源头),
      relationships: normalizeApprovalArray(arc.现实?.关系)
    },
    competency: {
      primeDirective: arc.职能?.首要指令 || null,
      authorized: normalizeApprovalArray(arc.职能?.许可行为),
      initialItem: arc.职能?.初始申领物 || null
    },
    items: normalizeApprovalArray(source.申领物),
    onboarding: source.入职问卷 || {},
    wallTracks: source.wallTracks || {}
  };
}

function hasApprovalChanges(nextPayload = {}, currentPayload = {}) {
  return JSON.stringify(stableApprovalValue(approvalComparableAgent(nextPayload))) !== JSON.stringify(stableApprovalValue(approvalComparableAgent(currentPayload)));
}

class MysqlDataStore {
  constructor({ pool, rootDir }) {
    this.pool = pool;
    this.rootDir = rootDir;
    this.dataDir = path.join(rootDir, 'data');
    this.missionNotesDir = path.join(rootDir, 'missionNotes');
  }

  async init() {
    await this.createSchema();
    await this.migrateJsonSeeds();
    const statuses = normalizeStatusesDocument(await this.getStatuses());
    await this.putDocument('statuses', statuses);
    await this.normalizeAgencyItemIds();
    await this.syncAgentsFromStatuses(statuses);
    await this.seedCurrentMission(statuses);
    await this.applySchemaComments();
  }

  async createSchema() {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version VARCHAR(80) PRIMARY KEY,
        applied_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS app_documents (
        document_key VARCHAR(80) PRIMARY KEY,
        payload JSON NOT NULL,
        schema_version INT NOT NULL DEFAULT 1,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS agency_items (
        id VARCHAR(128) PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        price INT NOT NULL DEFAULT 0,
        description TEXT NULL,
        category VARCHAR(80) NOT NULL DEFAULT '常规装备',
        source_attribution VARCHAR(160) NOT NULL DEFAULT '机构目录',
        claim_condition_type ENUM('unrestricted','rank','controlled') NOT NULL DEFAULT 'unrestricted',
        required_rank VARCHAR(32) NULL,
        claim_conditions TEXT NULL,
        notes TEXT NULL,
        is_available TINYINT(1) NOT NULL DEFAULT 1,
        image_alt VARCHAR(255) NULL,
        image_mime_type VARCHAR(80) NULL,
        image_data MEDIUMBLOB NULL,
        image_width INT UNSIGNED NULL,
        image_height INT UNSIGNED NULL,
        image_byte_size INT UNSIGNED NULL,
        image_sha256 CHAR(64) NULL,
        image_updated_at DATETIME(3) NULL,
        sort_order INT NOT NULL DEFAULT 0,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        INDEX idx_agency_items_sort (sort_order, name)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    await this.ensureAgencyItemColumns();
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS agency_agents (
        id VARCHAR(128) PRIMARY KEY,
        source_id VARCHAR(255) NULL,
        name VARCHAR(255) NOT NULL,
        aka VARCHAR(255) NULL,
        disabled TINYINT(1) NOT NULL DEFAULT 0,
        payload JSON NOT NULL,
        sort_order INT NOT NULL DEFAULT 0,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        UNIQUE KEY uq_agency_agents_source (source_id),
        INDEX idx_agency_agents_sort (sort_order, name),
        INDEX idx_agency_agents_disabled (disabled)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    await this.ensureAgentColumns();
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS agent_change_requests (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        agent_id VARCHAR(128) NOT NULL,
        requested_by_user_id INT NULL,
        payload JSON NOT NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        UNIQUE KEY uq_agent_change_requests_agent (agent_id),
        INDEX idx_agent_change_requests_user (requested_by_user_id),
        INDEX idx_agent_change_requests_created (created_at),
        CONSTRAINT fk_agent_change_requests_agent FOREIGN KEY (agent_id) REFERENCES agency_agents(id) ON DELETE CASCADE,
        CONSTRAINT fk_agent_change_requests_user FOREIGN KEY (requested_by_user_id) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS mission_reports (
        id VARCHAR(128) PRIMARY KEY,
        report_date DATE NULL,
        anomaly_status VARCHAR(120) NULL,
        status_flags JSON NULL,
        status_other_text TEXT NULL,
        chaos_pool VARCHAR(120) NULL,
        codename VARCHAR(255) NULL,
        behavior TEXT NULL,
        focus_text TEXT NULL,
        domain_text TEXT NULL,
        participants TEXT NULL,
        observation_text VARCHAR(255) NULL,
        mvp_text VARCHAR(255) NULL,
        final_rating VARCHAR(120) NULL,
        loose_ends JSON NULL,
        optional_objectives JSON NULL,
        reward_points INT NOT NULL DEFAULT 3,
        is_detailed TINYINT(1) NOT NULL DEFAULT 0,
        reward_notes TEXT NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        INDEX idx_mission_reports_date (report_date, created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    await this.ensureMissionReportColumns();
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS agency_current_mission (
        id VARCHAR(32) PRIMARY KEY,
        mission_name VARCHAR(255) NOT NULL DEFAULT '',
        mission_code VARCHAR(80) NOT NULL DEFAULT '',
        mission_type ENUM('anomaly_recovery', 'cleanup', 'market_disruption', 'other') NOT NULL DEFAULT 'other',
        planned_date DATE NULL,
        primary_objective TEXT NULL,
        optional_completed INT UNSIGNED NOT NULL DEFAULT 0,
        optional_total INT UNSIGNED NOT NULL DEFAULT 0,
        optional_reward INT NOT NULL DEFAULT 0,
        chaos_value INT UNSIGNED NOT NULL DEFAULT 0,
        loose_ends INT UNSIGNED NOT NULL DEFAULT 0,
        reality_change_failures INT UNSIGNED NOT NULL DEFAULT 0,
        updated_by_user_id INT NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        INDEX idx_current_mission_planned_date (planned_date),
        CONSTRAINT fk_current_mission_user FOREIGN KEY (updated_by_user_id) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS mission_notes (
        id VARCHAR(128) PRIMARY KEY,
        title VARCHAR(255) NOT NULL,
        content LONGTEXT NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        INDEX idx_mission_notes_updated (updated_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS inbox_emails (
        id VARCHAR(128) PRIMARY KEY,
        title VARCHAR(255) NOT NULL,
        content LONGTEXT NULL,
        created_by_user_id INT NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        INDEX idx_inbox_emails_created (created_at),
        CONSTRAINT fk_inbox_emails_user FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS inbox_email_reads (
        email_id VARCHAR(128) NOT NULL,
        user_id INT NOT NULL,
        read_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        PRIMARY KEY (email_id, user_id),
        CONSTRAINT fk_inbox_email_reads_email FOREIGN KEY (email_id) REFERENCES inbox_emails(id) ON DELETE CASCADE,
        CONSTRAINT fk_inbox_email_reads_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);
    await this.pool.query(
      `INSERT IGNORE INTO schema_migrations (version) VALUES (?)`,
      ['agencyos-mysql-v1']
    );
  }

  async applySchemaComments() {
    await applyTableAndColumnComments(this.pool, 'schema_migrations', '数据库结构迁移记录', [
      { name: 'version', definition: 'VARCHAR(80) NOT NULL', comment: '迁移版本号或结构标识' },
      { name: 'applied_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)', comment: '迁移首次应用时间' }
    ]);

    await applyTableAndColumnComments(this.pool, 'app_documents', '原 JSON 文件迁入后的通用文档存储，保存低频整体配置', [
      { name: 'document_key', definition: 'VARCHAR(80) NOT NULL', comment: '文档键，例如 statuses、arc-reference、siphon' },
      { name: 'payload', definition: 'JSON NOT NULL', comment: '完整 JSON 内容' },
      { name: 'schema_version', definition: 'INT NOT NULL DEFAULT 1', comment: '文档结构版本号' },
      { name: 'created_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)', comment: '记录创建时间' },
      { name: 'updated_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)', comment: '记录更新时间' }
    ]);

    await applyTableAndColumnComments(this.pool, 'agency_items', '机构申领物权威目录，供独立申领物库浏览、编辑与购买', [
      { name: 'id', definition: 'VARCHAR(128) NOT NULL', comment: '稳定申领物 ID，统一使用 item- 前缀的 ASCII 主键' },
      { name: 'name', definition: 'VARCHAR(255) NOT NULL', comment: '申领物名称' },
      { name: 'price', definition: 'INT NOT NULL DEFAULT 0', comment: '玩家购买时扣除的嘉奖点数' },
      { name: 'description', definition: 'TEXT NULL', comment: '申领物公开功能与效果说明' },
      { name: 'category', definition: "VARCHAR(80) NOT NULL DEFAULT '常规装备'", comment: '目录分类，用于筛选与分组' },
      { name: 'source_attribution', definition: "VARCHAR(160) NOT NULL DEFAULT '机构目录'", comment: '申领物来源归属，用于检索、筛选和档案追溯' },
      { name: 'claim_condition_type', definition: "ENUM('unrestricted','rank','controlled') NOT NULL DEFAULT 'unrestricted'", comment: '结构化申领条件：无限制、最低职位或管控' },
      { name: 'required_rank', definition: 'VARCHAR(32) NULL', comment: '职位条件所要求的最低机构头衔；非职位条件时为空' },
      { name: 'claim_conditions', definition: 'TEXT NULL', comment: '由结构化申领条件生成的兼容展示文字' },
      { name: 'notes', definition: 'TEXT NULL', comment: '面向特工展示的机构备注或使用提示' },
      { name: 'is_available', definition: 'TINYINT(1) NOT NULL DEFAULT 1', comment: '目录上架状态；下架后仅总经理可在申领物库中查看' },
      { name: 'image_alt', definition: 'VARCHAR(255) NULL', comment: '屏幕阅读器和图片加载失败时使用的替代文字' },
      { name: 'image_mime_type', definition: 'VARCHAR(80) NULL', comment: '规范化图片 MIME 类型' },
      { name: 'image_data', definition: 'MEDIUMBLOB NULL', comment: '受鉴权接口提供的申领物图片二进制' },
      { name: 'image_width', definition: 'INT UNSIGNED NULL', comment: '规范化图片宽度像素' },
      { name: 'image_height', definition: 'INT UNSIGNED NULL', comment: '规范化图片高度像素' },
      { name: 'image_byte_size', definition: 'INT UNSIGNED NULL', comment: '规范化图片字节数' },
      { name: 'image_sha256', definition: 'CHAR(64) NULL', comment: '图片内容 SHA-256 缓存标识' },
      { name: 'image_updated_at', definition: 'DATETIME(3) NULL', comment: '图片最近更新时间' },
      { name: 'sort_order', definition: 'INT NOT NULL DEFAULT 0', comment: '列表排序序号' },
      { name: 'created_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)', comment: '记录创建时间' },
      { name: 'updated_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)', comment: '记录更新时间' }
    ]);

    await applyTableAndColumnComments(this.pool, 'agency_agents', '特工卡结构化镜像表，来源于 statuses 文档中的 agents 数组', [
      { name: 'id', definition: 'VARCHAR(128) NOT NULL', comment: '特工主键，优先沿用 agent- 前缀的原特工 ID' },
      { name: 'source_id', definition: 'VARCHAR(255) NULL', comment: '原 statuses.agents 中的 id，用于兼容旧数据' },
      { name: 'name', definition: 'VARCHAR(255) NOT NULL', comment: '特工姓名' },
      { name: 'aka', definition: 'VARCHAR(255) NULL', comment: '特工代号或玩家常用显示名' },
      { name: 'disabled', definition: 'TINYINT(1) NOT NULL DEFAULT 0', comment: '兼容旧版禁用标记；仅 lifecycle_status=contained 时为 1' },
      { name: 'lifecycle_status', definition: "ENUM('active','resting','retired','dead','pending','contained') NOT NULL DEFAULT 'active'", comment: '特工状态：现役、休整、退役、死亡、待定或收容' },
      { name: 'manual_unlock_tags', definition: 'JSON NULL', comment: '总经理为该特工额外解锁的手册高墙标签数组，例如 T3、U2' },
      { name: 'payload', definition: 'JSON NOT NULL', comment: '完整特工卡 JSON 快照' },
      { name: 'sort_order', definition: 'INT NOT NULL DEFAULT 0', comment: '特工在看板中的排序序号' },
      { name: 'created_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)', comment: '镜像记录创建时间' },
      { name: 'updated_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)', comment: '镜像记录更新时间' }
    ]);

    await applyTableAndColumnComments(this.pool, 'agency_current_mission', '当前任务单例配置及混沌控制数据，工作台和总经理工具共用', [
      { name: 'id', definition: 'VARCHAR(32) NOT NULL', comment: '单例主键，固定为 current' },
      { name: 'mission_name', definition: "VARCHAR(255) NOT NULL DEFAULT ''", comment: '当前任务名称' },
      { name: 'mission_code', definition: "VARCHAR(80) NOT NULL DEFAULT ''", comment: '当前任务代号' },
      { name: 'mission_type', definition: "ENUM('anomaly_recovery','cleanup','market_disruption','other') NOT NULL DEFAULT 'other'", comment: '任务类型：异常体回收、清扫行动、市场破坏或其他' },
      { name: 'planned_date', definition: 'DATE NULL', comment: '任务计划日期' },
      { name: 'primary_objective', definition: 'TEXT NULL', comment: '主要目标说明' },
      { name: 'optional_completed', definition: 'INT UNSIGNED NOT NULL DEFAULT 0', comment: '已完成的可选目标数量' },
      { name: 'optional_total', definition: 'INT UNSIGNED NOT NULL DEFAULT 0', comment: '可选目标总数量' },
      { name: 'optional_reward', definition: 'INT NOT NULL DEFAULT 0', comment: '达成可选目标时奖励的嘉奖点数' },
      { name: 'chaos_value', definition: 'INT UNSIGNED NOT NULL DEFAULT 0', comment: '当前任务混沌值' },
      { name: 'loose_ends', definition: 'INT UNSIGNED NOT NULL DEFAULT 0', comment: '当前任务散逸端数量' },
      { name: 'reality_change_failures', definition: 'INT UNSIGNED NOT NULL DEFAULT 0', comment: '当前任务现实变更失败次数' },
      { name: 'updated_by_user_id', definition: 'INT NULL', comment: '最近修改该任务的总经理用户 ID' },
      { name: 'created_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)', comment: '记录创建时间' },
      { name: 'updated_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)', comment: '最近更新时间' }
    ]);

    await applyTableAndColumnComments(this.pool, 'agent_change_requests', '职业生涯应用提交的待审批特工卡变更，每个特工最多保留一条待审稿', [
      { name: 'id', definition: 'BIGINT UNSIGNED NOT NULL AUTO_INCREMENT', comment: '审批请求自增 ID' },
      { name: 'agent_id', definition: 'VARCHAR(128) NOT NULL', comment: '待变更的特工 ID，关联 agency_agents.id' },
      { name: 'requested_by_user_id', definition: 'INT NULL', comment: '提交审批的玩家用户 ID' },
      { name: 'payload', definition: 'JSON NOT NULL', comment: '职业生涯应用提交的完整特工卡草稿' },
      { name: 'created_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)', comment: '首次提交时间' },
      { name: 'updated_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)', comment: '最近更新草稿时间' }
    ]);

    await applyTableAndColumnComments(this.pool, 'mission_reports', '任务报告列表，替代原 data/mission.json', [
      { name: 'id', definition: 'VARCHAR(128) NOT NULL', comment: '任务报告 ID' },
      { name: 'report_date', definition: 'DATE NULL', comment: '任务报告日期' },
      { name: 'anomaly_status', definition: 'VARCHAR(120) NULL', comment: '异常状态' },
      { name: 'status_flags', definition: 'JSON NULL', comment: '异常体状态复选项：已中和、已捕获、已逃脱、其他' },
      { name: 'status_other_text', definition: 'TEXT NULL', comment: '异常体状态为其他时的说明' },
      { name: 'chaos_pool', definition: 'VARCHAR(120) NULL', comment: '混沌池记录，仅供总经理参考' },
      { name: 'codename', definition: 'VARCHAR(255) NULL', comment: '任务代号' },
      { name: 'behavior', definition: 'TEXT NULL', comment: '异常习性或行为描述' },
      { name: 'focus_text', definition: 'TEXT NULL', comment: '任务焦点' },
      { name: 'domain_text', definition: 'TEXT NULL', comment: '任务领域' },
      { name: 'participants', definition: 'TEXT NULL', comment: '参与者名单或说明' },
      { name: 'observation_text', definition: 'VARCHAR(255) NULL', comment: '观察结果' },
      { name: 'mvp_text', definition: 'VARCHAR(255) NULL', comment: 'MVP 记录' },
      { name: 'final_rating', definition: 'VARCHAR(120) NULL', comment: '最终评级' },
      { name: 'loose_ends', definition: 'JSON NULL', comment: '散逸端表格，包含名称、数量、备注' },
      { name: 'optional_objectives', definition: 'JSON NULL', comment: '可选目标表格，包含目标、奖励、执行特工' },
      { name: 'reward_points', definition: 'INT NOT NULL DEFAULT 3', comment: '任务报告嘉奖点数，普通 3，详尽 6' },
      { name: 'is_detailed', definition: 'TINYINT(1) NOT NULL DEFAULT 0', comment: '是否详尽填写任务报告' },
      { name: 'reward_notes', definition: 'TEXT NULL', comment: '任务报告奖励或补充说明' },
      { name: 'created_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)', comment: '记录创建时间' },
      { name: 'updated_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)', comment: '记录更新时间' }
    ]);

    await applyTableAndColumnComments(this.pool, 'mission_notes', '任务笔记，替代原 missionNotes.json 和 missionNotes/*.md', [
      { name: 'id', definition: 'VARCHAR(128) NOT NULL', comment: '任务笔记 ID' },
      { name: 'title', definition: 'VARCHAR(255) NOT NULL', comment: '任务笔记标题' },
      { name: 'content', definition: 'LONGTEXT NULL', comment: '任务笔记正文' },
      { name: 'created_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)', comment: '记录创建时间' },
      { name: 'updated_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)', comment: '记录更新时间' }
    ]);

    await applyTableAndColumnComments(this.pool, 'inbox_emails', '机构邮箱邮件列表，替代原 data/inMail.json', [
      { name: 'id', definition: 'VARCHAR(128) NOT NULL', comment: '邮件 ID' },
      { name: 'title', definition: 'VARCHAR(255) NOT NULL', comment: '邮件标题' },
      { name: 'content', definition: 'LONGTEXT NULL', comment: '邮件正文' },
      { name: 'created_by_user_id', definition: 'INT NULL', comment: '创建该邮件的总经理用户 ID' },
      { name: 'created_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)', comment: '邮件创建时间' },
      { name: 'updated_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)', comment: '邮件更新时间' }
    ]);

    await applyTableAndColumnComments(this.pool, 'inbox_email_reads', '机构邮箱邮件已读记录，按用户记录 new 提醒状态', [
      { name: 'email_id', definition: 'VARCHAR(128) NOT NULL', comment: '邮件 ID，关联 inbox_emails.id' },
      { name: 'user_id', definition: 'INT NOT NULL', comment: '用户 ID，关联 users.id' },
      { name: 'read_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)', comment: '该用户首次标记已读时间' }
    ]);

    await this.pool.query(
      `INSERT IGNORE INTO schema_migrations (version) VALUES (?)`,
      ['agencyos-schema-comments-v1']
    );
  }

  async ensureMissionReportColumns() {
    const columns = [
      ['status_flags', 'JSON NULL'],
      ['status_other_text', 'TEXT NULL'],
      ['chaos_pool', 'VARCHAR(120) NULL'],
      ['loose_ends', 'JSON NULL'],
      ['optional_objectives', 'JSON NULL'],
      ['reward_points', 'INT NOT NULL DEFAULT 3'],
      ['is_detailed', 'TINYINT(1) NOT NULL DEFAULT 0'],
      ['reward_notes', 'TEXT NULL']
    ];
    for (const [name, definition] of columns) {
      await ensureColumn(this.pool, 'mission_reports', name, definition);
    }
  }

  async ensureAgencyItemColumns() {
    const columns = [
      ['category', "VARCHAR(80) NOT NULL DEFAULT '常规装备' AFTER description"],
      ['source_attribution', "VARCHAR(160) NOT NULL DEFAULT '机构目录' AFTER category"],
      ['claim_condition_type', "ENUM('unrestricted','rank','controlled') NOT NULL DEFAULT 'unrestricted' AFTER source_attribution"],
      ['required_rank', 'VARCHAR(32) NULL AFTER claim_condition_type'],
      ['claim_conditions', 'TEXT NULL AFTER required_rank'],
      ['notes', 'TEXT NULL AFTER claim_conditions'],
      ['is_available', 'TINYINT(1) NOT NULL DEFAULT 1 AFTER notes'],
      ['image_alt', 'VARCHAR(255) NULL AFTER is_available'],
      ['image_mime_type', 'VARCHAR(80) NULL AFTER image_alt'],
      ['image_data', 'MEDIUMBLOB NULL AFTER image_mime_type'],
      ['image_width', 'INT UNSIGNED NULL AFTER image_data'],
      ['image_height', 'INT UNSIGNED NULL AFTER image_width'],
      ['image_byte_size', 'INT UNSIGNED NULL AFTER image_height'],
      ['image_sha256', 'CHAR(64) NULL AFTER image_byte_size'],
      ['image_updated_at', 'DATETIME(3) NULL AFTER image_sha256']
    ];
    for (const [name, definition] of columns) {
      await ensureColumn(this.pool, 'agency_items', name, definition);
    }
  }

  async ensureAgentColumns() {
    await ensureColumn(
      this.pool,
      'agency_agents',
      'lifecycle_status',
      "ENUM('active','resting','retired','dead','pending','contained') NOT NULL DEFAULT 'active' AFTER disabled"
    );
    await ensureColumn(this.pool, 'agency_agents', 'manual_unlock_tags', 'JSON NULL AFTER lifecycle_status');
    const [indexes] = await this.pool.query("SHOW INDEX FROM agency_agents WHERE Key_name = 'idx_agency_agents_lifecycle'");
    if (!indexes.length) {
      await this.pool.query('ALTER TABLE agency_agents ADD INDEX idx_agency_agents_lifecycle (lifecycle_status, sort_order)');
    }
  }

  async migrateJsonSeeds() {
    await this.seedDocument('statuses', 'statuses.json', { agency: {}, gm: {}, agents: [] });
    await this.seedDocument('arc-reference', 'arc-reference.json', {});
    await this.seedDocument('career-reference', 'career-reference.json', {
      version: 1,
      stats: [],
      onboardingFields: [],
      competencyQuestions: {}
    });
    await this.seedDocument('siphon', 'siphon.json', { items: [] });
    await this.seedItems();
    await this.seedMissionReports();
    await this.seedInboxEmails();
    await this.seedMissionNotes();
  }

  async seedDocument(key, filename, fallback) {
    const [rows] = await this.pool.query('SELECT document_key FROM app_documents WHERE document_key = ? LIMIT 1', [key]);
    if (rows.length > 0) return;
    const payload = await readJsonFile(path.join(this.dataDir, filename), fallback);
    await this.putDocument(key, payload);
  }

  async seedItems() {
    const [[row]] = await this.pool.query('SELECT COUNT(*) AS count FROM agency_items');
    if (Number(row.count) > 0) return;
    const data = await readJsonFile(path.join(this.dataDir, 'items.json'), { items: [] });
    const items = Array.isArray(data.items) ? makeUniqueItems(data.items).filter(item => item.name) : [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      await this.pool.query(
        `INSERT INTO agency_items
         (id, name, price, description, category, source_attribution, claim_condition_type,
          required_rank, claim_conditions, notes, is_available, image_alt, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          item.id,
          item.name,
          item.price,
          item.description,
          item.category,
          item.sourceAttribution,
          item.claimConditionType,
          item.requiredRank,
          item.claimConditions,
          item.notes,
          item.isAvailable ? 1 : 0,
          item.imageAlt,
          i
        ]
      );
    }
  }

  async seedMissionReports() {
    const [[row]] = await this.pool.query('SELECT COUNT(*) AS count FROM mission_reports');
    if (Number(row.count) > 0) return;
    const data = await readJsonFile(path.join(this.dataDir, 'mission.json'), { missions: [] });
    const missions = Array.isArray(data.missions) ? data.missions.map(normalizeMission) : [];
    for (const mission of missions.reverse()) {
      await this.createMission(mission);
    }
  }

  async seedInboxEmails() {
    const [[row]] = await this.pool.query('SELECT COUNT(*) AS count FROM inbox_emails');
    if (Number(row.count) > 0) return;
    const data = normalizeMailData(await readJsonFile(path.join(this.dataDir, 'inMail.json'), { emails: [] }));
    for (const email of data.emails.reverse()) {
      await this.createEmail(email);
    }
  }

  async seedMissionNotes() {
    const [[row]] = await this.pool.query('SELECT COUNT(*) AS count FROM mission_notes');
    if (Number(row.count) > 0) return;
    const data = await readJsonFile(path.join(this.dataDir, 'missionNotes.json'), null);
    let notes = data && Array.isArray(data.notes) ? data.notes.map(normalizeMissionNote) : [];
    if (notes.length === 0) {
      try {
        const files = await fs.readdir(this.missionNotesDir);
        notes = [];
        for (const filename of files.filter(file => file.endsWith('.md'))) {
          const title = filename.replace(/\.md$/, '');
          const content = await fs.readFile(path.join(this.missionNotesDir, filename), 'utf8');
          notes.push(normalizeMissionNote({ id: encodeURIComponent(title), title, content }));
        }
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
    }
    for (const note of notes.reverse()) {
      await this.createMissionNote(note);
    }
  }

  async seedCurrentMission(statuses = {}) {
    const [rows] = await this.pool.query('SELECT id FROM agency_current_mission WHERE id = ? LIMIT 1', ['current']);
    if (rows.length) return;
    const agency = statuses?.agency || {};
    await this.pool.query(
      `INSERT INTO agency_current_mission
       (id, mission_name, mission_code, mission_type, planned_date, primary_objective,
        optional_completed, optional_total, optional_reward, chaos_value, loose_ends,
        reality_change_failures, updated_by_user_id)
       VALUES ('current', '', '', 'other', NULL, '', 0, 0, 0, ?, ?, 0, NULL)`,
      [Math.max(0, normalizeNumber(agency.混沌值)), Math.max(0, normalizeNumber(agency.散逸端))]
    );
  }

  async getDocument(key, fallback) {
    const [rows] = await this.pool.query('SELECT payload FROM app_documents WHERE document_key = ? LIMIT 1', [key]);
    return rows[0] ? parsePayload(rows[0].payload, fallback) : fallback;
  }

  async putDocument(key, payload) {
    await this.pool.query(
      `INSERT INTO app_documents (document_key, payload)
       VALUES (?, ?)
       ON DUPLICATE KEY UPDATE payload = VALUES(payload), updated_at = CURRENT_TIMESTAMP(3)`,
      [key, JSON.stringify(payload)]
    );
    return payload;
  }

  async getStatuses() {
    return normalizeStatusesDocument(await this.getDocument('statuses', { agency: {}, gm: {}, agents: [] }));
  }

  async putStatuses(data) {
    const payload = normalizeStatusesDocument(data || { agency: {}, gm: {}, agents: [] });
    await this.putDocument('statuses', payload);
    await this.syncAgentsFromStatuses(payload);
    return payload;
  }

  async getCurrentMission() {
    const [rows] = await this.pool.query(
      `SELECT id, mission_name AS name, mission_code AS code, mission_type AS type,
              planned_date AS plannedDate, primary_objective AS primaryObjective,
              optional_completed AS optionalCompleted, optional_total AS optionalTotal,
              optional_reward AS optionalReward, chaos_value AS chaos, loose_ends AS looseEnds,
              reality_change_failures AS realityChangeFailures, updated_at AS updatedAt
       FROM agency_current_mission WHERE id = 'current' LIMIT 1`
    );
    return normalizeCurrentMission(rows[0] || {});
  }

  async putCurrentMission(data, userId = null) {
    const existing = await this.getCurrentMission();
    const mission = normalizeCurrentMission({ ...existing, ...(data || {}) });
    await this.pool.query(
      `INSERT INTO agency_current_mission
       (id, mission_name, mission_code, mission_type, planned_date, primary_objective,
        optional_completed, optional_total, optional_reward, chaos_value, loose_ends,
        reality_change_failures, updated_by_user_id)
       VALUES ('current', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         mission_name = VALUES(mission_name), mission_code = VALUES(mission_code),
         mission_type = VALUES(mission_type), planned_date = VALUES(planned_date),
         primary_objective = VALUES(primary_objective), optional_completed = VALUES(optional_completed),
         optional_total = VALUES(optional_total), optional_reward = VALUES(optional_reward),
         chaos_value = VALUES(chaos_value), loose_ends = VALUES(loose_ends),
         reality_change_failures = VALUES(reality_change_failures),
         updated_by_user_id = VALUES(updated_by_user_id), updated_at = CURRENT_TIMESTAMP(3)`,
      [
        mission.name,
        mission.code,
        mission.type,
        mission.plannedDate || null,
        mission.primaryObjective,
        mission.optionalCompleted,
        mission.optionalTotal,
        mission.optionalReward,
        mission.chaos,
        mission.looseEnds,
        mission.realityChangeFailures,
        userId || null
      ]
    );

    const statuses = await this.getStatuses();
    statuses.agency = {
      ...(statuses.agency || {}),
      混沌值: mission.chaos,
      散逸端: mission.looseEnds
    };
    await this.putStatuses(statuses);
    return this.getCurrentMission();
  }

  async getArcReference() {
    const payload = await this.getDocument('arc-reference', {});
    const normalized = normalizeArcReferenceDocument(payload);
    if (JSON.stringify(payload) !== JSON.stringify(normalized)) {
      await this.putDocument('arc-reference', normalized);
    }
    return normalized;
  }

  getSiphon() {
    return this.getDocument('siphon', { items: [] });
  }

  async listItems() {
    const [rows] = await this.pool.query(
      `SELECT id, name, price, description, category,
              source_attribution AS sourceAttribution,
              claim_condition_type AS claimConditionType, required_rank AS requiredRank,
              claim_conditions AS claimConditions, notes, is_available AS isAvailable,
              sort_order AS sortOrder, image_alt AS imageAlt,
              image_data IS NOT NULL AS hasImage,
              image_width AS imageWidth, image_height AS imageHeight,
              image_byte_size AS imageByteSize,
              UNIX_TIMESTAMP(image_updated_at) * 1000 AS imageVersion
       FROM agency_items ORDER BY sort_order ASC, name ASC`
    );
    return { items: rows.map(row => normalizeItem(row)) };
  }

  async getAvailableItemId(baseId, ignoreId = null) {
    const rootId = baseId || makeStableItemId({});
    let id = rootId;
    let suffix = 2;
    while (true) {
      const [rows] = ignoreId
        ? await this.pool.query('SELECT id FROM agency_items WHERE id = ? AND id <> ? LIMIT 1', [id, ignoreId])
        : await this.pool.query('SELECT id FROM agency_items WHERE id = ? LIMIT 1', [id]);
      if (!rows[0]) return id;
      const suffixText = `-${suffix++}`;
      id = `${rootId.slice(0, Math.max(1, 128 - suffixText.length))}${suffixText}`;
    }
  }

  async createItem(item) {
    let normalized = normalizeItem(item);
    if (!normalized.name) throw new Error('申领物名称不能为空');
    normalized = { ...normalized, id: await this.getAvailableItemId(normalized.id) };
    const [[row]] = await this.pool.query('SELECT COALESCE(MAX(sort_order), -1) + 1 AS nextOrder FROM agency_items');
    await this.pool.query(
      `INSERT INTO agency_items
       (id, name, price, description, category, source_attribution, claim_condition_type, required_rank,
        claim_conditions, notes, is_available, image_alt, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        normalized.id,
        normalized.name,
        normalized.price,
        normalized.description,
        normalized.category,
        normalized.sourceAttribution,
        normalized.claimConditionType,
        normalized.requiredRank,
        normalized.claimConditions,
        normalized.notes,
        normalized.isAvailable ? 1 : 0,
        normalized.imageAlt,
        Number(row.nextOrder || 0)
      ]
    );
    return this.getItem(normalized.id);
  }

  async updateItem(id, item) {
    const existing = await this.getItem(id);
    if (!existing) return null;
    const normalized = normalizeItem({ ...existing, ...item, id: existing.id });
    if (!normalized.name) throw new Error('申领物名称不能为空');
    await this.pool.query(
      `UPDATE agency_items
       SET name = ?, price = ?, description = ?, category = ?, source_attribution = ?,
           claim_condition_type = ?, required_rank = ?, claim_conditions = ?, notes = ?,
           is_available = ?, image_alt = ?, sort_order = ?
       WHERE id = ?`,
      [
        normalized.name,
        normalized.price,
        normalized.description,
        normalized.category,
        normalized.sourceAttribution,
        normalized.claimConditionType,
        normalized.requiredRank,
        normalized.claimConditions,
        normalized.notes,
        normalized.isAvailable ? 1 : 0,
        normalized.imageAlt,
        normalized.sortOrder,
        existing.id
      ]
    );
    return this.getItem(existing.id);
  }

  async getItem(id) {
    const [rows] = await this.pool.query(
      `SELECT id, name, price, description, category,
              source_attribution AS sourceAttribution,
              claim_condition_type AS claimConditionType, required_rank AS requiredRank,
              claim_conditions AS claimConditions, notes, is_available AS isAvailable,
              sort_order AS sortOrder, image_alt AS imageAlt,
              image_data IS NOT NULL AS hasImage,
              image_width AS imageWidth, image_height AS imageHeight,
              image_byte_size AS imageByteSize,
              UNIX_TIMESTAMP(image_updated_at) * 1000 AS imageVersion
       FROM agency_items WHERE id = ? OR name = ? LIMIT 1`,
      [id, id]
    );
    if (!rows[0]) return null;
    return normalizeItem(rows[0]);
  }

  async deleteItem(id) {
    const item = await this.getItem(id);
    if (!item) return null;
    await this.pool.query('DELETE FROM agency_items WHERE id = ?', [item.id]);
    return item;
  }

  async replaceItems(items) {
    const normalized = Array.isArray(items) ? makeUniqueItems(items).filter(item => item.name) : [];
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query('DELETE FROM agency_items');
      for (let i = 0; i < normalized.length; i++) {
        const item = normalized[i];
        await conn.query(
          `INSERT INTO agency_items
           (id, name, price, description, category, source_attribution, claim_condition_type, required_rank,
            claim_conditions, notes, is_available, image_alt, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            item.id,
            item.name,
            item.price,
            item.description,
            item.category,
            item.sourceAttribution,
            item.claimConditionType,
            item.requiredRank,
            item.claimConditions,
            item.notes,
            item.isAvailable ? 1 : 0,
            item.imageAlt,
            i
          ]
        );
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
    return { items: normalized };
  }

  async normalizeAgencyItemIds() {
    const [rows] = await this.pool.query(
      `SELECT id, name, price, description, category,
              source_attribution AS sourceAttribution,
              claim_condition_type AS claimConditionType, required_rank AS requiredRank,
              claim_conditions AS claimConditions, notes, is_available AS isAvailable,
              sort_order AS sortOrder, image_alt AS imageAlt,
              image_mime_type AS imageMimeType, image_data AS imageData,
              image_width AS imageWidth, image_height AS imageHeight,
              image_byte_size AS imageByteSize, image_sha256 AS imageSha256,
              image_updated_at AS imageUpdatedAt
       FROM agency_items ORDER BY sort_order ASC, name ASC`
    );
    if (rows.length === 0) return;
    const normalized = makeUniqueItems(rows).filter(item => item.name);
    const changed = normalized.length !== rows.length || normalized.some((item, index) => item.id !== rows[index].id);
    if (!changed) return;

    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query('DELETE FROM agency_items');
      for (let i = 0; i < normalized.length; i++) {
        const item = normalized[i];
        const source = rows[i] || {};
        await conn.query(
          `INSERT INTO agency_items
           (id, name, price, description, category, source_attribution, claim_condition_type, required_rank,
            claim_conditions, notes, is_available,
             image_alt, image_mime_type, image_data, image_width, image_height, image_byte_size,
             image_sha256, image_updated_at, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            item.id,
            item.name,
            item.price,
            item.description,
            item.category,
            item.sourceAttribution,
            item.claimConditionType,
            item.requiredRank,
            item.claimConditions,
            item.notes,
            item.isAvailable ? 1 : 0,
            item.imageAlt,
            source.imageMimeType || null,
            source.imageData || null,
            source.imageWidth || null,
            source.imageHeight || null,
            source.imageByteSize || null,
            source.imageSha256 || null,
            source.imageUpdatedAt || null,
            i
          ]
        );
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async syncAgentsFromStatuses(statuses) {
    const agents = Array.isArray(statuses?.agents) ? statuses.agents : [];
    const usedIds = new Set();
    const usedSourceIds = new Set();
    const records = agents.map((agent, index) => {
      const record = normalizeAgentMirror(agent, index);
      const baseId = record.id;
      let id = baseId;
      let suffix = 2;
      while (usedIds.has(id)) {
        const suffixText = `-${suffix++}`;
        id = `${baseId.slice(0, Math.max(1, 128 - suffixText.length))}${suffixText}`;
      }
      usedIds.add(id);
      if (record.sourceId && usedSourceIds.has(record.sourceId)) {
        record.sourceId = null;
      }
      if (record.sourceId) usedSourceIds.add(record.sourceId);
      return { ...record, id };
    });

    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      for (const record of records) {
        await conn.query(
          `INSERT INTO agency_agents
           (id, source_id, name, aka, disabled, lifecycle_status, manual_unlock_tags, payload, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE
             source_id = VALUES(source_id),
             name = VALUES(name),
             aka = VALUES(aka),
             disabled = VALUES(disabled),
             lifecycle_status = VALUES(lifecycle_status),
             manual_unlock_tags = VALUES(manual_unlock_tags),
             payload = VALUES(payload),
             sort_order = VALUES(sort_order),
             updated_at = CURRENT_TIMESTAMP(3)`,
          [
            record.id,
            record.sourceId,
            record.name,
            record.aka,
            record.disabled ? 1 : 0,
            record.payload.lifecycleStatus,
            JSON.stringify(record.payload.manualUnlockTags || []),
            JSON.stringify(record.payload),
            record.sortOrder
          ]
        );
      }
      if (records.length > 0) {
        const placeholders = records.map(() => '?').join(', ');
        await conn.query(`DELETE FROM agency_agents WHERE id NOT IN (${placeholders})`, records.map(record => record.id));
      } else {
        await conn.query('DELETE FROM agency_agents');
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  }

  async getAgent(agentId) {
    const statuses = await this.getStatuses();
    const agent = statuses.agents.find(item => String(item.id) === String(agentId));
    return agent ? JSON.parse(JSON.stringify(agent)) : null;
  }

  async updateAgent(agentId, agentPayload) {
    const statuses = await this.getStatuses();
    const index = statuses.agents.findIndex(item => String(item.id) === String(agentId));
    if (index < 0) return null;
    const nextAgent = {
      ...statuses.agents[index],
      ...(agentPayload && typeof agentPayload === 'object' ? agentPayload : {}),
      id: statuses.agents[index].id
    };
    statuses.agents[index] = nextAgent;
    await this.putStatuses(statuses);
    return this.getAgent(agentId);
  }

  async createAgent(agentPayload) {
    const statuses = await this.getStatuses();
    const usedIds = new Set(statuses.agents.map(agent => String(agent.id || '')));
    const source = agentPayload && typeof agentPayload === 'object' ? agentPayload : {};
    const baseId = /^agent-[a-z0-9][a-z0-9-]*$/i.test(String(source.id || ''))
      ? String(source.id).trim()
      : makeId('agent');
    let id = baseId;
    let suffix = 2;
    while (usedIds.has(id)) {
      id = `${baseId}-${suffix++}`;
    }
    const nextAgent = {
      name: String(source.name || '未命名特工').trim() || '未命名特工',
      aka: String(source.aka || '').trim(),
      arc: {},
      qa: {},
      qaCurrent: {},
      qaPoints: 0,
      过载: 0,
      嘉奖: 0,
      申诫: 0,
      察看期: 0,
      mvp: 0,
      wallTracks: {
        职能: { marked: 0, struck: 0 },
        现实: { marked: 0, struck: 0 },
        异常: { marked: 0, struck: 0 }
      },
      customTracks: [],
      申领物: [],
      lifecycleStatus: 'active',
      manualUnlockTags: [],
      unlockedHighWallTags: [],
      disabled: false,
      id
    };
    statuses.agents.push(nextAgent);
    await this.putStatuses(statuses);
    return JSON.parse(JSON.stringify(nextAgent));
  }

  async deleteAgent(agentId) {
    const statuses = await this.getStatuses();
    const index = statuses.agents.findIndex(item => String(item.id) === String(agentId));
    if (index < 0) return null;
    const [deletedAgent] = statuses.agents.splice(index, 1);
    await this.putStatuses(statuses);
    return JSON.parse(JSON.stringify(deletedAgent));
  }

  async getAgentDraft(agentId) {
    const [rows] = await this.pool.query(
      `SELECT r.id, r.agent_id AS agentId, r.requested_by_user_id AS requestedByUserId,
              u.username AS requestedByUsername, u.display_name AS requestedByDisplayName,
              r.payload,
              DATE_FORMAT(r.created_at, '%Y-%m-%dT%H:%i:%s.000Z') AS createdAt,
              DATE_FORMAT(r.updated_at, '%Y-%m-%dT%H:%i:%s.000Z') AS updatedAt
       FROM agent_change_requests r
       LEFT JOIN users u ON r.requested_by_user_id = u.id
       WHERE r.agent_id = ?
       LIMIT 1`,
      [agentId]
    );
    if (!rows[0]) return null;
    const payload = parsePayload(rows[0].payload, {});
    const agent = await this.getAgent(agentId);
    if (agent && !hasApprovalChanges(payload, agent)) {
      await this.pool.query('DELETE FROM agent_change_requests WHERE agent_id = ?', [agentId]);
      return null;
    }
    return {
      ...rows[0],
      payload
    };
  }

  async upsertAgentDraft(agentId, userId, payload) {
    const agent = await this.getAgent(agentId);
    if (!agent) return null;
    const nextPayload = {
      ...agent,
      ...(payload && typeof payload === 'object' ? payload : {}),
      id: agent.id
    };
    if (!hasApprovalChanges(nextPayload, agent)) {
      await this.pool.query('DELETE FROM agent_change_requests WHERE agent_id = ?', [agentId]);
      return null;
    }
    await this.pool.query(
      `INSERT INTO agent_change_requests (agent_id, requested_by_user_id, payload)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE
         requested_by_user_id = VALUES(requested_by_user_id),
         payload = VALUES(payload),
         updated_at = CURRENT_TIMESTAMP(3)`,
      [agentId, userId || null, JSON.stringify(nextPayload)]
    );
    return this.getAgentDraft(agentId);
  }

  async deleteAgentDraft(agentId) {
    const draft = await this.getAgentDraft(agentId);
    if (!draft) return null;
    await this.pool.query('DELETE FROM agent_change_requests WHERE agent_id = ?', [agentId]);
    return draft;
  }

  async listAgentDrafts() {
    const [rows] = await this.pool.query(
      `SELECT r.id, r.agent_id AS agentId, r.requested_by_user_id AS requestedByUserId,
              u.username AS requestedByUsername, u.display_name AS requestedByDisplayName,
              a.name AS agentName, a.aka AS agentAka, a.payload AS currentPayload,
              r.payload,
              DATE_FORMAT(r.created_at, '%Y-%m-%dT%H:%i:%s.000Z') AS createdAt,
              DATE_FORMAT(r.updated_at, '%Y-%m-%dT%H:%i:%s.000Z') AS updatedAt
       FROM agent_change_requests r
       LEFT JOIN users u ON r.requested_by_user_id = u.id
       LEFT JOIN agency_agents a ON r.agent_id = a.id
       ORDER BY r.updated_at DESC`
    );
    const noopIds = [];
    const requests = [];
    for (const row of rows) {
      const payload = parsePayload(row.payload, {});
      const currentPayload = parsePayload(row.currentPayload, {});
      if (!hasApprovalChanges(payload, currentPayload)) {
        noopIds.push(row.id);
        continue;
      }
      requests.push({
        ...row,
        payload,
        currentPayload
      });
    }
    if (noopIds.length) {
      await this.pool.query(`DELETE FROM agent_change_requests WHERE id IN (${noopIds.map(() => '?').join(',')})`, noopIds);
    }
    return {
      requests
    };
  }

  async getAgentDraftById(id) {
    const [rows] = await this.pool.query(
      `SELECT r.id, r.agent_id AS agentId, r.requested_by_user_id AS requestedByUserId,
              u.username AS requestedByUsername, u.display_name AS requestedByDisplayName,
              a.name AS agentName, a.aka AS agentAka, a.payload AS currentPayload,
              r.payload,
              DATE_FORMAT(r.created_at, '%Y-%m-%dT%H:%i:%s.000Z') AS createdAt,
              DATE_FORMAT(r.updated_at, '%Y-%m-%dT%H:%i:%s.000Z') AS updatedAt
       FROM agent_change_requests r
       LEFT JOIN users u ON r.requested_by_user_id = u.id
       LEFT JOIN agency_agents a ON r.agent_id = a.id
       WHERE r.id = ?
       LIMIT 1`,
      [id]
    );
    if (!rows[0]) return null;
    const payload = parsePayload(rows[0].payload, {});
    const currentPayload = parsePayload(rows[0].currentPayload, {});
    if (!hasApprovalChanges(payload, currentPayload)) {
      await this.pool.query('DELETE FROM agent_change_requests WHERE id = ?', [id]);
      return null;
    }
    return {
      ...rows[0],
      payload,
      currentPayload
    };
  }

  async approveAgentDraft(id) {
    const draft = await this.getAgentDraftById(id);
    if (!draft) return null;
    const agent = await this.updateAgent(draft.agentId, draft.payload);
    await this.pool.query('DELETE FROM agent_change_requests WHERE id = ?', [id]);
    return { draft, agent };
  }

  async rejectAgentDraft(id) {
    const draft = await this.getAgentDraftById(id);
    if (!draft) return null;
    await this.pool.query('DELETE FROM agent_change_requests WHERE id = ?', [id]);
    return draft;
  }

  mapMissionRow(row) {
    return normalizeMission({
      id: row.id,
      date: formatDate(row.report_date),
      异常状态: row.anomaly_status,
      statusFlags: parsePayload(row.status_flags, []),
      statusOther: row.status_other_text,
      chaosPool: row.chaos_pool,
      代号: row.codename,
      行为: row.behavior,
      习性: row.behavior,
      焦点: row.focus_text,
      领域: row.domain_text,
      参与者: row.participants,
      察看期: row.observation_text,
      MVP: row.mvp_text,
      最终评级: row.final_rating,
      looseEnds: parsePayload(row.loose_ends, []),
      optionalObjectives: parsePayload(row.optional_objectives, []),
      rewardPoints: row.reward_points,
      detailed: Boolean(row.is_detailed),
      rewardNotes: row.reward_notes
    });
  }

  async listMissions() {
    const [rows] = await this.pool.query(
      `SELECT * FROM mission_reports ORDER BY report_date DESC, created_at DESC`
    );
    return { missions: rows.map(row => this.mapMissionRow(row)) };
  }

  async getMission(id) {
    const [rows] = await this.pool.query('SELECT * FROM mission_reports WHERE id = ? LIMIT 1', [id]);
    return rows[0] ? this.mapMissionRow(rows[0]) : null;
  }

  async createMission(mission) {
    const m = normalizeMission(mission);
    await this.pool.query(
      `INSERT INTO mission_reports
       (id, report_date, anomaly_status, status_flags, status_other_text, chaos_pool,
        codename, behavior, focus_text, domain_text, participants, observation_text, mvp_text,
        final_rating, loose_ends, optional_objectives, reward_points, is_detailed, reward_notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        m.id,
        m.date || null,
        m.异常状态,
        JSON.stringify(m.statusFlags || []),
        m.statusOther,
        m.chaosPool,
        m.代号,
        m.习性 || m.行为,
        m.焦点,
        m.领域,
        m.参与者,
        m.察看期,
        m.MVP,
        m.最终评级,
        JSON.stringify(m.looseEnds || []),
        JSON.stringify(m.optionalObjectives || []),
        m.rewardPoints,
        m.detailed ? 1 : 0,
        m.奖励说明
      ]
    );
    return m;
  }

  async updateMission(id, mission) {
    const existing = await this.getMission(id);
    if (!existing) return null;
    const m = normalizeMission({ ...existing, ...mission, id });
    await this.pool.query(
      `UPDATE mission_reports
       SET report_date = ?, anomaly_status = ?, status_flags = ?, status_other_text = ?, chaos_pool = ?,
           codename = ?, behavior = ?, focus_text = ?, domain_text = ?, participants = ?,
           observation_text = ?, mvp_text = ?, final_rating = ?, loose_ends = ?,
           optional_objectives = ?, reward_points = ?, is_detailed = ?, reward_notes = ?
       WHERE id = ?`,
      [
        m.date || null,
        m.异常状态,
        JSON.stringify(m.statusFlags || []),
        m.statusOther,
        m.chaosPool,
        m.代号,
        m.习性 || m.行为,
        m.焦点,
        m.领域,
        m.参与者,
        m.察看期,
        m.MVP,
        m.最终评级,
        JSON.stringify(m.looseEnds || []),
        JSON.stringify(m.optionalObjectives || []),
        m.rewardPoints,
        m.detailed ? 1 : 0,
        m.奖励说明,
        id
      ]
    );
    return m;
  }

  async deleteMission(id) {
    const mission = await this.getMission(id);
    if (!mission) return null;
    await this.pool.query('DELETE FROM mission_reports WHERE id = ?', [id]);
    return mission;
  }

  async listEmails(userId = null) {
    const [rows] = await this.pool.query(
      `SELECT e.id, e.title, e.content, e.created_at AS createdAt, e.updated_at AS updatedAt, r.read_at AS readAt
       FROM inbox_emails e
       LEFT JOIN inbox_email_reads r ON r.email_id = e.id AND r.user_id = ?
       ORDER BY e.created_at DESC`,
      [userId || 0]
    );
    return {
      emails: rows.map(row => {
        const email = normalizeEmail({
          id: row.id,
          title: row.title,
          content: row.content,
          createdAt: formatDateTime(row.createdAt),
          updatedAt: formatDateTime(row.updatedAt),
          readAt: formatDateTime(row.readAt)
        });
        email.unread = !email.readAt;
        return email;
      })
    };
  }

  async getEmail(id, userId = null) {
    const data = await this.listEmails(userId);
    return data.emails.find(email => email.id === id) || null;
  }

  async createEmail(email, userId = null) {
    const normalized = normalizeEmail(email);
    if (!normalized.title && !normalized.content) throw new Error('邮件标题或内容不能为空');
    await this.pool.query(
      `INSERT INTO inbox_emails (id, title, content, created_by_user_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [normalized.id, normalized.title || '无标题邮件', normalized.content, userId || null, new Date(normalized.createdAt), new Date(normalized.updatedAt)]
    );
    return normalized;
  }

  async updateEmail(id, email) {
    const existing = await this.getEmail(id);
    if (!existing) return null;
    const normalized = normalizeEmail({ ...existing, ...email, id, updatedAt: new Date().toISOString() });
    if (!normalized.title && !normalized.content) throw new Error('邮件标题或内容不能为空');
    await this.pool.query(
      `UPDATE inbox_emails SET title = ?, content = ? WHERE id = ?`,
      [normalized.title || '无标题邮件', normalized.content, id]
    );
    await this.pool.query('DELETE FROM inbox_email_reads WHERE email_id = ?', [id]);
    return normalized;
  }

  async deleteEmail(id) {
    const email = await this.getEmail(id);
    if (!email) return null;
    await this.pool.query('DELETE FROM inbox_emails WHERE id = ?', [id]);
    return email;
  }

  async replaceEmails(emails, userId = null) {
    const normalized = normalizeMailData({ emails }).emails;
    const conn = await this.pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query('DELETE FROM inbox_email_reads');
      await conn.query('DELETE FROM inbox_emails');
      for (const email of normalized.reverse()) {
        await conn.query(
          `INSERT INTO inbox_emails (id, title, content, created_by_user_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [email.id, email.title || '无标题邮件', email.content, userId || null, new Date(email.createdAt), new Date(email.updatedAt)]
        );
      }
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
    return { emails: normalized };
  }

  async markEmailRead(id, userId) {
    await this.pool.query(
      `INSERT INTO inbox_email_reads (email_id, user_id, read_at)
       VALUES (?, ?, CURRENT_TIMESTAMP(3))
       ON DUPLICATE KEY UPDATE read_at = CURRENT_TIMESTAMP(3)`,
      [id, userId]
    );
  }

  async listMissionNotes() {
    const [rows] = await this.pool.query(
      `SELECT id, title, created_at AS createdAt, updated_at AS updatedAt
       FROM mission_notes
       ORDER BY updated_at DESC`
    );
    return {
      notes: rows.map(row => ({
        id: row.id,
        name: row.title,
        title: row.title,
        slug: encodeURIComponent(row.id),
        createdAt: formatDateTime(row.createdAt),
        updatedAt: formatDateTime(row.updatedAt)
      }))
    };
  }

  async getMissionNote(id) {
    const [rows] = await this.pool.query(
      `SELECT id, title, content, created_at AS createdAt, updated_at AS updatedAt
       FROM mission_notes WHERE id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) return null;
    return normalizeMissionNote({
      id: rows[0].id,
      title: rows[0].title,
      content: rows[0].content,
      createdAt: formatDateTime(rows[0].createdAt),
      updatedAt: formatDateTime(rows[0].updatedAt)
    });
  }

  async createMissionNote(note) {
    const normalized = normalizeMissionNote(note);
    if (!normalized.title) throw new Error('任务笔记标题不能为空');
    await this.pool.query(
      `INSERT INTO mission_notes (id, title, content, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
      [normalized.id, normalized.title, normalized.content, new Date(normalized.createdAt), new Date(normalized.updatedAt)]
    );
    return normalized;
  }

  async updateMissionNote(id, note) {
    const existing = await this.getMissionNote(id);
    if (!existing) return null;
    const normalized = normalizeMissionNote({ ...existing, ...note, id, updatedAt: new Date().toISOString() });
    if (!normalized.title) throw new Error('任务笔记标题不能为空');
    await this.pool.query(
      `UPDATE mission_notes SET title = ?, content = ? WHERE id = ?`,
      [normalized.title, normalized.content, id]
    );
    return normalized;
  }

  async deleteMissionNote(id) {
    const note = await this.getMissionNote(id);
    if (!note) return null;
    await this.pool.query('DELETE FROM mission_notes WHERE id = ?', [id]);
    return note;
  }
}

module.exports = {
  MysqlDataStore,
  makeId,
  normalizeMission,
  normalizeItem,
  normalizeEmail,
  normalizeMailData,
  normalizeMissionNote,
  readJsonFile
};
