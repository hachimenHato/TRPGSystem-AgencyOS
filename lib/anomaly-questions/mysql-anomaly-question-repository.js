const crypto = require('crypto');
const path = require('path');
const { applyTableAndColumnComments } = require('../mysql-schema-utils');
const { loadAnomalyQuestionTemplates } = require('./question-templates');

const TEMPLATE_SELECT = `
  id,
  anomaly_name AS anomalyName,
  ability_name AS abilityName,
  ability_aliases AS abilityAliases,
  question,
  answer_a AS answerA,
  answer_b AS answerB,
  tag_a AS tagA,
  tag_b AS tagB,
  source_page AS sourcePage,
  sort_order AS sortOrder`;

const POLL_SELECT = `
  id,
  template_id AS templateId,
  target_agent_id AS targetAgentId,
  target_agent_source_id AS targetAgentSourceId,
  target_agent_name_snapshot AS targetAgentName,
  anomaly_name AS anomalyName,
  ability_name AS abilityName,
  ability_index AS abilityIndex,
  question,
  answer_a AS answerA,
  answer_b AS answerB,
  tag_a AS tagA,
  tag_b AS tagB,
  status,
  winning_option AS winningOption,
  answer_a_count AS answerACount,
  answer_b_count AS answerBCount,
  player_answer_a_count AS playerAnswerACount,
  player_answer_b_count AS playerAnswerBCount,
  total_recipients AS totalRecipients,
  total_responses AS totalResponses,
  initiated_by_user_id AS initiatedByUserId,
  initiated_by_username_snapshot AS initiatedByUsername,
  initiated_by_display_name_snapshot AS initiatedByDisplayName,
  resolved_at AS resolvedAt,
  created_at AS createdAt,
  updated_at AS updatedAt`;

function anomalyQuestionError(code, message, statusCode = 400) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

function parseJson(value, fallback) {
  if (value == null) return fallback;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch (_error) {
    return fallback;
  }
}

function toIso(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function normalizeText(value, maxLength = 2000) {
  return String(value || '').replace(/\r\n?/g, '\n').trim().slice(0, maxLength);
}

function normalizeTag(value) {
  const tag = String(value || '').trim().toUpperCase();
  if (!/^[A-Z](?:[1-9]|1\d)$/.test(tag)) {
    throw anomalyQuestionError('INVALID_MANUAL_TAG', `高墙文件标记无效：${tag || '空值'}`);
  }
  return tag;
}

function normalizeUnlockTags(value) {
  return [...new Set((Array.isArray(value) ? value : [])
    .map(tag => String(tag || '').trim().toUpperCase())
    .filter(tag => /^[A-Z](?:[1-9]|1\d)$/.test(tag)))]
    .sort((left, right) => left.localeCompare(right, 'en', { numeric: true }));
}

function comparisonKey(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/\s+/g, '')
    .replace(/[。.!！?？…]+$/g, '')
    .toLowerCase();
}

function templatePayload(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    anomalyName: String(row.anomalyName || ''),
    abilityName: String(row.abilityName || ''),
    aliases: parseJson(row.abilityAliases, []).map(String),
    question: String(row.question || ''),
    answerA: String(row.answerA || ''),
    answerB: String(row.answerB || ''),
    tagA: String(row.tagA || ''),
    tagB: String(row.tagB || ''),
    sourcePage: Number(row.sourcePage) || null,
    sortOrder: Number(row.sortOrder) || 0
  };
}

function pollPayload(row, { includeTags = false } = {}) {
  if (!row) return null;
  const payload = {
    id: String(row.id),
    templateId: String(row.templateId || ''),
    targetAgentId: String(row.targetAgentId || ''),
    targetAgentSourceId: String(row.targetAgentSourceId || row.targetAgentId || ''),
    targetAgentName: String(row.targetAgentName || ''),
    anomalyName: String(row.anomalyName || ''),
    abilityName: String(row.abilityName || ''),
    abilityIndex: Number(row.abilityIndex) || 0,
    question: String(row.question || ''),
    answerA: String(row.answerA || ''),
    answerB: String(row.answerB || ''),
    status: String(row.status || 'open'),
    winningOption: row.winningOption === 'a' || row.winningOption === 'b' ? row.winningOption : null,
    counts: {
      a: Number(row.answerACount) || 0,
      b: Number(row.answerBCount) || 0,
      playerA: Number(row.playerAnswerACount) || 0,
      playerB: Number(row.playerAnswerBCount) || 0,
      responses: Number(row.totalResponses) || 0,
      recipients: Number(row.totalRecipients) || 0
    },
    initiatedBy: {
      id: row.initiatedByUserId == null ? null : Number(row.initiatedByUserId),
      username: String(row.initiatedByUsername || ''),
      displayName: String(row.initiatedByDisplayName || row.initiatedByUsername || '')
    },
    resolvedAt: toIso(row.resolvedAt),
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt)
  };
  if (includeTags) {
    payload.tagA = String(row.tagA || '');
    payload.tagB = String(row.tagB || '');
  }
  return payload;
}

function unlockNoticePayload(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    pollId: String(row.pollId || ''),
    agentId: String(row.agentId || ''),
    agentName: String(row.agentName || ''),
    anomalyName: String(row.anomalyName || ''),
    abilityName: String(row.abilityName || ''),
    tag: String(row.tag || ''),
    createdAt: toIso(row.createdAt)
  };
}

class MysqlAnomalyQuestionRepository {
  constructor(pool, options = {}) {
    this.pool = pool;
    this.templateFile = options.templateFile
      || path.join(options.dataDir || path.resolve(__dirname, '..', '..', 'data'), 'anomaly-question-templates.json');
  }

  async init() {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS anomaly_question_templates (
        id VARCHAR(128) NOT NULL PRIMARY KEY,
        anomaly_name VARCHAR(64) NOT NULL,
        ability_name VARCHAR(160) NOT NULL,
        ability_aliases JSON NOT NULL,
        question TEXT NOT NULL,
        answer_a TEXT NOT NULL,
        answer_b TEXT NOT NULL,
        tag_a VARCHAR(8) NOT NULL,
        tag_b VARCHAR(8) NOT NULL,
        source_page SMALLINT UNSIGNED NOT NULL,
        sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        KEY idx_anomaly_question_templates_lookup (anomaly_name, ability_name)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS anomaly_question_polls (
        id CHAR(36) NOT NULL PRIMARY KEY,
        template_id VARCHAR(128) NOT NULL,
        target_agent_id VARCHAR(128) NOT NULL,
        target_agent_source_id VARCHAR(128) NOT NULL,
        target_agent_name_snapshot VARCHAR(255) NOT NULL,
        anomaly_name VARCHAR(64) NOT NULL,
        ability_name VARCHAR(160) NOT NULL,
        ability_index SMALLINT UNSIGNED NOT NULL,
        question TEXT NOT NULL,
        answer_a TEXT NOT NULL,
        answer_b TEXT NOT NULL,
        tag_a VARCHAR(8) NOT NULL,
        tag_b VARCHAR(8) NOT NULL,
        status ENUM('open','resolved','tied','cancelled') NOT NULL DEFAULT 'open',
        winning_option ENUM('a','b') NULL,
        answer_a_count INT UNSIGNED NOT NULL DEFAULT 0,
        answer_b_count INT UNSIGNED NOT NULL DEFAULT 0,
        player_answer_a_count INT UNSIGNED NOT NULL DEFAULT 0,
        player_answer_b_count INT UNSIGNED NOT NULL DEFAULT 0,
        total_recipients INT UNSIGNED NOT NULL DEFAULT 0,
        total_responses INT UNSIGNED NOT NULL DEFAULT 0,
        initiated_by_user_id INT NULL,
        initiated_by_username_snapshot VARCHAR(255) NOT NULL,
        initiated_by_display_name_snapshot VARCHAR(255) NOT NULL,
        resolved_at DATETIME(3) NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        KEY idx_anomaly_question_polls_target (target_agent_id, status, created_at),
        KEY idx_anomaly_question_polls_status (status, created_at),
        CONSTRAINT fk_anomaly_question_polls_template FOREIGN KEY (template_id)
          REFERENCES anomaly_question_templates(id) ON DELETE RESTRICT,
        CONSTRAINT fk_anomaly_question_polls_agent FOREIGN KEY (target_agent_id)
          REFERENCES agency_agents(id) ON DELETE CASCADE,
        CONSTRAINT fk_anomaly_question_polls_initiator FOREIGN KEY (initiated_by_user_id)
          REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS anomaly_question_recipients (
        poll_id CHAR(36) NOT NULL,
        user_id INT NOT NULL,
        role_snapshot ENUM('gm','player') NOT NULL,
        username_snapshot VARCHAR(255) NOT NULL,
        display_name_snapshot VARCHAR(255) NOT NULL,
        answer ENUM('a','b') NULL,
        answered_at DATETIME(3) NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (poll_id, user_id),
        KEY idx_anomaly_question_recipients_pending (user_id, answer, created_at),
        CONSTRAINT fk_anomaly_question_recipients_poll FOREIGN KEY (poll_id)
          REFERENCES anomaly_question_polls(id) ON DELETE CASCADE,
        CONSTRAINT fk_anomaly_question_recipients_user FOREIGN KEY (user_id)
          REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS anomaly_unlock_notices (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        poll_id CHAR(36) NOT NULL,
        user_id INT NOT NULL,
        agent_id VARCHAR(128) NOT NULL,
        agent_name_snapshot VARCHAR(255) NOT NULL,
        anomaly_name VARCHAR(64) NOT NULL,
        ability_name VARCHAR(160) NOT NULL,
        manual_tag VARCHAR(8) NOT NULL,
        acknowledged_at DATETIME(3) NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        UNIQUE KEY uq_anomaly_unlock_notice_poll_user (poll_id, user_id),
        KEY idx_anomaly_unlock_notices_pending (user_id, acknowledged_at, created_at),
        CONSTRAINT fk_anomaly_unlock_notices_poll FOREIGN KEY (poll_id)
          REFERENCES anomaly_question_polls(id) ON DELETE CASCADE,
        CONSTRAINT fk_anomaly_unlock_notices_user FOREIGN KEY (user_id)
          REFERENCES users(id) ON DELETE CASCADE,
        CONSTRAINT fk_anomaly_unlock_notices_agent FOREIGN KEY (agent_id)
          REFERENCES agency_agents(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await this.seedTemplates();
    await this.applyComments();
    await this.pool.query(
      'INSERT IGNORE INTO schema_migrations (version) VALUES (?)',
      ['agencyos-anomaly-questions-v1']
    );
  }

  async seedTemplates() {
    const templates = loadAnomalyQuestionTemplates(this.templateFile);
    for (let index = 0; index < templates.length; index += 1) {
      const item = templates[index];
      await this.pool.query(
        `INSERT IGNORE INTO anomaly_question_templates
         (id, anomaly_name, ability_name, ability_aliases, question, answer_a, answer_b,
          tag_a, tag_b, source_page, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          item.id,
          item.anomalyName,
          item.abilityName,
          JSON.stringify(item.aliases),
          item.question,
          item.answerA,
          item.answerB,
          item.tagA,
          item.tagB,
          item.sourcePage,
          item.sortOrder ?? index
        ]
      );
    }
  }

  async applyComments() {
    await applyTableAndColumnComments(this.pool, 'anomaly_question_templates', '规则书异常能力问答与高墙文件标记模板', [
      { name: 'id', definition: 'VARCHAR(128) NOT NULL', comment: '稳定 ASCII 模板主键' },
      { name: 'anomaly_name', definition: 'VARCHAR(64) NOT NULL', comment: '模板所属异常类型名称' },
      { name: 'ability_name', definition: 'VARCHAR(160) NOT NULL', comment: '系统规范异常能力名称' },
      { name: 'ability_aliases', definition: 'JSON NOT NULL', comment: '兼容旧译名的能力名称数组' },
      { name: 'question', definition: 'TEXT NOT NULL', comment: '规则书问答问题模板' },
      { name: 'answer_a', definition: 'TEXT NOT NULL', comment: '选项 A 文本模板' },
      { name: 'answer_b', definition: 'TEXT NOT NULL', comment: '选项 B 文本模板' },
      { name: 'tag_a', definition: 'VARCHAR(8) NOT NULL', comment: '选项 A 满格后解锁的高墙文件标记' },
      { name: 'tag_b', definition: 'VARCHAR(8) NOT NULL', comment: '选项 B 满格后解锁的高墙文件标记' },
      { name: 'source_page', definition: 'SMALLINT UNSIGNED NOT NULL', comment: '内容在仅特工手册 PDF 中的物理页码' },
      { name: 'sort_order', definition: 'SMALLINT UNSIGNED NOT NULL DEFAULT 0', comment: '模板固定展示与种子顺序' },
      { name: 'created_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)', comment: '模板首次写入时间' },
      { name: 'updated_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)', comment: '模板最近更新时间' }
    ]);
    await applyTableAndColumnComments(this.pool, 'anomaly_question_polls', '总经理发起的异常能力为人所知问答批次与结算审计', [
      { name: 'id', definition: 'CHAR(36) NOT NULL', comment: '问答批次 UUID 主键' },
      { name: 'template_id', definition: 'VARCHAR(128) NOT NULL', comment: '来源问答模板外键' },
      { name: 'target_agent_id', definition: 'VARCHAR(128) NOT NULL', comment: '被推进为人所知轨道的特工镜像外键' },
      { name: 'target_agent_source_id', definition: 'VARCHAR(128) NOT NULL', comment: '完整特工卡中的稳定源 ID 快照' },
      { name: 'target_agent_name_snapshot', definition: 'VARCHAR(255) NOT NULL', comment: '发起时目标特工姓名快照' },
      { name: 'anomaly_name', definition: 'VARCHAR(64) NOT NULL', comment: '发起时异常类型名称快照' },
      { name: 'ability_name', definition: 'VARCHAR(160) NOT NULL', comment: '发起时异常能力名称快照' },
      { name: 'ability_index', definition: 'SMALLINT UNSIGNED NOT NULL', comment: '能力在目标特工异常能力数组中的位置' },
      { name: 'question', definition: 'TEXT NOT NULL', comment: '发起人确认后的问题文本' },
      { name: 'answer_a', definition: 'TEXT NOT NULL', comment: '发起人确认后的选项 A 文本' },
      { name: 'answer_b', definition: 'TEXT NOT NULL', comment: '发起人确认后的选项 B 文本' },
      { name: 'tag_a', definition: 'VARCHAR(8) NOT NULL', comment: '选项 A 对应高墙文件标记快照' },
      { name: 'tag_b', definition: 'VARCHAR(8) NOT NULL', comment: '选项 B 对应高墙文件标记快照' },
      { name: 'status', definition: "ENUM('open','resolved','tied','cancelled') NOT NULL DEFAULT 'open'", comment: '开放、已结算、平票无结果或已取消' },
      { name: 'winning_option', definition: "ENUM('a','b') NULL", comment: '最终多数选项；平票无结果时为空' },
      { name: 'answer_a_count', definition: 'INT UNSIGNED NOT NULL DEFAULT 0', comment: '包含总经理在内的 A 票数' },
      { name: 'answer_b_count', definition: 'INT UNSIGNED NOT NULL DEFAULT 0', comment: '包含总经理在内的 B 票数' },
      { name: 'player_answer_a_count', definition: 'INT UNSIGNED NOT NULL DEFAULT 0', comment: '去除总经理后的 A 票数' },
      { name: 'player_answer_b_count', definition: 'INT UNSIGNED NOT NULL DEFAULT 0', comment: '去除总经理后的 B 票数' },
      { name: 'total_recipients', definition: 'INT UNSIGNED NOT NULL DEFAULT 0', comment: '发起时冻结的应答用户总数' },
      { name: 'total_responses', definition: 'INT UNSIGNED NOT NULL DEFAULT 0', comment: '已提交答案用户数' },
      { name: 'initiated_by_user_id', definition: 'INT NULL', comment: '发起问答的总经理用户外键' },
      { name: 'initiated_by_username_snapshot', definition: 'VARCHAR(255) NOT NULL', comment: '发起人用户名快照' },
      { name: 'initiated_by_display_name_snapshot', definition: 'VARCHAR(255) NOT NULL', comment: '发起人显示名快照' },
      { name: 'resolved_at', definition: 'DATETIME(3) NULL', comment: '全员答复并完成结算的时间' },
      { name: 'created_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)', comment: '问答发起时间' },
      { name: 'updated_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)', comment: '问答最近更新时间' }
    ]);
    await applyTableAndColumnComments(this.pool, 'anomaly_question_recipients', '问答批次冻结的应答用户与答案记录', [
      { name: 'poll_id', definition: 'CHAR(36) NOT NULL', comment: '所属问答批次外键' },
      { name: 'user_id', definition: 'INT NOT NULL', comment: '必须应答的登录用户外键' },
      { name: 'role_snapshot', definition: "ENUM('gm','player') NOT NULL", comment: '发起时用户角色，用于平票时去除总经理票' },
      { name: 'username_snapshot', definition: 'VARCHAR(255) NOT NULL', comment: '应答用户用户名快照' },
      { name: 'display_name_snapshot', definition: 'VARCHAR(255) NOT NULL', comment: '应答用户显示名快照' },
      { name: 'answer', definition: "ENUM('a','b') NULL", comment: '用户提交的选项；为空表示待答' },
      { name: 'answered_at', definition: 'DATETIME(3) NULL', comment: '答案提交时间' },
      { name: 'created_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)', comment: '收件人快照创建时间' },
      { name: 'updated_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)', comment: '收件人记录最近更新时间' }
    ]);
    await applyTableAndColumnComments(this.pool, 'anomaly_unlock_notices', '问答满格后发给绑定特工用户的高墙权限解锁通知', [
      { name: 'id', definition: 'BIGINT UNSIGNED NOT NULL AUTO_INCREMENT', comment: '解锁通知自增主键' },
      { name: 'poll_id', definition: 'CHAR(36) NOT NULL', comment: '触发解锁的问答批次外键' },
      { name: 'user_id', definition: 'INT NOT NULL', comment: '接收解锁提示的绑定用户外键' },
      { name: 'agent_id', definition: 'VARCHAR(128) NOT NULL', comment: '获得权限的特工镜像外键' },
      { name: 'agent_name_snapshot', definition: 'VARCHAR(255) NOT NULL', comment: '解锁时特工姓名快照' },
      { name: 'anomaly_name', definition: 'VARCHAR(64) NOT NULL', comment: '触发解锁的异常类型快照' },
      { name: 'ability_name', definition: 'VARCHAR(160) NOT NULL', comment: '触发解锁的异常能力快照' },
      { name: 'manual_tag', definition: 'VARCHAR(8) NOT NULL', comment: '新增的高墙文件权限标记' },
      { name: 'acknowledged_at', definition: 'DATETIME(3) NULL', comment: '绑定用户确认提示的时间' },
      { name: 'created_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)', comment: '解锁通知创建时间' }
    ]);
  }

  async getTemplateById(templateId, connection = this.pool) {
    const [rows] = await connection.query(
      `SELECT ${TEMPLATE_SELECT} FROM anomaly_question_templates WHERE id = ? LIMIT 1`,
      [String(templateId || '')]
    );
    return templatePayload(rows[0]);
  }

  async findTemplate(anomalyName, abilityName, connection = this.pool) {
    const [rows] = await connection.query(
      `SELECT ${TEMPLATE_SELECT} FROM anomaly_question_templates WHERE anomaly_name = ? ORDER BY sort_order`,
      [String(anomalyName || '')]
    );
    const wanted = comparisonKey(abilityName);
    return rows.map(templatePayload).find(item => item.aliases.some(alias => comparisonKey(alias) === wanted)) || null;
  }

  async resolveAgent(agentId, connection = this.pool, forUpdate = false) {
    const id = String(agentId || '').trim();
    const [rows] = await connection.query(
      `SELECT id, source_id AS sourceId, name, payload FROM agency_agents
       WHERE id = ? OR source_id = ? ORDER BY (id = ?) DESC LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`,
      [id, id, id]
    );
    if (!rows[0]) throw anomalyQuestionError('AGENT_NOT_FOUND', '目标特工不存在', 404);
    return {
      mirrorId: String(rows[0].id),
      sourceId: String(rows[0].sourceId || parseJson(rows[0].payload, {}).id || rows[0].id),
      name: String(rows[0].name || ''),
      payload: parseJson(rows[0].payload, {})
    };
  }

  async getLaunchTemplate(agentId, abilityIndex) {
    const agent = await this.resolveAgent(agentId);
    const anomaly = agent.payload?.arc?.['异常'] || {};
    const abilities = Array.isArray(anomaly.abilities) ? anomaly.abilities : [];
    const index = Number.parseInt(abilityIndex, 10);
    const ability = Number.isInteger(index) && index >= 0 ? abilities[index] : null;
    if (!ability) throw anomalyQuestionError('ABILITY_NOT_FOUND', '目标异常能力不存在', 404);
    const template = await this.findTemplate(anomaly.choice, ability.name);
    if (!template) throw anomalyQuestionError('QUESTION_TEMPLATE_NOT_FOUND', '规则书中未找到此异常能力的问答模板', 404);
    const [openRows] = await this.pool.query(
      `SELECT ${POLL_SELECT} FROM anomaly_question_polls
       WHERE target_agent_id = ? AND status = 'open'
       ORDER BY created_at DESC LIMIT 1`,
      [agent.mirrorId]
    );
    return {
      agent: { id: agent.sourceId, name: agent.name },
      anomalyName: String(anomaly.choice || ''),
      abilityName: String(ability.name || ''),
      abilityIndex: index,
      template,
      activePoll: pollPayload(openRows[0], { includeTags: true })
    };
  }

  async createPoll(user, input = {}) {
    if (user?.role !== 'gm') throw anomalyQuestionError('GM_REQUIRED', '仅总经理可发起问答', 403);
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      const agent = await this.resolveAgent(input.agentId, connection, true);
      const anomaly = agent.payload?.arc?.['异常'] || {};
      const abilities = Array.isArray(anomaly.abilities) ? anomaly.abilities : [];
      const abilityIndex = Number.parseInt(input.abilityIndex, 10);
      const ability = Number.isInteger(abilityIndex) && abilityIndex >= 0 ? abilities[abilityIndex] : null;
      if (!ability) throw anomalyQuestionError('ABILITY_NOT_FOUND', '目标异常能力不存在', 404);

      const template = input.templateId
        ? await this.getTemplateById(input.templateId, connection)
        : await this.findTemplate(anomaly.choice, ability.name, connection);
      if (!template || template.anomalyName !== String(anomaly.choice || '')) {
        throw anomalyQuestionError('QUESTION_TEMPLATE_NOT_FOUND', '问答模板与目标异常能力不匹配', 409);
      }
      const question = normalizeText(input.question || template.question);
      const answerA = normalizeText(input.answerA || template.answerA);
      const answerB = normalizeText(input.answerB || template.answerB);
      if (!question || !answerA || !answerB) {
        throw anomalyQuestionError('QUESTION_CONTENT_REQUIRED', '问题和两个答案均不能为空');
      }
      const tagA = normalizeTag(input.tagA || template.tagA);
      const tagB = normalizeTag(input.tagB || template.tagB);

      const [activeRows] = await connection.query(
        `SELECT id FROM anomaly_question_polls
         WHERE target_agent_id = ? AND status = 'open'
         LIMIT 1 FOR UPDATE`,
        [agent.mirrorId]
      );
      if (activeRows[0]) throw anomalyQuestionError('POLL_ALREADY_OPEN', '此特工已有尚未完成的问答', 409);

      const [recipients] = await connection.query(
        `SELECT id, username, display_name AS displayName, role
         FROM users WHERE agent_id IS NULL OR agent_id <> ? ORDER BY id`,
        [agent.mirrorId]
      );
      if (recipients.length === 0) {
        throw anomalyQuestionError('NO_POLL_RECIPIENTS', '没有可接收此问答的其他用户', 409);
      }

      const pollId = crypto.randomUUID();
      await connection.query(
        `INSERT INTO anomaly_question_polls
         (id, template_id, target_agent_id, target_agent_source_id, target_agent_name_snapshot,
          anomaly_name, ability_name, ability_index, question, answer_a, answer_b, tag_a, tag_b,
          total_recipients, initiated_by_user_id, initiated_by_username_snapshot,
          initiated_by_display_name_snapshot)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          pollId,
          template.id,
          agent.mirrorId,
          agent.sourceId,
          agent.name,
          String(anomaly.choice || ''),
          String(ability.name || ''),
          abilityIndex,
          question,
          answerA,
          answerB,
          tagA,
          tagB,
          recipients.length,
          Number(user.id),
          String(user.username || ''),
          String(user.displayName || user.username || '')
        ]
      );
      for (const recipient of recipients) {
        await connection.query(
          `INSERT INTO anomaly_question_recipients
           (poll_id, user_id, role_snapshot, username_snapshot, display_name_snapshot)
           VALUES (?, ?, ?, ?, ?)`,
          [
            pollId,
            Number(recipient.id),
            recipient.role === 'gm' ? 'gm' : 'player',
            String(recipient.username || ''),
            String(recipient.displayName || recipient.username || '')
          ]
        );
      }
      const [pollRows] = await connection.query(
        `SELECT ${POLL_SELECT} FROM anomaly_question_polls WHERE id = ? LIMIT 1`,
        [pollId]
      );
      await connection.commit();
      return {
        poll: pollPayload(pollRows[0], { includeTags: true }),
        recipientUserIds: recipients.map(item => Number(item.id))
      };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  async getPendingForUser(userId) {
    const [pollRows] = await this.pool.query(
      `SELECT ${POLL_SELECT}
       FROM anomaly_question_polls
       WHERE id IN (
         SELECT poll_id FROM anomaly_question_recipients WHERE user_id = ? AND answer IS NULL
       ) AND status = 'open'
       ORDER BY created_at ASC`,
      [Number(userId)]
    );
    const [noticeRows] = await this.pool.query(
      `SELECT n.id, n.poll_id AS pollId, n.agent_id AS agentId,
              n.agent_name_snapshot AS agentName, n.anomaly_name AS anomalyName,
              n.ability_name AS abilityName, n.manual_tag AS tag, n.created_at AS createdAt
       FROM anomaly_unlock_notices n
       WHERE n.user_id = ? AND n.acknowledged_at IS NULL ORDER BY n.created_at ASC`,
      [Number(userId)]
    );
    return {
      polls: pollRows.map(row => pollPayload(row)),
      unlockNotices: noticeRows.map(unlockNoticePayload)
    };
  }

  async applyPollProgress(connection, poll, winningOption) {
    const [documentRows] = await connection.query(
      `SELECT payload FROM app_documents WHERE document_key = 'statuses' LIMIT 1 FOR UPDATE`
    );
    if (!documentRows[0]) throw anomalyQuestionError('STATUSES_NOT_FOUND', '特工数据文档不存在', 500);
    const statuses = parseJson(documentRows[0].payload, { agency: {}, gm: {}, agents: [] });
    const agents = Array.isArray(statuses.agents) ? statuses.agents : [];
    const agentIndex = agents.findIndex(item => (
      String(item?.id || '') === String(poll.targetAgentSourceId || '') ||
      String(item?.id || '') === String(poll.targetAgentId || '')
    ));
    if (agentIndex < 0) throw anomalyQuestionError('AGENT_DATA_MISMATCH', '目标特工完整数据未同步', 409);

    const agent = JSON.parse(JSON.stringify(agents[agentIndex] || {}));
    const anomaly = agent?.arc?.['异常'];
    if (!anomaly || typeof anomaly !== 'object') {
      throw anomalyQuestionError('ANOMALY_DATA_MISMATCH', '目标特工的异常数据已发生变化', 409);
    }
    const abilities = Array.isArray(anomaly?.abilities) ? anomaly.abilities : [];
    let abilityIndex = Number(poll.abilityIndex);
    if (!abilities[abilityIndex] || comparisonKey(abilities[abilityIndex]?.name) !== comparisonKey(poll.abilityName)) {
      abilityIndex = abilities.findIndex(item => comparisonKey(item?.name) === comparisonKey(poll.abilityName));
    }
    if (abilityIndex < 0) throw anomalyQuestionError('ABILITY_DATA_MISMATCH', '目标异常能力数据已发生变化', 409);

    const ability = { ...abilities[abilityIndex] };
    const wellKnown = {
      a: Math.min(3, Math.max(0, Number.parseInt(ability.wellKnown?.a, 10) || 0)),
      b: Math.min(3, Math.max(0, Number.parseInt(ability.wellKnown?.b, 10) || 0))
    };
    const previousProgress = wellKnown[winningOption];
    wellKnown[winningOption] = Math.min(3, previousProgress + 1);
    ability.wellKnown = wellKnown;
    abilities[abilityIndex] = ability;
    anomaly.abilities = abilities;

    const winningTag = winningOption === 'a' ? poll.tagA : poll.tagB;
    const permanentTags = normalizeUnlockTags(agent.unlockedHighWallTags);
    const effectiveTags = normalizeUnlockTags([...permanentTags, ...normalizeUnlockTags(agent.manualUnlockTags)]);
    const completedUnlock = wellKnown[winningOption] === 3;
    const newlyUnlocked = completedUnlock && !effectiveTags.includes(winningTag);
    if (completedUnlock && !permanentTags.includes(winningTag)) permanentTags.push(winningTag);
    agent.unlockedHighWallTags = normalizeUnlockTags(permanentTags);
    agents[agentIndex] = agent;
    statuses.agents = agents;

    await connection.query(
      `UPDATE app_documents SET payload = ?, updated_at = CURRENT_TIMESTAMP(3)
       WHERE document_key = 'statuses'`,
      [JSON.stringify(statuses)]
    );
    const lifecycleStatus = ['active', 'resting', 'retired', 'dead', 'pending', 'contained']
      .includes(String(agent.lifecycleStatus)) ? String(agent.lifecycleStatus) : 'active';
    await connection.query(
      `UPDATE agency_agents
       SET name = ?, aka = ?, disabled = ?, lifecycle_status = ?, manual_unlock_tags = ?,
           payload = ?, updated_at = CURRENT_TIMESTAMP(3)
       WHERE id = ?`,
      [
        String(agent.name || poll.targetAgentName || ''),
        String(agent.aka || ''),
        lifecycleStatus === 'contained' ? 1 : 0,
        lifecycleStatus,
        JSON.stringify(normalizeUnlockTags(agent.manualUnlockTags)),
        JSON.stringify(agent),
        poll.targetAgentId
      ]
    );

    const [draftRows] = await connection.query(
      `SELECT id, payload FROM agent_change_requests WHERE agent_id = ? LIMIT 1 FOR UPDATE`,
      [poll.targetAgentId]
    );
    if (draftRows[0]) {
      const draft = parseJson(draftRows[0].payload, {});
      const draftAbilities = draft?.arc?.['异常']?.abilities;
      if (Array.isArray(draftAbilities)) {
        let draftIndex = abilityIndex;
        if (!draftAbilities[draftIndex] || comparisonKey(draftAbilities[draftIndex]?.name) !== comparisonKey(poll.abilityName)) {
          draftIndex = draftAbilities.findIndex(item => comparisonKey(item?.name) === comparisonKey(poll.abilityName));
        }
        if (draftIndex >= 0) {
          draftAbilities[draftIndex] = {
            ...draftAbilities[draftIndex],
            wellKnown: { ...wellKnown }
          };
        }
      }
      draft.unlockedHighWallTags = [...agent.unlockedHighWallTags];
      await connection.query(
        `UPDATE agent_change_requests SET payload = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?`,
        [JSON.stringify(draft), draftRows[0].id]
      );
    }

    let unlockRecipientIds = [];
    if (newlyUnlocked) {
      const [boundUsers] = await connection.query(
        `SELECT id FROM users WHERE agent_id = ? ORDER BY id`,
        [poll.targetAgentId]
      );
      unlockRecipientIds = boundUsers.map(item => Number(item.id));
      for (const boundUser of boundUsers) {
        await connection.query(
          `INSERT IGNORE INTO anomaly_unlock_notices
           (poll_id, user_id, agent_id, agent_name_snapshot, anomaly_name, ability_name, manual_tag)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            poll.id,
            Number(boundUser.id),
            poll.targetAgentId,
            String(agent.name || poll.targetAgentName || ''),
            poll.anomalyName,
            poll.abilityName,
            winningTag
          ]
        );
      }
    }
    return {
      previousProgress,
      progress: wellKnown[winningOption],
      newlyUnlocked,
      unlockedTag: newlyUnlocked ? winningTag : null,
      unlockRecipientIds
    };
  }

  async submitAnswer(user, pollId, answer) {
    const normalizedAnswer = answer === 'a' || answer === 'b' ? answer : null;
    if (!normalizedAnswer) throw anomalyQuestionError('INVALID_ANSWER', '请选择一个答案');
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      const [pollRows] = await connection.query(
        `SELECT ${POLL_SELECT} FROM anomaly_question_polls WHERE id = ? LIMIT 1 FOR UPDATE`,
        [String(pollId || '')]
      );
      const poll = pollPayload(pollRows[0], { includeTags: true });
      if (!poll) throw anomalyQuestionError('POLL_NOT_FOUND', '问答不存在', 404);
      if (poll.status !== 'open') {
        await connection.commit();
        return { unchanged: true, poll, resolution: null, recipientUserIds: [] };
      }
      const [recipientRows] = await connection.query(
        `SELECT user_id AS userId, role_snapshot AS role, answer
         FROM anomaly_question_recipients WHERE poll_id = ? AND user_id = ? LIMIT 1 FOR UPDATE`,
        [poll.id, Number(user?.id)]
      );
      const recipient = recipientRows[0];
      if (!recipient) throw anomalyQuestionError('POLL_RECIPIENT_REQUIRED', '你不是此问答的应答对象', 403);
      if (recipient.answer) {
        await connection.commit();
        return { unchanged: true, poll, resolution: null, recipientUserIds: [] };
      }
      await connection.query(
        `UPDATE anomaly_question_recipients
         SET answer = ?, answered_at = CURRENT_TIMESTAMP(3), updated_at = CURRENT_TIMESTAMP(3)
         WHERE poll_id = ? AND user_id = ?`,
        [normalizedAnswer, poll.id, Number(user.id)]
      );

      const [allRecipients] = await connection.query(
        `SELECT user_id AS userId, role_snapshot AS role, answer
         FROM anomaly_question_recipients WHERE poll_id = ? ORDER BY user_id FOR UPDATE`,
        [poll.id]
      );
      const answered = allRecipients.filter(item => item.answer === 'a' || item.answer === 'b');
      const counts = {
        a: answered.filter(item => item.answer === 'a').length,
        b: answered.filter(item => item.answer === 'b').length,
        playerA: answered.filter(item => item.role !== 'gm' && item.answer === 'a').length,
        playerB: answered.filter(item => item.role !== 'gm' && item.answer === 'b').length
      };
      await connection.query(
        `UPDATE anomaly_question_polls
         SET total_responses = ?, answer_a_count = ?, answer_b_count = ?,
             player_answer_a_count = ?, player_answer_b_count = ?, updated_at = CURRENT_TIMESTAMP(3)
         WHERE id = ?`,
        [answered.length, counts.a, counts.b, counts.playerA, counts.playerB, poll.id]
      );

      let resolution = null;
      if (answered.length === allRecipients.length) {
        let winningOption = counts.a === counts.b ? null : (counts.a > counts.b ? 'a' : 'b');
        let tieBreakApplied = false;
        if (!winningOption) {
          tieBreakApplied = true;
          winningOption = counts.playerA === counts.playerB
            ? null
            : (counts.playerA > counts.playerB ? 'a' : 'b');
        }
        let progress = null;
        if (winningOption) progress = await this.applyPollProgress(connection, poll, winningOption);
        await connection.query(
          `UPDATE anomaly_question_polls
           SET status = ?, winning_option = ?, resolved_at = CURRENT_TIMESTAMP(3),
               updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?`,
          [winningOption ? 'resolved' : 'tied', winningOption, poll.id]
        );
        resolution = {
          status: winningOption ? 'resolved' : 'tied',
          winningOption,
          tieBreakApplied,
          counts,
          ...progress
        };
      }

      const [updatedRows] = await connection.query(
        `SELECT ${POLL_SELECT} FROM anomaly_question_polls WHERE id = ? LIMIT 1`,
        [poll.id]
      );
      await connection.commit();
      return {
        unchanged: false,
        poll: pollPayload(updatedRows[0]),
        resolution,
        recipientUserIds: allRecipients.map(item => Number(item.userId))
      };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  async acknowledgeNotice(userId, noticeId) {
    const [result] = await this.pool.query(
      `UPDATE anomaly_unlock_notices SET acknowledged_at = CURRENT_TIMESTAMP(3)
       WHERE id = ? AND user_id = ? AND acknowledged_at IS NULL`,
      [String(noticeId || ''), Number(userId)]
    );
    if (!result.affectedRows) throw anomalyQuestionError('NOTICE_NOT_FOUND', '解锁提示不存在或已经确认', 404);
    return { id: String(noticeId) };
  }
}

module.exports = {
  MysqlAnomalyQuestionRepository,
  anomalyQuestionError,
  pollPayload,
  templatePayload,
  unlockNoticePayload
};
