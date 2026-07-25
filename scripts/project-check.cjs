const fs = require('fs');
const http = require('http');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const liveMode = process.argv.includes('--live');
const errors = [];
const warnings = [];
const passed = [];

const sourceSkipDirectories = new Set([
  '.agents',
  '.codex',
  '.git',
  '.idea',
  '.pnpm-store',
  '.vscode',
  'artifacts',
  'coverage',
  'dist',
  'logs',
  'node_modules',
  'page-images',
  'playwright-report',
  'server-dist',
  'storage',
  'test-results',
  'tmp',
  'vendor'
]);

function relative(file) {
  return path.relative(root, file).replace(/\\/g, '/');
}

function addError(message) {
  errors.push(message);
}

function addWarning(message) {
  warnings.push(message);
}

function collectFiles(directory, predicate, output = []) {
  if (!fs.existsSync(directory)) return output;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.isDirectory() && (sourceSkipDirectories.has(entry.name) || entry.name.startsWith('.chrome-'))) continue;
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) collectFiles(fullPath, predicate, output);
    else if (predicate(fullPath)) output.push(fullPath);
  }
  return output;
}

function assertProjectFiles() {
  const requiredSources = [
    'index.html',
    'server.js',
    'package.json',
    'LICENSE',
    'AGENTS.md',
    'README.md',
    'SECURITY.md',
    'THIRD_PARTY_NOTICES.md',
    'docs/ARCHITECTURE.md',
    'docs/CONFIGURATION.md',
    'docs/DATA_MODEL.md',
    'docs/DEPLOYMENT.md',
    'docs/DEVELOPMENT.md',
    'docs/SYSTEM_REFERENCE.md',
    'docs/TESTING.md',
    'docs/UI_SYSTEM.md',
    'docs/USER_GUIDE.md',
    'docs/TRIANGLE_CHAT.md',
    'docs/MUSIC_PLAYER.md',
    'docs/REQUISITIONS.md',
    'docs/ATTENDANCE.md',
    'docs/ANOMALY_QUESTIONS.md',
    'CONTRIBUTING.md',
    'lib/mysql-data-store.js',
    'lib/mysql-schema-utils.js',
    'lib/chat/triangle-chat-service.js',
    'lib/music/agency-music-service.js',
    'lib/requisitions/agency-requisition-service.js',
    'lib/attendance/agency-attendance-service.js',
    'lib/anomaly-questions/agency-anomaly-question-service.js',
    'data/README.md',
    'data/statuses.example.json',
    'data/users.seed.example.json',
    'assets/css/system-entry.css',
    'assets/css/system-ui-polish.css',
    'assets/css/desktop-shell.css',
    'assets/css/workbench.css',
    'assets/js/system-sequence.js',
    'assets/js/desktop-music-player.js',
    'assets/js/desktop-anomaly-questions.js',
    'assets/js/desktop-shell.js',
    'assets/js/workbench-app.js',
    'assets/js/agency-dice.js',
    'gm-editor/public/index.html',
    'gm-editor/public/app.js',
    'gm-editor/public/admin-api.js',
    'gm-editor/public/admin-model.js',
    'gm-editor/public/admin-agent-editor.js',
    'gm-editor/public/styles.css',
    'triangle_soft/App.tsx',
    'triangle_soft/api.ts',
    'triangle_soft/model.ts',
    'triangle_soft/components/SystemUi.tsx',
    'triangle_soft/vite.config.ts',
    'pdfbook/AGENTS.md',
    'pdfbook/index.html',
    'pdfbook/app.js',
    'pdfbook/reader-config.json',
    'pdfbook/manual-metadata.json',
    'action-board/AGENTS.md',
    'action-board/.env.example',
    'action-board/src/client/App.tsx',
    'action-board/src/server/integrated.ts',
    'triangle-chat/AGENTS.md',
    'triangle-chat/index.html',
    'triangle-chat/app.js',
    'requisitions/index.html',
    'requisitions/app.js',
    'attendance/index.html',
    'attendance/app.js'
  ];
  const optionalRuntimeFiles = [
    ['triangle_soft/dist/index.html', '运行 npm run build:career 生成'],
    ['action-board/dist/index.html', '运行 npm run build:board 生成'],
    ['action-board/server-dist/integrated.mjs', '运行 npm run build:board 生成'],
    ['pdfbook/TriangleAgency.pdf', '按部署授权单独配置'],
    ['pdfbook/vendor/dearflip/dflip/js/dflip.min.js', '按 DearFlip 的单独许可在部署环境中配置']
  ];

  for (const file of requiredSources) {
    if (!fs.existsSync(path.join(root, file))) addError(`缺少必要源文件：${file}`);
  }
  for (const [file, hint] of optionalRuntimeFiles) {
    if (!fs.existsSync(path.join(root, file))) addWarning(`可选/生成文件尚不存在：${file}（${hint}）`);
  }
  if (!errors.some(item => item.startsWith('缺少必要源文件'))) {
    passed.push(`必要源文件 ${requiredSources.length} 项`);
  }
}

function checkJavaScript() {
  const files = new Set([path.join(root, 'server.js')]);
  const roots = [
    'lib',
    'assets/js',
    'gm-editor/public',
    'pdfbook',
    'triangle-chat',
    'requisitions',
    'attendance',
    'scripts'
  ];
  for (const directory of roots) {
    collectFiles(path.join(root, directory), file => /\.(?:cjs|js|mjs)$/i.test(file))
      .forEach(file => files.add(file));
  }

  for (const file of files) {
    const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    if (result.status !== 0) {
      addError(`JavaScript 语法错误：${relative(file)}\n${(result.stderr || result.stdout).trim()}`);
    }
  }
  if (!errors.some(item => item.startsWith('JavaScript 语法错误'))) {
    passed.push(`JavaScript 语法 ${files.size} 项`);
  }
}

function sourceHtmlFiles() {
  return collectFiles(root, file => file.toLowerCase().endsWith('.html'));
}

function checkInlineScripts() {
  let checked = 0;
  for (const file of sourceHtmlFiles()) {
    const html = fs.readFileSync(file, 'utf8');
    const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/gi)];
    scripts.forEach((match, index) => {
      const attributes = match[1] || '';
      const code = match[2] || '';
      if (/\bsrc\s*=|type\s*=\s*["'](?:importmap|application\/json)/i.test(attributes) || !code.trim()) return;
      const tempFile = path.join(root, 'tmp', `.inline-check-${process.pid}-${checked}.js`);
      fs.mkdirSync(path.dirname(tempFile), { recursive: true });
      fs.writeFileSync(tempFile, code, 'utf8');
      const result = spawnSync(process.execPath, ['--check', tempFile], { encoding: 'utf8' });
      fs.rmSync(tempFile, { force: true });
      checked += 1;
      if (result.status !== 0) {
        addError(`内联脚本语法错误：${relative(file)}#script-${index + 1}\n${(result.stderr || result.stdout).trim()}`);
      }
    });
  }
  if (!errors.some(item => item.startsWith('内联脚本语法错误'))) {
    passed.push(`HTML 内联脚本 ${checked} 项`);
  }
}

function checkJson() {
  const files = collectFiles(root, file => file.toLowerCase().endsWith('.json'));
  for (const file of files) {
    try {
      JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
      addError(`JSON 无法解析：${relative(file)}（${error.message}）`);
    }
  }
  if (!errors.some(item => item.startsWith('JSON 无法解析'))) passed.push(`JSON 文件 ${files.length} 项`);
}

function checkTextIntegrity() {
  const textExtensions = new Set([
    '.cjs', '.css', '.html', '.js', '.json', '.jsx', '.md', '.mjs',
    '.py', '.sql', '.ts', '.tsx', '.txt', '.yaml', '.yml'
  ]);
  const files = collectFiles(root, file => textExtensions.has(path.extname(file).toLowerCase()));
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    if (content.includes('\uFFFD')) addError(`文本包含 Unicode 替换字符：${relative(file)}`);
  }
  if (!errors.some(item => item.startsWith('文本包含 Unicode 替换字符'))) {
    passed.push(`文本编码完整性 ${files.length} 项`);
  }
}

function checkDuplicateIds() {
  const htmlFiles = sourceHtmlFiles();
  for (const file of htmlFiles) {
    const markupOnly = fs.readFileSync(file, 'utf8')
      .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '');
    const ids = [...markupOnly.matchAll(/\bid=["']([^"']+)["']/gi)].map(match => match[1]);
    const duplicates = [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
    if (duplicates.length) addError(`HTML 重复 id：${relative(file)} -> ${duplicates.join(', ')}`);
  }
  if (!errors.some(item => item.startsWith('HTML 重复 id'))) passed.push(`HTML id 唯一性 ${htmlFiles.length} 项`);
}

function checkConfigurationSafety() {
  const envPath = path.join(root, '.env');
  if (fs.existsSync(envPath)) {
    const env = fs.readFileSync(envPath, 'utf8');
    if (/JWT_SECRET\s*=\s*(?:change-this|agencyos-dev-secret|dev-secret|secret)/i.test(env)) {
      addWarning('.env 仍在使用示例 JWT_SECRET，正式部署前必须更换');
    }
  }

  const usersSeedPath = path.join(root, 'data', 'users.seed.json');
  if (fs.existsSync(usersSeedPath) && /gm123456|player123/.test(fs.readFileSync(usersSeedPath, 'utf8'))) {
    addWarning('users.seed.json 包含公开开发密码，只能用于本地首次初始化');
  }

  const indexSize = fs.statSync(path.join(root, 'index.html')).size;
  if (indexSize > 300 * 1024) {
    addWarning(`index.html 仍较大（${Math.round(indexSize / 1024)} KB）；新增功能优先放入领域脚本和样式文件`);
  }

  const forbiddenFiles = [
    'gm-editor/server.js',
    'gm-editor/package.json',
    'pdfbook/server.mjs',
    'pdfbook/package.json',
    'scripts/migrate-action-board.cjs',
    'triangle_soft/metadata.json',
    'data/runtime-state.json'
  ];
  for (const file of forbiddenFiles) {
    if (fs.existsSync(path.join(root, file))) addError(`发现已废弃文件：${file}`);
  }

  const careerSource = [
    fs.readFileSync(path.join(root, 'triangle_soft', 'index.html'), 'utf8'),
    fs.readFileSync(path.join(root, 'triangle_soft', 'vite.config.ts'), 'utf8')
  ].join('\n');
  if (/GEMINI_API_KEY|aistudiocdn\.com|cdn\.tailwindcss\.com/i.test(careerSource)) {
    addError('职业生涯仍包含外部模板/CDN 或浏览器密钥注入残留');
  }
  const serverSource = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  if (/class\s+FileStore\b|RUNTIME_STATE_PATH/.test(serverSource)) {
    addError('根服务仍包含废弃的 JSON 运行时存储分支');
  }
  const workbenchSource = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const agencyDiceSource = fs.readFileSync(path.join(root, 'assets', 'js', 'agency-dice.js'), 'utf8');
  if (!/assets\/js\/agency-dice\.js/.test(workbenchSource)
      || !/const\s+REST_LIMITS\s*=\s*Object\.freeze/.test(agencyDiceSource)
      || !/async\s+function\s+playPhysicalDice\s*\(/.test(agencyDiceSource)
      || !/function\s+normalizeRoll\s*\(/.test(agencyDiceSource)) {
    addError('机构骰子缺少当前 3D 物理管线或其共享稳定性约束');
  }
  if (!errors.some(item => item.startsWith('发现已废弃文件') || item.includes('残留') || item.includes('JSON 运行时') || item.includes('机构骰子缺少'))) {
    passed.push('配置与废弃实现边界');
  }
}

function markdownTarget(rawTarget) {
  let value = rawTarget.trim();
  if (value.startsWith('<') && value.includes('>')) value = value.slice(1, value.indexOf('>'));
  else value = value.replace(/\s+["'][^"']*["']\s*$/, '');
  if (!value || /^(?:#|https?:|mailto:|app:|data:)/i.test(value)) return '';
  value = value.split('#')[0].split('?')[0];
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function checkDocumentation() {
  const documents = collectFiles(root, file => file.toLowerCase().endsWith('.md'));
  for (const file of documents) {
    const content = fs.readFileSync(file, 'utf8');
    for (const match of content.matchAll(/!?\[[^\]]*\]\(([^)]+)\)/g)) {
      const target = markdownTarget(match[1]);
      if (!target) continue;
      const resolved = path.resolve(path.dirname(file), target);
      if (!fs.existsSync(resolved)) addError(`文档链接失效：${relative(file)} -> ${target}`);
    }
  }
  if (!errors.some(item => item.startsWith('文档链接失效'))) passed.push(`Markdown 本地链接 ${documents.length} 份文档`);
}

function checkManualConfiguration() {
  const config = JSON.parse(fs.readFileSync(path.join(root, 'pdfbook', 'reader-config.json'), 'utf8'));
  const metadata = JSON.parse(fs.readFileSync(path.join(root, 'pdfbook', 'manual-metadata.json'), 'utf8'));
  const pageImageDirectory = path.join(root, 'pdfbook', 'page-images');
  const hasProvisionedPageImages = fs.existsSync(pageImageDirectory)
    && fs.readdirSync(pageImageDirectory).some(file => /^page-\d{3}\.jpg$/i.test(file));
  if (!hasProvisionedPageImages) {
    addWarning('授权手册页图尚未部署；高墙区域配置仍会校验，但跳过本地页面文件存在性检查');
  }
  const access = config.manualAccess || {};
  if (Number(access.physicalPageCount) !== Number(metadata.physicalPageCount)) {
    addError('手册配置与元数据的 physicalPageCount 不一致');
  }

  const sections = Array.isArray(access.highWallSections) ? access.highWallSections : [];
  const catalog = Array.isArray(access.highWallTagCatalog) ? access.highWallTagCatalog : [];
  const sectionTags = sections.map(section => String(section.tag || '').toUpperCase()).filter(Boolean);
  const sectionCounts = sectionTags.reduce((counts, tag) => counts.set(tag, (counts.get(tag) || 0) + 1), new Map());
  const catalogTagList = catalog.map(item => String(item.tag || '').toUpperCase()).filter(Boolean);
  const duplicateCatalogTags = [...new Set(catalogTagList.filter((tag, index) => catalogTagList.indexOf(tag) !== index))];
  if (duplicateCatalogTags.length) addError(`手册高墙目录标签重复：${duplicateCatalogTags.join(', ')}`);
  const catalogTags = new Set(catalogTagList);
  const missingCatalogTags = [...new Set(sectionTags.filter(tag => !catalogTags.has(tag)))];
  if (missingCatalogTags.length) addError(`高墙目录缺少标签：${missingCatalogTags.join(', ')}`);
  for (const entry of catalog) {
    const tag = String(entry.tag || '').toUpperCase();
    if (Number(entry.sectionCount) !== Number(sectionCounts.get(tag) || 0)) {
      addError(`高墙目录 ${tag || '?'} 的 sectionCount 与区域配置不一致`);
    }
  }

  for (const section of sections) {
    const page = Number(section.physicalPage);
    const region = section.region || {};
    if (!Number.isInteger(page) || page < 1 || page > Number(access.physicalPageCount)) {
      addError(`高墙标签 ${section.tag || '?'} 的页码无效`);
      continue;
    }
    if (![region.x, region.y, region.width, region.height].every(Number.isFinite)
      || region.x < 0 || region.y < 0 || region.width <= 0 || region.height <= 0
      || region.x + region.width > 1.001 || region.y + region.height > 1.001) {
      addError(`高墙标签 ${section.tag || '?'} 的裁切区域无效`);
    }
    if (hasProvisionedPageImages) {
      const image = path.join(pageImageDirectory, `page-${String(page).padStart(3, '0')}.jpg`);
      if (!fs.existsSync(image)) addError(`高墙标签 ${section.tag || '?'} 缺少页面图像：${relative(image)}`);
    }
  }
  if (!errors.some(item => item.includes('手册') || item.includes('高墙'))) {
    passed.push(`手册权限配置 ${sections.length} 个区域`);
  }
}

function requestLocal(pathname) {
  return new Promise(resolve => {
    const request = http.get(`http://127.0.0.1:3000${pathname}`, { timeout: 5000 }, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { if (body.length < 64 * 1024) body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body }));
    });
    request.on('timeout', () => request.destroy(new Error('timeout')));
    request.on('error', error => resolve({ error }));
  });
}

async function checkDatabaseComments() {
  require('dotenv').config({ path: path.join(root, '.env') });
  const mysql = require('mysql2/promise');
  const database = process.env.MYSQL_DATABASE || 'agencyos';
  const connection = await mysql.createConnection({
    host: process.env.MYSQL_HOST || '127.0.0.1',
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER || 'agencyos',
    password: process.env.MYSQL_PASSWORD || '',
    database
  });
  try {
    const [tables] = await connection.query(
      `SELECT TABLE_NAME AS name FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE' AND COALESCE(TABLE_COMMENT, '') = ''`,
      [database]
    );
    const [columns] = await connection.query(
      `SELECT TABLE_NAME AS tableName, COLUMN_NAME AS columnName FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = ? AND COALESCE(COLUMN_COMMENT, '') = ''`,
      [database]
    );
    if (tables.length) addError(`数据库表缺少备注：${tables.map(item => item.name).join(', ')}`);
    if (columns.length) addError(`数据库字段缺少备注：${columns.map(item => `${item.tableName}.${item.columnName}`).join(', ')}`);
    if (!tables.length && !columns.length) passed.push('MySQL 表与字段备注');
  } finally {
    await connection.end();
  }
}

async function checkLiveHealth() {
  if (!liveMode) return;
  const health = await requestLocal('/api/health');
  if (health.error) {
    addError(`无法访问在线健康检查：${health.error.message}`);
    return;
  }
  if (health.status !== 200) {
    addError(`在线健康检查返回 HTTP ${health.status}`);
  } else {
    try {
      const payload = JSON.parse(health.body);
      if (!payload.ok || payload.db !== 'mysql') addError('在线健康检查未返回 ok=true、db=mysql');
      else passed.push('在线健康检查 /api/health');
    } catch (error) {
      addError(`在线健康检查返回无效 JSON：${error.message}`);
    }
  }

  const cases = [
    ['/', 200],
    ['/assets/css/system-entry.css', 200],
    ['/action-board/', 302, '/?launch=actionBoardWindow'],
    ['/career/', 302, '/?launch=careerWindow'],
    ['/manual/', 302, '/?launch=manualWindow'],
    ['/triangle-chat/', 302, '/?launch=triangleChatWindow'],
    ['/requisitions/', 302, '/?launch=requisitionWindow'],
    ['/attendance/', 302, '/?launch=attendanceWindow'],
    ['/gm-editor/', 302, '/?launch=gmAdminWindow'],
    ['/api/action-board/session', 401],
    ['/api/chat/bootstrap', 401],
    ['/api/music/bootstrap', 401],
    ['/api/requisitions/bootstrap', 401],
    ['/api/attendance/bootstrap', 401],
    ['/lib/mysql-data-store.js', 404],
    ['/server.js', 404],
    ['/package.json', 404],
    ['/data/statuses.json', 404],
    ['/pdfbook/TriangleAgency.pdf', 404]
  ];
  for (const [pathname, expectedStatus, expectedLocation] of cases) {
    const result = await requestLocal(pathname);
    if (result.error || result.status !== expectedStatus
      || (expectedLocation && result.headers?.location !== expectedLocation)) {
      addError(`资源边界错误：${pathname} 预期 ${expectedStatus}${expectedLocation ? ` -> ${expectedLocation}` : ''}，实际 ${result.error?.message || `${result.status} -> ${result.headers?.location || ''}`}`);
    }
  }
  if (!errors.some(item => item.startsWith('资源边界错误'))) passed.push(`静态资源与认证边界 ${cases.length} 项`);

  if (health.headers['x-content-type-options'] !== 'nosniff') addError('在线响应缺少 X-Content-Type-Options: nosniff');
  else passed.push('基础安全响应头');

  try {
    await checkDatabaseComments();
  } catch (error) {
    addError(`MySQL 结构检查失败：${error.message}`);
  }
}

async function main() {
  assertProjectFiles();
  checkJavaScript();
  checkInlineScripts();
  checkJson();
  checkTextIntegrity();
  checkDuplicateIds();
  checkConfigurationSafety();
  checkDocumentation();
  checkManualConfiguration();
  await checkLiveHealth();

  console.log('AgencyOS project check');
  passed.forEach(item => console.log(`  PASS  ${item}`));
  warnings.forEach(item => console.log(`  WARN  ${item}`));
  errors.forEach(item => console.error(`  FAIL  ${item}`));
  console.log(`\n${passed.length} passed, ${warnings.length} warning(s), ${errors.length} error(s)`);
  if (errors.length) process.exitCode = 1;
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
