const {
  applyTableAndColumnComments,
  ensureColumn
} = require('../mysql-schema-utils');

const SESSION_SELECT = `
  id,
  session_date AS sessionDate,
  started_at AS startedAt,
  ended_at AS endedAt,
  started_by_user_id AS startedByUserId,
  ended_by_user_id AS endedByUserId,
  started_by_username_snapshot AS startedByUsername,
  started_by_display_name_snapshot AS startedByDisplayName,
  ended_by_username_snapshot AS endedByUsername,
  ended_by_display_name_snapshot AS endedByDisplayName,
  created_at AS createdAt,
  updated_at AS updatedAt`;

const RECORD_SELECT = `
  id,
  session_id AS sessionId,
  attendance_date AS attendanceDate,
  user_id AS userId,
  agent_id AS agentId,
  username_snapshot AS username,
  display_name_snapshot AS displayName,
  agent_name_snapshot AS agentName,
  status,
  check_in_at AS checkInAt,
  check_out_at AS checkOutAt,
  checkout_source AS checkOutSource,
  late_seconds AS lateSeconds,
  work_seconds AS workSeconds,
  created_at AS createdAt,
  updated_at AS updatedAt`;

function attendanceError(code, message, statusCode = 400) {
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

function clampInteger(value, min, max, fallback) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function toIso(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function localDateKey(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function databaseDateKey(value) {
  const text = String(value || '');
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(text);
  return match ? match[1] : localDateKey(value);
}

function normalizeMonth(value) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(value || ''));
  if (match) {
    const month = Number(match[2]);
    if (month >= 1 && month <= 12) return `${match[1]}-${match[2]}`;
  }
  return localDateKey().slice(0, 7);
}

function monthBounds(value) {
  const month = normalizeMonth(value);
  const [year, monthNumber] = month.split('-').map(Number);
  return {
    month,
    start: new Date(year, monthNumber - 1, 1, 0, 0, 0, 0),
    end: new Date(year, monthNumber, 1, 0, 0, 0, 0)
  };
}

function secondsBetween(startValue, endValue) {
  const start = startValue instanceof Date ? startValue : new Date(startValue);
  const end = endValue instanceof Date ? endValue : new Date(endValue);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 0;
  return Math.max(0, Math.floor((end.getTime() - start.getTime()) / 1000));
}

function lateSecondsAfter(startValue, checkInValue) {
  const start = new Date(startValue);
  const checkIn = new Date(checkInValue);
  if (Number.isNaN(start.getTime()) || Number.isNaN(checkIn.getTime()) || checkIn <= start) return 0;
  return Math.max(1, Math.ceil((checkIn.getTime() - start.getTime()) / 1000));
}

function sessionPayload(row, now = new Date()) {
  if (!row) return null;
  const startedAt = toIso(row.startedAt);
  const endedAt = toIso(row.endedAt);
  return {
    id: String(row.id),
    sessionDate: databaseDateKey(row.sessionDate || row.startedAt),
    startedAt,
    endedAt,
    isOpen: !endedAt,
    durationSeconds: secondsBetween(row.startedAt, row.endedAt || now),
    startedBy: {
      id: row.startedByUserId == null ? null : Number(row.startedByUserId),
      username: String(row.startedByUsername || ''),
      displayName: String(row.startedByDisplayName || row.startedByUsername || '')
    },
    endedBy: endedAt ? {
      id: row.endedByUserId == null ? null : Number(row.endedByUserId),
      username: String(row.endedByUsername || ''),
      displayName: String(row.endedByDisplayName || row.endedByUsername || '')
    } : null,
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt)
  };
}

function recordPayload(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    sessionId: row.sessionId == null ? null : String(row.sessionId),
    attendanceDate: databaseDateKey(row.attendanceDate || row.checkInAt),
    userId: row.userId == null ? null : Number(row.userId),
    agentId: row.agentId ? String(row.agentId) : null,
    username: String(row.username || ''),
    displayName: String(row.displayName || row.username || ''),
    agentName: String(row.agentName || row.displayName || row.username || ''),
    status: String(row.status || 'expected'),
    checkInAt: toIso(row.checkInAt),
    checkOutAt: toIso(row.checkOutAt),
    checkOutSource: row.checkOutSource === 'manual' || row.checkOutSource === 'baseline' ? row.checkOutSource : null,
    lateSeconds: Math.max(0, Number(row.lateSeconds) || 0),
    workSeconds: Math.max(0, Number(row.workSeconds) || 0),
    createdAt: toIso(row.createdAt),
    updatedAt: toIso(row.updatedAt)
  };
}

class MysqlAttendanceRepository {
  constructor(pool) {
    this.pool = pool;
  }

  async init() {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS attendance_settings (
        id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
        reminders_enabled TINYINT(1) NOT NULL DEFAULT 1,
        initial_prompt_delay_seconds INT UNSIGNED NOT NULL DEFAULT 15,
        repeat_interval_seconds INT UNSIGNED NOT NULL DEFAULT 60,
        updated_by_user_id INT NULL,
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        CONSTRAINT fk_attendance_settings_updated_by
          FOREIGN KEY (updated_by_user_id) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
    await this.pool.query(`
      INSERT INTO attendance_settings
        (id, reminders_enabled, initial_prompt_delay_seconds, repeat_interval_seconds)
      VALUES (1, 1, 15, 60)
      ON DUPLICATE KEY UPDATE id = VALUES(id)
    `);

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS attendance_sessions (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        session_date DATE NOT NULL,
        started_at DATETIME(3) NOT NULL,
        ended_at DATETIME(3) NULL,
        started_by_user_id INT NULL,
        ended_by_user_id INT NULL,
        started_by_username_snapshot VARCHAR(255) NOT NULL,
        started_by_display_name_snapshot VARCHAR(255) NOT NULL,
        ended_by_username_snapshot VARCHAR(255) NULL,
        ended_by_display_name_snapshot VARCHAR(255) NULL,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        KEY idx_attendance_sessions_date (session_date, started_at),
        KEY idx_attendance_sessions_open (ended_at, started_at),
        CONSTRAINT fk_attendance_sessions_started_by
          FOREIGN KEY (started_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
        CONSTRAINT fk_attendance_sessions_ended_by
          FOREIGN KEY (ended_by_user_id) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS attendance_records (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        session_id BIGINT UNSIGNED NULL,
        attendance_date DATE NOT NULL,
        user_id INT NULL,
        agent_id VARCHAR(128) NULL,
        username_snapshot VARCHAR(255) NOT NULL,
        display_name_snapshot VARCHAR(255) NOT NULL,
        agent_name_snapshot VARCHAR(255) NOT NULL,
        status ENUM('prechecked','expected','present','late','absent') NOT NULL DEFAULT 'expected',
        check_in_at DATETIME(3) NULL,
        check_out_at DATETIME(3) NULL,
        checkout_source ENUM('manual','baseline') NULL,
        late_seconds INT UNSIGNED NOT NULL DEFAULT 0,
        work_seconds INT UNSIGNED NOT NULL DEFAULT 0,
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        UNIQUE KEY uq_attendance_record_session_user (session_id, user_id),
        KEY idx_attendance_records_user_date (user_id, attendance_date, check_in_at),
        KEY idx_attendance_records_status (session_id, status, check_in_at),
        CONSTRAINT fk_attendance_records_session
          FOREIGN KEY (session_id) REFERENCES attendance_sessions(id) ON DELETE CASCADE,
        CONSTRAINT fk_attendance_records_user
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
        CONSTRAINT fk_attendance_records_agent
          FOREIGN KEY (agent_id) REFERENCES agency_agents(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    await ensureColumn(
      this.pool,
      'attendance_records',
      'checkout_source',
      "ENUM('manual','baseline') NULL COMMENT '最晚下班时间来自特工主动打卡或总经理结束基线'"
    );

    await this.consolidateDailyDuplicates();
    await this.ensureDailyUniqueIndexes();

    await this.applyComments();
    await this.pool.query(
      'INSERT IGNORE INTO schema_migrations (version) VALUES (?)',
      ['agencyos-attendance-v1']
    );
  }

  async ensureDailyUniqueIndexes() {
    const indexes = [
      {
        table: 'attendance_sessions',
        name: 'uq_attendance_sessions_date',
        definition: 'UNIQUE KEY uq_attendance_sessions_date (session_date)'
      },
      {
        table: 'attendance_records',
        name: 'uq_attendance_records_date_user',
        definition: 'UNIQUE KEY uq_attendance_records_date_user (attendance_date, user_id)'
      }
    ];
    for (const index of indexes) {
      const [rows] = await this.pool.query(
        `SELECT 1 FROM information_schema.statistics
         WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ? LIMIT 1`,
        [index.table, index.name]
      );
      if (rows.length === 0) {
        await this.pool.query(`ALTER TABLE ${index.table} ADD ${index.definition}`);
      }
    }
  }

  async consolidateDailyDuplicates() {
    const [duplicateDates] = await this.pool.query(
      `SELECT DATE_FORMAT(session_date, '%Y-%m-%d') AS attendanceDate
       FROM attendance_sessions GROUP BY session_date HAVING COUNT(*) > 1`
    );
    for (const duplicate of duplicateDates) {
      const connection = await this.pool.getConnection();
      try {
        await connection.beginTransaction();
        const [sessions] = await connection.query(
          `SELECT ${SESSION_SELECT} FROM attendance_sessions
           WHERE session_date = ? ORDER BY started_at ASC, id ASC FOR UPDATE`,
          [duplicate.attendanceDate]
        );
        if (sessions.length < 2) {
          await connection.commit();
          continue;
        }
        const keeper = sessions[0];
        const latest = sessions[sessions.length - 1];
        const endedSessions = sessions.filter(item => item.endedAt);
        const latestEnded = endedSessions.sort((left, right) => new Date(right.endedAt) - new Date(left.endedAt))[0] || null;
        const mergedEndedAt = latest.endedAt ? latestEnded?.endedAt || latest.endedAt : null;
        const sessionIds = sessions.map(item => item.id);
        const [records] = await connection.query(
          `SELECT ${RECORD_SELECT} FROM attendance_records WHERE session_id IN (?) FOR UPDATE`,
          [sessionIds]
        );
        const grouped = new Map();
        records.forEach(row => {
          const key = row.userId == null ? `record:${row.id}` : `user:${row.userId}`;
          if (!grouped.has(key)) grouped.set(key, []);
          grouped.get(key).push(row);
        });
        for (const group of grouped.values()) {
          group.sort((left, right) => Number(left.id) - Number(right.id));
          const record = group[0];
          const otherIds = group.slice(1).map(item => item.id);
          if (otherIds.length) {
            await connection.query('DELETE FROM attendance_records WHERE id IN (?)', [otherIds]);
          }
          const checkIns = group.map(item => item.checkInAt).filter(Boolean).map(value => new Date(value));
          const manualCheckOuts = group
            .filter(item => item.checkOutAt && item.checkOutSource === 'manual')
            .map(item => new Date(item.checkOutAt));
          const checkOuts = group.map(item => item.checkOutAt).filter(Boolean).map(value => new Date(value));
          const checkInAt = checkIns.length ? new Date(Math.min(...checkIns.map(value => value.getTime()))) : null;
          let checkOutAt = manualCheckOuts.length
            ? new Date(Math.max(...manualCheckOuts.map(value => value.getTime())))
            : (checkOuts.length ? new Date(Math.max(...checkOuts.map(value => value.getTime()))) : null);
          let checkOutSource = manualCheckOuts.length ? 'manual' : 'baseline';
          if (!manualCheckOuts.length && checkInAt && mergedEndedAt && (!checkOutAt || checkOutAt < new Date(mergedEndedAt))) {
            checkOutAt = new Date(mergedEndedAt);
            checkOutSource = 'baseline';
          }
          const lateSeconds = checkInAt ? lateSecondsAfter(keeper.startedAt, checkInAt) : 0;
          const status = checkInAt ? (lateSeconds > 0 ? 'late' : 'present') : 'absent';
          const effectiveStart = checkInAt
            ? new Date(Math.max(checkInAt.getTime(), new Date(keeper.startedAt).getTime()))
            : null;
          const boundaryEnd = mergedEndedAt && checkOutAt
            ? new Date(Math.min(checkOutAt.getTime(), new Date(mergedEndedAt).getTime()))
            : checkOutAt;
          const workSeconds = effectiveStart && boundaryEnd ? secondsBetween(effectiveStart, boundaryEnd) : 0;
          await connection.query(
            `UPDATE attendance_records
             SET session_id = ?, attendance_date = ?, status = ?, check_in_at = ?, check_out_at = ?, checkout_source = ?,
                 late_seconds = ?, work_seconds = ?, updated_at = CURRENT_TIMESTAMP(3)
             WHERE id = ?`,
            [
              keeper.id,
              duplicate.attendanceDate,
              status,
              checkInAt,
              checkOutAt,
              checkOutAt ? checkOutSource : null,
              lateSeconds,
              workSeconds,
              record.id
            ]
          );
        }
        await connection.query(
          `DELETE FROM attendance_sessions WHERE id IN (?)`,
          [sessions.slice(1).map(item => item.id)]
        );
        await connection.query(
          `UPDATE attendance_sessions
           SET ended_at = ?, ended_by_user_id = ?, ended_by_username_snapshot = ?,
               ended_by_display_name_snapshot = ?, updated_at = CURRENT_TIMESTAMP(3)
           WHERE id = ?`,
          [
            mergedEndedAt,
            latestEnded?.endedByUserId || latest.endedByUserId || null,
            latestEnded?.endedByUsername || latest.endedByUsername || null,
            latestEnded?.endedByDisplayName || latest.endedByDisplayName || null,
            keeper.id
          ]
        );
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally {
        connection.release();
      }
    }
  }

  async applyComments() {
    await applyTableAndColumnComments(this.pool, 'attendance_settings', '打卡签到提醒策略单例配置', [
      { name: 'id', definition: 'TINYINT UNSIGNED NOT NULL', comment: '固定为 1 的单例主键，同时作为考勤事务串行锁' },
      { name: 'reminders_enabled', definition: 'TINYINT(1) NOT NULL DEFAULT 1', comment: '是否启用自动打卡提醒' },
      { name: 'initial_prompt_delay_seconds', definition: 'INT UNSIGNED NOT NULL DEFAULT 15', comment: '特工桌面上线后首次自动提醒等待秒数' },
      { name: 'repeat_interval_seconds', definition: 'INT UNSIGNED NOT NULL DEFAULT 60', comment: '未打卡期间自动提醒重复间隔秒数' },
      { name: 'updated_by_user_id', definition: 'INT NULL', comment: '最近修改提醒策略的总经理用户外键' },
      { name: 'updated_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)', comment: '提醒策略最近更新时间' }
    ]);
    await applyTableAndColumnComments(this.pool, 'attendance_sessions', '由总经理上下班打卡划定的每日唯一考勤基线', [
      { name: 'id', definition: 'BIGINT UNSIGNED NOT NULL AUTO_INCREMENT', comment: '每日考勤基线自增主键' },
      { name: 'session_date', definition: 'DATE NOT NULL', comment: '以服务器本地时区记录的工作日期，每日唯一' },
      { name: 'started_at', definition: 'DATETIME(3) NOT NULL', comment: '总经理当日首次上班打卡时间，也是工时起始基线' },
      { name: 'ended_at', definition: 'DATETIME(3) NULL', comment: '总经理当日最近一次下班打卡时间，也是工时结束基线' },
      { name: 'started_by_user_id', definition: 'INT NULL', comment: '设立当日考勤基线的总经理用户外键' },
      { name: 'ended_by_user_id', definition: 'INT NULL', comment: '最近更新结束基线的总经理用户外键' },
      { name: 'started_by_username_snapshot', definition: 'VARCHAR(255) NOT NULL', comment: '设立基线的总经理用户名快照' },
      { name: 'started_by_display_name_snapshot', definition: 'VARCHAR(255) NOT NULL', comment: '设立基线的总经理显示名快照' },
      { name: 'ended_by_username_snapshot', definition: 'VARCHAR(255) NULL', comment: '最近更新结束基线的总经理用户名快照' },
      { name: 'ended_by_display_name_snapshot', definition: 'VARCHAR(255) NULL', comment: '最近更新结束基线的总经理显示名快照' },
      { name: 'created_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)', comment: '每日基线记录创建时间' },
      { name: 'updated_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)', comment: '每日基线最近更新时间' }
    ]);
    await applyTableAndColumnComments(this.pool, 'attendance_records', '每名特工每日唯一的出勤、迟到、旷工和工时记录', [
      { name: 'id', definition: 'BIGINT UNSIGNED NOT NULL AUTO_INCREMENT', comment: '个人考勤记录自增主键' },
      { name: 'session_id', definition: 'BIGINT UNSIGNED NULL', comment: '所属每日考勤基线；提前打卡尚未设立基线时为空' },
      { name: 'attendance_date', definition: 'DATE NOT NULL', comment: '考勤工作日期，与用户组合后每日唯一' },
      { name: 'user_id', definition: 'INT NULL', comment: '特工登录用户外键；删除用户后置空' },
      { name: 'agent_id', definition: 'VARCHAR(128) NULL', comment: '打卡时绑定特工外键；删除特工后置空' },
      { name: 'username_snapshot', definition: 'VARCHAR(255) NOT NULL', comment: '打卡时登录用户名快照' },
      { name: 'display_name_snapshot', definition: 'VARCHAR(255) NOT NULL', comment: '打卡时用户显示名快照' },
      { name: 'agent_name_snapshot', definition: 'VARCHAR(255) NOT NULL', comment: '打卡时特工姓名快照' },
      { name: 'status', definition: "ENUM('prechecked','expected','present','late','absent') NOT NULL DEFAULT 'expected'", comment: '提前打卡、待打卡、正常出勤、迟到或旷工状态' },
      { name: 'check_in_at', definition: 'DATETIME(3) NULL', comment: '特工当日最早上班打卡时间' },
      { name: 'check_out_at', definition: 'DATETIME(3) NULL', comment: '特工当日最晚下班打卡时间，可重复更新' },
      { name: 'checkout_source', definition: "ENUM('manual','baseline') NULL", comment: '最晚下班时间来自特工主动打卡或总经理结束基线' },
      { name: 'late_seconds', definition: 'INT UNSIGNED NOT NULL DEFAULT 0', comment: '相对总经理起始基线的迟到秒数' },
      { name: 'work_seconds', definition: 'INT UNSIGNED NOT NULL DEFAULT 0', comment: '裁剪在总经理当日基线内、从最早到最晚打卡计算的工时秒数' },
      { name: 'created_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)', comment: '考勤记录创建时间' },
      { name: 'updated_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)', comment: '考勤记录最近更新时间' }
    ]);
  }

  async getSettings(connection = this.pool, forUpdate = false) {
    const [rows] = await connection.query(
      `SELECT reminders_enabled AS remindersEnabled,
              initial_prompt_delay_seconds AS initialPromptDelaySeconds,
              repeat_interval_seconds AS repeatIntervalSeconds,
              updated_by_user_id AS updatedByUserId,
              updated_at AS updatedAt
       FROM attendance_settings WHERE id = 1${forUpdate ? ' FOR UPDATE' : ''}`
    );
    const row = rows[0] || {};
    return {
      remindersEnabled: Boolean(row.remindersEnabled),
      initialPromptDelaySeconds: clampInteger(row.initialPromptDelaySeconds, 5, 600, 15),
      repeatIntervalSeconds: clampInteger(row.repeatIntervalSeconds, 30, 3600, 60),
      updatedByUserId: row.updatedByUserId == null ? null : Number(row.updatedByUserId),
      updatedAt: toIso(row.updatedAt)
    };
  }

  async updateSettings(input, user) {
    if (user?.role !== 'gm') throw attendanceError('GM_REQUIRED', '仅总经理可修改提醒设置', 403);
    const remindersEnabled = input?.remindersEnabled !== false && input?.remindersEnabled !== 0;
    const initialPromptDelaySeconds = clampInteger(input?.initialPromptDelaySeconds, 5, 600, 15);
    const repeatIntervalSeconds = clampInteger(input?.repeatIntervalSeconds, 30, 3600, 60);
    await this.pool.query(
      `UPDATE attendance_settings
       SET reminders_enabled = ?, initial_prompt_delay_seconds = ?, repeat_interval_seconds = ?,
           updated_by_user_id = ?, updated_at = CURRENT_TIMESTAMP(3)
       WHERE id = 1`,
      [remindersEnabled ? 1 : 0, initialPromptDelaySeconds, repeatIntervalSeconds, Number(user.id)]
    );
    return this.getSettings();
  }

  async getOpenSession(connection = this.pool, forUpdate = false) {
    const [rows] = await connection.query(
      `SELECT ${SESSION_SELECT} FROM attendance_sessions
       WHERE ended_at IS NULL ORDER BY started_at DESC LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`
    );
    return rows[0] || null;
  }

  async getSessionForDate(attendanceDate = localDateKey(), connection = this.pool, forUpdate = false) {
    const [rows] = await connection.query(
      `SELECT ${SESSION_SELECT} FROM attendance_sessions
       WHERE session_date = ? LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`,
      [attendanceDate]
    );
    return rows[0] || null;
  }

  async getLatestSession(connection = this.pool) {
    const [rows] = await connection.query(
      `SELECT ${SESSION_SELECT} FROM attendance_sessions ORDER BY started_at DESC LIMIT 1`
    );
    return rows[0] || null;
  }

  async getEligiblePlayers(connection = this.pool) {
    const [rows] = await connection.query(
      `SELECT u.id AS userId, u.username, u.display_name AS displayName, u.agent_id AS agentId,
              a.name AS agentName, a.lifecycle_status AS lifecycleStatus, a.disabled
       FROM users u
       INNER JOIN agency_agents a ON a.id = u.agent_id
       WHERE u.role = 'player' AND u.agent_id IS NOT NULL
         AND a.disabled = 0 AND a.lifecycle_status <> 'contained'
       ORDER BY COALESCE(NULLIF(a.name, ''), u.display_name, u.username) ASC, u.id ASC`
    );
    return rows.map(row => ({
      userId: Number(row.userId),
      username: String(row.username || ''),
      displayName: String(row.displayName || row.username || ''),
      agentId: String(row.agentId || ''),
      agentName: String(row.agentName || row.displayName || row.username || '')
    }));
  }

  async getPlayerIdentity(userId, connection = this.pool, required = true) {
    const [rows] = await connection.query(
      `SELECT u.id AS userId, u.username, u.display_name AS displayName, u.agent_id AS agentId,
              a.name AS agentName, a.lifecycle_status AS lifecycleStatus, a.disabled
       FROM users u
       LEFT JOIN agency_agents a ON a.id = u.agent_id
       WHERE u.id = ? AND u.role = 'player' LIMIT 1`,
      [Number(userId)]
    );
    const row = rows[0];
    const valid = row && row.agentId && row.agentName && !Boolean(row.disabled) && row.lifecycleStatus !== 'contained';
    if (!valid) {
      if (required) throw attendanceError('AGENT_BINDING_REQUIRED', '请先绑定一名可用特工后再打卡', 409);
      return null;
    }
    return {
      userId: Number(row.userId),
      username: String(row.username || ''),
      displayName: String(row.displayName || row.username || ''),
      agentId: String(row.agentId),
      agentName: String(row.agentName || row.displayName || row.username || '')
    };
  }

  async getRecordForSession(sessionId, userId, connection = this.pool, forUpdate = false) {
    const [rows] = await connection.query(
      `SELECT ${RECORD_SELECT} FROM attendance_records
       WHERE session_id = ? AND user_id = ? LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`,
      [sessionId, Number(userId)]
    );
    return rows[0] || null;
  }

  async getPendingPrecheck(userId, connection = this.pool, forUpdate = false, attendanceDate = localDateKey()) {
    const [rows] = await connection.query(
      `SELECT ${RECORD_SELECT} FROM attendance_records
       WHERE session_id IS NULL AND user_id = ? AND status = 'prechecked' AND attendance_date = ?
       ORDER BY check_in_at DESC, id DESC LIMIT 1${forUpdate ? ' FOR UPDATE' : ''}`,
      [Number(userId), attendanceDate]
    );
    return rows[0] || null;
  }

  async ensureSessionRecord(connection, sessionRow, identity) {
    let record = await this.getRecordForSession(sessionRow.id, identity.userId, connection, true);
    if (record) return record;

    const pending = await this.getPendingPrecheck(identity.userId, connection, true);
    if (pending && databaseDateKey(pending.attendanceDate) === databaseDateKey(sessionRow.sessionDate)) {
      const lateSeconds = lateSecondsAfter(sessionRow.startedAt, pending.checkInAt);
      await connection.query(
        `UPDATE attendance_records
         SET session_id = ?, attendance_date = ?, status = ?, late_seconds = ?, updated_at = CURRENT_TIMESTAMP(3)
         WHERE id = ?`,
        [sessionRow.id, sessionRow.sessionDate, lateSeconds > 0 ? 'late' : 'present', lateSeconds, pending.id]
      );
      return this.getRecordForSession(sessionRow.id, identity.userId, connection, true);
    }

    await connection.query(
      `INSERT INTO attendance_records
       (session_id, attendance_date, user_id, agent_id, username_snapshot,
        display_name_snapshot, agent_name_snapshot, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'expected')
       ON DUPLICATE KEY UPDATE updated_at = CURRENT_TIMESTAMP(3)`,
      [
        sessionRow.id,
        sessionRow.sessionDate,
        identity.userId,
        identity.agentId,
        identity.username,
        identity.displayName,
        identity.agentName
      ]
    );
    return this.getRecordForSession(sessionRow.id, identity.userId, connection, true);
  }

  async startSession(user) {
    if (user?.role !== 'gm') throw attendanceError('GM_REQUIRED', '仅总经理可设立打卡基线', 403);
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      await this.getSettings(connection, true);
      const now = new Date();
      const sessionDate = localDateKey(now);
      const existing = await this.getSessionForDate(sessionDate, connection, true);
      if (existing) {
        await connection.commit();
        return { unchanged: true, session: sessionPayload(existing), participantCount: 0 };
      }
      const [result] = await connection.query(
        `INSERT INTO attendance_sessions
         (session_date, started_at, started_by_user_id, started_by_username_snapshot,
          started_by_display_name_snapshot)
         VALUES (?, ?, ?, ?, ?)`,
        [
          sessionDate,
          now,
          Number(user.id),
          String(user.username || ''),
          String(user.displayName || user.username || '')
        ]
      );
      const [sessionRows] = await connection.query(
        `SELECT ${SESSION_SELECT} FROM attendance_sessions WHERE id = ? LIMIT 1 FOR UPDATE`,
        [result.insertId]
      );
      const sessionRow = sessionRows[0];
      const players = await this.getEligiblePlayers(connection);
      for (const identity of players) {
        await this.ensureSessionRecord(connection, sessionRow, identity);
      }
      await connection.commit();
      return { session: sessionPayload(sessionRow), participantCount: players.length };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  async endSession(user) {
    if (user?.role !== 'gm') throw attendanceError('GM_REQUIRED', '仅总经理可更新结束基线', 403);
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      await this.getSettings(connection, true);
      const sessionRow = await this.getSessionForDate(localDateKey(), connection, true);
      if (!sessionRow) throw attendanceError('NO_DAILY_BASELINE', '今日尚未设立打卡基线', 409);
      const endedAt = new Date();
      await connection.query(
        `UPDATE attendance_sessions
         SET ended_at = ?, ended_by_user_id = ?, ended_by_username_snapshot = ?,
             ended_by_display_name_snapshot = ?, updated_at = CURRENT_TIMESTAMP(3)
         WHERE id = ?`,
        [
          endedAt,
          Number(user.id),
          String(user.username || ''),
          String(user.displayName || user.username || ''),
          sessionRow.id
        ]
      );
      const players = await this.getEligiblePlayers(connection);
      for (const identity of players) {
        await this.ensureSessionRecord(connection, sessionRow, identity);
      }
      const [recordRows] = await connection.query(
        `SELECT ${RECORD_SELECT} FROM attendance_records WHERE session_id = ? FOR UPDATE`,
        [sessionRow.id]
      );
      for (const row of recordRows) {
        if (!row.checkInAt) {
          await connection.query(
            `UPDATE attendance_records
             SET status = 'absent', work_seconds = 0, updated_at = CURRENT_TIMESTAMP(3)
             WHERE id = ?`,
            [row.id]
          );
          continue;
        }
        const preserveManualCheckout = row.checkOutAt && row.checkOutSource === 'manual';
        const checkoutAt = preserveManualCheckout ? row.checkOutAt : endedAt;
        const effectiveStart = new Date(Math.max(new Date(row.checkInAt).getTime(), new Date(sessionRow.startedAt).getTime()));
        const effectiveEnd = new Date(Math.min(new Date(checkoutAt).getTime(), endedAt.getTime()));
        const workSeconds = secondsBetween(effectiveStart, effectiveEnd);
        await connection.query(
          `UPDATE attendance_records
           SET check_out_at = ?, checkout_source = ?, work_seconds = ?, updated_at = CURRENT_TIMESTAMP(3)
           WHERE id = ?`,
          [checkoutAt, preserveManualCheckout ? 'manual' : 'baseline', workSeconds, row.id]
        );
      }
      await connection.commit();
      return {
        session: sessionPayload({
          ...sessionRow,
          endedAt,
          endedByUserId: user.id,
          endedByUsername: user.username,
          endedByDisplayName: user.displayName || user.username
        }),
        participantCount: recordRows.length,
        absentCount: recordRows.filter(row => !row.checkInAt).length
      };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  async checkInPlayer(user) {
    if (user?.role !== 'player') throw attendanceError('PLAYER_REQUIRED', '仅特工账号使用个人打卡', 403);
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      await this.getSettings(connection, true);
      const identity = await this.getPlayerIdentity(user.id, connection, true);
      const now = new Date();
      await connection.query(
        `DELETE FROM attendance_records
         WHERE session_id IS NULL AND user_id = ? AND status = 'prechecked' AND attendance_date < ?`,
        [identity.userId, localDateKey(now)]
      );
      const dailySession = await this.getSessionForDate(localDateKey(now), connection, true);
      if (dailySession) {
        let record = await this.ensureSessionRecord(connection, dailySession, identity);
        if (record.checkInAt) {
          await connection.commit();
          return { unchanged: true, mode: dailySession.endedAt ? 'makeup' : 'session', session: sessionPayload(dailySession), record: recordPayload(record) };
        }
        const lateSeconds = lateSecondsAfter(dailySession.startedAt, now);
        await connection.query(
          `UPDATE attendance_records
           SET check_in_at = ?, status = ?, late_seconds = ?, agent_id = ?,
               username_snapshot = ?, display_name_snapshot = ?, agent_name_snapshot = ?,
               updated_at = CURRENT_TIMESTAMP(3)
           WHERE id = ?`,
          [
            now,
            lateSeconds > 0 ? 'late' : 'present',
            lateSeconds,
            identity.agentId,
            identity.username,
            identity.displayName,
            identity.agentName,
            record.id
          ]
        );
        record = await this.getRecordForSession(dailySession.id, identity.userId, connection, true);
        await connection.commit();
        return { unchanged: false, mode: dailySession.endedAt ? 'makeup' : 'session', session: sessionPayload(dailySession), record: recordPayload(record) };
      }

      const pending = await this.getPendingPrecheck(identity.userId, connection, true);
      if (pending) {
        await connection.commit();
        return { unchanged: true, mode: 'precheck', session: null, record: recordPayload(pending) };
      }
      const [result] = await connection.query(
        `INSERT INTO attendance_records
         (session_id, attendance_date, user_id, agent_id, username_snapshot,
          display_name_snapshot, agent_name_snapshot, status, check_in_at)
         VALUES (NULL, ?, ?, ?, ?, ?, ?, 'prechecked', ?)`,
        [
          localDateKey(now),
          identity.userId,
          identity.agentId,
          identity.username,
          identity.displayName,
          identity.agentName,
          now
        ]
      );
      const [rows] = await connection.query(
        `SELECT ${RECORD_SELECT} FROM attendance_records WHERE id = ? LIMIT 1`,
        [result.insertId]
      );
      await connection.commit();
      return { unchanged: false, mode: 'precheck', session: null, record: recordPayload(rows[0]) };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  async checkOutPlayer(user) {
    if (user?.role !== 'player') throw attendanceError('PLAYER_REQUIRED', '仅特工账号使用个人打卡', 403);
    const connection = await this.pool.getConnection();
    try {
      await connection.beginTransaction();
      await this.getSettings(connection, true);
      const identity = await this.getPlayerIdentity(user.id, connection, true);
      const sessionRow = await this.getSessionForDate(localDateKey(), connection, true);
      if (!sessionRow) throw attendanceError('NO_DAILY_BASELINE', '今日尚未设立打卡基线', 409);
      const record = await this.ensureSessionRecord(connection, sessionRow, identity);
      if (!record.checkInAt) throw attendanceError('CHECK_IN_REQUIRED', '请先完成上班打卡', 409);
      const now = new Date();
      const effectiveStart = new Date(Math.max(new Date(record.checkInAt).getTime(), new Date(sessionRow.startedAt).getTime()));
      const effectiveEnd = sessionRow.endedAt && new Date(sessionRow.endedAt) < now ? new Date(sessionRow.endedAt) : now;
      const workSeconds = secondsBetween(effectiveStart, effectiveEnd);
      await connection.query(
        `UPDATE attendance_records
         SET check_out_at = ?, checkout_source = 'manual', work_seconds = ?, updated_at = CURRENT_TIMESTAMP(3)
         WHERE id = ?`,
        [now, workSeconds, record.id]
      );
      const updated = await this.getRecordForSession(sessionRow.id, identity.userId, connection, true);
      await connection.commit();
      return { unchanged: false, session: sessionPayload(sessionRow), record: recordPayload(updated) };
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }

  async checkIn(user) {
    return user?.role === 'gm' ? this.startSession(user) : this.checkInPlayer(user);
  }

  async checkOut(user) {
    return user?.role === 'gm' ? this.endSession(user) : this.checkOutPlayer(user);
  }

  async getCurrentState(user) {
    const settings = await this.getSettings();
    const dailyRow = await this.getSessionForDate(localDateKey());
    const dailySession = sessionPayload(dailyRow);
    if (user?.role === 'gm') {
      return {
        role: 'gm',
        needsBinding: false,
        session: dailySession,
        record: null,
        checkInMode: dailyRow ? (dailyRow.endedAt ? 'baseline-recorded' : 'baseline-active') : 'new-day',
        canCheckIn: !dailyRow,
        canCheckOut: Boolean(dailyRow),
        settings
      };
    }

    const identity = await this.getPlayerIdentity(user?.id, this.pool, false);
    if (!identity) {
      return {
        role: 'player',
        needsBinding: true,
        session: dailySession,
        record: null,
        checkInMode: 'unavailable',
        canCheckIn: false,
        canCheckOut: false,
        settings
      };
    }

    if (dailyRow) {
      const record = await this.getRecordForSession(dailyRow.id, identity.userId);
      return {
        role: 'player',
        needsBinding: false,
        identity,
        session: dailySession,
        record: recordPayload(record),
        checkInMode: dailyRow.endedAt && !record?.checkInAt ? 'makeup' : 'session',
        canCheckIn: !record?.checkInAt,
        canCheckOut: Boolean(record?.checkInAt),
        settings
      };
    }

    const pending = await this.getPendingPrecheck(identity.userId);
    return {
      role: 'player',
      needsBinding: false,
      identity,
      session: null,
      record: recordPayload(pending),
      checkInMode: pending ? 'prechecked' : 'precheck',
      canCheckIn: !pending,
      canCheckOut: false,
      settings
    };
  }

  async getTodayDashboard() {
    const today = localDateKey();
    const players = await this.getEligiblePlayers();
    const [sessionRows] = await this.pool.query(
      `SELECT ${SESSION_SELECT} FROM attendance_sessions
       WHERE session_date = ? ORDER BY started_at DESC LIMIT 1`,
      [today]
    );
    const sessionRow = sessionRows[0] || null;
    let records = [];
    if (sessionRow) {
      const [rows] = await this.pool.query(
        `SELECT ${RECORD_SELECT} FROM attendance_records WHERE session_id = ?`,
        [sessionRow.id]
      );
      records = rows;
    } else {
      const [rows] = await this.pool.query(
        `SELECT ${RECORD_SELECT} FROM attendance_records
         WHERE session_id IS NULL AND attendance_date = ? AND status = 'prechecked'`,
        [today]
      );
      records = rows;
    }
    const byUser = new Map(records.map(row => [Number(row.userId), row]));
    return {
      date: today,
      session: sessionPayload(sessionRow),
      agents: players.map(player => ({
        ...player,
        record: recordPayload(byUser.get(player.userId)),
        checkedIn: Boolean(byUser.get(player.userId)?.checkInAt)
      }))
    };
  }

  async getPromptState(userId) {
    const identity = await this.getPlayerIdentity(userId, this.pool, false);
    if (!identity) return null;
    const dailyRow = await this.getSessionForDate(localDateKey());
    if (!dailyRow) return null;
    const record = await this.getRecordForSession(dailyRow.id, identity.userId);
    if (!record?.checkInAt) {
      return {
        kind: dailyRow.endedAt ? 'baseline-ended' : 'baseline-active',
        session: sessionPayload(dailyRow),
        message: dailyRow.endedAt
          ? '今日结束基线已经记录，但你的上班卡仍未登记，请立即补卡。'
          : '今日打卡基线已经设立，你尚未完成上班打卡。'
      };
    }
    return null;
  }

  async getHistory(user, options = {}) {
    const { month, start, end } = monthBounds(options.month);
    const page = clampInteger(options.page, 1, 100000, 1);
    const pageSize = clampInteger(options.pageSize, 5, 50, 12);
    if (user?.role === 'gm') {
      return this.getGmHistory({ month, start, end, page, pageSize });
    }
    return this.getPlayerHistory(user?.id, { month, start, end, page, pageSize });
  }

  async getGmHistory({ month, start, end, page, pageSize }) {
    const [[countRow]] = await this.pool.query(
      'SELECT COUNT(*) AS total FROM attendance_sessions WHERE started_at >= ? AND started_at < ?',
      [start, end]
    );
    const total = Number(countRow.total) || 0;
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, pages);
    const [rows] = await this.pool.query(
      `SELECT ${SESSION_SELECT},
              (SELECT COUNT(*) FROM attendance_records ar WHERE ar.session_id = s.id) AS expectedCount,
              (SELECT COUNT(*) FROM attendance_records ar WHERE ar.session_id = s.id AND ar.check_in_at IS NOT NULL) AS checkedCount,
              (SELECT COUNT(*) FROM attendance_records ar WHERE ar.session_id = s.id AND ar.status = 'late') AS lateCount,
              (SELECT COUNT(*) FROM attendance_records ar WHERE ar.session_id = s.id AND ar.status = 'absent') AS absentCount
       FROM attendance_sessions s
       WHERE s.started_at >= ? AND s.started_at < ?
       ORDER BY s.started_at DESC
       LIMIT ? OFFSET ?`,
      [start, end, pageSize, (safePage - 1) * pageSize]
    );
    const [calendarRows] = await this.pool.query(
      `SELECT DATE_FORMAT(s.session_date, '%Y-%m-%d') AS date,
              COUNT(*) AS sessionCount,
              SUM(TIMESTAMPDIFF(SECOND, s.started_at, COALESCE(s.ended_at, CURRENT_TIMESTAMP(3)))) AS workSeconds,
              SUM((SELECT COUNT(*) FROM attendance_records ar WHERE ar.session_id = s.id AND ar.status = 'late')) AS lateCount,
              SUM((SELECT COUNT(*) FROM attendance_records ar WHERE ar.session_id = s.id AND ar.status = 'absent')) AS absentCount
       FROM attendance_sessions s
       WHERE s.started_at >= ? AND s.started_at < ?
       GROUP BY s.session_date ORDER BY s.session_date`,
      [start, end]
    );
    const [[sessionStatsRow]] = await this.pool.query(
      `SELECT COUNT(*) AS sessionCount,
              COALESCE(SUM(TIMESTAMPDIFF(SECOND, started_at, COALESCE(ended_at, CURRENT_TIMESTAMP(3)))), 0) AS workSeconds
       FROM attendance_sessions WHERE started_at >= ? AND started_at < ?`,
      [start, end]
    );
    const [[recordStatsRow]] = await this.pool.query(
      `SELECT COUNT(r.id) AS expectedCount,
              COALESCE(SUM(r.check_in_at IS NOT NULL), 0) AS checkedCount,
              COALESCE(SUM(r.status = 'late'), 0) AS lateCount,
              COALESCE(SUM(r.status = 'absent'), 0) AS absentCount
       FROM attendance_records r
       INNER JOIN attendance_sessions s ON s.id = r.session_id
       WHERE s.started_at >= ? AND s.started_at < ?`,
      [start, end]
    );
    const [chartRows] = await this.pool.query(
      `SELECT id, session_date AS date,
              TIMESTAMPDIFF(SECOND, started_at, COALESCE(ended_at, CURRENT_TIMESTAMP(3))) AS workSeconds
       FROM attendance_sessions WHERE started_at >= ? AND started_at < ?
       ORDER BY started_at DESC LIMIT 8`,
      [start, end]
    );
    return {
      month,
      role: 'gm',
      entries: rows.map(row => ({
        type: 'session',
        session: sessionPayload(row),
        expectedCount: Number(row.expectedCount) || 0,
        checkedCount: Number(row.checkedCount) || 0,
        lateCount: Number(row.lateCount) || 0,
        absentCount: Number(row.absentCount) || 0
      })),
      pagination: { page: safePage, pageSize, total, pages },
      calendar: calendarRows.map(row => ({
        date: databaseDateKey(row.date),
        sessionCount: Number(row.sessionCount) || 0,
        workSeconds: Number(row.workSeconds) || 0,
        lateCount: Number(row.lateCount) || 0,
        absentCount: Number(row.absentCount) || 0
      })),
      stats: {
        sessionCount: Number(sessionStatsRow.sessionCount) || 0,
        workSeconds: Number(sessionStatsRow.workSeconds) || 0,
        expectedCount: Number(recordStatsRow.expectedCount) || 0,
        checkedCount: Number(recordStatsRow.checkedCount) || 0,
        lateCount: Number(recordStatsRow.lateCount) || 0,
        absentCount: Number(recordStatsRow.absentCount) || 0
      },
      chart: chartRows.reverse().map(row => ({
        id: String(row.id),
        date: databaseDateKey(row.date),
        workSeconds: Number(row.workSeconds) || 0
      }))
    };
  }

  async getPlayerHistory(userId, { month, start, end, page, pageSize }) {
    const identity = await this.getPlayerIdentity(userId, this.pool, false);
    if (!identity) {
      return {
        month,
        role: 'player',
        entries: [],
        pagination: { page: 1, pageSize, total: 0, pages: 1 },
        calendar: [],
        stats: { sessionCount: 0, workSeconds: 0, presentCount: 0, lateCount: 0, absentCount: 0 },
        chart: []
      };
    }
    const [[countRow]] = await this.pool.query(
      `SELECT COUNT(*) AS total
       FROM attendance_records r
       INNER JOIN attendance_sessions s ON s.id = r.session_id
       WHERE r.user_id = ? AND s.started_at >= ? AND s.started_at < ?`,
      [identity.userId, start, end]
    );
    const total = Number(countRow.total) || 0;
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, pages);
    const [rows] = await this.pool.query(
      `SELECT r.*,
              s.session_date AS sessionDate, s.started_at AS sessionStartedAt, s.ended_at AS sessionEndedAt,
              s.started_by_display_name_snapshot AS sessionStartedBy
       FROM (SELECT ${RECORD_SELECT} FROM attendance_records) r
       INNER JOIN attendance_sessions s ON s.id = r.sessionId
       WHERE r.userId = ? AND s.started_at >= ? AND s.started_at < ?
       ORDER BY s.started_at DESC LIMIT ? OFFSET ?`,
      [identity.userId, start, end, pageSize, (safePage - 1) * pageSize]
    );
    const [calendarRows] = await this.pool.query(
      `SELECT DATE_FORMAT(s.session_date, '%Y-%m-%d') AS date,
              COUNT(*) AS sessionCount,
              SUM(r.work_seconds) AS workSeconds,
              SUM(r.status = 'present') AS presentCount,
              SUM(r.status = 'late') AS lateCount,
              SUM(r.status = 'absent') AS absentCount
       FROM attendance_records r
       INNER JOIN attendance_sessions s ON s.id = r.session_id
       WHERE r.user_id = ? AND s.started_at >= ? AND s.started_at < ?
       GROUP BY s.session_date ORDER BY s.session_date`,
      [identity.userId, start, end]
    );
    const [[statsRow]] = await this.pool.query(
      `SELECT COUNT(*) AS sessionCount, COALESCE(SUM(r.work_seconds), 0) AS workSeconds,
              COALESCE(SUM(r.status = 'present'), 0) AS presentCount,
              COALESCE(SUM(r.status = 'late'), 0) AS lateCount,
              COALESCE(SUM(r.status = 'absent'), 0) AS absentCount
       FROM attendance_records r
       INNER JOIN attendance_sessions s ON s.id = r.session_id
       WHERE r.user_id = ? AND s.started_at >= ? AND s.started_at < ?`,
      [identity.userId, start, end]
    );
    const [chartRows] = await this.pool.query(
      `SELECT r.id, s.session_date AS date, r.work_seconds AS workSeconds
       FROM attendance_records r
       INNER JOIN attendance_sessions s ON s.id = r.session_id
       WHERE r.user_id = ? AND s.started_at >= ? AND s.started_at < ?
       ORDER BY s.started_at DESC LIMIT 8`,
      [identity.userId, start, end]
    );
    return {
      month,
      role: 'player',
      entries: rows.map(row => ({
        type: 'record',
        session: sessionPayload({
          id: row.sessionId,
          sessionDate: row.sessionDate,
          startedAt: row.sessionStartedAt,
          endedAt: row.sessionEndedAt,
          startedByDisplayName: row.sessionStartedBy
        }),
        record: recordPayload(row)
      })),
      pagination: { page: safePage, pageSize, total, pages },
      calendar: calendarRows.map(row => ({
        date: databaseDateKey(row.date),
        sessionCount: Number(row.sessionCount) || 0,
        workSeconds: Number(row.workSeconds) || 0,
        presentCount: Number(row.presentCount) || 0,
        lateCount: Number(row.lateCount) || 0,
        absentCount: Number(row.absentCount) || 0
      })),
      stats: {
        sessionCount: Number(statsRow.sessionCount) || 0,
        workSeconds: Number(statsRow.workSeconds) || 0,
        presentCount: Number(statsRow.presentCount) || 0,
        lateCount: Number(statsRow.lateCount) || 0,
        absentCount: Number(statsRow.absentCount) || 0
      },
      chart: chartRows.reverse().map(row => ({
        id: String(row.id),
        date: databaseDateKey(row.date),
        workSeconds: Number(row.workSeconds) || 0
      }))
    };
  }

  async getBootstrap(user, options = {}) {
    const [current, history, today] = await Promise.all([
      this.getCurrentState(user),
      this.getHistory(user, options),
      user?.role === 'gm' ? this.getTodayDashboard() : Promise.resolve(null)
    ]);
    return {
      user: {
        id: Number(user?.id),
        username: String(user?.username || ''),
        displayName: String(user?.displayName || user?.username || ''),
        role: user?.role === 'gm' ? 'gm' : 'player',
        agentId: user?.agentId || null
      },
      current,
      today,
      history
    };
  }
}

module.exports = {
  MysqlAttendanceRepository,
  attendanceError,
  localDateKey,
  monthBounds,
  recordPayload,
  sessionPayload
};
