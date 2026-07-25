import { randomUUID } from 'node:crypto'
import type { RoomSnapshot } from '@tldraw/sync-core'
import type { Pool, ResultSetHeader, RowDataPacket } from 'mysql2/promise'
import type { AgencyCatalogAsset, RoomDeleteResult, RoomSummary } from '../shared/types.js'
import type { BoardRepository, NewCatalogAsset, StoredAsset } from './repository.js'

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS tldraw_campaigns (
    id VARCHAR(128) PRIMARY KEY COMMENT '行动白板的稳定行动标识',
    active_room_id VARCHAR(191) NULL COMMENT '当前向全部用户展示的场景 ID',
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '行动白板创建时间',
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '行动白板最近更新时间'
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='行动白板行动与当前场景状态'`,
  `CREATE TABLE IF NOT EXISTS tldraw_rooms (
    id VARCHAR(191) PRIMARY KEY COMMENT '白板场景稳定 ID',
    campaign_id VARCHAR(128) NOT NULL COMMENT '所属行动白板 ID',
    name VARCHAR(120) NOT NULL COMMENT '场景显示名称',
    snapshot_json LONGTEXT NULL COMMENT 'tldraw 最新自动保存快照 JSON',
    snapshot_version BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '自动保存快照递增版本号',
    checkpoint_json LONGTEXT NULL COMMENT '总经理手动存档快照 JSON',
    checkpoint_updated_at TIMESTAMP(3) NULL COMMENT '总经理手动存档时间',
    created_by VARCHAR(128) NOT NULL COMMENT '创建者显示名快照',
    created_by_user_id INT NULL COMMENT '创建者 AgencyOS 用户 ID',
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '场景创建时间',
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '场景最近保存时间',
    INDEX idx_tldraw_rooms_campaign (campaign_id, created_at),
    INDEX idx_tldraw_rooms_updated (updated_at),
    INDEX idx_tldraw_rooms_created_by_user (created_by_user_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='行动白板场景、自动快照与手动检查点'`,
  `CREATE TABLE IF NOT EXISTS tldraw_assets (
    id VARCHAR(191) PRIMARY KEY COMMENT 'tldraw 资源稳定 ID',
    content_type VARCHAR(191) NOT NULL COMMENT '资源 MIME 类型',
    byte_size BIGINT UNSIGNED NOT NULL COMMENT '资源字节长度',
    asset_blob LONGBLOB NOT NULL COMMENT '白板图片、视频或底图二进制内容',
    created_by VARCHAR(128) NOT NULL COMMENT '上传者显示名快照',
    created_by_user_id INT NULL COMMENT '上传者 AgencyOS 用户 ID',
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '资源上传时间',
    INDEX idx_tldraw_assets_created_by_user (created_by_user_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='行动白板上传资源二进制存储'`,
  `CREATE TABLE IF NOT EXISTS tldraw_catalog_items (
    id VARCHAR(191) PRIMARY KEY COMMENT '素材目录项稳定 ID',
    campaign_id VARCHAR(128) NOT NULL COMMENT '素材所属行动白板 ID',
    asset_id VARCHAR(191) NOT NULL COMMENT '关联的 tldraw_assets 二进制资源 ID',
    category VARCHAR(32) NOT NULL COMMENT '机构工具库分类：tokens/indoor/outdoor/equipment/anomaly',
    label VARCHAR(80) NOT NULL COMMENT '素材显示名称',
    description VARCHAR(240) NOT NULL DEFAULT '' COMMENT '素材用途说明',
    content_type VARCHAR(191) NOT NULL COMMENT '图片 MIME 类型快照',
    source_width SMALLINT UNSIGNED NOT NULL COMMENT '原始图片像素宽度',
    source_height SMALLINT UNSIGNED NOT NULL COMMENT '原始图片像素高度',
    default_width SMALLINT UNSIGNED NOT NULL COMMENT '放入白板时的默认画布宽度',
    default_height SMALLINT UNSIGNED NOT NULL COMMENT '放入白板时的默认画布高度',
    created_by VARCHAR(128) NOT NULL COMMENT '上传者显示名快照',
    created_by_user_id INT NULL COMMENT '上传者 AgencyOS 用户 ID',
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '素材加入工具库时间',
    INDEX idx_tldraw_catalog_campaign_category (campaign_id, category, created_at),
    INDEX idx_tldraw_catalog_asset (asset_id),
    INDEX idx_tldraw_catalog_created_by_user (created_by_user_id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='行动白板机构工具库自定义素材目录'`,
]

const COMMENT_STATEMENTS = [
  `ALTER TABLE tldraw_campaigns COMMENT='行动白板行动与当前场景状态'`,
  `ALTER TABLE tldraw_campaigns MODIFY id VARCHAR(128) NOT NULL COMMENT '行动白板的稳定行动标识'`,
  `ALTER TABLE tldraw_campaigns MODIFY active_room_id VARCHAR(191) NULL COMMENT '当前向全部用户展示的场景 ID'`,
  `ALTER TABLE tldraw_campaigns MODIFY created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '行动白板创建时间'`,
  `ALTER TABLE tldraw_campaigns MODIFY updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '行动白板最近更新时间'`,
  `ALTER TABLE tldraw_rooms COMMENT='行动白板场景、自动快照与手动检查点'`,
  `ALTER TABLE tldraw_rooms MODIFY id VARCHAR(191) NOT NULL COMMENT '白板场景稳定 ID'`,
  `ALTER TABLE tldraw_rooms MODIFY campaign_id VARCHAR(128) NOT NULL COMMENT '所属行动白板 ID'`,
  `ALTER TABLE tldraw_rooms MODIFY name VARCHAR(120) NOT NULL COMMENT '场景显示名称'`,
  `ALTER TABLE tldraw_rooms MODIFY snapshot_json LONGTEXT NULL COMMENT 'tldraw 最新自动保存快照 JSON'`,
  `ALTER TABLE tldraw_rooms MODIFY snapshot_version BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '自动保存快照递增版本号'`,
  `ALTER TABLE tldraw_rooms MODIFY checkpoint_json LONGTEXT NULL COMMENT '总经理手动存档快照 JSON'`,
  `ALTER TABLE tldraw_rooms MODIFY checkpoint_updated_at TIMESTAMP(3) NULL COMMENT '总经理手动存档时间'`,
  `ALTER TABLE tldraw_rooms MODIFY created_by VARCHAR(128) NOT NULL COMMENT '创建者显示名快照'`,
  `ALTER TABLE tldraw_rooms MODIFY created_by_user_id INT NULL COMMENT '创建者 AgencyOS 用户 ID'`,
  `ALTER TABLE tldraw_rooms MODIFY created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '场景创建时间'`,
  `ALTER TABLE tldraw_rooms MODIFY updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '场景最近保存时间'`,
  `ALTER TABLE tldraw_assets COMMENT='行动白板上传资源二进制存储'`,
  `ALTER TABLE tldraw_assets MODIFY id VARCHAR(191) NOT NULL COMMENT 'tldraw 资源稳定 ID'`,
  `ALTER TABLE tldraw_assets MODIFY content_type VARCHAR(191) NOT NULL COMMENT '资源 MIME 类型'`,
  `ALTER TABLE tldraw_assets MODIFY byte_size BIGINT UNSIGNED NOT NULL COMMENT '资源字节长度'`,
  `ALTER TABLE tldraw_assets MODIFY asset_blob LONGBLOB NOT NULL COMMENT '白板图片、视频或底图二进制内容'`,
  `ALTER TABLE tldraw_assets MODIFY created_by VARCHAR(128) NOT NULL COMMENT '上传者显示名快照'`,
  `ALTER TABLE tldraw_assets MODIFY created_by_user_id INT NULL COMMENT '上传者 AgencyOS 用户 ID'`,
  `ALTER TABLE tldraw_assets MODIFY created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '资源上传时间'`,
  `ALTER TABLE tldraw_catalog_items COMMENT='行动白板机构工具库自定义素材目录'`,
  `ALTER TABLE tldraw_catalog_items MODIFY id VARCHAR(191) NOT NULL COMMENT '素材目录项稳定 ID'`,
  `ALTER TABLE tldraw_catalog_items MODIFY campaign_id VARCHAR(128) NOT NULL COMMENT '素材所属行动白板 ID'`,
  `ALTER TABLE tldraw_catalog_items MODIFY asset_id VARCHAR(191) NOT NULL COMMENT '关联的 tldraw_assets 二进制资源 ID'`,
  `ALTER TABLE tldraw_catalog_items MODIFY category VARCHAR(32) NOT NULL COMMENT '机构工具库分类：tokens/indoor/outdoor/equipment/anomaly'`,
  `ALTER TABLE tldraw_catalog_items MODIFY label VARCHAR(80) NOT NULL COMMENT '素材显示名称'`,
  `ALTER TABLE tldraw_catalog_items MODIFY description VARCHAR(240) NOT NULL DEFAULT '' COMMENT '素材用途说明'`,
  `ALTER TABLE tldraw_catalog_items MODIFY content_type VARCHAR(191) NOT NULL COMMENT '图片 MIME 类型快照'`,
  `ALTER TABLE tldraw_catalog_items MODIFY source_width SMALLINT UNSIGNED NOT NULL COMMENT '原始图片像素宽度'`,
  `ALTER TABLE tldraw_catalog_items MODIFY source_height SMALLINT UNSIGNED NOT NULL COMMENT '原始图片像素高度'`,
  `ALTER TABLE tldraw_catalog_items MODIFY default_width SMALLINT UNSIGNED NOT NULL COMMENT '放入白板时的默认画布宽度'`,
  `ALTER TABLE tldraw_catalog_items MODIFY default_height SMALLINT UNSIGNED NOT NULL COMMENT '放入白板时的默认画布高度'`,
  `ALTER TABLE tldraw_catalog_items MODIFY created_by VARCHAR(128) NOT NULL COMMENT '上传者显示名快照'`,
  `ALTER TABLE tldraw_catalog_items MODIFY created_by_user_id INT NULL COMMENT '上传者 AgencyOS 用户 ID'`,
  `ALTER TABLE tldraw_catalog_items MODIFY created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '素材加入工具库时间'`,
]

const COMMENTED_TABLES = [
  'tldraw_campaigns',
  'tldraw_rooms',
  'tldraw_assets',
  'tldraw_catalog_items',
] as const

const RETRYABLE_LOCK_ERRORS = new Set(['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT'])

async function withLockRetry<T>(operation: () => Promise<T>, label: string): Promise<T> {
  const maxAttempts = 5
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await operation()
    } catch (error) {
      const code = (error as { code?: string }).code
      if (!code || !RETRYABLE_LOCK_ERRORS.has(code) || attempt >= maxAttempts) throw error
      const delayMs = 40 * 2 ** (attempt - 1) + Math.floor(Math.random() * 30)
      console.warn(`[mysql] ${label} 遇到 ${code}，${delayMs}ms 后重试 (${attempt}/${maxAttempts})`)
      await new Promise((resolve) => setTimeout(resolve, delayMs))
    }
  }
}

interface RoomRow extends RowDataPacket {
  id: string
  campaign_id: string
  name: string
  created_at: Date
  updated_at: Date
  active_room_id: string | null
}

interface CatalogAssetRow extends RowDataPacket {
  id: string
  campaign_id: string
  asset_id: string
  category: AgencyCatalogAsset['category']
  label: string
  description: string
  content_type: string
  source_width: number
  source_height: number
  default_width: number
  default_height: number
  created_by: string
  created_at: Date
}

export class MysqlRepository implements BoardRepository {
  private pool: Pool

  constructor(pool: Pool) {
    this.pool = pool
  }

  async init(): Promise<void> {
    for (const sql of SCHEMA_STATEMENTS) await this.pool.execute(sql)
    const [databaseRows] = await this.pool.execute<RowDataPacket[]>('SELECT DATABASE() AS database_name')
    const databaseName = String(databaseRows[0]?.database_name ?? '')
    if (!databaseName) throw new Error('行动白板无法确定当前 MySQL 数据库')
    const [columns] = await this.pool.execute<RowDataPacket[]>(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'tldraw_rooms'
         AND COLUMN_NAME IN ('checkpoint_json', 'checkpoint_updated_at', 'created_by_user_id')`,
      [databaseName]
    )
    const existing = new Set(columns.map((row) => String(row.COLUMN_NAME)))
    const additions = [
      ['checkpoint_json', 'ALTER TABLE tldraw_rooms ADD COLUMN checkpoint_json LONGTEXT NULL AFTER snapshot_version'],
      ['checkpoint_updated_at', 'ALTER TABLE tldraw_rooms ADD COLUMN checkpoint_updated_at TIMESTAMP(3) NULL AFTER checkpoint_json'],
      ['created_by_user_id', 'ALTER TABLE tldraw_rooms ADD COLUMN created_by_user_id INT NULL AFTER created_by'],
    ] as const
    for (const [name, sql] of additions) {
      if (existing.has(name)) continue
      try { await this.pool.execute(sql) } catch (error) {
        if ((error as { code?: string }).code !== 'ER_DUP_FIELDNAME') throw error
      }
    }
    const [assetColumns] = await this.pool.execute<RowDataPacket[]>(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'tldraw_assets' AND COLUMN_NAME = 'created_by_user_id'`,
      [databaseName]
    )
    if (assetColumns.length === 0) {
      try { await this.pool.execute('ALTER TABLE tldraw_assets ADD COLUMN created_by_user_id INT NULL AFTER created_by') } catch (error) {
        if ((error as { code?: string }).code !== 'ER_DUP_FIELDNAME') throw error
      }
    }

    await this.ensureIndex(databaseName, 'tldraw_rooms', 'idx_tldraw_rooms_created_by_user', 'created_by_user_id')
    await this.ensureIndex(databaseName, 'tldraw_assets', 'idx_tldraw_assets_created_by_user', 'created_by_user_id')
    await this.ensureIndex(databaseName, 'tldraw_catalog_items', 'idx_tldraw_catalog_asset', 'asset_id')
    await this.ensureIndex(databaseName, 'tldraw_catalog_items', 'idx_tldraw_catalog_created_by_user', 'created_by_user_id')
    await this.ensureForeignKey(databaseName, 'tldraw_rooms', 'fk_tldraw_rooms_campaign',
      'ALTER TABLE tldraw_rooms ADD CONSTRAINT fk_tldraw_rooms_campaign FOREIGN KEY (campaign_id) REFERENCES tldraw_campaigns(id) ON DELETE CASCADE ON UPDATE CASCADE')
    await this.ensureForeignKey(databaseName, 'tldraw_rooms', 'fk_tldraw_rooms_created_by_user',
      'ALTER TABLE tldraw_rooms ADD CONSTRAINT fk_tldraw_rooms_created_by_user FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE')
    await this.ensureForeignKey(databaseName, 'tldraw_assets', 'fk_tldraw_assets_created_by_user',
      'ALTER TABLE tldraw_assets ADD CONSTRAINT fk_tldraw_assets_created_by_user FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE')
    await this.ensureForeignKey(databaseName, 'tldraw_catalog_items', 'fk_tldraw_catalog_campaign',
      'ALTER TABLE tldraw_catalog_items ADD CONSTRAINT fk_tldraw_catalog_campaign FOREIGN KEY (campaign_id) REFERENCES tldraw_campaigns(id) ON DELETE CASCADE ON UPDATE CASCADE')
    await this.ensureForeignKey(databaseName, 'tldraw_catalog_items', 'fk_tldraw_catalog_asset',
      'ALTER TABLE tldraw_catalog_items ADD CONSTRAINT fk_tldraw_catalog_asset FOREIGN KEY (asset_id) REFERENCES tldraw_assets(id) ON DELETE CASCADE ON UPDATE CASCADE')
    await this.ensureForeignKey(databaseName, 'tldraw_catalog_items', 'fk_tldraw_catalog_created_by_user',
      'ALTER TABLE tldraw_catalog_items ADD CONSTRAINT fk_tldraw_catalog_created_by_user FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE')
    await this.applyCommentsWhenMissing(databaseName)
  }

  private async applyCommentsWhenMissing(databaseName: string): Promise<void> {
    const placeholders = COMMENTED_TABLES.map(() => '?').join(', ')
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      `SELECT t.TABLE_NAME AS table_name,
              t.TABLE_COMMENT AS table_comment,
              SUM(CASE WHEN COALESCE(c.COLUMN_COMMENT, '') = '' THEN 1 ELSE 0 END) AS uncommented_columns
       FROM information_schema.TABLES t
       LEFT JOIN information_schema.COLUMNS c
         ON c.TABLE_SCHEMA = t.TABLE_SCHEMA AND c.TABLE_NAME = t.TABLE_NAME
       WHERE t.TABLE_SCHEMA = ? AND t.TABLE_NAME IN (${placeholders})
       GROUP BY t.TABLE_NAME, t.TABLE_COMMENT`,
      [databaseName, ...COMMENTED_TABLES]
    )
    const commentsAreComplete = rows.length === COMMENTED_TABLES.length && rows.every((row) => (
      String(row.table_comment || '').trim().length > 0
      && Number(row.uncommented_columns || 0) === 0
    ))
    if (commentsAreComplete) return
    for (const sql of COMMENT_STATEMENTS) await this.pool.execute(sql)
  }

  private async ensureIndex(databaseName: string, table: string, index: string, column: string): Promise<void> {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      `SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND INDEX_NAME = ? LIMIT 1`,
      [databaseName, table, index]
    )
    if (rows.length === 0) await this.pool.execute(`CREATE INDEX ${index} ON ${table} (${column})`)
  }

  private async ensureForeignKey(databaseName: string, table: string, name: string, sql: string): Promise<void> {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      `SELECT 1 FROM information_schema.TABLE_CONSTRAINTS
       WHERE CONSTRAINT_SCHEMA = ? AND TABLE_NAME = ? AND CONSTRAINT_NAME = ? AND CONSTRAINT_TYPE = 'FOREIGN KEY' LIMIT 1`,
      [databaseName, table, name]
    )
    if (rows.length === 0) await this.pool.execute(sql)
  }

  async close(): Promise<void> {
    // The root AgencyOS service owns the shared MySQL pool.
  }

  async ensureCampaign(campaignId: string): Promise<void> {
    const roomId = `${campaignId}-main`
    await withLockRetry(async () => {
      // Keep these as short autocommit statements in a consistent order. The
      // REST and WebSocket handshakes may initialize the same campaign at once;
      // a surrounding transaction would make their gap locks deadlock.
      await this.pool.execute('INSERT IGNORE INTO tldraw_campaigns (id) VALUES (?)', [campaignId])
      await this.pool.execute(
        `INSERT IGNORE INTO tldraw_rooms (id, campaign_id, name, created_by)
         VALUES (?, ?, '行动现场', 'system')`,
        [roomId, campaignId]
      )
      await this.pool.execute(
        'UPDATE tldraw_campaigns SET active_room_id = COALESCE(active_room_id, ?) WHERE id = ?',
        [roomId, campaignId]
      )
    }, `初始化行动 ${campaignId}`)
  }

  async listRooms(campaignId: string): Promise<RoomSummary[]> {
    await this.ensureCampaign(campaignId)
    const [rows] = await this.pool.execute<RoomRow[]>(
      `SELECT r.id, r.campaign_id, r.name, r.created_at, r.updated_at, c.active_room_id
       FROM tldraw_rooms r JOIN tldraw_campaigns c ON c.id = r.campaign_id
       WHERE r.campaign_id = ? ORDER BY r.created_at`,
      [campaignId]
    )
    return rows.map((row) => ({
      id: row.id,
      campaignId: row.campaign_id,
      name: row.name,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
      isActive: row.active_room_id === row.id,
    }))
  }

  async createRoom(campaignId: string, name: string, createdBy: string, createdByUserId: number | null = null): Promise<RoomSummary> {
    await this.ensureCampaign(campaignId)
    const id = `${campaignId}-${randomUUID().slice(0, 8)}`
    await this.pool.execute(
      'INSERT INTO tldraw_rooms (id, campaign_id, name, created_by, created_by_user_id) VALUES (?, ?, ?, ?, ?)',
      [id, campaignId, name, createdBy, createdByUserId]
    )
    const rooms = await this.listRooms(campaignId)
    return rooms.find((room) => room.id === id)!
  }

  async deleteRoom(campaignId: string, roomId: string): Promise<RoomDeleteResult> {
    await this.ensureCampaign(campaignId)
    return withLockRetry(async () => {
      const connection = await this.pool.getConnection()
      try {
        await connection.beginTransaction()
        const [campaignRows] = await connection.execute<RowDataPacket[]>(
          'SELECT active_room_id FROM tldraw_campaigns WHERE id = ? FOR UPDATE',
          [campaignId]
        )
        const [roomRows] = await connection.execute<RowDataPacket[]>(
          'SELECT id, name FROM tldraw_rooms WHERE campaign_id = ? ORDER BY created_at, id FOR UPDATE',
          [campaignId]
        )
        const target = roomRows.find((row) => String(row.id) === roomId)
        if (!target) throw Object.assign(new Error('场景不存在'), { statusCode: 404 })
        if (roomRows.length <= 1) throw Object.assign(new Error('行动必须至少保留一个场景'), { statusCode: 409 })

        const currentActiveId = String(campaignRows[0]?.active_room_id ?? '')
        const activeChanged = currentActiveId === roomId
        const nextActive = activeChanged
          ? roomRows.find((row) => String(row.id) !== roomId)!
          : roomRows.find((row) => String(row.id) === currentActiveId) ?? roomRows.find((row) => String(row.id) !== roomId)!
        const activeRoomId = String(nextActive.id)
        const activeRoomName = String(nextActive.name)

        await connection.execute('UPDATE tldraw_campaigns SET active_room_id = ? WHERE id = ?', [activeRoomId, campaignId])
        await connection.execute('DELETE FROM tldraw_rooms WHERE campaign_id = ? AND id = ?', [campaignId, roomId])
        await connection.commit()
        return { deletedRoomId: roomId, activeRoomId, activeRoomName, activeChanged }
      } catch (error) {
        await connection.rollback()
        throw error
      } finally {
        connection.release()
      }
    }, `删除行动场景 ${roomId}`)
  }

  async getActiveRoomId(campaignId: string): Promise<string> {
    await this.ensureCampaign(campaignId)
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      'SELECT active_room_id FROM tldraw_campaigns WHERE id = ?',
      [campaignId]
    )
    return String(rows[0].active_room_id)
  }

  async setActiveRoom(campaignId: string, roomId: string): Promise<void> {
    if (!(await this.roomBelongsToCampaign(campaignId, roomId))) throw new Error('场景不存在')
    await this.pool.execute('UPDATE tldraw_campaigns SET active_room_id = ? WHERE id = ?', [roomId, campaignId])
  }

  async roomBelongsToCampaign(campaignId: string, roomId: string): Promise<boolean> {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      'SELECT 1 FROM tldraw_rooms WHERE campaign_id = ? AND id = ? LIMIT 1',
      [campaignId, roomId]
    )
    return rows.length > 0
  }

  async roomExists(roomId: string): Promise<boolean> {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      'SELECT 1 FROM tldraw_rooms WHERE id = ? LIMIT 1',
      [roomId]
    )
    return rows.length > 0
  }

  async loadSnapshot(roomId: string): Promise<RoomSnapshot | null> {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      'SELECT snapshot_json FROM tldraw_rooms WHERE id = ? LIMIT 1',
      [roomId]
    )
    const json = rows[0]?.snapshot_json as string | null | undefined
    return json ? (JSON.parse(json) as RoomSnapshot) : null
  }

  async saveSnapshot(roomId: string, snapshot: RoomSnapshot): Promise<string> {
    const [result] = await this.pool.execute<ResultSetHeader>(
      `UPDATE tldraw_rooms
       SET snapshot_json = ?, snapshot_version = snapshot_version + 1, updated_at = CURRENT_TIMESTAMP(3)
       WHERE id = ?`,
      [JSON.stringify(snapshot), roomId]
    )
    if (result.affectedRows !== 1) throw new Error(`场景 ${roomId} 不存在`)
    const [rows] = await this.pool.execute<RowDataPacket[]>('SELECT updated_at FROM tldraw_rooms WHERE id = ?', [roomId])
    return (rows[0].updated_at as Date).toISOString()
  }

  async loadCheckpoint(roomId: string): Promise<RoomSnapshot | null> {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      'SELECT checkpoint_json FROM tldraw_rooms WHERE id = ? LIMIT 1',
      [roomId]
    )
    const json = rows[0]?.checkpoint_json as string | null | undefined
    return json ? (JSON.parse(json) as RoomSnapshot) : null
  }

  async saveCheckpoint(roomId: string, snapshot: RoomSnapshot): Promise<string> {
    const [result] = await this.pool.execute<ResultSetHeader>(
      `UPDATE tldraw_rooms SET checkpoint_json = ?, checkpoint_updated_at = CURRENT_TIMESTAMP(3),
       updated_at = CURRENT_TIMESTAMP(3) WHERE id = ?`,
      [JSON.stringify(snapshot), roomId]
    )
    if (result.affectedRows !== 1) throw new Error(`场景 ${roomId} 不存在`)
    const [rows] = await this.pool.execute<RowDataPacket[]>('SELECT checkpoint_updated_at FROM tldraw_rooms WHERE id = ?', [roomId])
    return (rows[0].checkpoint_updated_at as Date).toISOString()
  }

  async saveAsset(asset: StoredAsset & { createdBy: string; createdByUserId?: number | null }): Promise<void> {
    await this.pool.execute(
      `INSERT INTO tldraw_assets (id, content_type, byte_size, asset_blob, created_by, created_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE content_type = VALUES(content_type), byte_size = VALUES(byte_size),
         asset_blob = VALUES(asset_blob), created_by = VALUES(created_by), created_by_user_id = VALUES(created_by_user_id)`,
      [asset.id, asset.contentType, asset.data.byteLength, asset.data, asset.createdBy, asset.createdByUserId ?? null]
    )
  }

  async getAsset(id: string): Promise<StoredAsset | null> {
    const [rows] = await this.pool.execute<RowDataPacket[]>(
      'SELECT id, content_type, asset_blob FROM tldraw_assets WHERE id = ? LIMIT 1',
      [id]
    )
    const row = rows[0]
    if (!row) return null
    return { id: String(row.id), contentType: String(row.content_type), data: row.asset_blob as Buffer }
  }

  private mapCatalogAsset(row: CatalogAssetRow): AgencyCatalogAsset {
    return {
      id: row.id,
      campaignId: row.campaign_id,
      category: row.category,
      label: row.label,
      description: row.description,
      assetId: row.asset_id,
      assetUrl: `/api/action-board/assets/${encodeURIComponent(row.asset_id)}`,
      contentType: row.content_type,
      sourceWidth: Number(row.source_width),
      sourceHeight: Number(row.source_height),
      defaultWidth: Number(row.default_width),
      defaultHeight: Number(row.default_height),
      createdBy: row.created_by,
      createdAt: row.created_at.toISOString(),
    }
  }

  async listCatalogAssets(campaignId: string): Promise<AgencyCatalogAsset[]> {
    await this.ensureCampaign(campaignId)
    const [rows] = await this.pool.execute<CatalogAssetRow[]>(
      `SELECT id, campaign_id, asset_id, category, label, description, content_type,
        source_width, source_height, default_width, default_height, created_by, created_at
       FROM tldraw_catalog_items WHERE campaign_id = ? ORDER BY created_at DESC, id`,
      [campaignId]
    )
    return rows.map((row) => this.mapCatalogAsset(row))
  }

  async createCatalogAsset(input: NewCatalogAsset): Promise<AgencyCatalogAsset> {
    await this.ensureCampaign(input.campaignId)
    const id = `catalog-${randomUUID()}`
    await this.pool.execute(
      `INSERT INTO tldraw_catalog_items
       (id, campaign_id, asset_id, category, label, description, content_type, source_width,
        source_height, default_width, default_height, created_by, created_by_user_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, input.campaignId, input.assetId, input.category, input.label, input.description,
        input.contentType, input.sourceWidth, input.sourceHeight, input.defaultWidth,
        input.defaultHeight, input.createdBy, input.createdByUserId ?? null]
    )
    const [rows] = await this.pool.execute<CatalogAssetRow[]>(
      `SELECT id, campaign_id, asset_id, category, label, description, content_type,
        source_width, source_height, default_width, default_height, created_by, created_at
       FROM tldraw_catalog_items WHERE id = ? LIMIT 1`,
      [id]
    )
    return this.mapCatalogAsset(rows[0])
  }

  async deleteCatalogAsset(campaignId: string, id: string): Promise<boolean> {
    const [result] = await this.pool.execute<ResultSetHeader>(
      'DELETE FROM tldraw_catalog_items WHERE campaign_id = ? AND id = ?',
      [campaignId, id]
    )
    return result.affectedRows === 1
  }
}
