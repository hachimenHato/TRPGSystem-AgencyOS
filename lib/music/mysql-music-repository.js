const crypto = require('crypto');

const { ensureColumn } = require('../mysql-schema-utils');

function musicError(code, message, statusCode = 400) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

function asTrackId(value) {
  const text = String(value ?? '').trim();
  return /^\d+$/.test(text) && BigInt(text) > 0n ? text : null;
}

function clamp(value, min, max) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, number)) : min;
}

function sourceHash(type, value) {
  return crypto.createHash('sha256').update(`${type}:${String(value)}`).digest('hex');
}

function normalizeTitle(value, fallback = '未命名音轨') {
  return String(value || fallback).trim().slice(0, 255) || fallback;
}

function normalizeUrl(value) {
  let parsed;
  try {
    parsed = new URL(String(value || '').trim());
  } catch (_error) {
    throw musicError('INVALID_MUSIC_URL', '请输入有效的 HTTP 或 HTTPS 音乐地址');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw musicError('INVALID_MUSIC_URL', '音乐地址仅支持 HTTP 或 HTTPS 协议');
  }
  if (parsed.username || parsed.password) {
    throw musicError('INVALID_MUSIC_URL', '音乐地址不能包含用户名或密码');
  }
  return parsed.href.slice(0, 2000);
}

function formatFromTrack(row) {
  const source = String(row.storageKey || row.sourceUrl || row.originalName || '').split(/[?#]/)[0];
  const extension = source.includes('.') ? source.split('.').pop().toLowerCase() : '';
  const aliases = { mpeg: 'mp3', oga: 'ogg', wave: 'wav', xwav: 'wav' };
  if (extension) return aliases[extension] || extension;
  const mime = String(row.mimeType || '').toLowerCase();
  if (mime.includes('mpeg')) return 'mp3';
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('wav')) return 'wav';
  if (mime.includes('flac')) return 'flac';
  if (mime.includes('mp4') || mime.includes('m4a')) return 'm4a';
  if (mime.includes('webm')) return 'webm';
  return 'mp3';
}

class MysqlMusicRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async init() {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS music_tracks (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '音乐曲目自增 ID',
        source_type ENUM('file', 'url') NOT NULL COMMENT '曲目来源：服务器文件或远程 URL',
        title VARCHAR(255) NOT NULL COMMENT '播放器中显示的曲目名称',
        source_url VARCHAR(2000) NULL COMMENT '远程 URL 来源地址；本地文件为空',
        storage_key VARCHAR(512) NULL COMMENT '音乐目录内的相对文件路径；URL 曲目为空',
        original_name VARCHAR(255) NULL COMMENT '上传或扫描时记录的原始文件名',
        mime_type VARCHAR(120) NOT NULL DEFAULT 'audio/mpeg' COMMENT '音频响应 MIME 类型',
        byte_size BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '本地音频文件字节数；URL 曲目为零',
        duration_seconds DECIMAL(12,3) NULL COMMENT '浏览器读取并回报的音轨总时长（秒）',
        sort_order INT NOT NULL DEFAULT 0 COMMENT '总经理配置的播放列表排序值',
        is_active TINYINT(1) NOT NULL DEFAULT 1 COMMENT '曲目当前是否可用于播放',
        discovered_automatically TINYINT(1) NOT NULL DEFAULT 0 COMMENT '是否由服务器音乐目录自动发现',
        source_hash CHAR(64) NOT NULL COMMENT '来源类型和地址生成的幂等摘要',
        created_by_user_id INT NULL COMMENT '上传或新增 URL 的用户 ID；自动扫描时为空',
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '曲目首次入库时间',
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '曲目最后更新时间',
        PRIMARY KEY (id),
        UNIQUE KEY uq_music_tracks_source_hash (source_hash),
        KEY idx_music_tracks_active_sort (is_active, sort_order, id),
        KEY idx_music_tracks_creator (created_by_user_id),
        CONSTRAINT fk_music_tracks_creator FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='AgencyOS 同步音乐播放器曲目库';
    `);

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS music_playback_state (
        id TINYINT UNSIGNED NOT NULL COMMENT '单例播放状态固定 ID，恒为 1',
        track_id BIGINT UNSIGNED NULL COMMENT '当前选中的音乐曲目 ID',
        playback_status ENUM('stopped', 'playing', 'paused') NOT NULL DEFAULT 'stopped' COMMENT '当前播放状态',
        position_seconds DECIMAL(12,3) NOT NULL DEFAULT 0 COMMENT '开始播放或暂停时的基准秒数',
        started_at DATETIME(3) NULL COMMENT '播放状态开始计时的服务器时间',
        volume DECIMAL(4,3) NOT NULL DEFAULT 0.700 COMMENT '总经理发布的全局音量，范围 0 至 1',
        is_muted TINYINT(1) NOT NULL DEFAULT 0 COMMENT '总经理发布的全局静音状态',
        revision BIGINT UNSIGNED NOT NULL DEFAULT 0 COMMENT '播放状态单调递增同步版本',
        updated_by_user_id INT NULL COMMENT '最近执行全局控制的总经理用户 ID',
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '播放状态最后更新时间',
        PRIMARY KEY (id),
        KEY idx_music_playback_track (track_id),
        CONSTRAINT fk_music_playback_track FOREIGN KEY (track_id) REFERENCES music_tracks(id) ON DELETE SET NULL,
        CONSTRAINT fk_music_playback_updater FOREIGN KEY (updated_by_user_id) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='AgencyOS 全员权威音乐播放状态';
    `);

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS music_audit_logs (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '音乐控制审计日志自增 ID',
        action VARCHAR(64) NOT NULL COMMENT '音乐库或播放控制动作类型',
        actor_user_id INT NULL COMMENT '执行动作的用户 ID',
        actor_username VARCHAR(64) NOT NULL COMMENT '执行者用户名快照',
        actor_display_name VARCHAR(120) NOT NULL COMMENT '执行者显示名快照',
        track_id BIGINT UNSIGNED NULL COMMENT '动作涉及的曲目 ID',
        details JSON NOT NULL COMMENT '不含二进制内容的结构化动作详情',
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '动作发生时间',
        PRIMARY KEY (id),
        KEY idx_music_audit_created (created_at, id),
        KEY idx_music_audit_action_created (action, created_at),
        KEY idx_music_audit_track (track_id),
        CONSTRAINT fk_music_audit_actor FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE SET NULL,
        CONSTRAINT fk_music_audit_track FOREIGN KEY (track_id) REFERENCES music_tracks(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='AgencyOS 音乐库与同步控制审计记录';
    `);

    await ensureColumn(
      this.pool,
      'music_tracks',
      'duration_seconds',
      "DECIMAL(12,3) NULL COMMENT '浏览器读取并回报的音轨总时长（秒）' AFTER byte_size"
    );

    await this.pool.query(`
      INSERT IGNORE INTO music_playback_state
        (id, playback_status, position_seconds, volume, is_muted, revision)
      VALUES (1, 'stopped', 0, 0.700, 0, 0)
    `);
  }

  serializeTrack(row) {
    if (!row) return null;
    return {
      id: String(row.id),
      sourceType: row.sourceType,
      title: row.title,
      sourceUrl: row.sourceType === 'url' ? row.sourceUrl : '',
      originalName: row.originalName || '',
      mimeType: row.mimeType || 'audio/mpeg',
      byteSize: Number(row.byteSize || 0),
      durationSeconds: Number(row.durationSeconds || 0),
      sortOrder: Number(row.sortOrder || 0),
      isActive: Boolean(row.isActive),
      discoveredAutomatically: Boolean(row.discoveredAutomatically),
      format: formatFromTrack(row),
      streamUrl: `/api/music/tracks/${row.id}/stream`,
      createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt,
      updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : row.updatedAt
    };
  }

  async listTracks(options = {}, connection = this.pool) {
    const includeInactive = Boolean(options.includeInactive);
    const [rows] = await connection.query(`
      SELECT id, source_type AS sourceType, title, source_url AS sourceUrl,
             storage_key AS storageKey, original_name AS originalName, mime_type AS mimeType,
             byte_size AS byteSize, duration_seconds AS durationSeconds,
             sort_order AS sortOrder, is_active AS isActive,
             discovered_automatically AS discoveredAutomatically, created_at AS createdAt,
             updated_at AS updatedAt
      FROM music_tracks
      ${includeInactive ? '' : 'WHERE is_active = 1'}
      ORDER BY sort_order ASC, title ASC, id ASC
    `);
    return rows.map(row => this.serializeTrack(row));
  }

  async getTrack(trackId, options = {}, connection = this.pool) {
    const id = asTrackId(trackId);
    if (!id) throw musicError('INVALID_TRACK', '音乐曲目编号无效');
    const [rows] = await connection.query(`
      SELECT id, source_type AS sourceType, title, source_url AS sourceUrl,
             storage_key AS storageKey, original_name AS originalName, mime_type AS mimeType,
             byte_size AS byteSize, duration_seconds AS durationSeconds,
             sort_order AS sortOrder, is_active AS isActive,
             discovered_automatically AS discoveredAutomatically, created_at AS createdAt,
             updated_at AS updatedAt
      FROM music_tracks
      WHERE id = ? ${options.includeInactive ? '' : 'AND is_active = 1'}
      LIMIT 1
    `, [id]);
    if (!rows[0]) throw musicError('TRACK_NOT_FOUND', '音乐曲目不存在', 404);
    return { ...this.serializeTrack(rows[0]), storageKey: rows[0].storageKey };
  }

  async upsertFile(file, actor = null) {
    const storageKey = String(file.storageKey || '').replace(/\\/g, '/').replace(/^\/+/, '').slice(0, 512);
    if (!storageKey) throw musicError('INVALID_STORAGE_KEY', '音乐文件路径无效');
    const hash = sourceHash('file', storageKey.toLocaleLowerCase());
    await this.pool.query(`
      INSERT INTO music_tracks
        (source_type, title, storage_key, original_name, mime_type, byte_size, sort_order,
         is_active, discovered_automatically, source_hash, created_by_user_id)
      VALUES ('file', ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        original_name = VALUES(original_name), mime_type = VALUES(mime_type),
        duration_seconds = IF(byte_size = VALUES(byte_size), duration_seconds, NULL),
        byte_size = VALUES(byte_size), is_active = 1,
        discovered_automatically = GREATEST(discovered_automatically, VALUES(discovered_automatically))
    `, [
      normalizeTitle(file.title, file.originalName),
      storageKey,
      String(file.originalName || storageKey).slice(0, 255),
      String(file.mimeType || 'audio/mpeg').slice(0, 120),
      Math.max(0, Number(file.byteSize || 0)),
      Number.isFinite(Number(file.sortOrder)) ? Math.trunc(Number(file.sortOrder)) : 0,
      file.discoveredAutomatically ? 1 : 0,
      hash,
      actor?.id || null
    ]);
    const [rows] = await this.pool.query('SELECT id FROM music_tracks WHERE source_hash = ? LIMIT 1', [hash]);
    return this.getTrack(rows[0].id, { includeInactive: true });
  }

  async deactivateMissingFiles(storageKeys) {
    const keys = [...new Set((storageKeys || []).map(value => String(value).replace(/\\/g, '/')))];
    if (!keys.length) {
      await this.pool.query("UPDATE music_tracks SET is_active = 0 WHERE source_type = 'file' AND discovered_automatically = 1");
      return;
    }
    const placeholders = keys.map(() => '?').join(', ');
    await this.pool.query(
      `UPDATE music_tracks SET is_active = 0
       WHERE source_type = 'file' AND discovered_automatically = 1 AND storage_key NOT IN (${placeholders})`,
      keys
    );
    await this.pool.query(`
      UPDATE music_playback_state state
      LEFT JOIN music_tracks track ON track.id = state.track_id
      SET state.track_id = NULL, state.playback_status = 'stopped', state.position_seconds = 0,
          state.started_at = NULL, state.revision = state.revision + 1
      WHERE state.id = 1 AND state.track_id IS NOT NULL AND (track.id IS NULL OR track.is_active = 0)
    `);
  }

  async createUrlTrack(actor, payload, connection = this.pool) {
    const url = normalizeUrl(payload?.url);
    const title = normalizeTitle(payload?.title, new URL(url).pathname.split('/').pop() || '网络音轨');
    const hash = sourceHash('url', url);
    try {
      await connection.query(`
        INSERT INTO music_tracks
          (source_type, title, source_url, original_name, mime_type, sort_order,
           is_active, discovered_automatically, source_hash, created_by_user_id)
        VALUES ('url', ?, ?, ?, ?, ?, 1, 0, ?, ?)
        ON DUPLICATE KEY UPDATE title = VALUES(title), is_active = 1, sort_order = VALUES(sort_order),
          updated_at = CURRENT_TIMESTAMP(3)
      `, [
        title,
        url,
        title,
        String(payload?.mimeType || 'audio/mpeg').slice(0, 120),
        Number.isFinite(Number(payload?.sortOrder)) ? Math.trunc(Number(payload.sortOrder)) : 0,
        hash,
        actor?.id || null
      ]);
    } catch (error) {
      if (error?.code === 'ER_DATA_TOO_LONG') throw musicError('MUSIC_URL_TOO_LONG', '音乐地址过长');
      throw error;
    }
    const [rows] = await connection.query('SELECT id FROM music_tracks WHERE source_hash = ? LIMIT 1', [hash]);
    return this.getTrack(rows[0].id, { includeInactive: true }, connection);
  }

  async importUrlTracks(actor, entries) {
    if (!Array.isArray(entries) || !entries.length) throw musicError('EMPTY_MUSIC_IMPORT', '导入文件中没有音乐条目');
    if (entries.length > 500) throw musicError('MUSIC_IMPORT_LIMIT', '一次最多导入 500 条 URL 音乐');
    const connection = await this.pool.getConnection();
    const tracks = [];
    try {
      await connection.beginTransaction();
      for (const entry of entries) {
        tracks.push(await this.createUrlTrack(actor, {
          title: entry?.title || entry?.name,
          url: entry?.url || entry?.src,
          mimeType: entry?.mimeType || entry?.type,
          sortOrder: entry?.sortOrder ?? entry?.order
        }, connection));
      }
      await this.insertAudit(connection, 'library.urlsImported', actor, null, { count: tracks.length });
      await connection.commit();
      return tracks;
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  async updateTrack(actor, trackId, payload) {
    const track = await this.getTrack(trackId, { includeInactive: true });
    const title = normalizeTitle(payload?.title, track.title);
    const sortOrder = Number.isFinite(Number(payload?.sortOrder))
      ? Math.trunc(Number(payload.sortOrder))
      : track.sortOrder;
    let sourceUrl = track.sourceUrl;
    let hash = null;
    if (track.sourceType === 'url' && payload?.url != null) {
      sourceUrl = normalizeUrl(payload.url);
      hash = sourceHash('url', sourceUrl);
    }
    const sourceChanged = track.sourceType === 'url' && payload?.url != null && sourceUrl !== track.sourceUrl;
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(`
        UPDATE music_tracks
        SET title = ?, sort_order = ?, source_url = COALESCE(?, source_url),
            source_hash = COALESCE(?, source_hash),
            duration_seconds = CASE WHEN ? THEN NULL ELSE duration_seconds END,
            updated_at = CURRENT_TIMESTAMP(3)
        WHERE id = ?
      `, [title, sortOrder, sourceUrl || null, hash, sourceChanged ? 1 : 0, track.id]);
      await this.insertAudit(connection, 'library.trackUpdated', actor, track.id, {
        title,
        sortOrder,
        sourceType: track.sourceType
      });
      await connection.commit();
      return this.getTrack(track.id, { includeInactive: true });
    } catch (error) {
      await connection.rollback();
      if (error?.code === 'ER_DUP_ENTRY') throw musicError('MUSIC_URL_EXISTS', '该音乐地址已在列表中');
      throw error;
    } finally {
      connection.release();
    }
  }

  async deleteTrack(actor, trackId) {
    const track = await this.getTrack(trackId, { includeInactive: true });
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(`
        UPDATE music_playback_state
        SET track_id = NULL, playback_status = 'stopped', position_seconds = 0,
            started_at = NULL, revision = revision + 1, updated_by_user_id = ?
        WHERE id = 1 AND track_id = ?
      `, [actor?.id || null, track.id]);
      await this.insertAudit(connection, 'library.trackDeleted', actor, track.id, {
        title: track.title,
        sourceType: track.sourceType,
        originalName: track.originalName
      });
      await connection.query('DELETE FROM music_tracks WHERE id = ?', [track.id]);
      await connection.commit();
      return track;
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  async getPlaybackState(connection = this.pool, forUpdate = false) {
    const [rows] = await connection.query(`
      SELECT state.track_id AS trackId, state.playback_status AS playbackStatus,
             state.position_seconds AS positionSeconds, state.started_at AS startedAt,
             state.volume, state.is_muted AS isMuted, state.revision,
             CASE
               WHEN state.playback_status = 'playing' AND state.started_at IS NOT NULL
               THEN state.position_seconds + TIMESTAMPDIFF(MICROSECOND, state.started_at, CURRENT_TIMESTAMP(3)) / 1000000
               ELSE state.position_seconds
             END AS effectivePosition
      FROM music_playback_state state
      WHERE state.id = 1
      ${forUpdate ? 'FOR UPDATE' : ''}
    `);
    const row = rows[0] || {};
    const track = row.trackId ? await this.getTrack(row.trackId, { includeInactive: true }, connection).catch(() => null) : null;
    const duration = Number(track?.durationSeconds || 0);
    const effectivePosition = Math.max(0, Number(row.effectivePosition || 0));
    return {
      trackId: row.trackId == null ? null : String(row.trackId),
      track,
      status: row.playbackStatus || 'stopped',
      position: duration > 0 ? Math.min(duration, effectivePosition) : effectivePosition,
      volume: clamp(row.volume ?? 0.7, 0, 1),
      muted: Boolean(row.isMuted),
      revision: String(row.revision || 0),
      serverTime: Date.now()
    };
  }

  async controlPlayback(actor, command, payload = {}) {
    if (actor?.role !== 'gm') throw musicError('GM_REQUIRED', '仅总经理可控制全局音乐', 403);
    const allowed = new Set(['play', 'pause', 'stop', 'previous', 'next', 'seek', 'volume', 'mute', 'ended']);
    if (!allowed.has(command)) throw musicError('INVALID_MUSIC_COMMAND', '不支持的音乐控制命令');
    const connection = await this.pool.getConnection();
    let forceAudioSettings = false;
    try {
      await connection.beginTransaction();
      const current = await this.getPlaybackState(connection, true);
      const tracks = await this.listTracks({}, connection);
      let trackId = current.trackId;
      let status = current.status;
      let position = current.position;
      let volume = current.volume;
      let muted = current.muted;

      const clampToTrack = (value, selectedTrackId = trackId) => {
        const duration = Number(tracks.find(track => track.id === selectedTrackId)?.durationSeconds || 0);
        return clamp(value, 0, duration > 0 ? duration : 604800);
      };

      if (command === 'play') {
        const requested = payload.trackId == null ? trackId : asTrackId(payload.trackId);
        if (payload.trackId != null && !requested) throw musicError('INVALID_TRACK', '音乐曲目编号无效');
        trackId = requested || tracks[0]?.id || null;
        if (!trackId) throw musicError('EMPTY_MUSIC_LIBRARY', '音乐列表中没有可播放曲目');
        const selected = tracks.find(track => track.id === trackId);
        if (!selected) throw musicError('TRACK_NOT_FOUND', '音乐曲目不存在', 404);
        if (trackId !== current.trackId) position = 0;
        if (payload.position != null) position = clampToTrack(payload.position, trackId);
        if (current.status === 'stopped' && trackId === current.trackId && payload.position == null) position = 0;
        status = 'playing';
      } else if (command === 'pause') {
        status = trackId ? 'paused' : 'stopped';
      } else if (command === 'stop') {
        status = 'stopped';
        position = 0;
      } else if (command === 'previous' || command === 'next' || command === 'ended') {
        if (!tracks.length) throw musicError('EMPTY_MUSIC_LIBRARY', '音乐列表中没有可播放曲目');
        if (command === 'ended' && payload.trackId && String(payload.trackId) !== current.trackId) {
          await connection.rollback();
          return { state: current, forceAudioSettings: false, ignored: true };
        }
        const direction = command === 'previous' ? -1 : 1;
        const currentIndex = tracks.findIndex(track => track.id === trackId);
        const baseIndex = currentIndex >= 0 ? currentIndex : (direction > 0 ? -1 : 0);
        trackId = tracks[(baseIndex + direction + tracks.length) % tracks.length].id;
        position = 0;
        status = 'playing';
      } else if (command === 'seek') {
        if (!trackId) throw musicError('NO_ACTIVE_TRACK', '当前没有可定位的音乐');
        position = clampToTrack(payload.position);
      } else if (command === 'volume') {
        volume = clamp(payload.volume, 0, 1);
        forceAudioSettings = true;
      } else if (command === 'mute') {
        muted = Boolean(payload.muted);
        forceAudioSettings = true;
      }

      await connection.query(`
        UPDATE music_playback_state
        SET track_id = ?, playback_status = ?, position_seconds = ?,
            started_at = CASE WHEN ? = 'playing' THEN CURRENT_TIMESTAMP(3) ELSE NULL END,
            volume = ?, is_muted = ?, revision = revision + 1,
            updated_by_user_id = ?, updated_at = CURRENT_TIMESTAMP(3)
        WHERE id = 1
      `, [trackId, status, position, status, volume, muted ? 1 : 0, actor.id]);
      await this.insertAudit(connection, `playback.${command}`, actor, trackId, {
        status,
        position: Number(position.toFixed(3)),
        volume: Number(volume.toFixed(3)),
        muted
      });
      await connection.commit();
      return {
        state: await this.getPlaybackState(),
        forceAudioSettings,
        ignored: false
      };
    } catch (error) {
      await connection.rollback().catch(() => {});
      throw error;
    } finally {
      connection.release();
    }
  }

  async reportTrackDuration(trackId, durationSeconds) {
    const id = asTrackId(trackId);
    const duration = Number(durationSeconds);
    if (!id) throw musicError('INVALID_TRACK', '音乐曲目编号无效');
    if (!Number.isFinite(duration) || duration < 0.25 || duration > 604800) {
      throw musicError('INVALID_TRACK_DURATION', '音轨时长无效');
    }

    const connection = await this.pool.getConnection();
    let playbackReset = false;
    try {
      await connection.beginTransaction();
      const track = await this.getTrack(id, { includeInactive: true }, connection);
      await connection.query(
        `UPDATE music_tracks
         SET duration_seconds = ?, updated_at = updated_at
         WHERE id = ? AND (duration_seconds IS NULL OR ABS(duration_seconds - ?) > 0.5)`,
        [duration, id, duration]
      );

      const current = await this.getPlaybackState(connection, true);
      if (current.trackId === id && current.status === 'playing' && current.position >= duration - 0.05) {
        await connection.query(`
          UPDATE music_playback_state
          SET playback_status = 'stopped', position_seconds = 0, started_at = NULL,
              revision = revision + 1, updated_at = CURRENT_TIMESTAMP(3)
          WHERE id = 1
        `);
        playbackReset = true;
      }
      await connection.commit();
      return {
        track: { ...track, durationSeconds: duration },
        playbackReset,
        state: await this.getPlaybackState()
      };
    } catch (error) {
      await connection.rollback().catch(() => {});
      throw error;
    } finally {
      connection.release();
    }
  }

  async insertAudit(connection, action, actor, trackId = null, details = {}) {
    await connection.query(`
      INSERT INTO music_audit_logs
        (action, actor_user_id, actor_username, actor_display_name, track_id, details)
      VALUES (?, ?, ?, ?, ?, ?)
    `, [
      action,
      actor?.id || null,
      String(actor?.username || 'system'),
      String(actor?.displayName || actor?.username || '机构系统'),
      asTrackId(trackId),
      JSON.stringify(details || {})
    ]);
  }
}

module.exports = {
  MysqlMusicRepository,
  asTrackId,
  musicError,
  normalizeUrl
};
