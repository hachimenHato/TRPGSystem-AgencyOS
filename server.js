require('dotenv').config();

const crypto = require('crypto');
const fs = require('fs').promises;
const http = require('http');
const path = require('path');
const { pathToFileURL } = require('url');

const bcrypt = require('bcryptjs');
const cookieParser = require('cookie-parser');
const express = require('express');
const jwt = require('jsonwebtoken');
const mysql = require('mysql2/promise');
const {
  PDFArray,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFString,
  StandardFonts,
  rgb
} = require('pdf-lib');
const sharp = require('sharp');
const { Server } = require('socket.io');
const {
  MysqlDataStore,
  normalizeMailData
} = require('./lib/mysql-data-store');
const {
  applyTableAndColumnComments,
  ensureColumn,
  foreignKeyExists
} = require('./lib/mysql-schema-utils');
const { createTriangleChatService } = require('./lib/chat/triangle-chat-service');
const { createAgencyMusicService } = require('./lib/music/agency-music-service');
const { createAgencyRequisitionService } = require('./lib/requisitions/agency-requisition-service');
const { createAgencyAttendanceService } = require('./lib/attendance/agency-attendance-service');
const { createAgencyAnomalyQuestionService } = require('./lib/anomaly-questions/agency-anomaly-question-service');

const PORT = Number(process.env.PORT || 3000);
const DEFAULT_JWT_SECRET = 'agencyos-dev-secret-change-me';
const JWT_SECRET = process.env.JWT_SECRET || DEFAULT_JWT_SECRET;
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const SIPHON_ACCESS_CODE = 'X2';

function readBooleanEnvironment(name, fallback) {
  const raw = String(process.env[name] ?? '').trim().toLowerCase();
  if (!raw) return fallback;
  if (['1', 'true', 'yes', 'on'].includes(raw)) return true;
  if (['0', 'false', 'no', 'off'].includes(raw)) return false;
  throw new Error(`${name} must be true or false`);
}

function readPublicSourceUrl(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  let parsed;
  try {
    parsed = new URL(raw);
  } catch (_error) {
    throw new Error('AGENCY_PUBLIC_SOURCE_URL must be an absolute HTTP or HTTPS URL');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('AGENCY_PUBLIC_SOURCE_URL must use HTTP or HTTPS');
  }
  return parsed.toString();
}

const AUTH_COOKIE_SECURE = readBooleanEnvironment('AGENCY_COOKIE_SECURE', IS_PRODUCTION);
const PUBLIC_SOURCE_URL = readPublicSourceUrl(process.env.AGENCY_PUBLIC_SOURCE_URL);

const ROOT_DIR = __dirname;
const DATA_DIR = path.join(ROOT_DIR, 'data');
const ASSETS_DIR = path.join(ROOT_DIR, 'assets');
const THREE_PUBLIC_DIR = path.join(ROOT_DIR, 'node_modules', 'three');
const RAPIER_PUBLIC_DIR = path.join(ROOT_DIR, 'node_modules', '@dimforge', 'rapier3d-compat');
const GM_EDITOR_PUBLIC_DIR = path.join(ROOT_DIR, 'gm-editor', 'public');
const CAREER_PUBLIC_DIR = path.join(ROOT_DIR, 'triangle_soft', 'dist');
const MANUAL_PUBLIC_DIR = path.join(ROOT_DIR, 'pdfbook');
const ACTION_BOARD_PUBLIC_DIR = path.join(ROOT_DIR, 'action-board', 'dist');
const ACTION_BOARD_SERVER_PATH = path.join(ROOT_DIR, 'action-board', 'server-dist', 'integrated.mjs');
const TRIANGLE_CHAT_PUBLIC_DIR = path.join(ROOT_DIR, 'triangle-chat');
const REQUISITIONS_PUBLIC_DIR = path.join(ROOT_DIR, 'requisitions');
const ATTENDANCE_PUBLIC_DIR = path.join(ROOT_DIR, 'attendance');
const HOWLER_BROWSER_PATH = path.join(ROOT_DIR, 'node_modules', 'howler', 'dist', 'howler.core.min.js');
const LUCIDE_BROWSER_PATH = path.join(ROOT_DIR, 'node_modules', 'lucide', 'dist', 'umd', 'lucide.min.js');
const MUSIC_STORAGE_DIR = path.resolve(ROOT_DIR, process.env.AGENCY_MUSIC_DIR || path.join('storage', 'music'));
const MUSIC_MAX_FILE_BYTES = Number(process.env.AGENCY_MUSIC_MAX_FILE_BYTES || 256 * 1024 * 1024);
const ACTION_BOARD_MAX_ASSET_BYTES = Number(process.env.ACTION_BOARD_MAX_ASSET_BYTES || 20 * 1024 * 1024);
const MANUAL_CONFIG_PATH = path.join(MANUAL_PUBLIC_DIR, 'reader-config.json');
const MANUAL_METADATA_PATH = path.join(MANUAL_PUBLIC_DIR, 'manual-metadata.json');
const MANUAL_PDF_PATH = path.join(MANUAL_PUBLIC_DIR, 'TriangleAgency.pdf');
const MANUAL_PAGE_IMAGE_DIR = path.join(MANUAL_PUBLIC_DIR, 'page-images');
const USERS_SEED_PATH = path.join(DATA_DIR, 'users.seed.json');
const REQUIRED_BUILD_ARTIFACTS = [
  path.join(CAREER_PUBLIC_DIR, 'index.html'),
  path.join(ACTION_BOARD_PUBLIC_DIR, 'index.html'),
  ACTION_BOARD_SERVER_PATH
];
const DATA_RESOURCE_FILES = {
  statuses: 'statuses.json',
  items: 'items.json',
  mission: 'mission.json',
  inMail: 'inMail.json',
  siphon: 'siphon.json',
  'arc-reference': 'arc-reference.json',
  'career-reference': 'career-reference.json',
  missionNotes: 'missionNotes.json',
  currentMission: 'currentMission.json'
};

const manualDocumentCache = new Map();
let manualConfigSnapshot = null;
let manualMetadataPromise = null;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, Number(value) || 0));
}

async function readManualConfig() {
  const stat = await fs.stat(MANUAL_CONFIG_PATH);
  if (manualConfigSnapshot?.mtimeMs === stat.mtimeMs) return manualConfigSnapshot;

  const raw = await fs.readFile(MANUAL_CONFIG_PATH, 'utf8');
  const config = JSON.parse(raw);
  manualConfigSnapshot = {
    config,
    hash: crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16),
    mtimeMs: stat.mtimeMs
  };
  manualDocumentCache.clear();
  return manualConfigSnapshot;
}

function displayPageToPhysical(displayPage, pageNumberStart) {
  return Number(displayPage) - Number(pageNumberStart || 1) + 1;
}

function getManualAccessBounds(config) {
  const access = config.manualAccess || {};
  const pageNumberStart = Number(config.pageNumberStart || 1);
  const gmRange = access.gmOnlyDisplayPages || { from: 140, to: 201 };
  return {
    gmFrom: displayPageToPhysical(gmRange.from, pageNumberStart),
    gmTo: displayPageToPhysical(gmRange.to, pageNumberStart),
    highWallFrom: displayPageToPhysical(access.highWallDisplayPageStart || 202, pageNumberStart),
    physicalPageCount: Math.max(1, Number(access.physicalPageCount || 308))
  };
}

function getUnlockedHighWallTags(agent, config) {
  if (!agent) return new Set();
  const access = config.manualAccess || {};
  const slotMap = access.trackTagSlots || {};
  const tracks = agent.wallTracks || {};
  const explicitTags = [
    ...(Array.isArray(agent.manualUnlockTags) ? agent.manualUnlockTags : []),
    ...(Array.isArray(agent.unlockedHighWallTags) ? agent.unlockedHighWallTags : [])
  ];
  const unlocked = new Set(
    explicitTags.map(tag => String(tag).trim().toUpperCase()).filter(Boolean)
  );

  Object.entries(slotMap).forEach(([trackName, slots]) => {
    const marked = Math.max(0, Number.parseInt(tracks[trackName]?.marked, 10) || 0);
    Object.entries(slots || {}).forEach(([indexText, tag]) => {
      const index = Number.parseInt(indexText, 10);
      if (Number.isInteger(index) && index < marked && tag) {
        unlocked.add(String(tag).trim().toUpperCase());
      }
    });
  });
  return unlocked;
}

async function getSiphonAccess(user, store) {
  if (user?.role === 'gm') {
    return { visible: true, bypassPassword: false };
  }
  if (user?.role !== 'player' || !user.agentId) {
    return { visible: false, bypassPassword: false };
  }

  const agent = await store.data.getAgent(user.agentId);
  if (!agent || agent.disabled || String(agent.lifecycleStatus || '').trim().toLowerCase() === 'contained') {
    return { visible: false, bypassPassword: false };
  }
  const { config } = await readManualConfig();
  const hasX2Access = getUnlockedHighWallTags(agent, config).has('X2');
  return {
    visible: hasX2Access,
    bypassPassword: hasX2Access
  };
}

function normalizeManualSection(section) {
  const region = section?.region || {};
  const x = clamp(region.x, 0, 1);
  const y = clamp(region.y, 0, 1);
  return {
    tag: String(section?.tag || '').trim().toUpperCase(),
    physicalPage: Number(section?.physicalPage || 0),
    region: {
      x,
      y,
      width: clamp(region.width, 0, 1 - x),
      height: clamp(region.height, 0, 1 - y)
    }
  };
}

async function renderAuthorizedManualPage(physicalPage, sections) {
  const imagePath = path.join(MANUAL_PAGE_IMAGE_DIR, `page-${String(physicalPage).padStart(3, '0')}.jpg`);
  const input = await fs.readFile(imagePath);
  const metadata = await sharp(input).metadata();
  const width = Number(metadata.width || 0);
  const height = Number(metadata.height || 0);
  if (!width || !height) throw new Error(`Invalid manual page image: ${imagePath}`);

  const composites = await Promise.all(sections.map(async section => {
    const region = section.region;
    const left = Math.min(width - 1, Math.max(0, Math.floor(region.x * width)));
    const top = Math.min(height - 1, Math.max(0, Math.floor(region.y * height)));
    const cropWidth = Math.max(1, Math.min(width - left, Math.ceil(region.width * width)));
    const cropHeight = Math.max(1, Math.min(height - top, Math.ceil(region.height * height)));
    const segment = await sharp(input).extract({ left, top, width: cropWidth, height: cropHeight }).toBuffer();
    return { input: segment, left, top };
  }));

  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 8, g: 11, b: 15 }
    }
  }).composite(composites).jpeg({ quality: 86, chromaSubsampling: '4:4:4' }).toBuffer();
}

async function readManualMetadata() {
  if (!manualMetadataPromise) {
    manualMetadataPromise = fs.readFile(MANUAL_METADATA_PATH, 'utf8')
      .then(raw => JSON.parse(raw))
      .catch(err => {
        manualMetadataPromise = null;
        throw err;
      });
  }
  return manualMetadataPromise;
}

function manualLinkIsVisible(link, bounds, authorizedRegionsByPage) {
  const physicalPage = Number(link?.physicalPage || 0);
  if (physicalPage > 0 && physicalPage < bounds.gmFrom) return true;
  if (physicalPage < bounds.highWallFrom) return false;
  const rect = link?.rect || {};
  const centerX = Number(rect.x || 0) + Number(rect.width || 0) / 2;
  const centerYFromTop = 1 - (Number(rect.y || 0) + Number(rect.height || 0) / 2);
  return (authorizedRegionsByPage.get(physicalPage) || []).some(region => (
    centerX >= region.x
    && centerX <= region.x + region.width
    && centerYFromTop >= region.y
    && centerYFromTop <= region.y + region.height
  ));
}

function addManualLinks(pdf, links, bounds, authorizedRegionsByPage) {
  const pages = pdf.getPages();
  const context = pdf.context;
  let added = 0;
  (Array.isArray(links) ? links : []).forEach(link => {
    if (!manualLinkIsVisible(link, bounds, authorizedRegionsByPage)) return;
    const sourcePage = pages[Number(link.physicalPage) - 1];
    if (!sourcePage) return;
    const targetPage = link.targetPhysicalPage ? pages[Number(link.targetPhysicalPage) - 1] : null;
    if (!link.uri && !targetPage) return;

    const rect = link.rect || {};
    const { width, height } = sourcePage.getSize();
    const left = clamp(rect.x, 0, 1) * width;
    const bottom = clamp(rect.y, 0, 1) * height;
    const right = clamp(Number(rect.x || 0) + Number(rect.width || 0), 0, 1) * width;
    const top = clamp(Number(rect.y || 0) + Number(rect.height || 0), 0, 1) * height;
    if (right <= left || top <= bottom) return;

    const annotation = context.obj({
      Type: 'Annot',
      Subtype: 'Link',
      Rect: [left, bottom, right, top],
      Border: [0, 0, 0],
      H: 'I',
      ...(link.uri
        ? { A: context.obj({ S: 'URI', URI: PDFString.of(String(link.uri)) }) }
        : { Dest: context.obj([targetPage.ref, 'Fit']) })
    });
    const annotationRef = context.register(annotation);
    let annotations = sourcePage.node.get(PDFName.of('Annots'));
    annotations = annotations ? context.lookup(annotations, PDFArray) : context.obj([]);
    annotations.push(annotationRef);
    sourcePage.node.set(PDFName.of('Annots'), annotations);
    added += 1;
  });
  return added;
}

function filterPlayerManualOutline(items, bounds) {
  const blockedTitles = /总经理工具包|游戏高墙文件|表格与资源/;
  return (Array.isArray(items) ? items : []).flatMap(item => {
    const title = String(item?.title || '').trim();
    const physicalPage = Number(item?.physicalPage || 0);
    if (!title || blockedTitles.test(title) || physicalPage < 1 || physicalPage >= bounds.gmFrom) return [];
    return [{
      title,
      physicalPage,
      children: filterPlayerManualOutline(item.children, bounds)
    }];
  });
}

function createPlayerManualOutline(metadata, bounds, sections, unlockedTags) {
  const outline = filterPlayerManualOutline(metadata?.outline, bounds);
  const seenTags = new Set();
  const unlockedSections = sections
    .filter(section => unlockedTags.has(section.tag))
    .sort((left, right) => left.physicalPage - right.physicalPage || left.region.y - right.region.y)
    .filter(section => {
      if (seenTags.has(section.tag)) return false;
      seenTags.add(section.tag);
      return true;
    })
    .map(section => {
      return { title: `高墙 ${section.tag}`, physicalPage: section.physicalPage, children: [] };
    });
  if (unlockedSections.length) {
    outline.push({
      title: '已解锁高墙文件',
      physicalPage: unlockedSections[0].physicalPage,
      children: unlockedSections
    });
  }
  return outline;
}

function addManualOutline(pdf, outlineItems) {
  const items = Array.isArray(outlineItems) ? outlineItems : [];
  if (!items.length) return 0;
  const context = pdf.context;
  const pages = pdf.getPages();
  const rootDictionary = context.obj({ Type: 'Outlines' });
  const rootRef = context.register(rootDictionary);

  const createLevel = (levelItems, parentRef) => {
    const nodes = levelItems.map(item => {
      const targetPage = pages[Number(item.physicalPage) - 1] || pages[0];
      const dictionary = context.obj({
        Title: PDFHexString.fromText(String(item.title || '未命名书签')),
        Parent: parentRef,
        Dest: context.obj([targetPage.ref, 'Fit'])
      });
      return { item, dictionary, ref: context.register(dictionary), descendants: 0 };
    });

    nodes.forEach((node, index) => {
      if (index > 0) node.dictionary.set(PDFName.of('Prev'), nodes[index - 1].ref);
      if (index < nodes.length - 1) node.dictionary.set(PDFName.of('Next'), nodes[index + 1].ref);
      const childNodes = createLevel(Array.isArray(node.item.children) ? node.item.children : [], node.ref);
      if (childNodes.length) {
        node.dictionary.set(PDFName.of('First'), childNodes[0].ref);
        node.dictionary.set(PDFName.of('Last'), childNodes[childNodes.length - 1].ref);
        node.descendants = childNodes.reduce((total, child) => total + 1 + child.descendants, 0);
        node.dictionary.set(PDFName.of('Count'), context.obj(node.descendants));
      }
    });
    return nodes;
  };

  const topLevel = createLevel(items, rootRef);
  rootDictionary.set(PDFName.of('First'), topLevel[0].ref);
  rootDictionary.set(PDFName.of('Last'), topLevel[topLevel.length - 1].ref);
  const totalCount = topLevel.reduce((total, node) => total + 1 + node.descendants, 0);
  rootDictionary.set(PDFName.of('Count'), context.obj(totalCount));
  pdf.catalog.set(PDFName.of('Outlines'), rootRef);
  pdf.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
  return totalCount;
}

async function buildPlayerManualPdf(config, unlockedTags) {
  const output = await PDFDocument.create();
  const regularFont = await output.embedFont(StandardFonts.Helvetica);
  const boldFont = await output.embedFont(StandardFonts.HelveticaBold);
  const bounds = getManualAccessBounds(config);
  const pageCount = bounds.physicalPageCount;
  const sections = (config.manualAccess?.highWallSections || [])
    .map(normalizeManualSection)
    .filter(section => section.tag && section.physicalPage >= bounds.highWallFrom);
  const sectionsByPage = new Map();
  sections.forEach(section => {
    if (!sectionsByPage.has(section.physicalPage)) sectionsByPage.set(section.physicalPage, []);
    sectionsByPage.get(section.physicalPage).push(section);
  });

  const firstPagePath = path.join(MANUAL_PAGE_IMAGE_DIR, 'page-001.jpg');
  const firstPageMetadata = await sharp(await fs.readFile(firstPagePath)).metadata();
  const defaultWidth = Number(firstPageMetadata.width || 1132);
  const defaultHeight = Number(firstPageMetadata.height || 1600);

  const addImagePage = async imageBuffer => {
    const embeddedImage = await output.embedJpg(imageBuffer);
    const width = Number(embeddedImage.width || defaultWidth);
    const height = Number(embeddedImage.height || defaultHeight);
    const page = output.addPage([width, height]);
    page.drawImage(embeddedImage, { x: 0, y: 0, width, height });
  };

  const addRestrictedPage = (physicalPage, reason) => {
    const width = defaultWidth;
    const height = defaultHeight;
    const page = output.addPage([width, height]);
    page.drawRectangle({ x: 0, y: 0, width, height, color: rgb(0.025, 0.035, 0.048) });
    page.drawRectangle({
      x: 24,
      y: 24,
      width: width - 48,
      height: height - 48,
      borderColor: rgb(0.18, 0.42, 0.62),
      borderWidth: 1
    });
    page.drawText('TRIANGLE AGENCY', {
      x: 44,
      y: height - 66,
      size: 11,
      font: regularFont,
      color: rgb(0.48, 0.76, 0.92)
    });
    page.drawText('ACCESS RESTRICTED', {
      x: 44,
      y: height / 2 + 10,
      size: 24,
      font: boldFont,
      color: rgb(0.86, 0.16, 0.25)
    });
    page.drawText(reason, {
      x: 45,
      y: height / 2 - 18,
      size: 10,
      font: regularFont,
      color: rgb(0.72, 0.76, 0.8)
    });
    page.drawText(`DISPLAY PAGE ${physicalPage + Number(config.pageNumberStart || 1) - 1}`, {
      x: 44,
      y: 44,
      size: 8,
      font: regularFont,
      color: rgb(0.42, 0.48, 0.54)
    });
  };

  for (let physicalPage = 1; physicalPage <= pageCount; physicalPage += 1) {
    if (physicalPage < bounds.gmFrom) {
      try {
        const imagePath = path.join(MANUAL_PAGE_IMAGE_DIR, `page-${String(physicalPage).padStart(3, '0')}.jpg`);
        await addImagePage(await fs.readFile(imagePath));
      } catch (err) {
        console.warn(`Unable to load public manual page ${physicalPage}:`, err.message);
        addRestrictedPage(physicalPage, 'PUBLIC SOURCE PAGE UNAVAILABLE');
      }
      continue;
    }

    const pageSections = sectionsByPage.get(physicalPage) || [];
    const authorizedSections = pageSections.filter(section => unlockedTags.has(section.tag));
    const isGmToolkit = physicalPage >= bounds.gmFrom && physicalPage <= bounds.gmTo;
    if (isGmToolkit || physicalPage < bounds.highWallFrom || authorizedSections.length === 0) {
      addRestrictedPage(physicalPage, isGmToolkit ? 'GENERAL MANAGER TOOLKIT' : 'HIGH WALL CLEARANCE REQUIRED');
      continue;
    }

    try {
      const pageImage = await renderAuthorizedManualPage(physicalPage, authorizedSections);
      await addImagePage(pageImage);
    } catch (err) {
      console.warn(`Unable to render authorized manual page ${physicalPage}:`, err.message);
      addRestrictedPage(physicalPage, 'AUTHORIZED SOURCE IMAGE UNAVAILABLE');
    }
  }

  const authorizedRegionsByPage = new Map();
  sectionsByPage.forEach((pageSections, physicalPage) => {
    const regions = pageSections.filter(section => unlockedTags.has(section.tag)).map(section => section.region);
    if (regions.length) authorizedRegionsByPage.set(physicalPage, regions);
  });
  const metadata = await readManualMetadata();
  addManualLinks(output, metadata.links, bounds, authorizedRegionsByPage);
  addManualOutline(output, createPlayerManualOutline(metadata, bounds, sections, unlockedTags));

  output.setTitle('My Manual 1998: Professional Edition');
  output.setProducer('AgencyOS secure manual service');
  return Buffer.from(await output.save({ useObjectStreams: true, objectsPerTick: 40 }));
}

async function getPlayerManualDocument(user, store) {
  const snapshot = await readManualConfig();
  const agent = user.agentId ? await store.data.getAgent(user.agentId) : null;
  const unlockedTags = getUnlockedHighWallTags(agent, snapshot.config);
  const cacheKey = `${snapshot.hash}:${[...unlockedTags].sort().join(',') || 'no-high-wall-access'}`;
  if (manualDocumentCache.has(cacheKey)) return manualDocumentCache.get(cacheKey);

  const buildPromise = buildPlayerManualPdf(snapshot.config, unlockedTags).catch(err => {
    manualDocumentCache.delete(cacheKey);
    throw err;
  });
  manualDocumentCache.set(cacheKey, buildPromise);
  while (manualDocumentCache.size > 4) {
    const oldestKey = manualDocumentCache.keys().next().value;
    if (oldestKey === cacheKey) break;
    manualDocumentCache.delete(oldestKey);
  }
  return buildPromise;
}

async function getPersonalizedManualConfig(user, store) {
  const snapshot = await readManualConfig();
  const config = JSON.parse(JSON.stringify(snapshot.config));
  config.document = '/api/manual/document';
  config.title = '我的手册1998：专业版';
  config.trackTagSlots = JSON.parse(JSON.stringify(config.manualAccess?.trackTagSlots || {}));
  if (user.role === 'gm') return config;

  const agent = user.agentId ? await store.data.getAgent(user.agentId) : null;
  const unlockedTags = getUnlockedHighWallTags(agent, config);
  const bounds = getManualAccessBounds(config);
  const sections = (config.manualAccess?.highWallSections || []).map(normalizeManualSection);
  const authorizedPages = new Set(
    sections.filter(section => unlockedTags.has(section.tag)).map(section => section.physicalPage)
  );
  const restrictedPages = [{
    from: bounds.gmFrom,
    to: bounds.gmTo,
    title: '总经理工具包',
    message: '此区域仅向总经理开放。',
    code: 'GM CLEARANCE REQUIRED'
  }];
  for (let page = bounds.highWallFrom; page <= bounds.physicalPageCount; page += 1) {
    if (!authorizedPages.has(page)) restrictedPages.push(page);
  }
  config.restrictedPages = restrictedPages;
  config.tableOfContentsGroups = (config.tableOfContentsGroups || []).filter(group => {
    const name = String(group?.name || '');
    return !name.includes('总经理') && !(group?.pages || []).some(page => page >= bounds.gmFrom && page <= bounds.gmTo);
  });
  delete config.manualAccess;
  return config;
}

function parseSingleByteRange(rangeHeader, size) {
  if (!rangeHeader) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader).trim());
  if (!match || (!match[1] && !match[2])) return false;
  let start;
  let end;
  if (!match[1]) {
    const suffixLength = Number(match[2]);
    if (!Number.isInteger(suffixLength) || suffixLength <= 0) return false;
    start = Math.max(0, size - suffixLength);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
  }
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start >= size || end < start) return false;
  return { start, end: Math.min(end, size - 1) };
}

function sendPdfBuffer(req, res, buffer) {
  const range = parseSingleByteRange(req.get('range'), buffer.length);
  res.set({
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store',
    'Content-Disposition': 'inline; filename="TriangleAgency-secure.pdf"',
    'Content-Type': 'application/pdf'
  });
  if (range === false) {
    res.status(416).set('Content-Range', `bytes */${buffer.length}`).end();
    return;
  }
  if (range) {
    const chunk = buffer.subarray(range.start, range.end + 1);
    res.status(206).set({
      'Content-Length': String(chunk.length),
      'Content-Range': `bytes ${range.start}-${range.end}/${buffer.length}`
    });
    if (req.method === 'HEAD') res.end();
    else res.end(chunk);
    return;
  }
  res.status(200).set('Content-Length', String(buffer.length));
  if (req.method === 'HEAD') res.end();
  else res.end(buffer);
}

function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    agentId: user.agentId || null
  };
}

function signToken(user) {
  return jwt.sign(
    { sub: String(user.id), username: user.username, role: user.role },
    JWT_SECRET,
    { expiresIn: '12h' }
  );
}

function readBearerToken(req) {
  const header = (typeof req.get === 'function' ? req.get('authorization') : req.headers?.authorization) || '';
  if (header.toLowerCase().startsWith('bearer ')) return header.slice(7).trim();
  if (req.cookies?.agencyos_token) return req.cookies.agencyos_token;
  const cookieHeader = String(req.headers?.cookie || '');
  const cookie = cookieHeader
    .split(';')
    .map(part => part.trim())
    .find(part => part.startsWith('agencyos_token='));
  if (!cookie) return null;
  return decodeURIComponent(cookie.slice('agencyos_token='.length));
}

const AGENCY_EXTRA_DIE_SIDES = Object.freeze([4, 6, 8, 10, 12, 20]);

function normalizeExtraDice(value) {
  let source = value;
  if (typeof source === 'string') {
    try {
      source = JSON.parse(source);
    } catch (_error) {
      source = [];
    }
  }
  if (!Array.isArray(source)) return [];
  return source.map(item => ({
    sides: Number(item?.sides),
    value: Number(item?.value)
  })).filter(item => (
    AGENCY_EXTRA_DIE_SIDES.includes(item.sides)
    && Number.isInteger(item.value)
    && item.value >= 1
    && item.value <= item.sides
  ));
}

function normalizeDiceRoll(row) {
  const values = Array.isArray(row.values)
    ? row.values
    : String(row.values || row.diceValues || '')
      .split(',')
      .map(v => Number(v))
      .filter(v => Number.isInteger(v));
  const successCount = values.filter(v => v === 3).length;
  const rolledBy = row.rolledBy || {};
  const originalValues = Array.isArray(row.originalValues)
    ? row.originalValues
    : String(row.originalValues || row.original_values || '')
      .split(',')
      .map(v => Number(v))
      .filter(v => Number.isInteger(v));
  const previousValues = Array.isArray(row.previousValues)
    ? row.previousValues
    : String(row.previousValues || row.previous_values || '')
      .split(',')
      .map(v => Number(v))
      .filter(v => Number.isInteger(v));
  const extraDice = normalizeExtraDice(row.extraDice ?? row.extra_dice);
  const originalExtraDice = normalizeExtraDice(row.originalExtraDice ?? row.original_extra_dice);
  const previousExtraDice = normalizeExtraDice(row.previousExtraDice ?? row.previous_extra_dice);
  const intervened = Boolean(row.intervened ?? row.is_intervened);
  const storedTriple = row.isTripleSublimation ?? row.is_triple_sublimation;
  return {
    id: row.id,
    values,
    successCount,
    isTripleSublimation: intervened ? false : (storedTriple == null ? successCount === 3 : Boolean(Number(storedTriple))),
    intervened,
    originalValues,
    previousValues,
    extraDice,
    originalExtraDice,
    previousExtraDice,
    interventionCount: Number(row.interventionCount ?? row.intervention_count ?? 0),
    intervenedAt: row.intervenedAt || row.intervened_at || null,
    createdAt: row.createdAt || row.created_at,
    animationMs: row.animationMs || 2400,
    rolledBy: {
      id: row.userId ?? row.user_id ?? rolledBy.id ?? null,
      username: row.username || rolledBy.username || '',
      displayName: row.displayName || row.display_name || rolledBy.displayName || row.username || rolledBy.username || '',
      role: row.role || rolledBy.role || ''
    }
  };
}

function calculateDiceFields(values) {
  const successCount = values.filter(v => v === 3).length;
  return {
    successCount,
    isTripleSublimation: successCount === 3
  };
}

function validateDiceValues(values) {
  if (!Array.isArray(values) || values.length !== 6) {
    throw storeError('INVALID_DICE_VALUES', '需要提供 6 个骰子的点数');
  }
  const normalized = values.map(v => Number(v));
  if (!normalized.every(v => Number.isInteger(v) && v >= 1 && v <= 4)) {
    throw storeError('INVALID_DICE_VALUES', '骰子点数只能是 1 到 4 的整数');
  }
  return normalized;
}

function validateExtraDiceSides(values) {
  if (values == null) return [];
  if (!Array.isArray(values)) throw storeError('INVALID_EXTRA_DICE', '额外骰子配置格式无效');
  const requested = values.map(Number);
  if (!requested.every(value => Number.isInteger(value) && AGENCY_EXTRA_DIE_SIDES.includes(value))) {
    throw storeError('INVALID_EXTRA_DICE', '额外骰子仅支持 D4、D6、D8、D10、D12 和 D20');
  }
  if (new Set(requested).size !== requested.length) {
    throw storeError('INVALID_EXTRA_DICE', '同一种额外骰子每次只能投掷一颗');
  }
  return AGENCY_EXTRA_DIE_SIDES.filter(sides => requested.includes(sides));
}

function validateExtraDiceValues(values, expectedDice = []) {
  if (values == null) return expectedDice.map(item => ({ ...item }));
  if (!Array.isArray(values) || values.length !== expectedDice.length) {
    throw storeError('INVALID_EXTRA_DICE', '干预不能增加或移除本次掷骰的额外骰子');
  }
  const normalized = values.map(item => ({ sides: Number(item?.sides), value: Number(item?.value) }));
  const valid = normalized.every((item, index) => (
    item.sides === Number(expectedDice[index]?.sides)
    && Number.isInteger(item.value)
    && item.value >= 1
    && item.value <= item.sides
  ));
  if (!valid) throw storeError('INVALID_EXTRA_DICE', '额外骰子的点数超出对应面数范围');
  return normalized;
}

function sameDiceValues(a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, index) => Number(value) === Number(b[index]));
}

function sameExtraDice(a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => (
    Number(item?.sides) === Number(b[index]?.sides) && Number(item?.value) === Number(b[index]?.value)
  ));
}

function quoteIdentifier(identifier) {
  return `\`${String(identifier).replace(/`/g, '``')}\``;
}

async function ensureMysqlDatabase() {
  const database = process.env.MYSQL_DATABASE || 'agencyos';
  const connection = await mysql.createConnection({
    host: process.env.MYSQL_HOST || '127.0.0.1',
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || 'agencyos',
    password: process.env.MYSQL_PASSWORD || ''
  });
  try {
    await connection.query(
      `CREATE DATABASE IF NOT EXISTS ${quoteIdentifier(database)}
       DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
  } finally {
    await connection.end();
  }
}

async function agentAvailable(agentId, dataStore) {
  const statuses = await dataStore.getStatuses();
  return Array.isArray(statuses.agents) && statuses.agents.some(agent => (
    agent.id === agentId
    && agent.lifecycleStatus !== 'contained'
    && !agent.disabled
  ));
}

function makeRoll(user, extraDiceSides = []) {
  const values = Array.from({ length: 6 }, () => Math.floor(Math.random() * 4) + 1);
  const extraDice = validateExtraDiceSides(extraDiceSides).map(sides => ({
    sides,
    value: Math.floor(Math.random() * sides) + 1
  }));
  const { successCount, isTripleSublimation } = calculateDiceFields(values);
  return {
    id: crypto.randomUUID(),
    values,
    successCount,
    isTripleSublimation,
    intervened: false,
    originalValues: [],
    previousValues: [],
    extraDice,
    originalExtraDice: [],
    previousExtraDice: [],
    interventionCount: 0,
    intervenedAt: null,
    createdAt: new Date().toISOString(),
    animationMs: 2400,
    rolledBy: {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role
    }
  };
}

function storeError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

class MysqlStore {
  constructor() {
    this.pool = null;
    this.data = null;
  }

  async init() {
    await runStartupStep('MySQL database', () => ensureMysqlDatabase());
    this.pool = mysql.createPool({
      host: process.env.MYSQL_HOST || '127.0.0.1',
      port: Number(process.env.MYSQL_PORT || 3306),
      user: process.env.MYSQL_USER || 'agencyos',
      password: process.env.MYSQL_PASSWORD || '',
      database: process.env.MYSQL_DATABASE || 'agencyos',
      waitForConnections: true,
      connectionLimit: 10,
      namedPlaceholders: true
    });
    await runStartupStep('MySQL users table', () => this.pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id INT AUTO_INCREMENT PRIMARY KEY COMMENT '用户自增 ID',
        username VARCHAR(64) NOT NULL UNIQUE COMMENT '登录用户名',
        password_hash VARCHAR(255) NOT NULL COMMENT 'bcrypt 密码哈希',
        display_name VARCHAR(120) NOT NULL COMMENT '页面显示名',
        role ENUM('gm', 'player') NOT NULL DEFAULT 'player' COMMENT '用户角色：gm=总经理，player=特工玩家',
        agent_id VARCHAR(128) NULL UNIQUE COMMENT '玩家绑定的特工 ID，关联 agency_agents.id',
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) COMMENT '用户创建时间',
        updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '用户记录更新时间'
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='登录用户账号与玩家特工绑定关系';
    `));
    await runStartupStep('MySQL dice table', () => this.pool.query(`
      CREATE TABLE IF NOT EXISTS dice_rolls (
        id VARCHAR(64) PRIMARY KEY COMMENT '掷骰记录 ID',
        user_id INT NULL COMMENT '发起掷骰的用户 ID；用户删除后保留历史快照',
        username VARCHAR(64) NOT NULL COMMENT '发起人用户名快照',
        display_name VARCHAR(120) NOT NULL COMMENT '发起人显示名快照',
        role VARCHAR(16) NOT NULL COMMENT '发起人角色快照',
        dice_values VARCHAR(32) NOT NULL COMMENT '六个 D4 点数，逗号分隔',
        success_count INT NOT NULL COMMENT '点数为 3 的骰子数量',
        is_triple_sublimation TINYINT(1) NOT NULL DEFAULT 0 COMMENT '是否三重升华；干预后的记录固定为 0',
        is_intervened TINYINT(1) NOT NULL DEFAULT 0 COMMENT '是否被总经理干预过',
        original_values VARCHAR(32) NULL COMMENT '首次掷骰原始点数，逗号分隔',
        previous_values VARCHAR(32) NULL COMMENT '最近一次干预前的点数，逗号分隔',
        extra_dice JSON NULL COMMENT '本次额外多面骰的面数与权威点数',
        original_extra_dice JSON NULL COMMENT '首次干预前的额外骰子原始值',
        previous_extra_dice JSON NULL COMMENT '最近一次干预前的额外骰子值',
        intervention_count INT NOT NULL DEFAULT 0 COMMENT '干预次数',
        intervened_at DATETIME(3) NULL COMMENT '最近一次干预时间',
        created_at DATETIME(3) NOT NULL COMMENT '掷骰创建时间',
        INDEX idx_dice_rolls_created_at (created_at),
        CONSTRAINT fk_dice_rolls_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='机构骰子在线同步掷骰历史';
    `));
    await runStartupStep('MySQL dice migrations', () => this.ensureDiceColumns());
    await runStartupStep('MySQL user seed', () => this.seedUsers());
    this.data = new MysqlDataStore({ pool: this.pool, rootDir: ROOT_DIR });
    await runStartupStep('MySQL domain data', () => this.data.init());
    await runStartupStep('MySQL schema refinements', () => this.applyRuntimeSchemaRefinements());
  }

  async applyRuntimeSchemaRefinements() {
    await ensureColumn(
      this.pool,
      'users',
      'updated_at',
      `DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3) COMMENT '用户记录更新时间'`
    );

    await this.pool.query('ALTER TABLE users CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
    await this.pool.query('ALTER TABLE dice_rolls CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');

    await applyTableAndColumnComments(this.pool, 'users', '登录用户账号与玩家特工绑定关系', [
      { name: 'id', definition: 'INT NOT NULL AUTO_INCREMENT', comment: '用户自增 ID' },
      { name: 'username', definition: 'VARCHAR(64) NOT NULL', comment: '登录用户名' },
      { name: 'password_hash', definition: 'VARCHAR(255) NOT NULL', comment: 'bcrypt 密码哈希' },
      { name: 'display_name', definition: 'VARCHAR(120) NOT NULL', comment: '页面显示名' },
      { name: 'role', definition: "ENUM('gm','player') NOT NULL DEFAULT 'player'", comment: '用户角色：gm=总经理，player=特工玩家' },
      { name: 'agent_id', definition: 'VARCHAR(128) NULL', comment: '玩家绑定的特工 ID，关联 agency_agents.id' },
      { name: 'created_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)', comment: '用户创建时间' },
      { name: 'updated_at', definition: 'DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)', comment: '用户记录更新时间' }
    ]);

    await applyTableAndColumnComments(this.pool, 'dice_rolls', '机构骰子在线同步掷骰历史', [
      { name: 'id', definition: 'VARCHAR(64) NOT NULL', comment: '掷骰记录 ID' },
      { name: 'user_id', definition: 'INT NULL', comment: '发起掷骰的用户 ID；用户删除后保留历史快照' },
      { name: 'username', definition: 'VARCHAR(64) NOT NULL', comment: '发起人用户名快照' },
      { name: 'display_name', definition: 'VARCHAR(120) NOT NULL', comment: '发起人显示名快照' },
      { name: 'role', definition: 'VARCHAR(16) NOT NULL', comment: '发起人角色快照' },
      { name: 'dice_values', definition: 'VARCHAR(32) NOT NULL', comment: '六个 D4 点数，逗号分隔' },
      { name: 'success_count', definition: 'INT NOT NULL', comment: '六颗基础 D4 中点数为 3 的数量；额外骰子不计入' },
      { name: 'is_triple_sublimation', definition: 'TINYINT(1) NOT NULL DEFAULT 0', comment: '是否三重升华；干预后的记录固定为 0' },
      { name: 'is_intervened', definition: 'TINYINT(1) NOT NULL DEFAULT 0', comment: '是否被总经理干预过' },
      { name: 'original_values', definition: 'VARCHAR(32) NULL', comment: '首次掷骰原始点数，逗号分隔' },
      { name: 'previous_values', definition: 'VARCHAR(32) NULL', comment: '最近一次干预前的点数，逗号分隔' },
      { name: 'extra_dice', definition: 'JSON NULL', comment: '本次额外多面骰的面数与服务器权威点数；不参与成功数和三重升华' },
      { name: 'original_extra_dice', definition: 'JSON NULL', comment: '首次干预前的额外骰子原始面数与点数' },
      { name: 'previous_extra_dice', definition: 'JSON NULL', comment: '最近一次干预前的额外骰子面数与点数' },
      { name: 'intervention_count', definition: 'INT NOT NULL DEFAULT 0', comment: '干预次数' },
      { name: 'intervened_at', definition: 'DATETIME(3) NULL', comment: '最近一次干预时间' },
      { name: 'created_at', definition: 'DATETIME(3) NOT NULL', comment: '掷骰创建时间' }
    ]);

    await this.pool.query(`
      UPDATE users u
      LEFT JOIN agency_agents a ON u.agent_id = a.id
      SET u.agent_id = NULL
      WHERE u.agent_id IS NOT NULL AND a.id IS NULL
    `);

    if (!(await foreignKeyExists(this.pool, 'users', 'fk_users_agent'))) {
      await this.pool.query(`
        ALTER TABLE users
        ADD CONSTRAINT fk_users_agent
        FOREIGN KEY (agent_id) REFERENCES agency_agents(id)
        ON DELETE SET NULL ON UPDATE CASCADE
      `);
    }

    await this.pool.query(
      `INSERT IGNORE INTO schema_migrations (version) VALUES (?)`,
      ['agencyos-runtime-schema-v2']
    );
    await this.pool.query(
      `INSERT IGNORE INTO schema_migrations (version) VALUES (?)`,
      ['agencyos-dice-extra-v1']
    );
  }

  async ensureDiceColumns() {
    const columns = [
      ['is_intervened', 'TINYINT(1) NOT NULL DEFAULT 0'],
      ['original_values', 'VARCHAR(32) NULL'],
      ['previous_values', 'VARCHAR(32) NULL'],
      ['extra_dice', 'JSON NULL'],
      ['original_extra_dice', 'JSON NULL'],
      ['previous_extra_dice', 'JSON NULL'],
      ['intervention_count', 'INT NOT NULL DEFAULT 0'],
      ['intervened_at', 'DATETIME(3) NULL']
    ];
    for (const [name, definition] of columns) {
      const [rows] = await this.pool.query('SHOW COLUMNS FROM dice_rolls LIKE ?', [name]);
      if (rows.length === 0) {
        await this.pool.query(`ALTER TABLE dice_rolls ADD COLUMN ${name} ${definition}`);
      }
    }
  }

  async seedUsers() {
    const [[existing]] = await this.pool.query('SELECT COUNT(*) AS count FROM users');
    if (Number(existing?.count || 0) > 0) return;

    let users = [];
    try {
      const raw = await fs.readFile(USERS_SEED_PATH, 'utf8');
      const seed = JSON.parse(raw);
      users = Array.isArray(seed.users) ? seed.users : [];
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }

    const bootstrapUsername = String(process.env.AGENCY_BOOTSTRAP_GM_USERNAME || '').trim();
    const bootstrapPassword = String(process.env.AGENCY_BOOTSTRAP_GM_PASSWORD || '');
    if (bootstrapUsername || bootstrapPassword) {
      if (!bootstrapUsername || !bootstrapPassword) {
        throw new Error('AGENCY_BOOTSTRAP_GM_USERNAME and AGENCY_BOOTSTRAP_GM_PASSWORD must be set together');
      }
      users.push({
        username: bootstrapUsername,
        password: bootstrapPassword,
        displayName: String(process.env.AGENCY_BOOTSTRAP_GM_DISPLAY_NAME || '').trim() || bootstrapUsername,
        role: 'gm',
        agentId: null
      });
    }

    if (!users.length) {
      throw new Error(
        'The users table is empty. Set AGENCY_BOOTSTRAP_GM_USERNAME and '
        + 'AGENCY_BOOTSTRAP_GM_PASSWORD, or provision a local data/users.seed.json file.'
      );
    }

    for (const user of users) {
      if (!user.username || !user.password || !user.role) continue;
      const passwordHash = bcrypt.hashSync(user.password, 10);
      await this.pool.query(
        `INSERT IGNORE INTO users (username, password_hash, display_name, role, agent_id)
         VALUES (?, ?, ?, ?, ?)`,
        [
          user.username,
          passwordHash,
          user.displayName || user.username,
          user.role === 'gm' ? 'gm' : 'player',
          user.agentId || null
        ]
      );
    }
  }

  mapUser(row) {
    if (!row) return null;
    return {
      id: row.id,
      username: row.username,
      passwordHash: row.passwordHash,
      displayName: row.displayName,
      role: row.role,
      agentId: row.agentId || null
    };
  }

  async getUserByUsername(username) {
    const [rows] = await this.pool.query(
      `SELECT id, username, password_hash AS passwordHash, display_name AS displayName, role, agent_id AS agentId
       FROM users WHERE username = ? LIMIT 1`,
      [username]
    );
    return this.mapUser(rows[0]);
  }

  async getUserById(id) {
    const [rows] = await this.pool.query(
      `SELECT id, username, password_hash AS passwordHash, display_name AS displayName, role, agent_id AS agentId
       FROM users WHERE id = ? LIMIT 1`,
      [id]
    );
    return this.mapUser(rows[0]);
  }

  async listUsers() {
    const [rows] = await this.pool.query(
      `SELECT id, username, password_hash AS passwordHash, display_name AS displayName, role, agent_id AS agentId
       FROM users
       ORDER BY role ASC, display_name ASC, username ASC`
    );
    return rows.map(row => this.mapUser(row));
  }

  async createUser(payload = {}) {
    const username = String(payload.username || '').trim();
    const password = String(payload.password || '');
    const displayName = String(payload.displayName || payload.display_name || username).trim();
    const role = payload.role === 'gm' ? 'gm' : 'player';
    const agentId = role === 'player' && payload.agentId ? String(payload.agentId).trim() : null;
    if (!username || !password) throw storeError('INVALID_USER', '用户名和密码不能为空');
    const passwordHash = bcrypt.hashSync(password, 10);
    try {
      const [result] = await this.pool.query(
        `INSERT INTO users (username, password_hash, display_name, role, agent_id)
         VALUES (?, ?, ?, ?, ?)`,
        [username, passwordHash, displayName || username, role, agentId || null]
      );
      return this.getUserById(result.insertId);
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') throw storeError('USER_CONFLICT', '用户名或绑定特工已被占用');
      throw err;
    }
  }

  async updateUser(id, payload = {}) {
    const existing = await this.getUserById(id);
    if (!existing) return null;
    const username = String(payload.username ?? existing.username).trim();
    const displayName = String(payload.displayName ?? existing.displayName ?? username).trim();
    const role = payload.role === 'gm' ? 'gm' : 'player';
    const agentId = role === 'player' && payload.agentId ? String(payload.agentId).trim() : null;
    const password = String(payload.password || '');
    if (!username) throw storeError('INVALID_USER', '用户名不能为空');
    const fields = ['username = ?', 'display_name = ?', 'role = ?', 'agent_id = ?'];
    const values = [username, displayName || username, role, agentId || null];
    if (password) {
      fields.push('password_hash = ?');
      values.push(bcrypt.hashSync(password, 10));
    }
    values.push(id);
    try {
      await this.pool.query(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`, values);
      return this.getUserById(id);
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') throw storeError('USER_CONFLICT', '用户名或绑定特工已被占用');
      throw err;
    }
  }

  async deleteUser(id) {
    const user = await this.getUserById(id);
    if (!user) return null;
    await this.pool.query('DELETE FROM users WHERE id = ?', [id]);
    return user;
  }

  async bindAgent(userId, agentId) {
    const user = await this.getUserById(userId);
    if (!user) throw storeError('USER_NOT_FOUND', '用户不存在');
    if (user.role !== 'player') throw storeError('ROLE_FORBIDDEN', '只有玩家需要绑定特工');
    if (user.agentId && user.agentId !== agentId) throw storeError('ALREADY_BOUND', '该账号已经绑定过特工');
    const [owners] = await this.pool.query(
      'SELECT id FROM users WHERE agent_id = ? AND id <> ? LIMIT 1',
      [agentId, userId]
    );
    if (owners.length > 0) throw storeError('AGENT_BOUND', '该特工已经被其他玩家绑定');
    try {
      await this.pool.query('UPDATE users SET agent_id = ? WHERE id = ?', [agentId, userId]);
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') throw storeError('AGENT_BOUND', '该特工已经被其他玩家绑定');
      throw err;
    }
    return this.getUserById(userId);
  }

  async clearAgentBinding(userId) {
    await this.pool.query('UPDATE users SET agent_id = NULL WHERE id = ?', [userId]);
    return this.getUserById(userId);
  }

  async createDiceRoll(roll) {
    await this.pool.query(
      `INSERT INTO dice_rolls
       (id, user_id, username, display_name, role, dice_values, extra_dice,
        success_count, is_triple_sublimation, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        roll.id,
        roll.rolledBy.id,
        roll.rolledBy.username,
        roll.rolledBy.displayName,
        roll.rolledBy.role,
        roll.values.join(','),
        JSON.stringify(roll.extraDice || []),
        roll.successCount,
        roll.isTripleSublimation ? 1 : 0,
        new Date(roll.createdAt)
      ]
    );
    return roll;
  }

  async updateDiceRoll(id, values, extraDiceInput) {
    const [rows] = await this.pool.query(
      `SELECT id, user_id AS userId, username, display_name AS displayName, role,
              dice_values AS diceValues, success_count AS successCount,
              is_triple_sublimation AS isTripleSublimation,
              is_intervened AS intervened,
              original_values AS originalValues,
              previous_values AS previousValues,
              extra_dice AS extraDice,
              original_extra_dice AS originalExtraDice,
              previous_extra_dice AS previousExtraDice,
              intervention_count AS interventionCount,
              DATE_FORMAT(intervened_at, '%Y-%m-%dT%H:%i:%s.000Z') AS intervenedAt,
              DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%s.000Z') AS createdAt
       FROM dice_rolls
       WHERE id = ?
       LIMIT 1`,
      [id]
    );
    if (rows.length === 0) throw storeError('ROLL_NOT_FOUND', '未找到该掷骰记录');
    const existing = normalizeDiceRoll(rows[0]);
    const extraDice = validateExtraDiceValues(extraDiceInput, existing.extraDice);
    if (sameDiceValues(existing.values, values) && sameExtraDice(existing.extraDice, extraDice)) {
      return { ...existing, unchanged: true };
    }
    const fields = calculateDiceFields(values);
    const originalValues = existing.originalValues.length ? existing.originalValues : existing.values;
    const previousValues = existing.values;
    const originalExtraDice = existing.originalExtraDice.length ? existing.originalExtraDice : existing.extraDice;
    const previousExtraDice = existing.extraDice;
    const intervenedAt = new Date();
    await this.pool.query(
      `UPDATE dice_rolls
       SET dice_values = ?, extra_dice = ?, success_count = ?, is_triple_sublimation = ?,
            is_intervened = 1, original_values = ?, previous_values = ?,
            original_extra_dice = ?, previous_extra_dice = ?,
            intervention_count = ?, intervened_at = ?
       WHERE id = ?`,
      [
        values.join(','),
        JSON.stringify(extraDice),
        fields.successCount,
        0,
        originalValues.join(','),
        previousValues.join(','),
        JSON.stringify(originalExtraDice),
        JSON.stringify(previousExtraDice),
        Number(existing.interventionCount || 0) + 1,
        intervenedAt,
        id
      ]
    );
    return {
      ...existing,
      values,
      successCount: fields.successCount,
      isTripleSublimation: false,
      intervened: true,
      originalValues,
      previousValues,
      extraDice,
      originalExtraDice,
      previousExtraDice,
      interventionCount: Number(existing.interventionCount || 0) + 1,
      intervenedAt: intervenedAt.toISOString(),
      animationMs: 2400
    };
  }

  async clearDiceRolls() {
    await this.pool.query('DELETE FROM dice_rolls');
  }

  async listDiceRolls(limit = 30) {
    const [rows] = await this.pool.query(
      `SELECT id, user_id AS userId, username, display_name AS displayName, role,
              dice_values AS diceValues, success_count AS successCount,
              is_triple_sublimation AS isTripleSublimation,
              is_intervened AS intervened,
              original_values AS originalValues,
              previous_values AS previousValues,
              extra_dice AS extraDice,
              original_extra_dice AS originalExtraDice,
              previous_extra_dice AS previousExtraDice,
              intervention_count AS interventionCount,
              DATE_FORMAT(intervened_at, '%Y-%m-%dT%H:%i:%s.000Z') AS intervenedAt,
              DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%s.000Z') AS createdAt
       FROM dice_rolls
       ORDER BY created_at DESC
       LIMIT ?`,
      [Math.min(Math.max(Number(limit) || 30, 1), 100)]
    );
    return rows.map(normalizeDiceRoll);
  }
}

async function createStore() {
  const store = new MysqlStore();
  await store.init();
  return store;
}

async function assertRuntimeBuildArtifacts() {
  const missing = [];
  for (const artifact of REQUIRED_BUILD_ARTIFACTS) {
    try {
      await fs.access(artifact);
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
      missing.push(path.relative(ROOT_DIR, artifact));
    }
  }
  if (missing.length > 0) {
    throw new Error(`缺少运行所需构建产物：${missing.join('、')}。请先执行 npm run build。`);
  }
}

async function warnAboutOptionalRuntimeFiles() {
  try {
    await fs.access(MANUAL_PDF_PATH);
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
    console.warn('WARNING: pdfbook/TriangleAgency.pdf 未配置，手册阅读功能暂不可用。');
  }
}

function requireGm(req, res, next) {
  if (req.user?.role !== 'gm') {
    if (!req.path.startsWith('/api/') && req.method === 'GET' && req.accepts(['html', 'json']) === 'html') {
      res.status(403).send('仅总经理可访问此页面');
      return;
    }
    res.status(403).json({ error: '仅总经理可执行此操作' });
    return;
  }
  next();
}

function emitAgencyDataChanged(io, resource, eventType = 'change') {
  const file = DATA_RESOURCE_FILES[resource] || `${resource}.json`;
  io.emit('agencyData:changed', {
    file,
    resource,
    eventType,
    changedAt: new Date().toISOString()
  });
}

async function runStartupStep(label, operation) {
  const startedAt = Date.now();
  console.log(`[startup] ${label}...`);
  try {
    const result = await operation();
    console.log(`[startup] ${label} ready (${((Date.now() - startedAt) / 1000).toFixed(1)}s)`);
    return result;
  } catch (error) {
    console.error(`[startup] ${label} failed (${((Date.now() - startedAt) / 1000).toFixed(1)}s)`);
    throw error;
  }
}

async function main() {
  if (IS_PRODUCTION && JWT_SECRET === DEFAULT_JWT_SECRET) {
    throw new Error('JWT_SECRET must be set to a unique value when NODE_ENV=production');
  }
  console.log(`[startup] AgencyOS bootstrap started with ${process.version}`);
  await runStartupStep('Runtime artifacts', async () => {
    await assertRuntimeBuildArtifacts();
    await warnAboutOptionalRuntimeFiles();
  });
  const store = await runStartupStep('MySQL core data', () => createStore());
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server);

  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.set({
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
      'Referrer-Policy': 'same-origin',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'SAMEORIGIN'
    });
    next();
  });
  app.use('/api/action-board/assets', express.raw({
    type: () => true,
    limit: Number.isFinite(ACTION_BOARD_MAX_ASSET_BYTES) ? ACTION_BOARD_MAX_ASSET_BYTES : 20 * 1024 * 1024
  }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.get('/api/public-config', (req, res) => {
    res.json({
      license: 'AGPL-3.0-only',
      sourceCodeUrl: PUBLIC_SOURCE_URL || null
    });
  });

  async function ensureValidAgentBinding(user) {
    if (!user || user.role !== 'player' || !user.agentId) return user;
    if (await agentAvailable(user.agentId, store.data)) return user;
    if (typeof store.clearAgentBinding === 'function') {
      return store.clearAgentBinding(user.id);
    }
    return { ...user, agentId: null };
  }

  function unauthorized(message = '登录已失效') {
    const error = new Error(message);
    error.statusCode = 401;
    return error;
  }

  async function resolveAuthenticatedAccount(req) {
    const token = readBearerToken(req);
    if (!token) throw unauthorized('请先登录');
    try {
      const payload = jwt.verify(token, JWT_SECRET);
      const user = await store.getUserById(payload.sub);
      if (!user) throw unauthorized();
      return ensureValidAgentBinding(user);
    } catch (err) {
      if (err?.statusCode === 401) throw err;
      throw unauthorized();
    }
  }

  function actionBoardUserColor(id) {
    const palette = ['#b51031', '#285a92', '#34705b', '#765600', '#6b3f78', '#8a4b2b'];
    const hash = String(id || '').split('').reduce((total, char) => ((total * 31) + char.charCodeAt(0)) >>> 0, 0);
    return palette[hash % palette.length];
  }

  async function resolveActionBoardUser(req) {
    const user = await resolveAuthenticatedAccount(req);
    let displayName = user.displayName || user.username || String(user.id);
    if (user.role === 'player' && user.agentId) {
      const statuses = await store.data.getStatuses();
      const agent = (statuses.agents || []).find(item => item.id === user.agentId);
      if (agent?.name) displayName = agent.name;
    }
    return {
      id: String(user.id),
      name: displayName,
      role: user.role === 'gm' ? 'gm' : 'player',
      color: actionBoardUserColor(user.id)
    };
  }

  async function requireAuth(req, res, next) {
    try {
      req.user = await resolveAuthenticatedAccount(req);
      next();
    } catch (err) {
      if (!req.path.startsWith('/api/') && req.method === 'GET' && req.accepts(['html', 'json']) === 'html') {
        const requestPath = new URL(req.originalUrl || req.url, 'http://agencyos.local').pathname;
        const launchByPrefix = new Map([
          ['/gm-editor', 'gmAdminWindow'],
          ['/career', 'careerWindow'],
          ['/manual', 'manualWindow'],
          ['/action-board', 'actionBoardWindow'],
          ['/triangle-chat', 'triangleChatWindow'],
          ['/requisitions', 'requisitionWindow'],
          ['/attendance', 'attendanceWindow']
        ]);
        const launch = [...launchByPrefix.entries()]
          .find(([prefix]) => requestPath === prefix || requestPath.startsWith(`${prefix}/`))?.[1];
        res.redirect(launch ? `/?launch=${encodeURIComponent(launch)}` : '/');
        return;
      }
      res.status(401).json({ error: '登录已失效' });
    }
  }

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token || socket.handshake.headers.cookie
        ?.split(';')
        .map(part => part.trim())
        .find(part => part.startsWith('agencyos_token='))
        ?.split('=')
        .slice(1)
        .join('=');
      if (!token) return next(new Error('unauthorized'));
      const payload = jwt.verify(decodeURIComponent(token), JWT_SECRET);
      const user = await store.getUserById(payload.sub);
      if (!user) return next(new Error('unauthorized'));
      socket.data.user = publicUser(await ensureValidAgentBinding(user));
      next();
    } catch (err) {
      next(new Error('unauthorized'));
    }
  });

  const actionBoardService = await runStartupStep('Action board', async () => {
    const actionBoardModule = await import(pathToFileURL(ACTION_BOARD_SERVER_PATH).href);
    return actionBoardModule.createActionBoardService({
      app,
      httpServer: server,
      pool: store.pool,
      resolveUser: resolveActionBoardUser,
      rawBodyMiddleware: (req, res, next) => next(),
      campaignId: process.env.ACTION_BOARD_CAMPAIGN_ID || 'operation-001',
      maxAssetBytes: Number.isFinite(ACTION_BOARD_MAX_ASSET_BYTES)
        ? ACTION_BOARD_MAX_ASSET_BYTES
        : 20 * 1024 * 1024
    });
  });

  const triangleChatService = await runStartupStep('Triangle chat', () => createTriangleChatService({
    app,
    io,
    pool: store.pool,
    dataDir: DATA_DIR,
    requireAuth,
    requireGm
  }));

  const agencyMusicService = await runStartupStep('Music player', () => createAgencyMusicService({
    app,
    io,
    pool: store.pool,
    requireAuth,
    requireGm,
    musicDirectory: MUSIC_STORAGE_DIR,
    maxFileBytes: Number.isFinite(MUSIC_MAX_FILE_BYTES) ? MUSIC_MAX_FILE_BYTES : 256 * 1024 * 1024
  }));

  const agencyRequisitionService = await runStartupStep('Requisition library', () => createAgencyRequisitionService({
    app,
    io,
    pool: store.pool,
    requireAuth,
    requireGm,
    emitDataChanged: resource => emitAgencyDataChanged(io, resource)
  }));

  const agencyAttendanceService = await runStartupStep('Attendance', () => createAgencyAttendanceService({
    app,
    io,
    pool: store.pool,
    requireAuth,
    requireGm
  }));

  const agencyAnomalyQuestionService = await runStartupStep('Anomaly questions', () => createAgencyAnomalyQuestionService({
    app,
    io,
    pool: store.pool,
    requireAuth,
    requireGm,
    emitDataChanged: resource => emitAgencyDataChanged(io, resource)
  }));

  app.post('/api/auth/login', async (req, res, next) => {
    try {
      const username = String(req.body?.username || '').trim();
      const password = String(req.body?.password || '');
      if (!username || !password) return res.status(400).json({ error: '请输入用户名和密码' });
      const user = await store.getUserByUsername(username);
      if (!user || !bcrypt.compareSync(password, user.passwordHash)) {
        return res.status(401).json({ error: '用户名或密码错误' });
      }
      const activeUser = await ensureValidAgentBinding(user);
      const token = signToken(user);
      res.cookie('agencyos_token', token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: AUTH_COOKIE_SECURE,
        maxAge: 12 * 60 * 60 * 1000
      });
      res.json({ token, user: publicUser(activeUser) });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/auth/session', requireAuth, (req, res) => {
    res.json({ user: publicUser(req.user) });
  });

  app.get('/api/manual/config', requireAuth, async (req, res, next) => {
    try {
      res.set('Cache-Control', 'private, no-store');
      res.json(await getPersonalizedManualConfig(req.user, store));
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/manual/tags', requireAuth, requireGm, async (req, res, next) => {
    try {
      const { config } = await readManualConfig();
      const pageNumberStart = Number(config.pageNumberStart || 1);
      const grouped = new Map();
      (config.manualAccess?.highWallSections || []).forEach(rawSection => {
        const section = normalizeManualSection(rawSection);
        if (!section.tag || !section.physicalPage) return;
        if (!grouped.has(section.tag)) grouped.set(section.tag, []);
        grouped.get(section.tag).push({
          physicalPage: section.physicalPage,
          displayPage: section.physicalPage + pageNumberStart - 1,
          region: section.region
        });
      });
      const tags = [...grouped.entries()]
        .sort(([left], [right]) => left.localeCompare(right, 'en', { numeric: true }))
        .map(([tag, sections]) => ({ tag, sections }));
      res.set('Cache-Control', 'private, no-store');
      res.json({ tags });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/manual/session', requireAuth, async (req, res, next) => {
    try {
      // DearFlip starts range requests immediately. Build the personalized copy
      // before exposing its URL so the first request receives headers at once.
      if (req.user.role !== 'gm') await getPlayerManualDocument(req.user, store);
      res.set('Cache-Control', 'private, no-store');
      res.json({ documentUrl: '/api/manual/document' });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/manual/document', requireAuth, async (req, res, next) => {
    try {
      if (req.user.role === 'gm') {
        res.set({
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'private, no-store',
          'Content-Disposition': 'inline; filename="TriangleAgency.pdf"',
          'Content-Type': 'application/pdf'
        });
        res.sendFile(MANUAL_PDF_PATH);
        return;
      }
      sendPdfBuffer(req, res, await getPlayerManualDocument(req.user, store));
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    res.clearCookie('agencyos_token', { httpOnly: true, sameSite: 'lax', secure: IS_PRODUCTION });
    res.json({ ok: true });
  });

  app.post('/api/users/me/agent', requireAuth, async (req, res, next) => {
    try {
      const agentId = String(req.body?.agentId || '').trim();
      if (!agentId) return res.status(400).json({ error: '请选择要绑定的特工' });
      if (req.user.role !== 'player') return res.status(403).json({ error: '总经理账号无需绑定特工' });
      if (!(await agentAvailable(agentId, store.data))) return res.status(404).json({ error: '未找到该特工，或该特工已被禁用' });
      const user = await store.bindAgent(req.user.id, agentId);
      res.json({ user: publicUser(user) });
    } catch (err) {
      if (['AGENT_BOUND', 'ALREADY_BOUND'].includes(err.code)) {
        res.status(409).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  app.get('/api/users', requireAuth, requireGm, async (req, res, next) => {
    try {
      const users = await store.listUsers();
      res.json({ users: users.map(publicUser) });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/users', requireAuth, requireGm, async (req, res, next) => {
    try {
      const agentId = String(req.body?.agentId || '').trim();
      if (agentId && !(await agentAvailable(agentId, store.data))) {
        return res.status(400).json({ error: '未找到该特工，或该特工已被禁用' });
      }
      const user = await store.createUser(req.body || {});
      res.status(201).json({ ok: true, user: publicUser(user) });
    } catch (err) {
      if (err.code === 'INVALID_USER') return res.status(400).json({ error: err.message });
      if (err.code === 'USER_CONFLICT') return res.status(409).json({ error: err.message });
      next(err);
    }
  });

  app.put('/api/users/:id', requireAuth, requireGm, async (req, res, next) => {
    try {
      const agentId = String(req.body?.agentId || '').trim();
      const role = req.body?.role === 'gm' ? 'gm' : 'player';
      if (agentId && role === 'player' && !(await agentAvailable(agentId, store.data))) {
        return res.status(400).json({ error: '未找到该特工，或该特工已被禁用' });
      }
      const user = await store.updateUser(req.params.id, req.body || {});
      if (!user) return res.status(404).json({ error: '用户不存在' });
      res.json({ ok: true, user: publicUser(user) });
    } catch (err) {
      if (err.code === 'INVALID_USER') return res.status(400).json({ error: err.message });
      if (err.code === 'USER_CONFLICT') return res.status(409).json({ error: err.message });
      next(err);
    }
  });

  app.delete('/api/users/:id', requireAuth, requireGm, async (req, res, next) => {
    try {
      if (String(req.params.id) === String(req.user.id)) {
        return res.status(400).json({ error: '不能删除当前登录的总经理账号' });
      }
      const user = await store.deleteUser(req.params.id);
      if (!user) return res.status(404).json({ error: '用户不存在' });
      res.json({ ok: true, user: publicUser(user) });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/siphon/access', requireAuth, async (req, res, next) => {
    try {
      res.set('Cache-Control', 'private, no-store');
      res.json(await getSiphonAccess(req.user, store));
    } catch (err) {
      next(err);
    }
  });

  async function getDataResource(resource, user) {
    if (resource === 'statuses') return store.data.getStatuses();
    if (resource === 'items') return store.data.listItems();
    if (resource === 'mission') return store.data.listMissions();
    if (resource === 'inMail') return store.data.listEmails(user?.id);
    if (resource === 'siphon') return store.data.getSiphon();
    if (resource === 'arc-reference') return store.data.getArcReference();
    if (resource === 'career-reference') {
      return store.data.getDocument('career-reference', {
        version: 1,
        stats: [],
        onboardingFields: [],
        competencyQuestions: {}
      });
    }
    return null;
  }

  app.get('/api/data/:resource', requireAuth, async (req, res, next) => {
    try {
      const resource = String(req.params.resource || '').replace(/\.json$/i, '');
      if (resource === 'siphon') {
        const access = await getSiphonAccess(req.user, store);
        if (!access.visible) return res.status(403).json({ error: '当前特工未获得 X2 文件访问权限' });
        if (req.user.role === 'gm'
          && String(req.get('x-agency-siphon-code') || '').trim().toUpperCase() !== SIPHON_ACCESS_CODE) {
          return res.status(403).json({ error: 'X2 访问密码错误' });
        }
      }
      const data = await getDataResource(resource, req.user);
      if (!data) return res.status(404).json({ error: '未找到该数据资源' });
      res.json(data);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/statuses', requireAuth, async (req, res, next) => {
    try {
      res.json(await store.data.getStatuses());
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/statuses', requireAuth, requireGm, async (req, res, next) => {
    try {
      if (typeof req.body !== 'object' || req.body === null) return res.status(400).json({ error: 'Invalid JSON structure' });
      await store.data.putStatuses(req.body);
      emitAgencyDataChanged(io, 'statuses');
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/agents/:id', requireAuth, requireGm, async (req, res, next) => {
    try {
      const payload = req.body?.agent && typeof req.body.agent === 'object' ? req.body.agent : req.body;
      if (!payload || typeof payload !== 'object') return res.status(400).json({ error: '特工数据不能为空' });
      const agent = await store.data.updateAgent(req.params.id, payload);
      if (!agent) return res.status(404).json({ error: '未找到该特工' });
      emitAgencyDataChanged(io, 'statuses');
      res.json({ ok: true, agent });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/agents', requireAuth, requireGm, async (req, res, next) => {
    try {
      const payload = req.body?.agent && typeof req.body.agent === 'object' ? req.body.agent : req.body;
      if (!payload || typeof payload !== 'object') return res.status(400).json({ error: '特工数据不能为空' });
      const agent = await store.data.createAgent(payload);
      emitAgencyDataChanged(io, 'statuses');
      res.status(201).json({ ok: true, agent });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/agents/:id', requireAuth, requireGm, async (req, res, next) => {
    try {
      const agent = await store.data.deleteAgent(req.params.id);
      if (!agent) return res.status(404).json({ error: '未找到该特工' });
      emitAgencyDataChanged(io, 'statuses');
      res.json({ ok: true, agent });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/current-mission', requireAuth, async (req, res, next) => {
    try {
      res.json({ mission: await store.data.getCurrentMission() });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/current-mission', requireAuth, requireGm, async (req, res, next) => {
    try {
      const payload = req.body?.mission && typeof req.body.mission === 'object' ? req.body.mission : req.body;
      if (!payload || typeof payload !== 'object') return res.status(400).json({ error: '当前任务数据不能为空' });
      const mission = await store.data.putCurrentMission(payload, req.user.id);
      emitAgencyDataChanged(io, 'currentMission');
      emitAgencyDataChanged(io, 'statuses');
      res.json({ ok: true, mission });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/arc-reference', requireAuth, async (req, res, next) => {
    try {
      res.json(await store.data.getArcReference());
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/items', requireAuth, async (req, res, next) => {
    try {
      res.json(await store.data.listItems());
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/items', requireAuth, requireGm, async (req, res, next) => {
    try {
      const item = await store.data.createItem(req.body || {});
      emitAgencyDataChanged(io, 'items');
      res.json({ ok: true, item });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/items', requireAuth, requireGm, async (req, res, next) => {
    try {
      const data = await store.data.replaceItems(req.body?.items || []);
      emitAgencyDataChanged(io, 'items');
      res.json({ ok: true, ...data });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/items/:id', requireAuth, async (req, res, next) => {
    try {
      const item = await store.data.getItem(req.params.id);
      if (!item) return res.status(404).json({ error: '申领物不存在' });
      res.json({ item });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/items/:id', requireAuth, requireGm, async (req, res, next) => {
    try {
      const item = await store.data.updateItem(req.params.id, req.body || {});
      if (!item) return res.status(404).json({ error: '申领物不存在' });
      emitAgencyDataChanged(io, 'items');
      res.json({ ok: true, item });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/items/:id', requireAuth, requireGm, async (req, res, next) => {
    try {
      const item = await store.data.deleteItem(req.params.id);
      if (!item) return res.status(404).json({ error: '申领物不存在' });
      emitAgencyDataChanged(io, 'items');
      res.json({ ok: true, item });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/missions', requireAuth, async (req, res, next) => {
    try {
      res.json(await store.data.listMissions());
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/missions', requireAuth, requireGm, async (req, res, next) => {
    try {
      const mission = await store.data.createMission(req.body || {});
      emitAgencyDataChanged(io, 'mission');
      res.json({ ok: true, mission });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/missions/:id', requireAuth, async (req, res, next) => {
    try {
      const mission = await store.data.getMission(req.params.id);
      if (!mission) return res.status(404).json({ error: '任务报告不存在' });
      res.json({ mission });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/missions/:id', requireAuth, requireGm, async (req, res, next) => {
    try {
      const mission = await store.data.updateMission(req.params.id, req.body || {});
      if (!mission) return res.status(404).json({ error: '任务报告不存在' });
      emitAgencyDataChanged(io, 'mission');
      res.json({ ok: true, mission });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/missions/:id', requireAuth, requireGm, async (req, res, next) => {
    try {
      const mission = await store.data.deleteMission(req.params.id);
      if (!mission) return res.status(404).json({ error: '任务报告不存在' });
      emitAgencyDataChanged(io, 'mission');
      res.json({ ok: true, mission });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/in-mail', requireAuth, async (req, res, next) => {
    try {
      res.json(await store.data.listEmails(req.user.id));
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/in-mail', requireAuth, requireGm, async (req, res, next) => {
    try {
      const data = await store.data.replaceEmails(normalizeMailData(req.body || {}).emails, req.user.id);
      emitAgencyDataChanged(io, 'inMail');
      res.json({ ok: true, ...data });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/in-mail', requireAuth, requireGm, async (req, res, next) => {
    try {
      const email = await store.data.createEmail(req.body || {}, req.user.id);
      emitAgencyDataChanged(io, 'inMail');
      res.json({ ok: true, email });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/in-mail/:id', requireAuth, requireGm, async (req, res, next) => {
    try {
      const email = await store.data.updateEmail(req.params.id, req.body || {});
      if (!email) return res.status(404).json({ error: '邮件不存在' });
      emitAgencyDataChanged(io, 'inMail');
      res.json({ ok: true, email });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/in-mail/:id', requireAuth, requireGm, async (req, res, next) => {
    try {
      const email = await store.data.deleteEmail(req.params.id);
      if (!email) return res.status(404).json({ error: '邮件不存在' });
      emitAgencyDataChanged(io, 'inMail');
      res.json({ ok: true, email });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/in-mail/:id/read', requireAuth, async (req, res, next) => {
    try {
      const email = await store.data.getEmail(req.params.id, req.user.id);
      if (!email) return res.status(404).json({ error: '邮件不存在' });
      await store.data.markEmailRead(req.params.id, req.user.id);
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/mission-notes', requireAuth, requireGm, async (req, res, next) => {
    try {
      res.json(await store.data.listMissionNotes());
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/mission-notes', requireAuth, requireGm, async (req, res, next) => {
    try {
      const note = await store.data.createMissionNote(req.body || {});
      emitAgencyDataChanged(io, 'missionNotes');
      res.json({ ok: true, note });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/mission-notes/:id', requireAuth, requireGm, async (req, res, next) => {
    try {
      const note = await store.data.getMissionNote(req.params.id);
      if (!note) return res.status(404).json({ error: 'Mission note not found' });
      res.json({ note, content: note.content });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/career/me', requireAuth, async (req, res, next) => {
    try {
      if (req.user.role !== 'player') {
        return res.json({ user: publicUser(req.user), needsBinding: true, gm: true, agent: null, draft: null, effectiveAgent: null });
      }
      if (!req.user.agentId) {
        return res.json({ user: publicUser(req.user), needsBinding: true, agent: null, draft: null, effectiveAgent: null });
      }
      const agent = await store.data.getAgent(req.user.agentId);
      if (!agent || agent.disabled || agent.lifecycleStatus === 'contained') {
        const user = await store.clearAgentBinding(req.user.id);
        return res.json({ user: publicUser(user), needsBinding: true, agent: null, draft: null, effectiveAgent: null });
      }
      const draft = await store.data.getAgentDraft(req.user.agentId);
      const effectiveAgent = draft?.payload
        ? { ...draft.payload, customTracks: Array.isArray(agent.customTracks) ? agent.customTracks : [] }
        : agent;
      res.json({
        user: publicUser(req.user),
        needsBinding: false,
        agent,
        draft,
        effectiveAgent,
        hasDraft: !!draft
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/career/me/init', requireAuth, async (req, res, next) => {
    try {
      if (req.user.role !== 'player') return res.status(403).json({ error: '仅特工可初始化职业生涯档案' });
      if (req.user.agentId) return res.status(409).json({ error: '当前账号已绑定特工' });
      const submitted = req.body?.agent && typeof req.body.agent === 'object' ? req.body.agent : {};
      const baseAgent = await store.data.createAgent({
        name: submitted.name || req.user.displayName || req.user.username || '未命名特工',
        aka: submitted.aka || req.user.username || '',
        pronouns: submitted.pronouns || submitted.人称代词 || '',
        人称代词: submitted.人称代词 || submitted.pronouns || ''
      });
      const user = await store.bindAgent(req.user.id, baseAgent.id);
      const draftPayload = {
        ...baseAgent,
        ...submitted,
        id: baseAgent.id,
        lifecycleStatus: 'active',
        disabled: false
      };
      const draft = await store.data.upsertAgentDraft(baseAgent.id, req.user.id, draftPayload);
      emitAgencyDataChanged(io, 'statuses');
      res.json({
        ok: true,
        user: publicUser(user),
        agent: baseAgent,
        draft,
        effectiveAgent: draft?.payload || baseAgent,
        hasDraft: !!draft
      });
    } catch (err) {
      if (['AGENT_BOUND', 'ALREADY_BOUND'].includes(err.code)) {
        res.status(409).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  app.put('/api/career/me/draft', requireAuth, async (req, res, next) => {
    try {
      if (req.user.role !== 'player') return res.status(403).json({ error: '仅特工可提交职业生涯审批' });
      if (!req.user.agentId) return res.status(400).json({ error: '请先绑定特工' });
      const currentAgent = await store.data.getAgent(req.user.agentId);
      if (!currentAgent) return res.status(404).json({ error: '未找到绑定特工' });
      const draft = await store.data.upsertAgentDraft(req.user.agentId, req.user.id, req.body?.agent || req.body || {});
      emitAgencyDataChanged(io, 'approvals');
      res.json({ ok: true, draft, unchanged: !draft });
    } catch (err) {
      next(err);
    }
  });

  app.patch('/api/career/me/actual', requireAuth, async (req, res, next) => {
    try {
      if (req.user.role !== 'player') return res.status(403).json({ error: '仅特工可修改自己的职业生涯记录' });
      if (!req.user.agentId) return res.status(400).json({ error: '请先绑定特工' });
      const agent = await store.data.updateAgent(req.user.agentId, req.body?.agent || req.body || {});
      if (!agent) return res.status(404).json({ error: '未找到绑定特工' });
      emitAgencyDataChanged(io, 'statuses');
      res.json({ ok: true, agent });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/agent-approvals', requireAuth, requireGm, async (req, res, next) => {
    try {
      res.json(await store.data.listAgentDrafts());
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/agent-approvals/:id/approve', requireAuth, requireGm, async (req, res, next) => {
    try {
      const result = await store.data.approveAgentDraft(req.params.id);
      if (!result) return res.status(404).json({ error: '审批记录不存在' });
      emitAgencyDataChanged(io, 'statuses');
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/agent-approvals/:id', requireAuth, requireGm, async (req, res, next) => {
    try {
      const draft = await store.data.rejectAgentDraft(req.params.id);
      if (!draft) return res.status(404).json({ error: '审批记录不存在' });
      emitAgencyDataChanged(io, 'approvals');
      res.json({ ok: true, draft });
    } catch (err) {
      next(err);
    }
  });

  app.put('/api/mission-notes/:id', requireAuth, requireGm, async (req, res, next) => {
    try {
      const note = await store.data.updateMissionNote(req.params.id, req.body || {});
      if (!note) return res.status(404).json({ error: 'Mission note not found' });
      emitAgencyDataChanged(io, 'missionNotes');
      res.json({ ok: true, note });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/mission-notes/:id', requireAuth, requireGm, async (req, res, next) => {
    try {
      const note = await store.data.deleteMissionNote(req.params.id);
      if (!note) return res.status(404).json({ error: 'Mission note not found' });
      emitAgencyDataChanged(io, 'missionNotes');
      res.json({ ok: true, note });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/agency-dice/history', requireAuth, async (req, res, next) => {
    try {
      const limit = Math.min(Math.max(Number(req.query.limit) || 30, 1), 100);
      const rolls = await store.listDiceRolls(limit);
      res.json({ rolls });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/agency-dice/history', requireAuth, requireGm, async (req, res, next) => {
    try {
      await store.clearDiceRolls();
      io.emit('agencyDice:historyCleared', {
        clearedBy: publicUser(req.user),
        clearedAt: new Date().toISOString()
      });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/agency-dice/roll', requireAuth, async (req, res, next) => {
    try {
      const extraDiceSides = validateExtraDiceSides(req.body?.extraDiceSides);
      const roll = await store.createDiceRoll(makeRoll(publicUser(req.user), extraDiceSides));
      io.emit('agencyDice:rolled', roll);
      res.status(201).json({ roll });
    } catch (err) {
      if (err.code === 'INVALID_EXTRA_DICE') {
        res.status(400).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  app.patch('/api/agency-dice/rolls/:id', requireAuth, requireGm, async (req, res, next) => {
    try {
      const values = validateDiceValues(req.body?.values);
      const roll = await store.updateDiceRoll(req.params.id, values, req.body?.extraDice);
      if (!roll.unchanged) {
        io.emit('agencyDice:intervened', {
          roll,
          intervenedBy: publicUser(req.user)
        });
      }
      res.json({ roll, unchanged: !!roll.unchanged });
    } catch (err) {
      if (err.code === 'INVALID_DICE_VALUES' || err.code === 'INVALID_EXTRA_DICE') {
        res.status(400).json({ error: err.message });
        return;
      }
      if (err.code === 'ROLL_NOT_FOUND') {
        res.status(404).json({ error: err.message });
        return;
      }
      next(err);
    }
  });

  app.get('/api/health', async (req, res) => {
    try {
      await store.pool.query('SELECT 1');
      res.json({ ok: true, db: 'mysql' });
    } catch (err) {
      res.status(503).json({ ok: false, db: 'mysql', error: 'database_unavailable' });
    }
  });

  app.use((req, res, next) => {
    let decodedPath = req.path;
    try {
      decodedPath = decodeURIComponent(req.path);
    } catch (err) {
      res.status(400).end();
      return;
    }
    const manualPrivateAsset = decodedPath === '/manual/reader-config.json'
      || decodedPath === '/manual/manual-metadata.json'
      || decodedPath.startsWith('/manual/page-images/')
      || decodedPath.toLowerCase().endsWith('.pdf');
    if (decodedPath.startsWith('/data/')
      || decodedPath === '/pdfbook'
      || decodedPath.startsWith('/pdfbook/')
      || manualPrivateAsset
      || decodedPath === '/.env') {
      res.status(404).end();
      return;
    }
    next();
  });

  app.get('/gm-editor', (req, res, next) => {
    if (req.path === '/gm-editor') {
      res.redirect('/gm-editor/');
      return;
    }
    next();
  });
  app.use('/gm-editor', requireAuth, requireGm, express.static(GM_EDITOR_PUBLIC_DIR, { extensions: ['html'] }));

  app.get('/career', (req, res, next) => {
    if (req.path === '/career') {
      res.redirect('/career/');
      return;
    }
    next();
  });
  app.use('/career', requireAuth, express.static(CAREER_PUBLIC_DIR, { extensions: ['html'] }));

  app.get('/manual', (req, res, next) => {
    if (req.path === '/manual') {
      res.redirect('/manual/');
      return;
    }
    next();
  });
  app.use('/manual', requireAuth, express.static(MANUAL_PUBLIC_DIR, { extensions: ['html'] }));

  app.get('/action-board', (req, res, next) => {
    if (req.path === '/action-board') {
      res.redirect('/action-board/');
      return;
    }
    next();
  });
  app.use('/action-board', requireAuth, express.static(ACTION_BOARD_PUBLIC_DIR, { extensions: ['html'] }));

  app.get('/triangle-chat', (req, res, next) => {
    if (req.path === '/triangle-chat') {
      res.redirect('/triangle-chat/');
      return;
    }
    next();
  });
  app.use('/triangle-chat', requireAuth, express.static(TRIANGLE_CHAT_PUBLIC_DIR, { extensions: ['html'] }));

  app.get('/requisitions', (req, res, next) => {
    if (req.path === '/requisitions') {
      res.redirect('/requisitions/');
      return;
    }
    next();
  });
  app.use('/requisitions', requireAuth, express.static(REQUISITIONS_PUBLIC_DIR, { extensions: ['html'] }));

  app.get('/attendance', (req, res, next) => {
    if (req.path === '/attendance') {
      res.redirect('/attendance/');
      return;
    }
    next();
  });
  app.use('/attendance', requireAuth, express.static(ATTENDANCE_PUBLIC_DIR, { extensions: ['html'] }));

  app.get('/assets/vendor/howler.core.min.js', (_req, res) => {
    res.type('application/javascript').sendFile(HOWLER_BROWSER_PATH);
  });
  app.get('/assets/vendor/lucide.min.js', (_req, res) => {
    res.type('application/javascript').sendFile(LUCIDE_BROWSER_PATH);
  });

  const publicStaticOptions = {
    dotfiles: 'deny',
    fallthrough: true,
    maxAge: IS_PRODUCTION ? '1h' : 0
  };
  app.use('/assets', express.static(ASSETS_DIR, publicStaticOptions));
  app.use('/node_modules/three', express.static(THREE_PUBLIC_DIR, publicStaticOptions));
  app.use('/node_modules/@dimforge/rapier3d-compat', express.static(RAPIER_PUBLIC_DIR, publicStaticOptions));
  app.get(['/', '/index.html'], (req, res) => {
    res.sendFile(path.join(ROOT_DIR, 'index.html'));
  });

  app.use((req, res) => {
    if (req.path.startsWith('/api/')) {
      res.status(404).json({ error: '接口不存在' });
      return;
    }
    res.status(404).send('未找到请求的 AgencyOS 资源');
  });

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const requestedStatus = Number(err?.statusCode || err?.status || 500);
    const statusCode = Number.isInteger(requestedStatus) && requestedStatus >= 400 && requestedStatus < 600
      ? requestedStatus
      : 500;
    if (statusCode >= 500) console.error(err);
    else console.warn(`${req.method} ${req.originalUrl}: ${err?.message || `HTTP ${statusCode}`}`);
    res.status(statusCode).json({
      error: statusCode < 500 && err?.message ? err.message : '服务器内部错误'
    });
  });

  server.listen(PORT, () => {
    console.log(`AgencyOS online server listening on http://localhost:${PORT}`);
    console.log('Storage driver: mysql');
    console.log(`Action board campaign: ${actionBoardService.campaignId}`);
    console.log(`Triangle chat online users: ${triangleChatService.getOnlineUserIds().length}`);
    console.log(`Agency music directory: ${agencyMusicService.musicDirectory}`);
    console.log(`Requisition service: ${agencyRequisitionService ? 'online' : 'offline'}`);
    console.log(`Attendance service online users: ${agencyAttendanceService.getOnlineUserIds().length}`);
    console.log(`Authentication cookie transport: ${AUTH_COOKIE_SECURE ? 'HTTPS only' : 'HTTP/HTTPS'}`);
    if (JWT_SECRET === DEFAULT_JWT_SECRET) {
      console.warn('WARNING: JWT_SECRET is using the development fallback. Set a unique value before deployment.');
    }
    if (IS_PRODUCTION && !AUTH_COOKIE_SECURE) {
      console.warn('WARNING: AGENCY_COOKIE_SECURE=false permits authentication over HTTP. Use only on a trusted private network.');
    }
    if (IS_PRODUCTION && !PUBLIC_SOURCE_URL) {
      console.warn('WARNING: AGENCY_PUBLIC_SOURCE_URL is empty. Public AGPL deployments must offer users the corresponding source.');
    }
  });
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
