const crypto = require('crypto');
const fs = require('fs').promises;
const path = require('path');

const {
  applyTableAndColumnComments,
  ensureColumn
} = require('../mysql-schema-utils');
const {
  AGENCY_RANKS,
  CLAIM_CONDITION_TYPES,
  DEFAULT_SOURCE_ATTRIBUTION,
  RULEBOOK_IMAGE_GROUPS,
  formatClaimCondition,
  inferCatalogDefaults,
  normalizeConditionType,
  normalizeRequiredRank,
  rankMeetsRequirement
} = require('./requisition-model');

const ITEM_SELECT = `
  id,
  name,
  price,
  description,
  category,
  source_attribution AS sourceAttribution,
  claim_condition_type AS claimConditionType,
  required_rank AS requiredRank,
  claim_conditions AS claimConditions,
  notes,
  is_available AS isAvailable,
  sort_order AS sortOrder,
  image_alt AS imageAlt,
  image_data IS NOT NULL AS hasImage,
  image_width AS imageWidth,
  image_height AS imageHeight,
  image_byte_size AS imageByteSize,
  image_sha256 AS imageSha256,
  UNIX_TIMESTAMP(image_updated_at) * 1000 AS imageVersion,
  created_at AS createdAt,
  updated_at AS updatedAt`;

const LIFECYCLE_STATUSES = new Set(['active', 'resting', 'retired', 'dead', 'pending', 'contained']);

function requisitionError(code, message, statusCode = 400) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

function parseJson(value, fallback) {
  if (value == null) return fallback;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch (_error) {
    return fallback;
  }
}

function clampInteger(value, min, max, fallback = min) {
  const number = Number.parseInt(value, 10);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

function normalizeText(value, maxLength = 65535) {
  return String(value ?? '').trim().slice(0, maxLength);
}

function normalizeBoolean(value, fallback = true) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'string') return !['0', 'false', 'off', 'no'].includes(value.toLowerCase());
  return Boolean(value);
}

function normalizeItemInput(input = {}, existing = {}) {
  const merged = { ...existing, ...(input && typeof input === 'object' ? input : {}) };
  const inferred = inferCatalogDefaults(merged.name, merged);
  const sourceAttribution = normalizeText(inferred.sourceAttribution, 160);
  const claimConditionType = normalizeConditionType(inferred.claimConditionType);
  const requiredRank = claimConditionType === CLAIM_CONDITION_TYPES.RANK
    ? normalizeRequiredRank(inferred.requiredRank)
    : null;
  return {
    name: normalizeText(merged.name, 255),
    price: clampInteger(merged.price, 0, 999999, 0),
    description: normalizeText(merged.description),
    category: normalizeText(merged.category || '常规装备', 80) || '常规装备',
    sourceAttribution,
    claimConditionType,
    requiredRank,
    claimConditions: formatClaimCondition(claimConditionType, requiredRank),
    notes: normalizeText(merged.notes),
    isAvailable: normalizeBoolean(merged.isAvailable ?? merged.is_available, true),
    sortOrder: clampInteger(merged.sortOrder ?? merged.sort_order, 0, 2147483647, 0),
    imageAlt: normalizeText(merged.imageAlt ?? merged.image_alt, 255)
  };
}

function itemPayload(row) {
  if (!row) return null;
  const hasImage = Boolean(row.hasImage);
  const imageVersion = row.imageVersion ? String(Math.trunc(Number(row.imageVersion))) : '';
  return {
    id: String(row.id),
    name: String(row.name || ''),
    price: Math.max(0, Number(row.price) || 0),
    description: String(row.description || ''),
    category: String(row.category || '常规装备'),
    sourceAttribution: String(row.sourceAttribution || DEFAULT_SOURCE_ATTRIBUTION),
    claimConditionType: normalizeConditionType(row.claimConditionType),
    requiredRank: normalizeRequiredRank(row.requiredRank),
    claimConditions: String(row.claimConditions || formatClaimCondition(row.claimConditionType, row.requiredRank)),
    notes: String(row.notes || ''),
    isAvailable: Boolean(row.isAvailable),
    isDownlisted: !Boolean(row.isAvailable),
    sortOrder: Number(row.sortOrder) || 0,
    imageAlt: String(row.imageAlt || ''),
    hasImage,
    imageWidth: Number(row.imageWidth) || null,
    imageHeight: Number(row.imageHeight) || null,
    imageByteSize: Number(row.imageByteSize) || null,
    imageUrl: hasImage
      ? `/api/requisitions/items/${encodeURIComponent(row.id)}/image${imageVersion ? `?v=${imageVersion}` : ''}`
      : null,
    createdAt: row.createdAt || null,
    updatedAt: row.updatedAt || null
  };
}

function purchasePayload(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    itemId: row.itemId ? String(row.itemId) : null,
    itemName: String(row.itemName || ''),
    cost: Math.max(0, Number(row.cost) || 0),
    balanceBefore: Math.max(0, Number(row.balanceBefore) || 0),
    balanceAfter: Math.max(0, Number(row.balanceAfter) || 0),
    agentId: row.agentId ? String(row.agentId) : null,
    agentName: String(row.agentName || ''),
    userId: row.userId == null ? null : Number(row.userId),
    username: String(row.username || ''),
    displayName: String(row.displayName || ''),
    itemSnapshot: parseJson(row.itemSnapshot, {}),
    purchasedAt: row.purchasedAt || null
  };
}

function makeItemId(name) {
  const slug = String(name || '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
  const entropy = crypto.randomBytes(4).toString('hex');
  return `item-${slug || 'catalog'}-${entropy}`;
}

async function indexExists(pool, tableName, indexName) {
  const [[database]] = await pool.query('SELECT DATABASE() AS name');
  const [rows] = await pool.query(
    `SELECT 1 FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1`,
    [database.name, tableName, indexName]
  );
  return rows.length > 0;
}

async function migrationExists(pool, version) {
  const [rows] = await pool.query('SELECT 1 FROM schema_migrations WHERE version = ? LIMIT 1', [version]);
  return rows.length > 0;
}

class MysqlRequisitionRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async init() {
    await ensureColumn(this.pool, 'agency_items', 'category', "VARCHAR(80) NOT NULL DEFAULT '常规装备' AFTER description");
    await ensureColumn(this.pool, 'agency_items', 'source_attribution', "VARCHAR(160) NOT NULL DEFAULT '机构目录' AFTER category");
    await ensureColumn(this.pool, 'agency_items', 'claim_condition_type', "ENUM('unrestricted','rank','controlled') NOT NULL DEFAULT 'unrestricted' AFTER source_attribution");
    await ensureColumn(this.pool, 'agency_items', 'required_rank', 'VARCHAR(32) NULL AFTER claim_condition_type');
    await ensureColumn(this.pool, 'agency_items', 'claim_conditions', 'TEXT NULL AFTER required_rank');
    await ensureColumn(this.pool, 'agency_items', 'notes', 'TEXT NULL AFTER claim_conditions');
    await ensureColumn(this.pool, 'agency_items', 'is_available', 'TINYINT(1) NOT NULL DEFAULT 1 AFTER notes');
    await ensureColumn(this.pool, 'agency_items', 'image_alt', 'VARCHAR(255) NULL AFTER is_available');
    await ensureColumn(this.pool, 'agency_items', 'image_mime_type', 'VARCHAR(80) NULL AFTER image_alt');
    await ensureColumn(this.pool, 'agency_items', 'image_data', 'MEDIUMBLOB NULL AFTER image_mime_type');
    await ensureColumn(this.pool, 'agency_items', 'image_width', 'INT UNSIGNED NULL AFTER image_data');
    await ensureColumn(this.pool, 'agency_items', 'image_height', 'INT UNSIGNED NULL AFTER image_width');
    await ensureColumn(this.pool, 'agency_items', 'image_byte_size', 'INT UNSIGNED NULL AFTER image_height');
    await ensureColumn(this.pool, 'agency_items', 'image_sha256', 'CHAR(64) NULL AFTER image_byte_size');
    await ensureColumn(this.pool, 'agency_items', 'image_updated_at', 'DATETIME(3) NULL AFTER image_sha256');

    if (!(await indexExists(this.pool, 'agency_items', 'idx_agency_items_catalog'))) {
      await this.pool.query('CREATE INDEX idx_agency_items_catalog ON agency_items (is_available, category, sort_order, name)');
    }
    if (!(await indexExists(this.pool, 'agency_items', 'idx_agency_items_source'))) {
      await this.pool.query('CREATE INDEX idx_agency_items_source ON agency_items (source_attribution, is_available, sort_order)');
    }

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS agency_item_purchases (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        request_token VARCHAR(80) NOT NULL,
        item_id VARCHAR(128) NULL,
        user_id INT NULL,
        agent_id VARCHAR(128) NULL,
        username_snapshot VARCHAR(255) NOT NULL,
        display_name_snapshot VARCHAR(255) NOT NULL,
        agent_name_snapshot VARCHAR(255) NOT NULL,
        item_name_snapshot VARCHAR(255) NOT NULL,
        cost_snapshot INT UNSIGNED NOT NULL DEFAULT 0,
        balance_before INT UNSIGNED NOT NULL DEFAULT 0,
        balance_after INT UNSIGNED NOT NULL DEFAULT 0,
        item_snapshot JSON NOT NULL,
        purchased_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        UNIQUE KEY uq_agency_item_purchases_request (request_token),
        INDEX idx_agency_item_purchases_user (user_id, purchased_at),
        INDEX idx_agency_item_purchases_agent (agent_id, purchased_at),
        INDEX idx_agency_item_purchases_item (item_id, purchased_at),
        INDEX idx_agency_item_purchases_time (purchased_at),
        CONSTRAINT fk_agency_item_purchases_item FOREIGN KEY (item_id) REFERENCES agency_items(id) ON DELETE SET NULL,
        CONSTRAINT fk_agency_item_purchases_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
        CONSTRAINT fk_agency_item_purchases_agent FOREIGN KEY (agent_id) REFERENCES agency_agents(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
    `);

    await this.migrateStructuredCatalogFields();
    await this.seedRulebookImages();
    await this.applyComments();
    await this.pool.query(
      `INSERT IGNORE INTO schema_migrations (version) VALUES ('agencyos-requisitions-v1')`
    );
  }

  async migrateStructuredCatalogFields() {
    const version = 'agencyos-requisitions-v2-structured-conditions';
    if (await migrationExists(this.pool, version)) return;

    const [rows] = await this.pool.query(
      `SELECT id, name, source_attribution AS sourceAttribution,
              claim_condition_type AS claimConditionType, required_rank AS requiredRank,
              claim_conditions AS claimConditions
       FROM agency_items`
    );
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      for (const row of rows) {
        const existingType = String(row.claimConditionType || '').trim();
        const legacyConditions = String(row.claimConditions || '').trim();
        const defaults = inferCatalogDefaults(row.name, {
          sourceAttribution:
            row.sourceAttribution && row.sourceAttribution !== DEFAULT_SOURCE_ATTRIBUTION
              ? row.sourceAttribution
              : '',
          claimConditionType: existingType === CLAIM_CONDITION_TYPES.UNRESTRICTED ? '' : existingType,
          requiredRank: row.requiredRank
        });

        if (legacyConditions && defaults.claimConditionType === CLAIM_CONDITION_TYPES.UNRESTRICTED) {
          const mentionedRank = [...AGENCY_RANKS].reverse().find(rank => legacyConditions.includes(rank));
          if (mentionedRank) {
            defaults.claimConditionType = CLAIM_CONDITION_TYPES.RANK;
            defaults.requiredRank = mentionedRank;
          } else if (/管控|不可(?:申领|购买)/.test(legacyConditions)) {
            defaults.claimConditionType = CLAIM_CONDITION_TYPES.CONTROLLED;
            defaults.requiredRank = null;
          }
        }

        await connection.query(
          `UPDATE agency_items
           SET source_attribution = ?, claim_condition_type = ?, required_rank = ?, claim_conditions = ?
           WHERE id = ?`,
          [
            defaults.sourceAttribution,
            defaults.claimConditionType,
            defaults.requiredRank,
            formatClaimCondition(defaults.claimConditionType, defaults.requiredRank),
            row.id
          ]
        );
      }
      await connection.query('INSERT IGNORE INTO schema_migrations (version) VALUES (?)', [version]);
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  async seedRulebookImages() {
    const version = 'agencyos-requisitions-rulebook-images-v2';
    if (await migrationExists(this.pool, version)) return;

    const imageDirectory = path.resolve(__dirname, '../../data/requisition-images');
    try {
      await Promise.all(
        RULEBOOK_IMAGE_GROUPS.map(group => fs.access(path.join(imageDirectory, group.file)))
      );
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      console.warn(
        '[requisitions] Licensed seed images are not provisioned; '
        + 'skipping the optional first-run image migration.'
      );
      return;
    }

    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      for (const group of RULEBOOK_IMAGE_GROUPS) {
        const data = await fs.readFile(path.join(imageDirectory, group.file));
        const sha256 = crypto.createHash('sha256').update(data).digest('hex');
        for (const name of group.names) {
          await connection.query(
            `UPDATE agency_items
             SET image_mime_type = 'image/png', image_data = ?, image_width = 512, image_height = 512,
                 image_byte_size = ?, image_sha256 = ?, image_updated_at = CURRENT_TIMESTAMP(3),
                 image_alt = COALESCE(NULLIF(image_alt, ''), CONCAT(name, ' 的规则书插图'))
              WHERE name = ?
                AND (image_data IS NULL OR image_alt = CONCAT(name, ' 的规则书插图'))`,
            [data, data.length, sha256, name]
          );
        }
      }
      await connection.query('INSERT IGNORE INTO schema_migrations (version) VALUES (?)', [version]);
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  async applyComments() {
    await applyTableAndColumnComments(this.pool, 'agency_items', '机构申领物权威目录，供独立申领物库浏览、编辑与购买', [
      { name: 'id', definition: 'VARCHAR(128) NOT NULL', comment: '稳定 ASCII 申领物主键，使用 item- 前缀' },
      { name: 'name', definition: 'VARCHAR(255) NOT NULL', comment: '申领物公开名称' },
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
      { name: 'image_sha256', definition: 'CHAR(64) NULL', comment: '图片内容 SHA-256，用作缓存校验标识' },
      { name: 'image_updated_at', definition: 'DATETIME(3) NULL', comment: '图片最近更新时间' },
      { name: 'sort_order', definition: 'INT NOT NULL DEFAULT 0', comment: '目录排序序号' },
      { name: 'created_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)', comment: '目录项创建时间' },
      { name: 'updated_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)', comment: '目录项最近更新时间' }
    ]);

    await applyTableAndColumnComments(this.pool, 'agency_item_purchases', '特工使用嘉奖购买申领物的不可变审计流水', [
      { name: 'id', definition: 'BIGINT UNSIGNED NOT NULL AUTO_INCREMENT', comment: '购买流水自增主键' },
      { name: 'request_token', definition: 'VARCHAR(80) NOT NULL', comment: '客户端幂等请求标识，防止重复扣除嘉奖' },
      { name: 'item_id', definition: 'VARCHAR(128) NULL', comment: '目录项外键；目录删除后置空但保留流水' },
      { name: 'user_id', definition: 'INT NULL', comment: '发起购买的用户外键；用户删除后置空' },
      { name: 'agent_id', definition: 'VARCHAR(128) NULL', comment: '获得物品的特工外键；特工删除后置空' },
      { name: 'username_snapshot', definition: 'VARCHAR(255) NOT NULL', comment: '购买时登录用户名快照' },
      { name: 'display_name_snapshot', definition: 'VARCHAR(255) NOT NULL', comment: '购买时用户显示名快照' },
      { name: 'agent_name_snapshot', definition: 'VARCHAR(255) NOT NULL', comment: '购买时特工姓名快照' },
      { name: 'item_name_snapshot', definition: 'VARCHAR(255) NOT NULL', comment: '购买时申领物名称快照' },
      { name: 'cost_snapshot', definition: 'INT UNSIGNED NOT NULL DEFAULT 0', comment: '购买时实际扣除嘉奖点数' },
      { name: 'balance_before', definition: 'INT UNSIGNED NOT NULL DEFAULT 0', comment: '扣除前嘉奖余额' },
      { name: 'balance_after', definition: 'INT UNSIGNED NOT NULL DEFAULT 0', comment: '扣除后嘉奖余额' },
      { name: 'item_snapshot', definition: 'JSON NOT NULL', comment: '购买时目录名称、说明、条件、备注和图片状态快照' },
      { name: 'purchased_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)', comment: '服务端确认购买时间' }
    ]);
  }

  async listCatalog(options = {}, user = null) {
    const page = clampInteger(options.page, 1, 100000, 1);
    const pageSize = clampInteger(options.pageSize, 1, 48, 12);
    const query = normalizeText(options.query, 120);
    const category = normalizeText(options.category, 80);
    const sourceAttribution = normalizeText(options.sourceAttribution, 160);
    const availability = ['available', 'unavailable'].includes(options.availability) ? options.availability : 'all';
    const where = [];
    const params = [];

    if (query) {
      where.push('(name LIKE ? OR description LIKE ? OR source_attribution LIKE ? OR claim_conditions LIKE ? OR notes LIKE ?)');
      const like = `%${query}%`;
      params.push(like, like, like, like, like);
    }
    if (category) {
      where.push('category = ?');
      params.push(category);
    }
    if (sourceAttribution) {
      where.push('source_attribution = ?');
      params.push(sourceAttribution);
    }
    if (user?.role !== 'gm') {
      where.push('is_available = 1');
    } else {
      if (availability === 'available') where.push('is_available = 1');
      if (availability === 'unavailable') where.push('is_available = 0');
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const [[countRow]] = await this.pool.query(`SELECT COUNT(*) AS total FROM agency_items ${whereSql}`, params);
    const total = Number(countRow.total) || 0;
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, pages);
    const offset = (safePage - 1) * pageSize;
    const [rows] = await this.pool.query(
      `SELECT ${ITEM_SELECT} FROM agency_items ${whereSql}
       ORDER BY is_available DESC, sort_order ASC, name ASC LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );
    const [categoryRows] = await this.pool.query(
      `SELECT DISTINCT category FROM agency_items
       WHERE category IS NOT NULL AND category <> '' ${user?.role === 'gm' ? '' : 'AND is_available = 1'}
       ORDER BY category ASC`
    );
    const [sourceRows] = await this.pool.query(
      `SELECT DISTINCT source_attribution AS sourceAttribution FROM agency_items
       WHERE source_attribution IS NOT NULL AND source_attribution <> '' ${user?.role === 'gm' ? '' : 'AND is_available = 1'}
       ORDER BY source_attribution ASC`
    );
    return {
      items: rows.map(itemPayload),
      categories: categoryRows.map(row => String(row.category)),
      sources: sourceRows.map(row => String(row.sourceAttribution)),
      agencyRanks: AGENCY_RANKS,
      pagination: { page: safePage, pageSize, total, pages }
    };
  }

  async getItem(id, connection = this.pool) {
    const [rows] = await connection.query(
      `SELECT ${ITEM_SELECT} FROM agency_items WHERE id = ? LIMIT 1`,
      [String(id || '')]
    );
    return itemPayload(rows[0]);
  }

  async getVisibleItem(id, user) {
    const item = await this.getItem(id);
    if (item && user?.role !== 'gm' && item.isDownlisted) return null;
    return item;
  }

  async createItem(input) {
    if (!normalizeText(input?.sourceAttribution ?? input?.source_attribution, 160)) {
      throw requisitionError('ITEM_SOURCE_REQUIRED', '来源归属不能为空');
    }
    const normalized = normalizeItemInput(input);
    if (!normalized.name) throw requisitionError('ITEM_NAME_REQUIRED', '申领物名称不能为空');
    const [[orderRow]] = await this.pool.query('SELECT COALESCE(MAX(sort_order), -1) + 1 AS nextOrder FROM agency_items');
    const id = makeItemId(normalized.name);
    await this.pool.query(
      `INSERT INTO agency_items
       (id, name, price, description, category, source_attribution, claim_condition_type, required_rank,
        claim_conditions, notes, is_available, image_alt, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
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
        input?.sortOrder == null ? Number(orderRow.nextOrder || 0) : normalized.sortOrder
      ]
    );
    return this.getItem(id);
  }

  async updateItem(id, input) {
    const existing = await this.getItem(id);
    if (!existing) throw requisitionError('ITEM_NOT_FOUND', '申领物不存在', 404);
    const normalized = normalizeItemInput(input, existing);
    if (!normalized.name) throw requisitionError('ITEM_NAME_REQUIRED', '申领物名称不能为空');
    if (!normalized.sourceAttribution) throw requisitionError('ITEM_SOURCE_REQUIRED', '来源归属不能为空');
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

  async deleteItem(id) {
    const existing = await this.getItem(id);
    if (!existing) throw requisitionError('ITEM_NOT_FOUND', '申领物不存在', 404);
    await this.pool.query('DELETE FROM agency_items WHERE id = ?', [existing.id]);
    return existing;
  }

  async saveItemImage(id, image) {
    const existing = await this.getItem(id);
    if (!existing) throw requisitionError('ITEM_NOT_FOUND', '申领物不存在', 404);
    await this.pool.query(
      `UPDATE agency_items
       SET image_mime_type = ?, image_data = ?, image_width = ?, image_height = ?,
           image_byte_size = ?, image_sha256 = ?, image_updated_at = CURRENT_TIMESTAMP(3)
       WHERE id = ?`,
      [image.mimeType, image.data, image.width, image.height, image.data.length, image.sha256, existing.id]
    );
    return this.getItem(existing.id);
  }

  async deleteItemImage(id) {
    const existing = await this.getItem(id);
    if (!existing) throw requisitionError('ITEM_NOT_FOUND', '申领物不存在', 404);
    await this.pool.query(
      `UPDATE agency_items
       SET image_mime_type = NULL, image_data = NULL, image_width = NULL, image_height = NULL,
           image_byte_size = NULL, image_sha256 = NULL, image_updated_at = NULL
       WHERE id = ?`,
      [existing.id]
    );
    return this.getItem(existing.id);
  }

  async getItemImage(id) {
    const [rows] = await this.pool.query(
      `SELECT image_mime_type AS mimeType, image_data AS data, image_sha256 AS sha256,
              image_byte_size AS byteSize, image_updated_at AS updatedAt
       FROM agency_items WHERE id = ? LIMIT 1`,
      [String(id || '')]
    );
    if (!rows[0]) throw requisitionError('ITEM_NOT_FOUND', '申领物不存在', 404);
    if (!rows[0].data) throw requisitionError('ITEM_IMAGE_NOT_FOUND', '此申领物尚未设置图片', 404);
    return rows[0];
  }

  async hydrateInventory(inventory) {
    const entries = Array.isArray(inventory) ? inventory : [];
    if (!entries.length) return [];
    const [rows] = await this.pool.query(`SELECT ${ITEM_SELECT} FROM agency_items`);
    const catalog = rows.map(itemPayload);
    const byId = new Map(catalog.map(item => [item.id, item]));
    const byName = new Map(catalog.map(item => [item.name, item]));

    return entries.map(entry => {
      const snapshot = typeof entry === 'string' ? { name: entry } : { ...(entry || {}) };
      const name = String(snapshot.name || snapshot.名称 || '').trim();
      const catalogId = String(snapshot.catalogItemId || snapshot.itemId || '').trim();
      const item = (catalogId && byId.get(catalogId)) || (name && byName.get(name)) || null;
      if (!item) return snapshot;
      return {
        ...item,
        ...snapshot,
        catalogItemId: item.id,
        name: name || item.name,
        imageUrl: item.imageUrl,
        imageAlt: snapshot.imageAlt || item.imageAlt,
        sourceAttribution: snapshot.sourceAttribution || item.sourceAttribution,
        notes: snapshot.notes || item.notes
      };
    });
  }

  async getBootstrap(user) {
    let agent = null;
    if (user?.role === 'player' && user.agentId) {
      const [rows] = await this.pool.query(
        `SELECT id, name, payload FROM agency_agents WHERE id = ? LIMIT 1`,
        [user.agentId]
      );
      if (rows[0]) {
        const payload = parseJson(rows[0].payload, {});
        agent = {
          id: String(rows[0].id),
          name: String(payload.name || rows[0].name || ''),
          aka: String(payload.aka || ''),
          agencyTitle: String(payload['机构头衔'] || ''),
          commendations: Math.max(0, Number(payload['嘉奖']) || 0),
          inventory: await this.hydrateInventory(payload['申领物'])
        };
      }
    }
    return {
      user: {
        id: Number(user?.id),
        username: String(user?.username || ''),
        displayName: String(user?.displayName || user?.username || ''),
        role: user?.role === 'gm' ? 'gm' : 'player',
        agentId: user?.agentId || null
      },
      agent,
      permissions: {
        manageCatalog: user?.role === 'gm',
        purchase: user?.role === 'player' && Boolean(agent)
      },
      limits: {
        maxImageBytes: 8 * 1024 * 1024,
        maxImageDimension: 1600
      },
      agencyRanks: AGENCY_RANKS
    };
  }

  async listPurchases(user, options = {}) {
    const page = clampInteger(options.page, 1, 100000, 1);
    const pageSize = clampInteger(options.pageSize, 1, 50, 8);
    const where = user?.role === 'gm' ? '' : 'WHERE p.user_id = ?';
    const params = user?.role === 'gm' ? [] : [Number(user?.id)];
    const [[countRow]] = await this.pool.query(
      `SELECT COUNT(*) AS total FROM agency_item_purchases p ${where}`,
      params
    );
    const total = Number(countRow.total) || 0;
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, pages);
    const [rows] = await this.pool.query(
      `SELECT p.id, p.item_id AS itemId, p.item_name_snapshot AS itemName,
              p.cost_snapshot AS cost, p.balance_before AS balanceBefore, p.balance_after AS balanceAfter,
              p.agent_id AS agentId, p.agent_name_snapshot AS agentName,
              p.user_id AS userId, p.username_snapshot AS username,
              p.display_name_snapshot AS displayName, p.item_snapshot AS itemSnapshot,
              p.purchased_at AS purchasedAt
       FROM agency_item_purchases p ${where}
       ORDER BY p.purchased_at DESC, p.id DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, (safePage - 1) * pageSize]
    );
    return {
      purchases: rows.map(purchasePayload),
      pagination: { page: safePage, pageSize, total, pages }
    };
  }

  async purchaseItem(user, itemId, requestToken) {
    const token = normalizeText(requestToken, 80);
    if (!/^[a-zA-Z0-9:_-]{12,80}$/.test(token)) {
      throw requisitionError('INVALID_REQUEST_TOKEN', '购买请求标识无效');
    }

    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      const [userRows] = await connection.query(
        `SELECT id, username, display_name AS displayName, role, agent_id AS agentId
         FROM users WHERE id = ? LIMIT 1 FOR UPDATE`,
        [Number(user?.id)]
      );
      const account = userRows[0];
      if (!account) throw requisitionError('ACCOUNT_NOT_FOUND', '登录账号不存在', 401);
      if (account.role !== 'player') throw requisitionError('PLAYER_ONLY', '仅特工可以购买申领物', 403);
      if (!account.agentId) throw requisitionError('AGENT_BINDING_REQUIRED', '请先绑定可用特工', 409);

      const [duplicateRows] = await connection.query(
        `SELECT id, item_id AS itemId, item_name_snapshot AS itemName,
                cost_snapshot AS cost, balance_before AS balanceBefore, balance_after AS balanceAfter,
                agent_id AS agentId, agent_name_snapshot AS agentName, user_id AS userId,
                username_snapshot AS username, display_name_snapshot AS displayName,
                item_snapshot AS itemSnapshot, purchased_at AS purchasedAt
         FROM agency_item_purchases WHERE request_token = ? LIMIT 1`,
        [token]
      );
      if (duplicateRows[0]) {
        if (Number(duplicateRows[0].userId) !== Number(account.id)) {
          throw requisitionError('REQUEST_TOKEN_CONFLICT', '购买请求标识冲突', 409);
        }
        await connection.commit();
        return { purchase: purchasePayload(duplicateRows[0]), duplicate: true, agent: null };
      }

      const [mirrorRows] = await connection.query(
        `SELECT id, name, lifecycle_status AS lifecycleStatus, disabled, payload
         FROM agency_agents WHERE id = ? LIMIT 1 FOR UPDATE`,
        [account.agentId]
      );
      if (!mirrorRows[0]) throw requisitionError('AGENT_NOT_FOUND', '绑定特工不存在', 409);
      const mirrorPayload = parseJson(mirrorRows[0].payload, {});
      const lifecycleStatus = String(mirrorPayload.lifecycleStatus || mirrorRows[0].lifecycleStatus || 'active');
      if (mirrorPayload.disabled || mirrorRows[0].disabled || lifecycleStatus === 'contained') {
        throw requisitionError('AGENT_UNAVAILABLE', '绑定特工当前不可执行申领', 409);
      }

      const [itemRows] = await connection.query(
        `SELECT ${ITEM_SELECT} FROM agency_items WHERE id = ? LIMIT 1 FOR UPDATE`,
        [String(itemId || '')]
      );
      const item = itemPayload(itemRows[0]);
      if (!item) throw requisitionError('ITEM_NOT_FOUND', '申领物不存在', 404);
      if (!item.isAvailable) throw requisitionError('ITEM_UNAVAILABLE', '此申领物已经下架', 409);
      if (item.claimConditionType === CLAIM_CONDITION_TYPES.CONTROLLED) {
        throw requisitionError('ITEM_CONTROLLED', '此申领物属于管控物资，不能自行购买', 403);
      }

      const [documentRows] = await connection.query(
        `SELECT payload FROM app_documents WHERE document_key = 'statuses' LIMIT 1 FOR UPDATE`
      );
      if (!documentRows[0]) throw requisitionError('STATUSES_NOT_FOUND', '特工数据文档不存在', 500);
      const statuses = parseJson(documentRows[0].payload, { agency: {}, gm: {}, agents: [] });
      const agents = Array.isArray(statuses.agents) ? statuses.agents : [];
      const agentIndex = agents.findIndex(agent => String(agent?.id || '') === String(account.agentId));
      if (agentIndex < 0) throw requisitionError('AGENT_DATA_MISMATCH', '绑定特工数据未同步', 409);

      const agent = { ...agents[agentIndex] };
      if (
        item.claimConditionType === CLAIM_CONDITION_TYPES.RANK &&
        !rankMeetsRequirement(agent['机构头衔'], item.requiredRank)
      ) {
        throw requisitionError(
          'AGENCY_RANK_REQUIRED',
          `此申领物要求职位序列达到${item.requiredRank}及以上`,
          403
        );
      }
      const balanceBefore = Math.max(0, Number.parseInt(agent['嘉奖'], 10) || 0);
      if (balanceBefore < item.price) {
        throw requisitionError('INSUFFICIENT_COMMENDATIONS', `嘉奖不足：需要 ${item.price}，当前 ${balanceBefore}`, 409);
      }
      const balanceAfter = balanceBefore - item.price;
      const purchasedAt = new Date().toISOString();
      const itemSnapshot = {
        catalogItemId: item.id,
        name: item.name,
        price: item.price,
        description: item.description,
        category: item.category,
        sourceAttribution: item.sourceAttribution,
        claimConditionType: item.claimConditionType,
        requiredRank: item.requiredRank,
        claimConditions: item.claimConditions,
        notes: item.notes,
        imageAlt: item.imageAlt,
        hadImage: item.hasImage,
        imageUrl: item.imageUrl
      };
      const [insertResult] = await connection.query(
        `INSERT INTO agency_item_purchases
         (request_token, item_id, user_id, agent_id, username_snapshot, display_name_snapshot,
          agent_name_snapshot, item_name_snapshot, cost_snapshot, balance_before, balance_after, item_snapshot)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          token,
          item.id,
          account.id,
          account.agentId,
          account.username,
          account.displayName || account.username,
          String(agent.name || mirrorRows[0].name || ''),
          item.name,
          item.price,
          balanceBefore,
          balanceAfter,
          JSON.stringify(itemSnapshot)
        ]
      );
      const purchaseId = String(insertResult.insertId);
      const inventoryEntry = {
        catalogItemId: item.id,
        purchaseId,
        name: item.name,
        price: item.price,
        description: item.description,
        category: item.category,
        sourceAttribution: item.sourceAttribution,
        claimConditionType: item.claimConditionType,
        requiredRank: item.requiredRank,
        claimConditions: item.claimConditions,
        notes: item.notes,
        imageAlt: item.imageAlt,
        imageUrl: item.imageUrl,
        acquiredAt: purchasedAt
      };
      const inventory = Array.isArray(agent['申领物']) ? [...agent['申领物']] : [];
      inventory.push(inventoryEntry);
      agent['嘉奖'] = balanceAfter;
      agent['申领物'] = inventory;
      agents[agentIndex] = agent;
      statuses.agents = agents;

      await connection.query(
        `UPDATE app_documents SET payload = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE document_key = 'statuses'`,
        [JSON.stringify(statuses)]
      );
      const normalizedLifecycle = LIFECYCLE_STATUSES.has(String(agent.lifecycleStatus))
        ? String(agent.lifecycleStatus)
        : 'active';
      const disabled = normalizedLifecycle === 'contained';
      const unlockTags = Array.isArray(agent.manualUnlockTags)
        ? agent.manualUnlockTags
        : [];
      await connection.query(
        `UPDATE agency_agents
         SET name = ?, aka = ?, disabled = ?, lifecycle_status = ?, manual_unlock_tags = ?,
             payload = ?, updated_at = CURRENT_TIMESTAMP(3)
         WHERE id = ?`,
        [
          String(agent.name || mirrorRows[0].name || ''),
          String(agent.aka || ''),
          disabled ? 1 : 0,
          normalizedLifecycle,
          JSON.stringify(unlockTags),
          JSON.stringify(agent),
          account.agentId
        ]
      );

      const [draftRows] = await connection.query(
        `SELECT id, payload FROM agent_change_requests WHERE agent_id = ? LIMIT 1 FOR UPDATE`,
        [account.agentId]
      );
      if (draftRows[0]) {
        const draft = parseJson(draftRows[0].payload, {});
        const draftInventory = Array.isArray(draft['申领物']) ? [...draft['申领物']] : [];
        if (!draftInventory.some(entry => String(entry?.purchaseId || '') === purchaseId)) {
          draftInventory.push(inventoryEntry);
        }
        draft['嘉奖'] = balanceAfter;
        draft['申领物'] = draftInventory;
        await connection.query(
          `UPDATE agent_change_requests SET payload = ?, updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?`,
          [JSON.stringify(draft), draftRows[0].id]
        );
      }

      const [purchaseRows] = await connection.query(
        `SELECT id, item_id AS itemId, item_name_snapshot AS itemName,
                cost_snapshot AS cost, balance_before AS balanceBefore, balance_after AS balanceAfter,
                agent_id AS agentId, agent_name_snapshot AS agentName, user_id AS userId,
                username_snapshot AS username, display_name_snapshot AS displayName,
                item_snapshot AS itemSnapshot, purchased_at AS purchasedAt
         FROM agency_item_purchases WHERE id = ? LIMIT 1`,
        [insertResult.insertId]
      );
      await connection.commit();
      return {
        purchase: purchasePayload(purchaseRows[0]),
        duplicate: false,
        agent: {
          id: String(account.agentId),
          name: String(agent.name || ''),
          aka: String(agent.aka || ''),
          commendations: balanceAfter,
          inventory
        }
      };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }
}

module.exports = {
  MysqlRequisitionRepository,
  itemPayload,
  normalizeItemInput,
  purchasePayload,
  requisitionError
};
