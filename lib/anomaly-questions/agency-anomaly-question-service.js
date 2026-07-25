const {
  MysqlAnomalyQuestionRepository,
  anomalyQuestionError
} = require('./mysql-anomaly-question-repository');

const userRoom = userId => `agency-anomaly-question:user:${userId}`;

function apiRoute(handler) {
  return async (req, res, next) => {
    try {
      await handler(req, res);
    } catch (error) {
      if (error?.statusCode && error.statusCode < 500) {
        res.status(error.statusCode).json({
          error: error.message,
          code: error.code || 'ANOMALY_QUESTION_ERROR'
        });
        return;
      }
      next(error);
    }
  };
}

function publicPoll(poll) {
  if (!poll) return null;
  const { tagA: _tagA, tagB: _tagB, ...safe } = poll;
  return safe;
}

function publicResolution(resolution) {
  if (!resolution) return null;
  const {
    unlockedTag: _unlockedTag,
    unlockRecipientIds: _unlockRecipientIds,
    ...safe
  } = resolution;
  return safe;
}

async function createAgencyAnomalyQuestionService({
  app,
  io,
  pool,
  dataDir,
  requireAuth,
  requireGm,
  emitDataChanged
}) {
  const repository = new MysqlAnomalyQuestionRepository(pool, { dataDir });
  await repository.init();

  function emitToUsers(userIds, eventName, payload) {
    [...new Set((userIds || []).map(Number).filter(Number.isFinite))]
      .forEach(userId => io.to(userRoom(userId)).emit(eventName, payload));
  }

  app.get('/api/anomaly-questions/template', requireAuth, requireGm, apiRoute(async (req, res) => {
    const abilityIndex = Number.parseInt(req.query.abilityIndex, 10);
    if (!String(req.query.agentId || '').trim() || !Number.isInteger(abilityIndex)) {
      throw anomalyQuestionError('TARGET_REQUIRED', '请选择目标特工和异常能力');
    }
    res.json(await repository.getLaunchTemplate(req.query.agentId, abilityIndex));
  }));

  app.post('/api/anomaly-questions/polls', requireAuth, requireGm, apiRoute(async (req, res) => {
    const result = await repository.createPoll(req.user, req.body || {});
    emitToUsers(result.recipientUserIds, 'anomalyQuestion:opened', {
      poll: publicPoll(result.poll),
      sentAt: new Date().toISOString()
    });
    res.status(201).json({ ok: true, poll: result.poll });
  }));

  app.get('/api/anomaly-questions/pending', requireAuth, apiRoute(async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    res.json(await repository.getPendingForUser(req.user.id));
  }));

  app.post('/api/anomaly-questions/polls/:id/respond', requireAuth, apiRoute(async (req, res) => {
    const result = await repository.submitAnswer(req.user, req.params.id, req.body?.answer);
    if (result.resolution) {
      emitToUsers(result.recipientUserIds, 'anomalyQuestion:resolved', {
        poll: result.poll,
        resolution: publicResolution(result.resolution),
        resolvedAt: new Date().toISOString()
      });
      if (result.resolution.newlyUnlocked) {
        emitToUsers(result.resolution.unlockRecipientIds, 'anomalyQuestion:unlocked', {
          pollId: result.poll.id,
          tag: result.resolution.unlockedTag,
          anomalyName: result.poll.anomalyName,
          abilityName: result.poll.abilityName,
          agentName: result.poll.targetAgentName,
          unlockedAt: new Date().toISOString()
        });
      }
      if (result.resolution.winningOption) emitDataChanged?.('statuses');
    }
    res.json({ ok: true, ...result });
  }));

  app.post('/api/anomaly-questions/unlock-notices/:id/acknowledge', requireAuth, apiRoute(async (req, res) => {
    res.json({ ok: true, notice: await repository.acknowledgeNotice(req.user.id, req.params.id) });
  }));

  io.on('connection', socket => {
    const userId = Number(socket.data?.user?.id);
    if (Number.isFinite(userId)) socket.join(userRoom(userId));
  });

  return { repository };
}

module.exports = {
  createAgencyAnomalyQuestionService,
  userRoom
};
