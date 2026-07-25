CREATE TABLE IF NOT EXISTS tldraw_campaigns (
  id VARCHAR(128) PRIMARY KEY COMMENT '行动白板的稳定行动标识',
  active_room_id VARCHAR(191) NULL COMMENT '当前向全部用户展示的场景 ID',
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '行动白板创建时间',
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '行动白板最近更新时间'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='行动白板行动与当前场景状态';

CREATE TABLE IF NOT EXISTS tldraw_rooms (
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
  INDEX idx_tldraw_rooms_created_by_user (created_by_user_id),
  CONSTRAINT fk_tldraw_rooms_campaign FOREIGN KEY (campaign_id) REFERENCES tldraw_campaigns(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_tldraw_rooms_created_by_user FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='行动白板场景、自动快照与手动检查点';

CREATE TABLE IF NOT EXISTS tldraw_assets (
  id VARCHAR(191) PRIMARY KEY COMMENT 'tldraw 资源稳定 ID',
  content_type VARCHAR(191) NOT NULL COMMENT '资源 MIME 类型',
  byte_size BIGINT UNSIGNED NOT NULL COMMENT '资源字节长度',
  asset_blob LONGBLOB NOT NULL COMMENT '白板图片、视频或底图二进制内容',
  created_by VARCHAR(128) NOT NULL COMMENT '上传者显示名快照',
  created_by_user_id INT NULL COMMENT '上传者 AgencyOS 用户 ID',
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '资源上传时间',
  INDEX idx_tldraw_assets_created_by_user (created_by_user_id),
  CONSTRAINT fk_tldraw_assets_created_by_user FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='行动白板上传资源二进制存储';

CREATE TABLE IF NOT EXISTS tldraw_catalog_items (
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
  INDEX idx_tldraw_catalog_created_by_user (created_by_user_id),
  CONSTRAINT fk_tldraw_catalog_campaign FOREIGN KEY (campaign_id) REFERENCES tldraw_campaigns(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_tldraw_catalog_asset FOREIGN KEY (asset_id) REFERENCES tldraw_assets(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_tldraw_catalog_created_by_user FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='行动白板机构工具库自定义素材目录';
