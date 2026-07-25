const crypto = require('crypto');

const multer = require('multer');
const sharp = require('sharp');

const {
  MysqlRequisitionRepository,
  requisitionError
} = require('./mysql-requisition-repository');

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_IMAGE_DIMENSION = 1600;
const ACCEPTED_IMAGE_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

function apiRoute(handler) {
  return async (req, res, next) => {
    try {
      await handler(req, res);
    } catch (error) {
      if (error?.statusCode && error.statusCode < 500) {
        res.status(error.statusCode).json({ error: error.message, code: error.code || 'REQUISITION_ERROR' });
        return;
      }
      next(error);
    }
  };
}

async function prepareItemImage(file) {
  if (!file?.buffer?.length) throw requisitionError('EMPTY_IMAGE', '请选择申领物图片');
  if (!ACCEPTED_IMAGE_MIME.has(String(file.mimetype || '').toLowerCase())) {
    throw requisitionError('UNSUPPORTED_IMAGE', '仅支持 JPEG、PNG、WebP 或 GIF 图片');
  }
  let result;
  try {
    result = await sharp(file.buffer, { limitInputPixels: 40_000_000 })
      .rotate()
      .resize({
        width: MAX_IMAGE_DIMENSION,
        height: MAX_IMAGE_DIMENSION,
        fit: 'inside',
        withoutEnlargement: true
      })
      .webp({ quality: 88, effort: 4 })
      .toBuffer({ resolveWithObject: true });
  } catch (_error) {
    throw requisitionError('INVALID_IMAGE', '图片无法解析或尺寸过大');
  }
  return {
    data: result.data,
    mimeType: 'image/webp',
    width: result.info.width,
    height: result.info.height,
    sha256: crypto.createHash('sha256').update(result.data).digest('hex')
  };
}

async function createAgencyRequisitionService(options) {
  const {
    app,
    io,
    pool,
    requireAuth,
    requireGm,
    emitDataChanged
  } = options;
  const repository = new MysqlRequisitionRepository(pool);
  await repository.init();

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { files: 1, fileSize: MAX_IMAGE_BYTES },
    fileFilter: (_req, file, callback) => {
      if (!ACCEPTED_IMAGE_MIME.has(String(file.mimetype || '').toLowerCase())) {
        callback(requisitionError('UNSUPPORTED_IMAGE', '仅支持 JPEG、PNG、WebP 或 GIF 图片'));
        return;
      }
      callback(null, true);
    }
  }).single('image');

  function broadcastCatalog(reason, itemId = null) {
    io.emit('requisition:catalogChanged', {
      reason,
      itemId,
      changedAt: new Date().toISOString()
    });
    emitDataChanged?.('items');
  }

  app.get('/api/requisitions/bootstrap', requireAuth, apiRoute(async (req, res) => {
    const [bootstrap, history] = await Promise.all([
      repository.getBootstrap(req.user),
      repository.listPurchases(req.user, { page: 1, pageSize: 8 })
    ]);
    res.json({ ...bootstrap, history });
  }));

  app.get('/api/requisitions/catalog', requireAuth, apiRoute(async (req, res) => {
    res.json(await repository.listCatalog({
      page: req.query.page,
      pageSize: req.query.pageSize,
      query: req.query.query,
      category: req.query.category,
      sourceAttribution: req.query.sourceAttribution,
      availability: req.query.availability
    }, req.user));
  }));

  app.get('/api/requisitions/purchases', requireAuth, apiRoute(async (req, res) => {
    res.json(await repository.listPurchases(req.user, {
      page: req.query.page,
      pageSize: req.query.pageSize
    }));
  }));

  app.get('/api/requisitions/items/:id/image', requireAuth, apiRoute(async (req, res) => {
    const image = await repository.getItemImage(req.params.id);
    const etag = `\"${image.sha256}\"`;
    if (req.get('if-none-match') === etag) {
      res.status(304).end();
      return;
    }
    res.set({
      'Cache-Control': 'private, max-age=86400',
      'Content-Type': image.mimeType || 'image/webp',
      'Content-Length': String(image.data.length),
      ETag: etag
    });
    res.send(image.data);
  }));

  app.get('/api/requisitions/items/:id', requireAuth, apiRoute(async (req, res) => {
    const item = await repository.getVisibleItem(req.params.id, req.user);
    if (!item) throw requisitionError('ITEM_NOT_FOUND', '申领物不存在', 404);
    res.json({ item });
  }));

  app.post('/api/requisitions/items', requireAuth, requireGm, apiRoute(async (req, res) => {
    const item = await repository.createItem(req.body || {});
    broadcastCatalog('created', item.id);
    res.status(201).json({ item });
  }));

  app.patch('/api/requisitions/items/:id', requireAuth, requireGm, apiRoute(async (req, res) => {
    const item = await repository.updateItem(req.params.id, req.body || {});
    broadcastCatalog('updated', item.id);
    res.json({ item });
  }));

  app.delete('/api/requisitions/items/:id', requireAuth, requireGm, apiRoute(async (req, res) => {
    const item = await repository.deleteItem(req.params.id);
    broadcastCatalog('deleted', item.id);
    res.json({ ok: true, item });
  }));

  app.put('/api/requisitions/items/:id/image', requireAuth, requireGm, (req, res, next) => {
    upload(req, res, async uploadError => {
      if (uploadError) {
        const status = uploadError.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
        res.status(status).json({
          error: uploadError.code === 'LIMIT_FILE_SIZE' ? '图片不能超过 8 MB' : uploadError.message,
          code: uploadError.code || 'IMAGE_UPLOAD_ERROR'
        });
        return;
      }
      try {
        const image = await prepareItemImage(req.file);
        const item = await repository.saveItemImage(req.params.id, image);
        broadcastCatalog('image-updated', item.id);
        res.json({ item });
      } catch (error) {
        if (error?.statusCode && error.statusCode < 500) {
          res.status(error.statusCode).json({ error: error.message, code: error.code || 'IMAGE_UPLOAD_ERROR' });
          return;
        }
        next(error);
      }
    });
  });

  app.delete('/api/requisitions/items/:id/image', requireAuth, requireGm, apiRoute(async (req, res) => {
    const item = await repository.deleteItemImage(req.params.id);
    broadcastCatalog('image-removed', item.id);
    res.json({ ok: true, item });
  }));

  app.post('/api/requisitions/items/:id/purchase', requireAuth, apiRoute(async (req, res) => {
    const result = await repository.purchaseItem(req.user, req.params.id, req.body?.requestToken);
    if (!result.duplicate) {
      io.emit('requisition:purchased', {
        purchaseId: result.purchase.id,
        itemId: result.purchase.itemId,
        userId: Number(req.user.id),
        purchasedAt: result.purchase.purchasedAt
      });
      emitDataChanged?.('statuses');
    }
    res.status(result.duplicate ? 200 : 201).json({ ok: true, ...result });
  }));

  return { repository };
}

module.exports = {
  MAX_IMAGE_BYTES,
  MAX_IMAGE_DIMENSION,
  createAgencyRequisitionService
};
