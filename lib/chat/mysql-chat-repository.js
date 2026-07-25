const crypto = require('crypto');

const { markdownPreview, renderChatMarkdown } = require('./markdown');
const { ensureColumn } = require('../mysql-schema-utils');

const DEFAULT_CHANNELS = [
  { slug: 'agency-lobby', name: '机构大厅', topic: '三角机构内部日常通讯', sortOrder: 10 },
  { slug: 'operation-coordination', name: '行动协调', topic: '任务调度、行动协作与现场回报', sortOrder: 20 },
  { slug: 'anomaly-alert', name: '异常通报', topic: '异常体情报与紧急状态通报', sortOrder: 30 }
];

function chatError(code, message, statusCode = 400) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

function asId(value) {
  const normalized = String(value ?? '').trim();
  return /^\d+$/.test(normalized) && normalized !== '0' ? normalized : null;
}

function asIso(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function parseJson(value, fallback = {}) {
  if (value && typeof value === 'object') return value;
  try {
    return JSON.parse(value || 'null') || fallback;
  } catch (_error) {
    return fallback;
  }
}

function sqlPlaceholders(values) {
  return values.map(() => '?').join(',');
}

async function ensureIndex(pool, tableName, indexName, definition) {
  const [[database]] = await pool.query('SELECT DATABASE() AS name');
  const [rows] = await pool.query(
    `SELECT 1 FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1`,
    [database.name, tableName, indexName]
  );
  if (!rows.length) await pool.query(`CREATE ${definition}`);
}

function normalizeShortcode(value) {
  const shortcode = String(value || '').trim().replace(/^:+|:+$/g, '');
  if (!/^[\p{L}\p{N}_-]{1,32}$/u.test(shortcode)) {
    throw chatError('INVALID_SHORTCODE', '表情名称只能包含中英文、数字、下划线或连字符，最长 32 个字符');
  }
  return shortcode;
}

class MysqlChatRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async init() {
    await this.createSchema();
    await this.seedChannels();
    await this.removeOrphanedUploads();
  }

  async createSchema() {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS chat_channels (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '聊天频道自增 ID',
        slug VARCHAR(80) NOT NULL COMMENT '频道稳定英文标识',
        name VARCHAR(80) NOT NULL COMMENT '频道显示名称',
        topic VARCHAR(255) NOT NULL DEFAULT '' COMMENT '频道主题说明',
        kind ENUM('public', 'direct') NOT NULL DEFAULT 'public' COMMENT '频道类型：机构公共频道或双人私聊',
        direct_key VARCHAR(64) NULL COMMENT '双人私聊按用户 ID 排序生成的唯一键；公共频道为空',
        sort_order INT NOT NULL DEFAULT 0 COMMENT '频道显示顺序',
        is_archived TINYINT(1) NOT NULL DEFAULT 0 COMMENT '频道是否已归档',
        created_by_user_id INT NULL COMMENT '创建频道的用户 ID',
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '频道创建时间',
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '频道更新时间',
        PRIMARY KEY (id),
        UNIQUE KEY uq_chat_channels_slug (slug),
        UNIQUE KEY uq_chat_channels_direct_key (direct_key),
        KEY idx_chat_channels_active_sort (is_archived, sort_order, id),
        CONSTRAINT fk_chat_channels_creator FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='三角特讯聊天频道';
    `);

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS chat_attachments (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '聊天图片附件自增 ID',
        uploader_user_id INT NULL COMMENT '上传图片的用户 ID',
        original_name VARCHAR(255) NOT NULL DEFAULT '' COMMENT '用户本地原始文件名',
        content_type VARCHAR(64) NOT NULL COMMENT '服务器验证后的图片 MIME 类型',
        byte_size INT UNSIGNED NOT NULL COMMENT '存储图片字节数',
        pixel_width INT UNSIGNED NOT NULL COMMENT '图片像素宽度',
        pixel_height INT UNSIGNED NOT NULL COMMENT '图片像素高度',
        content_hash CHAR(64) NOT NULL COMMENT '图片内容 SHA-256 摘要',
        image_blob LONGBLOB NOT NULL COMMENT '受鉴权保护的图片二进制',
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '图片上传时间',
        PRIMARY KEY (id),
        KEY idx_chat_attachments_uploader_created (uploader_user_id, created_at),
        KEY idx_chat_attachments_hash (content_hash),
        CONSTRAINT fk_chat_attachments_uploader FOREIGN KEY (uploader_user_id) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='三角特讯消息图片附件';
    `);

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS chat_custom_emojis (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '自定义表情自增 ID',
        shortcode VARCHAR(32) NOT NULL COMMENT '消息中使用的表情短名称',
        content_type VARCHAR(64) NOT NULL COMMENT '服务器验证后的表情图片 MIME 类型',
        byte_size INT UNSIGNED NOT NULL COMMENT '表情图片字节数',
        pixel_width INT UNSIGNED NOT NULL COMMENT '表情图片像素宽度',
        pixel_height INT UNSIGNED NOT NULL COMMENT '表情图片像素高度',
        image_blob MEDIUMBLOB NOT NULL COMMENT '自定义表情图片二进制',
        created_by_user_id INT NULL COMMENT '创建表情的用户 ID',
        created_by_name VARCHAR(120) NOT NULL COMMENT '创建者显示名快照',
        is_active TINYINT(1) NOT NULL DEFAULT 1 COMMENT '表情是否仍可在选择器中使用',
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '表情创建时间',
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '表情更新时间',
        deleted_at DATETIME(3) NULL COMMENT '表情软删除时间',
        PRIMARY KEY (id),
        UNIQUE KEY uq_chat_custom_emojis_shortcode (shortcode),
        KEY idx_chat_custom_emojis_active (is_active, shortcode),
        CONSTRAINT fk_chat_custom_emojis_creator FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='三角特讯用户自定义表情';
    `);

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS chat_messages (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '聊天消息自增 ID',
        client_nonce VARCHAR(96) NOT NULL COMMENT '客户端幂等发送标识',
        channel_id BIGINT UNSIGNED NOT NULL COMMENT '消息所属频道 ID',
        author_user_id INT NULL COMMENT '消息发送用户 ID；账号删除后保留快照',
        author_username VARCHAR(64) NOT NULL COMMENT '发送者用户名快照',
        author_display_name VARCHAR(120) NOT NULL COMMENT '发送者界面显示名或特工名快照',
        author_role ENUM('gm', 'player') NOT NULL COMMENT '发送者角色快照',
        message_type ENUM('markdown', 'image', 'system') NOT NULL DEFAULT 'markdown' COMMENT '消息内容类型',
        body MEDIUMTEXT NOT NULL COMMENT '原始 Markdown 消息正文',
        attachment_id BIGINT UNSIGNED NULL COMMENT '消息关联的本地图片附件 ID',
        reply_to_message_id BIGINT UNSIGNED NULL COMMENT '被回复的消息 ID',
        mentions_everyone TINYINT(1) NOT NULL DEFAULT 0 COMMENT '消息是否使用了全体提及',
        is_recalled TINYINT(1) NOT NULL DEFAULT 0 COMMENT '消息是否已撤回',
        recalled_by_user_id INT NULL COMMENT '执行撤回的用户 ID',
        recalled_at DATETIME(3) NULL COMMENT '消息撤回时间',
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '消息发送时间',
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '消息最后更新时间',
        PRIMARY KEY (id),
        UNIQUE KEY uq_chat_messages_client_nonce (client_nonce),
        UNIQUE KEY uq_chat_messages_attachment (attachment_id),
        KEY idx_chat_messages_channel_id (channel_id, id),
        KEY idx_chat_messages_author_created (author_user_id, created_at),
        KEY idx_chat_messages_reply (reply_to_message_id),
        CONSTRAINT fk_chat_messages_channel FOREIGN KEY (channel_id) REFERENCES chat_channels(id) ON DELETE CASCADE,
        CONSTRAINT fk_chat_messages_author FOREIGN KEY (author_user_id) REFERENCES users(id) ON DELETE SET NULL,
        CONSTRAINT fk_chat_messages_attachment FOREIGN KEY (attachment_id) REFERENCES chat_attachments(id) ON DELETE SET NULL,
        CONSTRAINT fk_chat_messages_reply FOREIGN KEY (reply_to_message_id) REFERENCES chat_messages(id) ON DELETE SET NULL,
        CONSTRAINT fk_chat_messages_recaller FOREIGN KEY (recalled_by_user_id) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='三角特讯持久聊天消息';
    `);

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS chat_channel_members (
        channel_id BIGINT UNSIGNED NOT NULL COMMENT '频道 ID',
        user_id INT NOT NULL COMMENT '用户 ID',
        last_read_message_id BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '该用户在频道内最后已读消息 ID',
        is_muted TINYINT(1) NOT NULL DEFAULT 0 COMMENT '用户是否静音该频道',
        joined_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '首次加入频道时间',
        last_read_at DATETIME(3) NULL COMMENT '最近标记已读时间',
        PRIMARY KEY (channel_id, user_id),
        KEY idx_chat_channel_members_user (user_id, channel_id),
        CONSTRAINT fk_chat_channel_members_channel FOREIGN KEY (channel_id) REFERENCES chat_channels(id) ON DELETE CASCADE,
        CONSTRAINT fk_chat_channel_members_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='三角特讯频道用户阅读状态';
    `);

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS chat_message_mentions (
        message_id BIGINT UNSIGNED NOT NULL COMMENT '消息 ID',
        mentioned_user_id INT NOT NULL COMMENT '被提及用户 ID',
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '提及记录创建时间',
        PRIMARY KEY (message_id, mentioned_user_id),
        KEY idx_chat_mentions_user_message (mentioned_user_id, message_id),
        CONSTRAINT fk_chat_mentions_message FOREIGN KEY (message_id) REFERENCES chat_messages(id) ON DELETE CASCADE,
        CONSTRAINT fk_chat_mentions_user FOREIGN KEY (mentioned_user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='三角特讯消息用户提及关系';
    `);

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS chat_message_reactions (
        message_id BIGINT UNSIGNED NOT NULL COMMENT '被标记反应的消息 ID',
        user_id INT NOT NULL COMMENT '添加反应的用户 ID',
        reaction_key VARCHAR(96) NOT NULL COMMENT 'Unicode 表情或 custom:表情ID',
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '消息反应创建时间',
        PRIMARY KEY (message_id, user_id, reaction_key),
        KEY idx_chat_reactions_message_key (message_id, reaction_key),
        CONSTRAINT fk_chat_reactions_message FOREIGN KEY (message_id) REFERENCES chat_messages(id) ON DELETE CASCADE,
        CONSTRAINT fk_chat_reactions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='三角特讯消息表情反应';
    `);

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS chat_audit_logs (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '通讯审计日志自增 ID',
        action VARCHAR(64) NOT NULL COMMENT '审计动作类型',
        actor_user_id INT NULL COMMENT '执行动作的用户 ID',
        actor_username VARCHAR(64) NOT NULL COMMENT '执行者用户名快照',
        actor_display_name VARCHAR(120) NOT NULL COMMENT '执行者显示名快照',
        channel_id BIGINT UNSIGNED NULL COMMENT '相关频道 ID',
        message_id BIGINT UNSIGNED NULL COMMENT '相关消息 ID',
        emoji_id BIGINT UNSIGNED NULL COMMENT '相关自定义表情 ID',
        details JSON NOT NULL COMMENT '不含密码和二进制的结构化动作详情',
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '审计事件发生时间',
        PRIMARY KEY (id),
        KEY idx_chat_audit_created (created_at, id),
        KEY idx_chat_audit_action_created (action, created_at),
        KEY idx_chat_audit_channel_created (channel_id, created_at),
        CONSTRAINT fk_chat_audit_actor FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL,
        CONSTRAINT fk_chat_audit_channel FOREIGN KEY (channel_id) REFERENCES chat_channels(id) ON DELETE SET NULL,
        CONSTRAINT fk_chat_audit_message FOREIGN KEY (message_id) REFERENCES chat_messages(id) ON DELETE SET NULL,
        CONSTRAINT fk_chat_audit_emoji FOREIGN KEY (emoji_id) REFERENCES chat_custom_emojis(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='三角特讯结构化通讯审计日志';
    `);

    await ensureColumn(
      this.pool,
      'chat_messages',
      'mentions_everyone',
      "TINYINT(1) NOT NULL DEFAULT 0 COMMENT '消息是否使用了全体提及' AFTER reply_to_message_id"
    );
    await this.pool.query(
      "ALTER TABLE chat_channels MODIFY COLUMN kind ENUM('public','direct') NOT NULL DEFAULT 'public' COMMENT '频道类型：机构公共频道或双人私聊'"
    );
    await ensureColumn(
      this.pool,
      'chat_channels',
      'direct_key',
      "VARCHAR(64) NULL COMMENT '双人私聊按用户 ID 排序生成的唯一键；公共频道为空' AFTER kind"
    );
    await ensureIndex(
      this.pool,
      'chat_channels',
      'uq_chat_channels_direct_key',
      'UNIQUE INDEX uq_chat_channels_direct_key ON chat_channels (direct_key)'
    );
  }

  async seedChannels() {
    for (const channel of DEFAULT_CHANNELS) {
      await this.pool.query(
        `INSERT IGNORE INTO chat_channels (slug, name, topic, sort_order)
         VALUES (?, ?, ?, ?)`,
        [channel.slug, channel.name, channel.topic, channel.sortOrder]
      );
    }
  }

  async removeOrphanedUploads() {
    await this.pool.query(`
      DELETE attachment
      FROM chat_attachments attachment
      LEFT JOIN chat_messages message ON message.attachment_id = attachment.id
      WHERE message.id IS NULL
        AND attachment.created_at < DATE_SUB(NOW(3), INTERVAL 1 DAY)
    `);
  }

  async resolveUser(user) {
    if (!user) throw chatError('UNAUTHORIZED', '登录已失效', 401);
    let displayName = user.displayName || user.username || String(user.id);
    if (user.role === 'player' && user.agentId) {
      const [rows] = await this.pool.query('SELECT name FROM agency_agents WHERE id = ? LIMIT 1', [user.agentId]);
      if (rows[0]?.name) displayName = rows[0].name;
    }
    return {
      id: Number(user.id),
      username: String(user.username || ''),
      displayName: String(displayName),
      role: user.role === 'gm' ? 'gm' : 'player',
      agentId: user.agentId || null
    };
  }

  async listUsers() {
    const [rows] = await this.pool.query(`
      SELECT user.id, user.username, user.display_name AS displayName, user.role,
             user.agent_id AS agentId, agent.name AS agentName
      FROM users user
      LEFT JOIN agency_agents agent ON agent.id = user.agent_id
      ORDER BY user.role ASC, COALESCE(agent.name, user.display_name) ASC, user.username ASC
    `);
    return rows.map(row => ({
      id: Number(row.id),
      username: row.username,
      displayName: row.role === 'player' && row.agentName ? row.agentName : row.displayName,
      role: row.role === 'gm' ? 'gm' : 'player',
      agentId: row.agentId || null
    }));
  }

  async ensureMemberships(userId) {
    await this.pool.query(`
      INSERT INTO chat_channel_members (channel_id, user_id, last_read_message_id, joined_at, last_read_at)
      SELECT channel.id, ?, COALESCE((
        SELECT MAX(message.id) FROM chat_messages message WHERE message.channel_id = channel.id
      ), 0), NOW(3), NOW(3)
      FROM chat_channels channel
      WHERE channel.is_archived = 0 AND channel.kind = 'public'
      ON DUPLICATE KEY UPDATE user_id = VALUES(user_id)
    `, [userId]);
  }

  async getChannel(channelId, includeArchived = false, connection = this.pool) {
    const id = asId(channelId);
    if (!id) throw chatError('INVALID_CHANNEL', '频道编号无效');
    const [rows] = await connection.query(
      `SELECT id, slug, name, topic, kind, direct_key AS directKey, sort_order AS sortOrder,
              is_archived AS isArchived, created_by_user_id AS createdByUserId,
              created_at AS createdAt, updated_at AS updatedAt
       FROM chat_channels
       WHERE id = ? ${includeArchived ? '' : 'AND is_archived = 0'}
       LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw chatError('CHANNEL_NOT_FOUND', '频道不存在或已归档', 404);
    return {
      ...rows[0],
      id: String(rows[0].id),
      kind: rows[0].kind === 'direct' ? 'direct' : 'public',
      isArchived: Boolean(rows[0].isArchived),
      createdAt: asIso(rows[0].createdAt),
      updatedAt: asIso(rows[0].updatedAt)
    };
  }

  async getChannelMemberIds(channelId, connection = this.pool) {
    const id = asId(channelId);
    if (!id) return [];
    const [rows] = await connection.query(
      'SELECT user_id AS userId FROM chat_channel_members WHERE channel_id = ? ORDER BY user_id ASC',
      [id]
    );
    return rows.map(row => Number(row.userId));
  }

  async getAccessibleChannel(userId, channelId, includeArchived = false, connection = this.pool) {
    const channel = await this.getChannel(channelId, includeArchived, connection);
    if (channel.kind === 'public') return channel;
    const [rows] = await connection.query(
      'SELECT 1 FROM chat_channel_members WHERE channel_id = ? AND user_id = ? LIMIT 1',
      [channel.id, userId]
    );
    if (!rows[0]) throw chatError('CHANNEL_NOT_FOUND', '频道不存在或无权访问', 404);
    return channel;
  }

  async listChannels(userId) {
    await this.ensureMemberships(userId);
    const [rows] = await this.pool.query(`
      SELECT channel.id, channel.slug, channel.name, channel.topic, channel.kind,
             channel.sort_order AS sortOrder,
             peer_user.id AS peerUserId, peer_user.username AS peerUsername,
             COALESCE(peer_agent.name, peer_user.display_name) AS peerDisplayName,
             COALESCE(member.last_read_message_id, 0) AS lastReadMessageId,
             COALESCE((
               SELECT MAX(message.id) FROM chat_messages message WHERE message.channel_id = channel.id
             ), 0) AS lastMessageId,
             COALESCE((
               SELECT COUNT(*) FROM chat_messages message
               WHERE message.channel_id = channel.id
                 AND message.id > COALESCE(member.last_read_message_id, 0)
                 AND message.is_recalled = 0
                 AND (message.author_user_id IS NULL OR message.author_user_id <> ?)
             ), 0) AS unreadCount,
             (SELECT CASE WHEN message.is_recalled = 1 THEN '[消息已撤回]'
                          WHEN message.attachment_id IS NOT NULL AND message.body = '' THEN '[图片]'
                          ELSE message.body END
                FROM chat_messages message
               WHERE message.channel_id = channel.id
               ORDER BY message.id DESC LIMIT 1) AS lastBody,
             (SELECT message.author_display_name FROM chat_messages message
               WHERE message.channel_id = channel.id ORDER BY message.id DESC LIMIT 1) AS lastAuthor,
             (SELECT message.created_at FROM chat_messages message
               WHERE message.channel_id = channel.id ORDER BY message.id DESC LIMIT 1) AS lastMessageAt
      FROM chat_channels channel
      JOIN chat_channel_members member
        ON member.channel_id = channel.id AND member.user_id = ?
      LEFT JOIN chat_channel_members peer_member
        ON channel.kind = 'direct' AND peer_member.channel_id = channel.id AND peer_member.user_id <> ?
      LEFT JOIN users peer_user ON peer_user.id = peer_member.user_id
      LEFT JOIN agency_agents peer_agent ON peer_agent.id = peer_user.agent_id
      WHERE channel.is_archived = 0
      ORDER BY CASE WHEN channel.kind = 'public' THEN 0 ELSE 1 END,
               channel.sort_order ASC, COALESCE(peerDisplayName, channel.name) ASC, channel.id ASC
    `, [userId, userId, userId]);
    return rows.map(row => ({
      id: String(row.id),
      slug: row.slug,
      kind: row.kind === 'direct' ? 'direct' : 'public',
      name: row.kind === 'direct' ? (row.peerDisplayName || row.peerUsername || '私密通讯') : row.name,
      topic: row.kind === 'direct' ? `与 ${row.peerDisplayName || row.peerUsername || '机构人员'} 的私密线路` : row.topic,
      peer: row.kind === 'direct' ? {
        id: Number(row.peerUserId),
        username: row.peerUsername || '',
        displayName: row.peerDisplayName || row.peerUsername || '机构人员'
      } : null,
      sortOrder: Number(row.sortOrder || 0),
      lastReadMessageId: String(row.lastReadMessageId || 0),
      lastMessageId: String(row.lastMessageId || 0),
      unreadCount: Number(row.unreadCount || 0),
      lastPreview: markdownPreview(row.lastBody || '', 72),
      lastAuthor: row.lastAuthor || '',
      lastMessageAt: asIso(row.lastMessageAt)
    }));
  }

  async createDirectChannel(actor, targetUserId) {
    const targetId = Number(targetUserId);
    if (!Number.isInteger(targetId) || targetId <= 0 || targetId === Number(actor.id)) {
      throw chatError('INVALID_DIRECT_TARGET', '请选择其他机构人员发起私聊');
    }
    const [users] = await this.pool.query('SELECT id FROM users WHERE id IN (?, ?)', [actor.id, targetId]);
    if (users.length !== 2) throw chatError('USER_NOT_FOUND', '目标用户不存在', 404);
    const memberIds = [Number(actor.id), targetId].sort((left, right) => left - right);
    const directKey = memberIds.join(':');
    const connection = await this.pool.getConnection();
    let channelId;
    try {
      await connection.beginTransaction();
      const [existing] = await connection.query(
        'SELECT id FROM chat_channels WHERE direct_key = ? LIMIT 1 FOR UPDATE',
        [directKey]
      );
      if (existing[0]) {
        channelId = String(existing[0].id);
        await connection.query('UPDATE chat_channels SET is_archived = 0 WHERE id = ?', [channelId]);
      } else {
        const slug = `direct-${crypto.createHash('sha256').update(directKey).digest('hex').slice(0, 20)}`;
        const [result] = await connection.query(
          `INSERT INTO chat_channels
           (slug, name, topic, kind, direct_key, sort_order, created_by_user_id)
           VALUES (?, '私密通讯', '仅频道成员可见', 'direct', ?, 10000, ?)`,
          [slug, directKey, actor.id]
        );
        channelId = String(result.insertId);
      }
      for (const userId of memberIds) {
        await connection.query(
          `INSERT IGNORE INTO chat_channel_members
           (channel_id, user_id, last_read_message_id, joined_at, last_read_at)
           VALUES (?, ?, 0, NOW(3), NOW(3))`,
          [channelId, userId]
        );
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback().catch(() => {});
      throw error;
    } finally {
      connection.release();
    }
    const channels = await this.listChannels(actor.id);
    return {
      channel: channels.find(channel => channel.id === channelId),
      memberIds
    };
  }

  async getUnreadTotal(userId) {
    const channels = await this.listChannels(userId);
    return channels.reduce((total, channel) => total + channel.unreadCount, 0);
  }

  async createChannel(actor, payload) {
    const name = String(payload?.name || '').trim().slice(0, 80);
    const topic = String(payload?.topic || '').trim().slice(0, 255);
    if (!name) throw chatError('INVALID_CHANNEL_NAME', '请输入频道名称');
    const slug = `channel-${crypto.randomUUID().slice(0, 12)}`;
    const [[orderRow]] = await this.pool.query('SELECT COALESCE(MAX(sort_order), 0) + 10 AS nextOrder FROM chat_channels');
    const [result] = await this.pool.query(
      `INSERT INTO chat_channels (slug, name, topic, sort_order, created_by_user_id)
       VALUES (?, ?, ?, ?, ?)`,
      [slug, name, topic, Number(orderRow.nextOrder || 10), actor.id]
    );
    await this.insertAudit(this.pool, 'channel.created', actor, {
      channelName: name,
      topic
    }, String(result.insertId));
    return this.getChannel(result.insertId);
  }

  async updateChannel(actor, channelId, payload) {
    const channel = await this.getChannel(channelId);
    if (channel.kind === 'direct') throw chatError('DIRECT_CHANNEL_IMMUTABLE', '私密线路不能修改', 403);
    const name = String(payload?.name ?? channel.name).trim().slice(0, 80);
    const topic = String(payload?.topic ?? channel.topic).trim().slice(0, 255);
    if (!name) throw chatError('INVALID_CHANNEL_NAME', '请输入频道名称');
    await this.pool.query('UPDATE chat_channels SET name = ?, topic = ? WHERE id = ?', [name, topic, channel.id]);
    await this.insertAudit(this.pool, 'channel.updated', actor, {
      before: { name: channel.name, topic: channel.topic },
      after: { name, topic }
    }, channel.id);
    return this.getChannel(channel.id);
  }

  async archiveChannel(actor, channelId) {
    const channel = await this.getChannel(channelId);
    if (channel.kind === 'direct') throw chatError('DIRECT_CHANNEL_IMMUTABLE', '私密线路不能归档', 403);
    const [[countRow]] = await this.pool.query("SELECT COUNT(*) AS activeCount FROM chat_channels WHERE is_archived = 0 AND kind = 'public'");
    if (Number(countRow.activeCount) <= 1) {
      throw chatError('LAST_CHANNEL', '必须至少保留一个可用频道');
    }
    await this.pool.query('UPDATE chat_channels SET is_archived = 1 WHERE id = ?', [channel.id]);
    await this.insertAudit(this.pool, 'channel.archived', actor, { channelName: channel.name }, channel.id);
    return channel;
  }

  async listMessages(viewer, channelId, options = {}) {
    const channel = await this.getAccessibleChannel(viewer.id, channelId);
    const beforeId = asId(options.before);
    const limit = Math.min(Math.max(Number(options.limit) || 40, 1), 80);
    const params = [channel.id];
    let beforeClause = '';
    if (beforeId) {
      beforeClause = 'AND message.id < ?';
      params.push(beforeId);
    }
    params.push(limit);
    const [rows] = await this.pool.query(`
      SELECT message.id, message.client_nonce AS clientNonce, message.channel_id AS channelId,
             message.author_user_id AS authorUserId, message.author_username AS authorUsername,
             message.author_display_name AS authorDisplayName, message.author_role AS authorRole,
             message.message_type AS messageType, message.body, message.attachment_id AS attachmentId,
             message.reply_to_message_id AS replyToMessageId,
             message.mentions_everyone AS mentionsEveryone,
             message.is_recalled AS isRecalled, message.recalled_by_user_id AS recalledByUserId,
             message.recalled_at AS recalledAt, message.created_at AS createdAt,
             attachment.original_name AS attachmentName, attachment.content_type AS attachmentContentType,
             attachment.byte_size AS attachmentByteSize, attachment.pixel_width AS attachmentWidth,
             attachment.pixel_height AS attachmentHeight,
             reply.author_display_name AS replyAuthorDisplayName, reply.body AS replyBody,
             reply.is_recalled AS replyIsRecalled, reply.attachment_id AS replyAttachmentId
      FROM chat_messages message
      LEFT JOIN chat_attachments attachment ON attachment.id = message.attachment_id
      LEFT JOIN chat_messages reply ON reply.id = message.reply_to_message_id
      WHERE message.channel_id = ? ${beforeClause}
      ORDER BY message.id DESC
      LIMIT ?
    `, params);
    rows.reverse();
    const messages = await this.hydrateMessages(rows, viewer);
    messages.forEach(message => {
      message.channelKind = channel.kind;
      message.channelName = channel.name;
    });
    return {
      channel,
      messages,
      hasMore: rows.length === limit
    };
  }

  async getMessage(viewer, messageId, connection = this.pool) {
    const id = asId(messageId);
    if (!id) throw chatError('INVALID_MESSAGE', '消息编号无效');
    const [rows] = await connection.query(`
      SELECT message.id, message.client_nonce AS clientNonce, message.channel_id AS channelId,
             message.author_user_id AS authorUserId, message.author_username AS authorUsername,
             message.author_display_name AS authorDisplayName, message.author_role AS authorRole,
             message.message_type AS messageType, message.body, message.attachment_id AS attachmentId,
             message.reply_to_message_id AS replyToMessageId,
             message.mentions_everyone AS mentionsEveryone,
             message.is_recalled AS isRecalled, message.recalled_by_user_id AS recalledByUserId,
             message.recalled_at AS recalledAt, message.created_at AS createdAt,
             attachment.original_name AS attachmentName, attachment.content_type AS attachmentContentType,
             attachment.byte_size AS attachmentByteSize, attachment.pixel_width AS attachmentWidth,
             attachment.pixel_height AS attachmentHeight,
             reply.author_display_name AS replyAuthorDisplayName, reply.body AS replyBody,
             reply.is_recalled AS replyIsRecalled, reply.attachment_id AS replyAttachmentId
      FROM chat_messages message
      LEFT JOIN chat_attachments attachment ON attachment.id = message.attachment_id
      LEFT JOIN chat_messages reply ON reply.id = message.reply_to_message_id
      WHERE message.id = ?
      LIMIT 1
    `, [id]);
    if (!rows[0]) throw chatError('MESSAGE_NOT_FOUND', '消息不存在', 404);
    const channel = await this.getAccessibleChannel(viewer.id, rows[0].channelId, false, connection);
    const message = (await this.hydrateMessages(rows, viewer, connection))[0];
    message.channelKind = channel.kind;
    message.channelName = channel.name;
    return message;
  }

  async hydrateMessages(rows, viewer, connection = this.pool) {
    if (!rows.length) return [];
    const messageIds = rows.map(row => String(row.id));
    const placeholders = sqlPlaceholders(messageIds);
    const [reactionRows] = await connection.query(`
      SELECT reaction.message_id AS messageId, reaction.reaction_key AS reactionKey,
             reaction.user_id AS userId, user.username,
             COALESCE(agent.name, user.display_name) AS displayName
      FROM chat_message_reactions reaction
      JOIN users user ON user.id = reaction.user_id
      LEFT JOIN agency_agents agent ON agent.id = user.agent_id
      WHERE reaction.message_id IN (${placeholders})
      ORDER BY reaction.created_at ASC
    `, messageIds);
    const [mentionRows] = await connection.query(`
      SELECT mention.message_id AS messageId, mention.mentioned_user_id AS userId,
             user.username, COALESCE(agent.name, user.display_name) AS displayName
      FROM chat_message_mentions mention
      JOIN users user ON user.id = mention.mentioned_user_id
      LEFT JOIN agency_agents agent ON agent.id = user.agent_id
      WHERE mention.message_id IN (${placeholders})
      ORDER BY user.username ASC
    `, messageIds);

    const reactionsByMessage = new Map();
    reactionRows.forEach(row => {
      const messageKey = String(row.messageId);
      if (!reactionsByMessage.has(messageKey)) reactionsByMessage.set(messageKey, new Map());
      const grouped = reactionsByMessage.get(messageKey);
      if (!grouped.has(row.reactionKey)) {
        grouped.set(row.reactionKey, {
          key: row.reactionKey,
          count: 0,
          reactedByMe: false,
          users: []
        });
      }
      const reaction = grouped.get(row.reactionKey);
      reaction.count += 1;
      reaction.reactedByMe ||= Number(row.userId) === Number(viewer.id);
      reaction.users.push({
        id: Number(row.userId),
        username: row.username,
        displayName: row.displayName
      });
    });

    const mentionsByMessage = new Map();
    mentionRows.forEach(row => {
      const messageKey = String(row.messageId);
      if (!mentionsByMessage.has(messageKey)) mentionsByMessage.set(messageKey, []);
      mentionsByMessage.get(messageKey).push({
        id: Number(row.userId),
        username: row.username,
        displayName: row.displayName
      });
    });

    return rows.map(row => {
      const id = String(row.id);
      const recalled = Boolean(row.isRecalled);
      const createdAt = asIso(row.createdAt);
      const ageMs = Math.max(0, Date.now() - new Date(createdAt).getTime());
      const mentions = mentionsByMessage.get(id) || [];
      return {
        id,
        clientNonce: row.clientNonce,
        channelId: String(row.channelId),
        author: {
          id: row.authorUserId == null ? null : Number(row.authorUserId),
          username: row.authorUsername,
          displayName: row.authorDisplayName,
          role: row.authorRole === 'gm' ? 'gm' : 'player'
        },
        messageType: row.messageType,
        body: recalled ? '' : row.body,
        bodyHtml: recalled ? '' : renderChatMarkdown(row.body),
        preview: recalled ? '[消息已撤回]' : markdownPreview(row.body || (row.attachmentId ? '[图片]' : ''), 100),
        attachment: recalled || !row.attachmentId ? null : {
          id: String(row.attachmentId),
          name: row.attachmentName || '机构图片',
          contentType: row.attachmentContentType,
          byteSize: Number(row.attachmentByteSize || 0),
          width: Number(row.attachmentWidth || 0),
          height: Number(row.attachmentHeight || 0),
          url: `/api/chat/attachments/${row.attachmentId}`
        },
        reply: row.replyToMessageId ? {
          id: String(row.replyToMessageId),
          authorDisplayName: row.replyAuthorDisplayName || '未知用户',
          preview: row.replyIsRecalled
            ? '[消息已撤回]'
            : markdownPreview(row.replyBody || (row.replyAttachmentId ? '[图片]' : ''), 90)
        } : null,
        mentions,
        mentionsEveryone: Boolean(row.mentionsEveryone),
        mentionsMe: mentions.some(item => Number(item.id) === Number(viewer.id)),
        reactions: [...(reactionsByMessage.get(id)?.values() || [])],
        isRecalled: recalled,
        recalledAt: asIso(row.recalledAt),
        createdAt,
        canRecall: !recalled && (viewer.role === 'gm'
          || (Number(row.authorUserId) === Number(viewer.id) && ageMs <= 5 * 60 * 1000))
      };
    });
  }

  async getMessageByNonce(viewer, clientNonce) {
    const [rows] = await this.pool.query(
      'SELECT id FROM chat_messages WHERE client_nonce = ? AND author_user_id = ? LIMIT 1',
      [clientNonce, viewer.id]
    );
    return rows[0] ? this.getMessage(viewer, rows[0].id) : null;
  }

  async createMessage(actor, payload = {}) {
    const channelId = asId(payload.channelId);
    if (!channelId) throw chatError('INVALID_CHANNEL', '请选择有效频道');
    const rawNonce = String(payload.clientNonce || '').trim().slice(0, 96);
    const clientNonce = /^[\p{L}\p{N}_.:-]{8,96}$/u.test(rawNonce) ? rawNonce : crypto.randomUUID();
    const existing = await this.getMessageByNonce(actor, clientNonce);
    if (existing) return { message: existing, duplicate: true };

    const body = String(payload.body || '').replace(/\r\n/g, '\n').trim();
    if (body.length > 8000) throw chatError('MESSAGE_TOO_LONG', '单条消息不能超过 8000 个字符');
    const attachmentId = asId(payload.attachmentId);
    const replyToMessageId = asId(payload.replyToMessageId);
    if (!body && !attachmentId) throw chatError('EMPTY_MESSAGE', '不能发送空消息');

    const connection = await this.pool.getConnection();
    let messageId;
    try {
      await connection.beginTransaction();
      const channel = await this.getAccessibleChannel(actor.id, channelId, false, connection);

      if (attachmentId) {
        const [attachments] = await connection.query(
          `SELECT attachment.id
           FROM chat_attachments attachment
           LEFT JOIN chat_messages message ON message.attachment_id = attachment.id
           WHERE attachment.id = ? AND attachment.uploader_user_id = ? AND message.id IS NULL
           FOR UPDATE`,
          [attachmentId, actor.id]
        );
        if (!attachments[0]) throw chatError('ATTACHMENT_UNAVAILABLE', '图片不存在、已失效或已发送');
      }

      if (replyToMessageId) {
        const [replies] = await connection.query(
          'SELECT id FROM chat_messages WHERE id = ? AND channel_id = ? LIMIT 1',
          [replyToMessageId, channelId]
        );
        if (!replies[0]) throw chatError('INVALID_REPLY', '被回复的消息不在当前频道');
      }

      const allMention = /(^|\s)@(所有人|全体|all)(?=\s|$|[，。！？,.!?])/iu.test(body);
      const mentionsEveryone = actor.role === 'gm' && allMention;
      const mentionedNames = [...body.matchAll(/@([\p{L}\p{N}_.-]{1,64})/gu)]
        .map(match => match[1])
        .filter(name => !/^(所有人|全体|all)$/iu.test(name));
      let mentionedUserIds = [];
      if (mentionsEveryone) {
        const [users] = channel.kind === 'direct'
          ? await connection.query(
            'SELECT user_id AS id FROM chat_channel_members WHERE channel_id = ? AND user_id <> ?',
            [channel.id, actor.id]
          )
          : await connection.query('SELECT id FROM users WHERE id <> ?', [actor.id]);
        mentionedUserIds = users.map(user => Number(user.id));
      } else if (mentionedNames.length) {
        const uniqueNames = [...new Set(mentionedNames.map(name => name.toLocaleLowerCase()))];
        const [users] = channel.kind === 'direct'
          ? await connection.query(
            `SELECT user.id
             FROM users user
             JOIN chat_channel_members member ON member.user_id = user.id AND member.channel_id = ?
             WHERE LOWER(user.username) IN (${sqlPlaceholders(uniqueNames)})`,
            [channel.id, ...uniqueNames]
          )
          : await connection.query(
            `SELECT id FROM users WHERE LOWER(username) IN (${sqlPlaceholders(uniqueNames)})`,
            uniqueNames
          );
        mentionedUserIds = users.map(user => Number(user.id));
      }

      const messageType = attachmentId ? 'image' : 'markdown';
      const [result] = await connection.query(
        `INSERT INTO chat_messages
         (client_nonce, channel_id, author_user_id, author_username, author_display_name,
          author_role, message_type, body, attachment_id, reply_to_message_id, mentions_everyone)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          clientNonce,
          channelId,
          actor.id,
          actor.username,
          actor.displayName,
          actor.role,
          messageType,
          body,
          attachmentId,
          replyToMessageId,
          mentionsEveryone ? 1 : 0
        ]
      );
      messageId = String(result.insertId);

      if (mentionedUserIds.length) {
        const values = mentionedUserIds.flatMap(userId => [messageId, userId]);
        await connection.query(
          `INSERT IGNORE INTO chat_message_mentions (message_id, mentioned_user_id)
           VALUES ${mentionedUserIds.map(() => '(?, ?)').join(',')}`,
          values
        );
      }

      await this.insertAudit(connection, 'message.sent', actor, {
        messageType,
        preview: markdownPreview(body || '[图片]', 120),
        hasAttachment: Boolean(attachmentId),
        replyToMessageId,
        mentionedUserCount: mentionedUserIds.length,
        mentionsEveryone
      }, channelId, messageId);
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      if (error?.code === 'ER_DUP_ENTRY') {
        const duplicate = await this.getMessageByNonce(actor, clientNonce);
        if (duplicate) return { message: duplicate, duplicate: true };
      }
      throw error;
    } finally {
      connection.release();
    }

    return { message: await this.getMessage(actor, messageId), duplicate: false };
  }

  async recallMessage(actor, messageId) {
    const id = asId(messageId);
    if (!id) throw chatError('INVALID_MESSAGE', '消息编号无效');
    const connection = await this.pool.getConnection();
    let channelId;
    try {
      await connection.beginTransaction();
      const [rows] = await connection.query(
        `SELECT id, channel_id AS channelId, author_user_id AS authorUserId,
                author_display_name AS authorDisplayName, is_recalled AS isRecalled,
                created_at AS createdAt
         FROM chat_messages WHERE id = ? FOR UPDATE`,
        [id]
      );
      const message = rows[0];
      if (!message) throw chatError('MESSAGE_NOT_FOUND', '消息不存在', 404);
      await this.getAccessibleChannel(actor.id, message.channelId, false, connection);
      if (message.isRecalled) throw chatError('MESSAGE_RECALLED', '这条消息已经撤回');
      const ageMs = Date.now() - new Date(message.createdAt).getTime();
      const isAuthor = Number(message.authorUserId) === Number(actor.id);
      if (actor.role !== 'gm' && (!isAuthor || ageMs > 5 * 60 * 1000)) {
        throw chatError('RECALL_FORBIDDEN', '只能在发送后五分钟内撤回自己的消息', 403);
      }
      channelId = String(message.channelId);
      await connection.query(
        `UPDATE chat_messages
         SET is_recalled = 1, recalled_by_user_id = ?, recalled_at = NOW(3)
         WHERE id = ?`,
        [actor.id, id]
      );
      await this.insertAudit(connection, 'message.recalled', actor, {
        originalAuthor: message.authorDisplayName,
        recalledByManager: actor.role === 'gm' && !isAuthor
      }, channelId, id);
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    return {
      channelId,
      message: await this.getMessage(actor, id)
    };
  }

  async toggleReaction(actor, messageId, reactionKey) {
    const id = asId(messageId);
    const key = String(reactionKey || '').trim();
    if (!id || !key || [...key].length > 32) throw chatError('INVALID_REACTION', '消息反应无效');
    const connection = await this.pool.getConnection();
    let active;
    let channelId;
    try {
      await connection.beginTransaction();
      const [messages] = await connection.query(
        'SELECT channel_id AS channelId, is_recalled AS isRecalled FROM chat_messages WHERE id = ? FOR UPDATE',
        [id]
      );
      if (!messages[0]) throw chatError('MESSAGE_NOT_FOUND', '消息不存在', 404);
      await this.getAccessibleChannel(actor.id, messages[0].channelId, false, connection);
      if (messages[0].isRecalled) throw chatError('MESSAGE_RECALLED', '不能标记已撤回消息');
      channelId = String(messages[0].channelId);
      const [existing] = await connection.query(
        'SELECT 1 FROM chat_message_reactions WHERE message_id = ? AND user_id = ? AND reaction_key = ? LIMIT 1',
        [id, actor.id, key]
      );
      if (existing[0]) {
        await connection.query(
          'DELETE FROM chat_message_reactions WHERE message_id = ? AND user_id = ? AND reaction_key = ?',
          [id, actor.id, key]
        );
        active = false;
      } else {
        if (key.startsWith('custom:')) {
          const emojiId = asId(key.slice('custom:'.length));
          const [emojis] = await connection.query(
            'SELECT id FROM chat_custom_emojis WHERE id = ? AND is_active = 1 LIMIT 1',
            [emojiId]
          );
          if (!emojis[0]) throw chatError('EMOJI_NOT_FOUND', '自定义表情不存在或已停用');
        }
        await connection.query(
          'INSERT INTO chat_message_reactions (message_id, user_id, reaction_key) VALUES (?, ?, ?)',
          [id, actor.id, key]
        );
        active = true;
      }
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    const message = await this.getMessage(actor, id);
    return { channelId, messageId: id, reactions: message.reactions, active };
  }

  async markRead(userId, channelId, messageId) {
    const channel = await this.getAccessibleChannel(userId, channelId);
    const requestedId = asId(messageId);
    const [[row]] = await this.pool.query(
      'SELECT COALESCE(MAX(id), 0) AS maxMessageId FROM chat_messages WHERE channel_id = ?',
      [channel.id]
    );
    const maxMessageId = String(row.maxMessageId || 0);
    const targetId = requestedId && BigInt(requestedId) < BigInt(maxMessageId)
      ? requestedId
      : maxMessageId;
    await this.pool.query(
      `INSERT INTO chat_channel_members
       (channel_id, user_id, last_read_message_id, joined_at, last_read_at)
       VALUES (?, ?, ?, NOW(3), NOW(3))
       ON DUPLICATE KEY UPDATE
         last_read_message_id = GREATEST(last_read_message_id, VALUES(last_read_message_id)),
         last_read_at = NOW(3)`,
      [channel.id, userId, targetId]
    );
    return {
      channelId: channel.id,
      lastReadMessageId: targetId,
      unreadTotal: await this.getUnreadTotal(userId)
    };
  }

  async searchMessages(viewer, channelId, query, limit = 30) {
    const channel = await this.getAccessibleChannel(viewer.id, channelId);
    const text = String(query || '').trim();
    if (text.length < 2) return [];
    const safeLimit = Math.min(Math.max(Number(limit) || 30, 1), 50);
    const escaped = text.replace(/[\\%_]/g, value => `\\${value}`);
    const [ids] = await this.pool.query(
      `SELECT id FROM chat_messages
       WHERE channel_id = ? AND is_recalled = 0 AND body LIKE ? ESCAPE '\\\\'
       ORDER BY id DESC LIMIT ?`,
      [channel.id, `%${escaped}%`, safeLimit]
    );
    const messages = [];
    for (const row of ids) messages.push(await this.getMessage(viewer, row.id));
    return messages;
  }

  async saveAttachment(actor, image) {
    const [result] = await this.pool.query(
      `INSERT INTO chat_attachments
       (uploader_user_id, original_name, content_type, byte_size, pixel_width,
        pixel_height, content_hash, image_blob)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        actor.id,
        String(image.originalName || 'image').slice(0, 255),
        image.contentType,
        image.buffer.length,
        image.width,
        image.height,
        image.contentHash,
        image.buffer
      ]
    );
    return {
      id: String(result.insertId),
      name: String(image.originalName || 'image').slice(0, 255),
      contentType: image.contentType,
      byteSize: image.buffer.length,
      width: image.width,
      height: image.height,
      url: `/api/chat/attachments/${result.insertId}`
    };
  }

  async getAttachment(viewer, attachmentId) {
    const id = asId(attachmentId);
    if (!id) throw chatError('INVALID_ATTACHMENT', '图片编号无效');
    const [rows] = await this.pool.query(
      `SELECT attachment.id, attachment.uploader_user_id AS uploaderUserId,
              attachment.original_name AS originalName, attachment.content_type AS contentType,
              attachment.byte_size AS byteSize, attachment.content_hash AS contentHash,
              attachment.image_blob AS imageBlob, message.channel_id AS channelId
       FROM chat_attachments attachment
       LEFT JOIN chat_messages message ON message.attachment_id = attachment.id
       WHERE attachment.id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw chatError('ATTACHMENT_NOT_FOUND', '图片不存在', 404);
    if (rows[0].channelId) {
      await this.getAccessibleChannel(viewer.id, rows[0].channelId);
    } else if (Number(rows[0].uploaderUserId) !== Number(viewer.id)) {
      throw chatError('ATTACHMENT_NOT_FOUND', '图片不存在', 404);
    }
    return rows[0];
  }

  async listEmojis(viewer, includeInactive = false) {
    const [rows] = await this.pool.query(`
      SELECT id, shortcode, content_type AS contentType, byte_size AS byteSize,
             pixel_width AS width, pixel_height AS height,
             created_by_user_id AS createdByUserId, created_by_name AS createdByName,
             is_active AS isActive, created_at AS createdAt, updated_at AS updatedAt
      FROM chat_custom_emojis
      ${includeInactive && viewer.role === 'gm' ? '' : 'WHERE is_active = 1'}
      ORDER BY is_active DESC, shortcode ASC
    `);
    return rows.map(row => ({
      id: String(row.id),
      shortcode: row.shortcode,
      contentType: row.contentType,
      byteSize: Number(row.byteSize || 0),
      width: Number(row.width || 0),
      height: Number(row.height || 0),
      createdByUserId: row.createdByUserId == null ? null : Number(row.createdByUserId),
      createdByName: row.createdByName,
      isActive: Boolean(row.isActive),
      canManage: viewer.role === 'gm' || Number(row.createdByUserId) === Number(viewer.id),
      imageUrl: `/api/chat/emojis/${row.id}/image`,
      createdAt: asIso(row.createdAt),
      updatedAt: asIso(row.updatedAt)
    }));
  }

  async createEmoji(actor, shortcodeValue, image) {
    const shortcode = normalizeShortcode(shortcodeValue);
    const connection = await this.pool.getConnection();
    let emojiId;
    try {
      await connection.beginTransaction();
      const [existingRows] = await connection.query(
        'SELECT id, created_by_user_id AS createdByUserId, is_active AS isActive FROM chat_custom_emojis WHERE shortcode = ? FOR UPDATE',
        [shortcode]
      );
      const existing = existingRows[0];
      if (existing?.isActive) throw chatError('EMOJI_EXISTS', '这个表情名称已存在');
      if (existing && actor.role !== 'gm' && Number(existing.createdByUserId) !== Number(actor.id)) {
        throw chatError('EMOJI_EXISTS', '这个表情名称已被保留');
      }
      if (existing) {
        emojiId = String(existing.id);
        await connection.query(
          `UPDATE chat_custom_emojis
           SET content_type = ?, byte_size = ?, pixel_width = ?, pixel_height = ?, image_blob = ?,
               created_by_user_id = ?, created_by_name = ?, is_active = 1, deleted_at = NULL
           WHERE id = ?`,
          [
            image.contentType,
            image.buffer.length,
            image.width,
            image.height,
            image.buffer,
            actor.id,
            actor.displayName,
            emojiId
          ]
        );
      } else {
        const [result] = await connection.query(
          `INSERT INTO chat_custom_emojis
           (shortcode, content_type, byte_size, pixel_width, pixel_height, image_blob,
            created_by_user_id, created_by_name)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            shortcode,
            image.contentType,
            image.buffer.length,
            image.width,
            image.height,
            image.buffer,
            actor.id,
            actor.displayName
          ]
        );
        emojiId = String(result.insertId);
      }
      await this.insertAudit(connection, 'emoji.created', actor, { shortcode }, null, null, emojiId);
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      if (error?.code === 'ER_DUP_ENTRY') throw chatError('EMOJI_EXISTS', '这个表情名称已存在');
      throw error;
    } finally {
      connection.release();
    }
    return (await this.listEmojis(actor, true)).find(item => item.id === emojiId);
  }

  async updateEmoji(actor, emojiId, shortcodeValue) {
    const id = asId(emojiId);
    const shortcode = normalizeShortcode(shortcodeValue);
    const [rows] = await this.pool.query(
      `SELECT id, shortcode, created_by_user_id AS createdByUserId, is_active AS isActive
       FROM chat_custom_emojis WHERE id = ? LIMIT 1`,
      [id]
    );
    const emoji = rows[0];
    if (!emoji || !emoji.isActive) throw chatError('EMOJI_NOT_FOUND', '表情不存在', 404);
    if (actor.role !== 'gm' && Number(emoji.createdByUserId) !== Number(actor.id)) {
      throw chatError('EMOJI_FORBIDDEN', '只能修改自己创建的表情', 403);
    }
    try {
      await this.pool.query('UPDATE chat_custom_emojis SET shortcode = ? WHERE id = ?', [shortcode, id]);
    } catch (error) {
      if (error?.code === 'ER_DUP_ENTRY') throw chatError('EMOJI_EXISTS', '这个表情名称已存在');
      throw error;
    }
    await this.insertAudit(this.pool, 'emoji.updated', actor, {
      before: emoji.shortcode,
      after: shortcode
    }, null, null, id);
    return (await this.listEmojis(actor, true)).find(item => item.id === id);
  }

  async deleteEmoji(actor, emojiId) {
    const id = asId(emojiId);
    const [rows] = await this.pool.query(
      `SELECT id, shortcode, created_by_user_id AS createdByUserId, is_active AS isActive
       FROM chat_custom_emojis WHERE id = ? LIMIT 1`,
      [id]
    );
    const emoji = rows[0];
    if (!emoji || !emoji.isActive) throw chatError('EMOJI_NOT_FOUND', '表情不存在', 404);
    if (actor.role !== 'gm' && Number(emoji.createdByUserId) !== Number(actor.id)) {
      throw chatError('EMOJI_FORBIDDEN', '只能删除自己创建的表情', 403);
    }
    await this.pool.query(
      'UPDATE chat_custom_emojis SET is_active = 0, deleted_at = NOW(3) WHERE id = ?',
      [id]
    );
    await this.insertAudit(this.pool, 'emoji.deleted', actor, { shortcode: emoji.shortcode }, null, null, id);
    return { id, shortcode: emoji.shortcode };
  }

  async getEmojiImage(emojiId) {
    const id = asId(emojiId);
    if (!id) throw chatError('INVALID_EMOJI', '表情编号无效');
    const [rows] = await this.pool.query(
      `SELECT id, content_type AS contentType, byte_size AS byteSize,
              image_blob AS imageBlob, updated_at AS updatedAt
       FROM chat_custom_emojis WHERE id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw chatError('EMOJI_NOT_FOUND', '表情不存在', 404);
    return rows[0];
  }

  async getMentionedUserIds(messageId) {
    const id = asId(messageId);
    if (!id) return [];
    const [rows] = await this.pool.query(
      'SELECT mentioned_user_id AS userId FROM chat_message_mentions WHERE message_id = ?',
      [id]
    );
    return rows.map(row => Number(row.userId));
  }

  async listAuditLogs(viewer, options = {}) {
    const page = Math.max(Number(options.page) || 1, 1);
    const pageSize = Math.min(Math.max(Number(options.pageSize) || 30, 10), 80);
    const action = String(options.action || '').trim();
    const query = String(options.query || '').trim();
    const where = [];
    const params = [];
    where.push(`(
      channel.id IS NULL OR channel.kind = 'public' OR EXISTS (
        SELECT 1 FROM chat_channel_members visible_member
        WHERE visible_member.channel_id = channel.id AND visible_member.user_id = ?
      )
    )`);
    params.push(viewer.id);
    if (action && /^[a-z.]+$/.test(action)) {
      where.push('log.action = ?');
      params.push(action);
    }
    if (query) {
      where.push('(log.actor_display_name LIKE ? OR log.actor_username LIKE ? OR channel.name LIKE ?)');
      const pattern = `%${query.slice(0, 80)}%`;
      params.push(pattern, pattern, pattern);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const [[countRow]] = await this.pool.query(
      `SELECT COUNT(*) AS total
       FROM chat_audit_logs log
       LEFT JOIN chat_channels channel ON channel.id = log.channel_id
       ${whereSql}`,
      params
    );
    const offset = (page - 1) * pageSize;
    const [rows] = await this.pool.query(
      `SELECT log.id, log.action, log.actor_user_id AS actorUserId,
              log.actor_username AS actorUsername, log.actor_display_name AS actorDisplayName,
              log.channel_id AS channelId, channel.name AS channelName,
              log.message_id AS messageId, log.emoji_id AS emojiId,
              log.details, log.created_at AS createdAt
       FROM chat_audit_logs log
       LEFT JOIN chat_channels channel ON channel.id = log.channel_id
       ${whereSql}
       ORDER BY log.id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );
    const total = Number(countRow.total || 0);
    return {
      items: rows.map(row => ({
        id: String(row.id),
        action: row.action,
        actorUserId: row.actorUserId == null ? null : Number(row.actorUserId),
        actorUsername: row.actorUsername,
        actorDisplayName: row.actorDisplayName,
        channelId: row.channelId == null ? null : String(row.channelId),
        channelName: row.channelName || '',
        messageId: row.messageId == null ? null : String(row.messageId),
        emojiId: row.emojiId == null ? null : String(row.emojiId),
        details: parseJson(row.details, {}),
        createdAt: asIso(row.createdAt)
      })),
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize))
    };
  }

  async insertAudit(connection, action, actor, details = {}, channelId = null, messageId = null, emojiId = null) {
    await connection.query(
      `INSERT INTO chat_audit_logs
       (action, actor_user_id, actor_username, actor_display_name, channel_id, message_id, emoji_id, details)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        action,
        actor?.id || null,
        String(actor?.username || 'system'),
        String(actor?.displayName || '机构系统'),
        asId(channelId),
        asId(messageId),
        asId(emojiId),
        JSON.stringify(details || {})
      ]
    );
  }
}

module.exports = {
  MysqlChatRepository,
  asId,
  chatError,
  normalizeShortcode
};
