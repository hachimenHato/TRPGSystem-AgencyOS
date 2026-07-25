const crypto = require('crypto');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

const express = require('express');
const multer = require('multer');

const { MysqlMusicRepository, musicError } = require('./mysql-music-repository');

const MUSIC_CLIENTS_ROOM = 'agency-music:clients';
const AUDIO_TYPES = new Map([
  ['.mp3', 'audio/mpeg'],
  ['.mpeg', 'audio/mpeg'],
  ['.ogg', 'audio/ogg'],
  ['.oga', 'audio/ogg'],
  ['.wav', 'audio/wav'],
  ['.m4a', 'audio/mp4'],
  ['.aac', 'audio/aac'],
  ['.flac', 'audio/flac'],
  ['.webm', 'audio/webm'],
  ['.opus', 'audio/ogg']
]);

function apiRoute(handler) {
  return async (req, res, next) => {
    try {
      await handler(req, res);
    } catch (error) {
      if (error?.statusCode && error.statusCode < 500) {
        res.status(error.statusCode).json({ error: error.message, code: error.code || 'MUSIC_ERROR' });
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
    error: error?.statusCode && error.statusCode < 500 ? error.message : '音乐控制服务暂时不可用',
    code: error?.code || 'MUSIC_ERROR'
  });
}

function actorFromUser(user) {
  return {
    id: Number(user?.id),
    username: String(user?.username || 'unknown'),
    displayName: String(user?.displayName || user?.username || '机构用户'),
    role: user?.role === 'gm' ? 'gm' : 'player'
  };
}

function normalizeUploadedName(value) {
  const source = String(value || 'audio');
  try {
    const decoded = Buffer.from(source, 'latin1').toString('utf8');
    return decoded.includes('\uFFFD') ? source : decoded;
  } catch (_error) {
    return source;
  }
}

function titleFromFileName(fileName) {
  return path.parse(String(fileName || '未命名音轨')).name.replace(/[_-]+/g, ' ').trim() || '未命名音轨';
}

async function createAgencyMusicService(options) {
  const {
    app,
    io,
    pool,
    requireAuth,
    requireGm,
    musicDirectory,
    maxFileBytes = 256 * 1024 * 1024
  } = options;
  const repository = new MysqlMusicRepository(pool);
  const musicDir = path.resolve(musicDirectory);
  const rootPrefix = `${musicDir}${path.sep}`.toLocaleLowerCase();
  const normalizedMaxFileBytes = Math.max(1024 * 1024, Number(maxFileBytes) || 256 * 1024 * 1024);
  let scanPromise = null;
  let librarySignature = '';

  await fsp.mkdir(musicDir, { recursive: true });
  await repository.init();

  function resolveMusicFile(storageKey) {
    const target = path.resolve(musicDir, String(storageKey || '').replace(/\//g, path.sep));
    const normalized = target.toLocaleLowerCase();
    if (normalized !== musicDir.toLocaleLowerCase() && !normalized.startsWith(rootPrefix)) {
      throw musicError('INVALID_MUSIC_PATH', '音乐文件路径越过了服务器音乐目录', 403);
    }
    return target;
  }

  async function walkMusicFiles(directory, files = []) {
    const entries = await fsp.readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await walkMusicFiles(absolute, files);
      } else if (entry.isFile() && AUDIO_TYPES.has(path.extname(entry.name).toLocaleLowerCase())) {
        files.push(absolute);
      }
      if (files.length >= 5000) break;
    }
    return files;
  }

  function signatureForTracks(tracks) {
    return tracks.map(track => [
      track.id,
      track.title,
      track.sourceType,
      track.byteSize,
      track.durationSeconds,
      track.sortOrder,
      track.isActive
    ].join(':')).join('|');
  }

  async function scanMusicDirectory({ broadcast = false } = {}) {
    if (scanPromise) return scanPromise;
    scanPromise = (async () => {
      const files = await walkMusicFiles(musicDir);
      const storageKeys = [];
      for (const absolute of files) {
        const stat = await fsp.stat(absolute);
        const storageKey = path.relative(musicDir, absolute).replace(/\\/g, '/');
        storageKeys.push(storageKey);
        await repository.upsertFile({
          storageKey,
          originalName: path.basename(absolute),
          title: titleFromFileName(path.basename(absolute)),
          mimeType: AUDIO_TYPES.get(path.extname(absolute).toLocaleLowerCase()),
          byteSize: stat.size,
          discoveredAutomatically: true
        });
      }
      await repository.deactivateMissingFiles(storageKeys);
      const tracks = await repository.listTracks();
      const nextSignature = signatureForTracks(tracks);
      const changed = nextSignature !== librarySignature;
      librarySignature = nextSignature;
      if (broadcast && changed) {
        io.to(MUSIC_CLIENTS_ROOM).emit('music:library:changed', { tracks, scannedAt: new Date().toISOString() });
        io.to(MUSIC_CLIENTS_ROOM).emit('music:state', {
          state: await repository.getPlaybackState(),
          forceAudioSettings: false,
          reason: 'library-scan'
        });
      }
      return { tracks, scannedFiles: files.length, changed };
    })().finally(() => {
      scanPromise = null;
    });
    return scanPromise;
  }

  await scanMusicDirectory();
  const scanTimer = setInterval(() => {
    scanMusicDirectory({ broadcast: true }).catch(error => {
      console.warn('Agency music directory scan failed:', error.message);
    });
  }, 30_000);
  scanTimer.unref?.();

  const storage = multer.diskStorage({
    destination: (_req, _file, callback) => callback(null, musicDir),
    filename: (_req, file, callback) => {
      const extension = path.extname(file.originalname || '').toLocaleLowerCase();
      callback(null, `track-${Date.now()}-${crypto.randomBytes(6).toString('hex')}${extension}`);
    }
  });
  const upload = multer({
    storage,
    limits: { fileSize: normalizedMaxFileBytes, files: 64 },
    fileFilter: (_req, file, callback) => {
      const extension = path.extname(file.originalname || '').toLocaleLowerCase();
      if (!AUDIO_TYPES.has(extension)) {
        callback(musicError('UNSUPPORTED_AUDIO', '仅支持 MP3、OGG、WAV、M4A、AAC、FLAC、WebM 或 Opus 音频'));
        return;
      }
      callback(null, true);
    }
  }).array('files', 64);

  async function bootstrap(user, options = {}) {
    if (options.scan) await scanMusicDirectory({ broadcast: false });
    const tracks = await repository.listTracks();
    librarySignature = signatureForTracks(tracks);
    return {
      user: actorFromUser(user),
      permissions: { manageLibrary: user?.role === 'gm', controlPlayback: user?.role === 'gm' },
      tracks,
      state: await repository.getPlaybackState(),
      limits: {
        maxFileBytes: normalizedMaxFileBytes,
        maxFilesPerUpload: 64,
        autoScanSeconds: 30
      }
    };
  }

  async function broadcastLibrary(reason) {
    const tracks = await repository.listTracks();
    librarySignature = signatureForTracks(tracks);
    io.to(MUSIC_CLIENTS_ROOM).emit('music:library:changed', {
      tracks,
      reason,
      changedAt: new Date().toISOString()
    });
    return tracks;
  }

  async function controlAndBroadcast(actor, payload = {}) {
    const command = String(payload?.command || '');
    const result = await repository.controlPlayback(actor, command, payload);
    if (!result.ignored) {
      io.to(MUSIC_CLIENTS_ROOM).emit('music:state', {
        state: result.state,
        forceAudioSettings: result.forceAudioSettings,
        reason: command,
        controlledBy: { id: actor.id, displayName: actor.displayName }
      });
    }
    return result;
  }

  app.get('/api/music/bootstrap', requireAuth, apiRoute(async (req, res) => {
    res.json(await bootstrap(req.user, { scan: req.user.role === 'gm' }));
  }));

  app.get('/api/music/state', requireAuth, apiRoute(async (_req, res) => {
    res.json({ state: await repository.getPlaybackState() });
  }));

  app.post('/api/music/control', requireAuth, requireGm, apiRoute(async (req, res) => {
    const result = await controlAndBroadcast(actorFromUser(req.user), req.body || {});
    res.json({ ok: true, ...result });
  }));

  app.post('/api/music/tracks/:id/metadata', requireAuth, apiRoute(async (req, res) => {
    const result = await repository.reportTrackDuration(req.params.id, req.body?.durationSeconds);
    if (result.playbackReset) {
      io.to(MUSIC_CLIENTS_ROOM).emit('music:state', {
        state: result.state,
        forceAudioSettings: false,
        reason: 'stale-playback-reset'
      });
    }
    res.json({ ok: true, track: result.track, state: result.state, playbackReset: result.playbackReset });
  }));

  app.post('/api/music/tracks/url', requireAuth, requireGm, apiRoute(async (req, res) => {
    const actor = actorFromUser(req.user);
    const track = await repository.createUrlTrack(actor, req.body || {});
    await repository.insertAudit(pool, 'library.urlSaved', actor, track.id, {
      title: track.title,
      urlHost: new URL(track.sourceUrl).host
    });
    await broadcastLibrary('url-saved');
    res.status(201).json({ track });
  }));

  app.post('/api/music/tracks/import', requireAuth, requireGm, apiRoute(async (req, res) => {
    const entries = Array.isArray(req.body) ? req.body : req.body?.tracks;
    const tracks = await repository.importUrlTracks(actorFromUser(req.user), entries);
    await broadcastLibrary('urls-imported');
    res.status(201).json({ tracks, count: tracks.length });
  }));

  app.post('/api/music/tracks/upload', requireAuth, requireGm, (req, res, next) => {
    upload(req, res, async uploadError => {
      if (uploadError) {
        await Promise.all((req.files || []).map(file => fsp.unlink(file.path).catch(() => {})));
        const status = uploadError.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
        res.status(status).json({ error: uploadError.message || '音乐上传失败', code: uploadError.code || 'MUSIC_UPLOAD_ERROR' });
        return;
      }
      try {
        if (!req.files?.length) throw musicError('EMPTY_MUSIC_UPLOAD', '请选择至少一个音乐文件');
        const actor = actorFromUser(req.user);
        const tracks = [];
        for (const file of req.files) {
          const originalName = normalizeUploadedName(file.originalname);
          const track = await repository.upsertFile({
            storageKey: path.relative(musicDir, file.path).replace(/\\/g, '/'),
            originalName,
            title: titleFromFileName(originalName),
            mimeType: AUDIO_TYPES.get(path.extname(file.path).toLocaleLowerCase()),
            byteSize: file.size,
            discoveredAutomatically: true
          }, actor);
          tracks.push(track);
          await repository.insertAudit(pool, 'library.fileUploaded', actor, track.id, {
            title: track.title,
            originalName,
            byteSize: file.size
          });
        }
        await broadcastLibrary('files-uploaded');
        res.status(201).json({ tracks, count: tracks.length });
      } catch (error) {
        if (error?.statusCode && error.statusCode < 500) {
          res.status(error.statusCode).json({ error: error.message, code: error.code || 'MUSIC_ERROR' });
          return;
        }
        next(error);
      }
    });
  });

  app.patch('/api/music/tracks/:id', requireAuth, requireGm, apiRoute(async (req, res) => {
    const track = await repository.updateTrack(actorFromUser(req.user), req.params.id, req.body || {});
    await broadcastLibrary('track-updated');
    res.json({ track });
  }));

  app.delete('/api/music/tracks/:id', requireAuth, requireGm, apiRoute(async (req, res) => {
    const actor = actorFromUser(req.user);
    const track = await repository.getTrack(req.params.id, { includeInactive: true });
    if (track.sourceType === 'file' && track.storageKey) {
      const target = resolveMusicFile(track.storageKey);
      await fsp.unlink(target).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
    }
    await repository.deleteTrack(actor, track.id);
    await broadcastLibrary('track-deleted');
    const state = await repository.getPlaybackState();
    io.to(MUSIC_CLIENTS_ROOM).emit('music:state', { state, forceAudioSettings: false, reason: 'track-deleted' });
    res.json({ ok: true, trackId: track.id });
  }));

  app.post('/api/music/scan', requireAuth, requireGm, apiRoute(async (req, res) => {
    const result = await scanMusicDirectory({ broadcast: true });
    await repository.insertAudit(pool, 'library.directoryScanned', actorFromUser(req.user), null, {
      scannedFiles: result.scannedFiles,
      changed: result.changed
    });
    res.json(result);
  }));

  app.get('/api/music/tracks/:id/stream', requireAuth, apiRoute(async (req, res) => {
    const track = await repository.getTrack(req.params.id);
    if (track.sourceType === 'url') {
      res.set('Cache-Control', 'private, no-store');
      res.redirect(302, track.sourceUrl);
      return;
    }
    const filePath = resolveMusicFile(track.storageKey);
    const stat = await fsp.stat(filePath).catch(error => {
      if (error.code === 'ENOENT') throw musicError('MUSIC_FILE_MISSING', '服务器上的音乐文件已不存在', 404);
      throw error;
    });
    const range = req.get('range');
    const commonHeaders = {
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, no-store',
      'Content-Type': track.mimeType || 'audio/mpeg',
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(track.originalName || track.title)}`
    };
    if (!range) {
      res.status(200).set({ ...commonHeaders, 'Content-Length': String(stat.size) });
      fs.createReadStream(filePath).pipe(res);
      return;
    }
    const match = /^bytes=(\d*)-(\d*)$/i.exec(range);
    if (!match) {
      res.status(416).set('Content-Range', `bytes */${stat.size}`).end();
      return;
    }
    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > end || start >= stat.size) {
      res.status(416).set('Content-Range', `bytes */${stat.size}`).end();
      return;
    }
    res.status(206).set({
      ...commonHeaders,
      'Content-Length': String(end - start + 1),
      'Content-Range': `bytes ${start}-${end}/${stat.size}`
    });
    fs.createReadStream(filePath, { start, end }).pipe(res);
  }));

  io.on('connection', socket => {
    socket.on('music:ready', async callback => {
      try {
        const user = actorFromUser(socket.data.user);
        socket.join(MUSIC_CLIENTS_ROOM);
        socketResponse(callback, { ok: true, ...(await bootstrap(user)) });
      } catch (error) {
        socketFailure(callback, error);
      }
    });

    socket.on('music:control', async (payload, callback) => {
      try {
        const actor = actorFromUser(socket.data.user);
        const result = await controlAndBroadcast(actor, payload || {});
        socketResponse(callback, { ok: true, ...result });
      } catch (error) {
        socketFailure(callback, error);
      }
    });
  });

  return {
    musicDirectory: musicDir,
    maxFileBytes: normalizedMaxFileBytes,
    repository,
    scanMusicDirectory
  };
}

module.exports = {
  AUDIO_TYPES,
  createAgencyMusicService
};
