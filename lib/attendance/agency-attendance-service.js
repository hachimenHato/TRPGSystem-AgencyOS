const {
  MysqlAttendanceRepository,
  attendanceError
} = require('./mysql-attendance-repository');

const ATTENDANCE_CLIENTS_ROOM = 'agency-attendance:clients';

function apiRoute(handler) {
  return async (req, res, next) => {
    try {
      await handler(req, res);
    } catch (error) {
      if (error?.statusCode && error.statusCode < 500) {
        res.status(error.statusCode).json({
          error: error.message,
          code: error.code || 'ATTENDANCE_ERROR'
        });
        return;
      }
      next(error);
    }
  };
}

function socketResponse(callback, payload) {
  if (typeof callback === 'function') callback(payload);
}

function socketFailure(callback, error) {
  socketResponse(callback, {
    ok: false,
    error: error?.message || '考勤服务暂时不可用',
    code: error?.code || 'ATTENDANCE_ERROR'
  });
}

function normalizeSocketUser(socket) {
  const user = socket?.data?.user;
  if (!user?.id) throw attendanceError('AUTH_REQUIRED', '登录已失效', 401);
  return {
    id: Number(user.id),
    username: String(user.username || ''),
    displayName: String(user.displayName || user.username || ''),
    role: user.role === 'gm' ? 'gm' : 'player',
    agentId: user.agentId || null
  };
}

async function createAgencyAttendanceService({
  app,
  io,
  pool,
  requireAuth,
  requireGm
}) {
  const repository = new MysqlAttendanceRepository(pool);
  await repository.init();

  const desktopSockets = new Map();
  const reminderTimers = new Map();

  function onlineUserIds() {
    return [...new Set([...desktopSockets.values()].map(entry => Number(entry.user.id)))];
  }

  function clearReminder(socketId) {
    const timer = reminderTimers.get(socketId);
    if (timer) clearTimeout(timer);
    reminderTimers.delete(socketId);
  }

  async function emitAutomaticPrompt(socketId) {
    const entry = desktopSockets.get(socketId);
    if (!entry || entry.user.role !== 'player') return clearReminder(socketId);
    const [settings, prompt] = await Promise.all([
      repository.getSettings(),
      repository.getPromptState(entry.user.id)
    ]);
    if (!settings.remindersEnabled || !prompt) return clearReminder(socketId);
    io.to(socketId).emit('attendance:prompt', {
      ...prompt,
      manual: false,
      sentAt: new Date().toISOString()
    });
    const timer = setTimeout(() => {
      emitAutomaticPrompt(socketId).catch(error => {
        console.warn('Attendance reminder failed:', error.message);
        clearReminder(socketId);
      });
    }, settings.repeatIntervalSeconds * 1000);
    timer.unref?.();
    reminderTimers.set(socketId, timer);
  }

  async function scheduleReminder(socketId) {
    clearReminder(socketId);
    const entry = desktopSockets.get(socketId);
    if (!entry || entry.user.role !== 'player') return;
    const [settings, prompt] = await Promise.all([
      repository.getSettings(),
      repository.getPromptState(entry.user.id)
    ]);
    if (!settings.remindersEnabled || !prompt) return;
    const timer = setTimeout(() => {
      emitAutomaticPrompt(socketId).catch(error => {
        console.warn('Attendance reminder failed:', error.message);
        clearReminder(socketId);
      });
    }, settings.initialPromptDelaySeconds * 1000);
    timer.unref?.();
    reminderTimers.set(socketId, timer);
  }

  async function rescheduleAllReminders() {
    await Promise.all([...desktopSockets.keys()].map(socketId => scheduleReminder(socketId)));
  }

  function broadcastOnlineState() {
    io.to(ATTENDANCE_CLIENTS_ROOM).emit('attendance:onlineChanged', {
      onlineUserIds: onlineUserIds(),
      changedAt: new Date().toISOString()
    });
  }

  function broadcastChanged(reason, result, actor) {
    io.to(ATTENDANCE_CLIENTS_ROOM).emit('attendance:changed', {
      reason,
      session: result?.session || null,
      record: result?.record || null,
      actor: {
        id: Number(actor.id),
        displayName: String(actor.displayName || actor.username || ''),
        role: actor.role === 'gm' ? 'gm' : 'player'
      },
      changedAt: new Date().toISOString()
    });
  }

  function withOnlineState(payload) {
    const online = new Set(onlineUserIds());
    if (payload?.today?.agents) {
      payload.today.agents = payload.today.agents.map(agent => ({
        ...agent,
        online: online.has(Number(agent.userId))
      }));
    }
    return { ...payload, onlineUserIds: [...online] };
  }

  app.get('/api/attendance/bootstrap', requireAuth, apiRoute(async (req, res) => {
    const payload = await repository.getBootstrap(req.user, {
      month: req.query.month,
      page: req.query.page,
      pageSize: req.query.pageSize
    });
    res.json(withOnlineState(payload));
  }));

  app.get('/api/attendance/history', requireAuth, apiRoute(async (req, res) => {
    res.json(await repository.getHistory(req.user, {
      month: req.query.month,
      page: req.query.page,
      pageSize: req.query.pageSize
    }));
  }));

  app.get('/api/attendance/today', requireAuth, requireGm, apiRoute(async (_req, res) => {
    res.json(withOnlineState({ today: await repository.getTodayDashboard() }));
  }));

  app.post('/api/attendance/check-in', requireAuth, apiRoute(async (req, res) => {
    const result = await repository.checkIn(req.user);
    broadcastChanged(req.user.role === 'gm' ? 'session-started' : `player-${result.mode || 'check-in'}`, result, req.user);
    await rescheduleAllReminders();
    res.status(result.unchanged ? 200 : 201).json({ ok: true, ...result });
  }));

  app.post('/api/attendance/check-out', requireAuth, apiRoute(async (req, res) => {
    const result = await repository.checkOut(req.user);
    broadcastChanged(req.user.role === 'gm' ? 'session-ended' : 'player-check-out', result, req.user);
    await rescheduleAllReminders();
    res.json({ ok: true, ...result });
  }));

  app.put('/api/attendance/settings', requireAuth, requireGm, apiRoute(async (req, res) => {
    const settings = await repository.updateSettings(req.body || {}, req.user);
    io.to(ATTENDANCE_CLIENTS_ROOM).emit('attendance:settingsChanged', {
      settings,
      changedAt: new Date().toISOString()
    });
    await rescheduleAllReminders();
    res.json({ ok: true, settings });
  }));

  app.post('/api/attendance/remind', requireAuth, requireGm, apiRoute(async (req, res) => {
    const users = new Map();
    desktopSockets.forEach(entry => {
      if (entry.user.role !== 'player') return;
      const key = String(entry.user.id);
      if (!users.has(key)) users.set(key, { user: entry.user, socketIds: [] });
      users.get(key).socketIds.push(entry.socketId);
    });
    let remindedCount = 0;
    for (const entry of users.values()) {
      const prompt = await repository.getPromptState(entry.user.id);
      if (!prompt) continue;
      remindedCount += 1;
      entry.socketIds.forEach(socketId => {
        io.to(socketId).emit('attendance:prompt', {
          ...prompt,
          manual: true,
          sentBy: {
            id: Number(req.user.id),
            displayName: String(req.user.displayName || req.user.username || '')
          },
          sentAt: new Date().toISOString()
        });
      });
    }
    res.json({
      ok: true,
      remindedCount,
      onlinePlayerCount: users.size,
      skippedCount: Math.max(0, users.size - remindedCount)
    });
  }));

  io.on('connection', socket => {
    socket.on('attendance:ready', async (payload, callback) => {
      try {
        const user = normalizeSocketUser(socket);
        socket.join(ATTENDANCE_CLIENTS_ROOM);
        const surface = payload?.surface === 'desktop' ? 'desktop' : 'app';
        if (surface === 'desktop') {
          desktopSockets.set(socket.id, { socketId: socket.id, user });
          await scheduleReminder(socket.id);
          broadcastOnlineState();
        }
        socketResponse(callback, {
          ok: true,
          user,
          surface,
          onlineUserIds: onlineUserIds()
        });
      } catch (error) {
        socketFailure(callback, error);
      }
    });

    socket.on('disconnect', () => {
      if (!desktopSockets.has(socket.id)) return;
      clearReminder(socket.id);
      desktopSockets.delete(socket.id);
      broadcastOnlineState();
    });
  });

  return {
    repository,
    getOnlineUserIds: onlineUserIds,
    rescheduleAllReminders
  };
}

module.exports = {
  ATTENDANCE_CLIENTS_ROOM,
  createAgencyAttendanceService
};
