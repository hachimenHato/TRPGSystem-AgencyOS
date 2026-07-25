const crypto = require('crypto');
const express = require('express');
const sharp = require('sharp');

const { renderChatMarkdown } = require('./markdown');
const { MysqlChatRepository, asId, chatError } = require('./mysql-chat-repository');

const CLIENTS_ROOM = 'triangle-chat:clients';
const channelRoom = channelId => `triangle-chat:channel:${channelId}`;
const userRoom = userId => `triangle-chat:user:${userId}`;

function apiRoute(handler) {
  return async (req, res, next) => {
    try {
      await handler(req, res);
    } catch (error) {
      if (error?.statusCode && error.statusCode < 500) {
        res.status(error.statusCode).json({ error: error.message, code: error.code || 'CHAT_ERROR' });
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
    error: error?.statusCode && error.statusCode < 500 ? error.message : '通讯服务暂时不可用',
    code: error?.code || 'CHAT_ERROR'
  });
}

function decodeHeader(value, fallback) {
  try {
    return decodeURIComponent(String(value || '')) || fallback;
  } catch (_error) {
    return fallback;
  }
}

async function normalizeImage(buffer, options = {}) {
  const isEmoji = Boolean(options.isEmoji);
  const maxInputBytes = isEmoji ? 8 * 1024 * 1024 : 10 * 1024 * 1024;
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw chatError('EMPTY_IMAGE', '请选择图片文件');
  }
  if (buffer.length > maxInputBytes) {
    throw chatError('IMAGE_TOO_LARGE', `图片不能超过 ${isEmoji ? 8 : 10} MB`, 413);
  }

  let metadata;
  try {
    metadata = await sharp(buffer, {
      animated: true,
      failOn: 'error',
      limitInputPixels: 67_108_864
    }).metadata();
  } catch (_error) {
    throw chatError('INVALID_IMAGE', '无法识别或图片文件已损坏');
  }
  const allowedFormats = new Set(['jpeg', 'png', 'webp', 'gif', 'avif']);
  if (!allowedFormats.has(metadata.format)) {
    throw chatError('UNSUPPORTED_IMAGE', '仅支持 PNG、JPG、WebP、GIF 或 AVIF 图片');
  }
  if (!metadata.width || !metadata.height) throw chatError('INVALID_IMAGE', '图片尺寸无效');

  let output = buffer;
  let contentType = `image/${metadata.format === 'jpeg' ? 'jpeg' : metadata.format}`;
  let width = Number(metadata.width);
  let height = Number(metadata.height);
  const animatedGif = metadata.format === 'gif' && Number(metadata.pages || 1) > 1;
  if (animatedGif) {
    const maxAnimatedSide = isEmoji ? 640 : 1600;
    if (width > maxAnimatedSide || height > maxAnimatedSide) {
      throw chatError('IMAGE_DIMENSIONS', `动态图片边长不能超过 ${maxAnimatedSide} 像素`);
    }
  } else {
    const maxSide = isEmoji ? 512 : 1800;
    const image = sharp(buffer, { failOn: 'error', limitInputPixels: 67_108_864 }).rotate();
    output = await image
      .resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: isEmoji ? 92 : 84, effort: 4 })
      .toBuffer();
    const outputMetadata = await sharp(output).metadata();
    contentType = 'image/webp';
    width = Number(outputMetadata.width || width);
    height = Number(outputMetadata.height || height);
  }

  return {
    buffer: output,
    contentType,
    width,
    height,
    originalName: String(options.originalName || 'image').slice(0, 255),
    contentHash: crypto.createHash('sha256').update(output).digest('hex')
  };
}

function sendStoredImage(req, res, image, fileName = 'image') {
  const etag = `"${image.contentHash || `${image.id || ''}-${new Date(image.updatedAt || 0).getTime()}`}"`;
  if (req.get('if-none-match') === etag) {
    res.status(304).end();
    return;
  }
  res.set({
    'Cache-Control': 'private, max-age=31536000, immutable',
    'Content-Type': image.contentType,
    'Content-Length': String(image.byteSize || image.imageBlob.length),
    'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    ETag: etag
  });
  res.send(image.imageBlob);
}

async function createTriangleChatService(options) {
  const {
    app,
    io,
    pool,
    requireAuth,
    requireGm
  } = options;
  const repository = new MysqlChatRepository(pool);
  await repository.init();

  const readySockets = new Map();
  const messageRate = new Map();
  const nudgeRate = new Map();

  function onlineUserIds() {
    return [...readySockets.entries()]
      .filter(([, socketIds]) => socketIds.size > 0)
      .map(([userId]) => Number(userId));
  }

  function broadcastPresence() {
    io.to(CLIENTS_ROOM).emit('chat:presence', {
      userIds: onlineUserIds(),
      changedAt: new Date().toISOString()
    });
  }

  function registerReadySocket(socket, user) {
    const key = String(user.id);
    if (!readySockets.has(key)) readySockets.set(key, new Set());
    readySockets.get(key).add(socket.id);
    socket.join(CLIENTS_ROOM);
    socket.join(userRoom(user.id));
    socket.data.chatReady = true;
    socket.data.chatUser = user;
    broadcastPresence();
  }

  function unregisterReadySocket(socket) {
    const user = socket.data.chatUser;
    if (!user) return;
    const key = String(user.id);
    const sockets = readySockets.get(key);
    sockets?.delete(socket.id);
    if (sockets?.size === 0) readySockets.delete(key);
    if (socket.data.chatChannelId && socket.data.chatTyping) {
      socket.to(channelRoom(socket.data.chatChannelId)).emit('chat:typing', {
        channelId: String(socket.data.chatChannelId),
        user,
        isTyping: false
      });
    }
    broadcastPresence();
  }

  async function ensureSocketUser(socket) {
    if (socket.data.chatUser) return socket.data.chatUser;
    const user = await repository.resolveUser(socket.data.user);
    registerReadySocket(socket, user);
    return user;
  }

  function checkMessageRate(userId) {
    const now = Date.now();
    const entries = (messageRate.get(String(userId)) || []).filter(time => now - time < 5000);
    if (entries.length >= 6) throw chatError('MESSAGE_RATE_LIMIT', '发送得太快，请稍后再试', 429);
    entries.push(now);
    messageRate.set(String(userId), entries);
  }

  async function emitChannelEvent(eventName, channelId, payload) {
    const channel = await repository.getChannel(channelId, true);
    if (channel.kind === 'direct') {
      const memberIds = await repository.getChannelMemberIds(channel.id);
      memberIds.forEach(userId => io.to(userRoom(userId)).emit(eventName, payload));
      return;
    }
    io.to(CLIENTS_ROOM).emit(eventName, payload);
  }

  app.get('/api/chat/bootstrap', requireAuth, apiRoute(async (req, res) => {
    const user = await repository.resolveUser(req.user);
    const [channels, users, emojis] = await Promise.all([
      repository.listChannels(user.id),
      repository.listUsers(),
      repository.listEmojis(user)
    ]);
    res.json({
      user,
      channels,
      users,
      emojis,
      onlineUserIds: onlineUserIds(),
      permissions: {
        manageChannels: user.role === 'gm',
        mentionEveryone: user.role === 'gm',
        recallAnyMessage: user.role === 'gm'
      },
      limits: {
        messageCharacters: 8000,
        imageBytes: 10 * 1024 * 1024,
        emojiBytes: 8 * 1024 * 1024,
        recallSeconds: 300
      }
    });
  }));

  app.get('/api/chat/unread', requireAuth, apiRoute(async (req, res) => {
    const user = await repository.resolveUser(req.user);
    res.json({ unreadTotal: await repository.getUnreadTotal(user.id) });
  }));

  app.get('/api/chat/channels/:id/messages', requireAuth, apiRoute(async (req, res) => {
    const user = await repository.resolveUser(req.user);
    res.json(await repository.listMessages(user, req.params.id, {
      before: req.query.before,
      limit: req.query.limit
    }));
  }));

  app.get('/api/chat/channels/:id/search', requireAuth, apiRoute(async (req, res) => {
    const user = await repository.resolveUser(req.user);
    const messages = await repository.searchMessages(user, req.params.id, req.query.q, req.query.limit);
    res.json({ messages, query: String(req.query.q || '') });
  }));

  app.post('/api/chat/direct/:userId', requireAuth, apiRoute(async (req, res) => {
    const user = await repository.resolveUser(req.user);
    const result = await repository.createDirectChannel(user, req.params.userId);
    result.memberIds.forEach(userId => {
      io.to(userRoom(userId)).emit('chat:channels:changed', {
        action: 'direct-opened',
        channelId: result.channel.id
      });
    });
    res.status(201).json({ channel: result.channel });
  }));

  app.post('/api/chat/channels', requireAuth, requireGm, apiRoute(async (req, res) => {
    const user = await repository.resolveUser(req.user);
    const channel = await repository.createChannel(user, req.body);
    io.to(CLIENTS_ROOM).emit('chat:channels:changed', { action: 'created', channel });
    res.status(201).json({ channel });
  }));

  app.patch('/api/chat/channels/:id', requireAuth, requireGm, apiRoute(async (req, res) => {
    const user = await repository.resolveUser(req.user);
    const channel = await repository.updateChannel(user, req.params.id, req.body);
    io.to(CLIENTS_ROOM).emit('chat:channels:changed', { action: 'updated', channel });
    res.json({ channel });
  }));

  app.delete('/api/chat/channels/:id', requireAuth, requireGm, apiRoute(async (req, res) => {
    const user = await repository.resolveUser(req.user);
    const channel = await repository.archiveChannel(user, req.params.id);
    io.to(CLIENTS_ROOM).emit('chat:channels:changed', { action: 'archived', channel });
    res.json({ ok: true, channelId: channel.id });
  }));

  app.get('/api/chat/logs', requireAuth, apiRoute(async (req, res) => {
    const user = await repository.resolveUser(req.user);
    res.json(await repository.listAuditLogs(user, {
      page: req.query.page,
      pageSize: req.query.pageSize,
      action: req.query.action,
      query: req.query.q
    }));
  }));

  app.post('/api/chat/preview', requireAuth, apiRoute(async (req, res) => {
    const body = String(req.body?.body || '').slice(0, 8000);
    res.json({ html: renderChatMarkdown(body) });
  }));

  app.post(
    '/api/chat/attachments',
    requireAuth,
    express.raw({ type: () => true, limit: '10mb' }),
    apiRoute(async (req, res) => {
      const user = await repository.resolveUser(req.user);
      const originalName = decodeHeader(req.get('x-file-name'), 'image');
      const image = await normalizeImage(req.body, { originalName });
      res.status(201).json({ attachment: await repository.saveAttachment(user, image) });
    })
  );

  app.get('/api/chat/attachments/:id', requireAuth, apiRoute(async (req, res) => {
    const user = await repository.resolveUser(req.user);
    const image = await repository.getAttachment(user, req.params.id);
    sendStoredImage(req, res, image, image.originalName || 'agency-image.webp');
  }));

  app.get('/api/chat/emojis/:id/image', requireAuth, apiRoute(async (req, res) => {
    const image = await repository.getEmojiImage(req.params.id);
    sendStoredImage(req, res, image, `emoji-${req.params.id}`);
  }));

  app.post(
    '/api/chat/emojis',
    requireAuth,
    express.raw({ type: () => true, limit: '8mb' }),
    apiRoute(async (req, res) => {
      const user = await repository.resolveUser(req.user);
      const shortcode = decodeHeader(req.get('x-emoji-shortcode'), '');
      const originalName = decodeHeader(req.get('x-file-name'), 'emoji');
      const image = await normalizeImage(req.body, { isEmoji: true, originalName });
      const emoji = await repository.createEmoji(user, shortcode, image);
      io.to(CLIENTS_ROOM).emit('chat:emojis:changed', { action: 'created', emoji });
      res.status(201).json({ emoji });
    })
  );

  app.put('/api/chat/emojis/:id', requireAuth, apiRoute(async (req, res) => {
    const user = await repository.resolveUser(req.user);
    const emoji = await repository.updateEmoji(user, req.params.id, req.body?.shortcode);
    io.to(CLIENTS_ROOM).emit('chat:emojis:changed', { action: 'updated', emoji });
    res.json({ emoji });
  }));

  app.delete('/api/chat/emojis/:id', requireAuth, apiRoute(async (req, res) => {
    const user = await repository.resolveUser(req.user);
    const emoji = await repository.deleteEmoji(user, req.params.id);
    io.to(CLIENTS_ROOM).emit('chat:emojis:changed', { action: 'deleted', emoji });
    res.json({ ok: true, emoji });
  }));

  io.on('connection', socket => {
    socket.on('chat:ready', async callback => {
      try {
        const user = await ensureSocketUser(socket);
        socketResponse(callback, {
          ok: true,
          user,
          onlineUserIds: onlineUserIds(),
          unreadTotal: await repository.getUnreadTotal(user.id)
        });
      } catch (error) {
        socketFailure(callback, error);
      }
    });

    socket.on('chat:join', async (payload, callback) => {
      try {
        const user = await ensureSocketUser(socket);
        const channel = await repository.getAccessibleChannel(user.id, payload?.channelId);
        if (socket.data.chatChannelId) socket.leave(channelRoom(socket.data.chatChannelId));
        socket.data.chatChannelId = channel.id;
        socket.data.chatTyping = false;
        socket.join(channelRoom(channel.id));
        socketResponse(callback, { ok: true, channel, user });
      } catch (error) {
        socketFailure(callback, error);
      }
    });

    socket.on('chat:message:send', async (payload, callback) => {
      try {
        const user = await ensureSocketUser(socket);
        checkMessageRate(user.id);
        const result = await repository.createMessage(user, payload);
        await emitChannelEvent('chat:message:created', result.message.channelId, result.message);
        socketResponse(callback, { ok: true, ...result });
      } catch (error) {
        socketFailure(callback, error);
      }
    });

    socket.on('chat:message:recall', async (payload, callback) => {
      try {
        const user = await ensureSocketUser(socket);
        const result = await repository.recallMessage(user, payload?.messageId);
        await emitChannelEvent('chat:message:recalled', result.channelId, result.message);
        socketResponse(callback, { ok: true, ...result });
      } catch (error) {
        socketFailure(callback, error);
      }
    });

    socket.on('chat:reaction:toggle', async (payload, callback) => {
      try {
        const user = await ensureSocketUser(socket);
        const result = await repository.toggleReaction(user, payload?.messageId, payload?.reactionKey);
        await emitChannelEvent('chat:reaction:changed', result.channelId, result);
        socketResponse(callback, { ok: true, ...result });
      } catch (error) {
        socketFailure(callback, error);
      }
    });

    socket.on('chat:typing', async payload => {
      try {
        const user = await ensureSocketUser(socket);
        const channel = await repository.getAccessibleChannel(user.id, payload?.channelId);
        if (String(socket.data.chatChannelId || '') !== String(channel.id)) return;
        socket.data.chatTyping = Boolean(payload?.isTyping);
        socket.to(channelRoom(channel.id)).emit('chat:typing', {
          channelId: channel.id,
          user,
          isTyping: socket.data.chatTyping
        });
      } catch (_error) {
        // Typing is intentionally best-effort and never blocks composing.
      }
    });

    socket.on('chat:read', async (payload, callback) => {
      try {
        const user = await ensureSocketUser(socket);
        const result = await repository.markRead(user.id, payload?.channelId, payload?.messageId);
        socketResponse(callback, { ok: true, ...result });
      } catch (error) {
        socketFailure(callback, error);
      }
    });

    socket.on('chat:nudge', async (payload, callback) => {
      try {
        const user = await ensureSocketUser(socket);
        const targetUserId = Number(payload?.userId);
        if (!Number.isInteger(targetUserId) || targetUserId <= 0 || targetUserId === user.id) {
          throw chatError('INVALID_NUDGE_TARGET', '请选择其他在线人员');
        }
        const users = await repository.listUsers();
        const target = users.find(item => item.id === targetUserId);
        if (!target) throw chatError('USER_NOT_FOUND', '目标用户不存在', 404);
        if (!onlineUserIds().includes(targetUserId)) throw chatError('USER_OFFLINE', '对方当前不在线');
        const rateKey = `${user.id}:${targetUserId}`;
        const now = Date.now();
        if (now - Number(nudgeRate.get(rateKey) || 0) < 10000) {
          throw chatError('NUDGE_RATE_LIMIT', '震动请求过于频繁，请稍后再试', 429);
        }
        nudgeRate.set(rateKey, now);
        const channelId = asId(payload?.channelId);
        if (channelId) {
          await repository.getAccessibleChannel(user.id, channelId);
          const memberIds = await repository.getChannelMemberIds(channelId);
          if (!memberIds.includes(targetUserId)) {
            throw chatError('INVALID_NUDGE_CHANNEL', '目标用户不在当前通信线路中', 403);
          }
        }
        const event = {
          from: user,
          to: target,
          channelId,
          createdAt: new Date().toISOString()
        };
        io.to(userRoom(targetUserId)).emit('chat:nudge', event);
        await repository.insertAudit(repository.pool, 'user.nudged', user, {
          targetUserId,
          targetDisplayName: target.displayName
        }, channelId);
        socketResponse(callback, { ok: true, event });
      } catch (error) {
        socketFailure(callback, error);
      }
    });

    socket.on('disconnect', () => unregisterReadySocket(socket));
  });

  return {
    repository,
    getOnlineUserIds: onlineUserIds
  };
}

module.exports = {
  createTriangleChatService
};
