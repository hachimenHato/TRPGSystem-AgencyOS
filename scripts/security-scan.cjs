const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { isPublicReleaseFile } = require('./release-policy.cjs');

const root = path.resolve(__dirname, '..');
const failures = [];

function gitCandidateFiles() {
  const result = spawnSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    { cwd: root, encoding: 'buffer' }
  );
  if (result.status !== 0) {
    throw new Error((result.stderr || result.stdout).toString('utf8').trim() || 'git ls-files failed');
  }
  return result.stdout
    .toString('utf8')
    .split('\0')
    .filter(Boolean)
    .map(file => file.replace(/\\/g, '/'))
    .filter(isPublicReleaseFile)
    .filter(file => {
      const absolute = path.join(root, file);
      return fs.existsSync(absolute) && fs.statSync(absolute).isFile();
    });
}

const forbiddenPaths = [
  [/(^|\/)\.env$/i, 'local environment file'],
  [/\.pdf$/i, 'PDF document'],
  [/^pdfbook\/page-images\//i, 'extracted manual page'],
  [/^pdfbook\/vendor\/dearflip\//i, 'separately licensed DearFlip distribution'],
  [/^data\/(?![^/]+\.example\.json$)[^/]+\.json$/i, 'live or licensed seed data'],
  [/^data\/requisition-images\//i, 'rulebook-derived requisition image'],
  [/^assets\/(?:agent-\d+\.(?:png|jpe?g)|gm-profile\.|siphon\.|flag\.|socks\.)/i, 'unlicensed legacy artwork'],
  [/\.(?:pem|key|p12|pfx|sqlite|sqlite3|db|bak|backup|dump)$/i, 'credential, database, or backup file']
];

const tokenPatterns = [
  [/\bAKIA[0-9A-Z]{16}\b/g, 'AWS access key'],
  [/\bgh[pousr]_[A-Za-z0-9_]{30,}\b/g, 'GitHub token'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, 'GitHub fine-grained token'],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, 'Slack token'],
  [/\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/g, 'API secret token'],
  [/\bAIza[0-9A-Za-z_-]{30,}\b/g, 'Google API key'],
  [/-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g, 'private key']
];

function isPlaceholder(value) {
  const normalized = String(value || '')
    .trim()
    .replace(/^['"]|['"]$/g, '')
    .toLowerCase();
  if (!normalized) return true;
  return [
    '...', '<', '>', 'change-', 'replace-', 'example', 'placeholder',
    'your-', 'dummy', 'not-a-real', 'agencyos_password'
  ].some(marker => normalized.includes(marker));
}

function lineNumber(content, offset) {
  return content.slice(0, offset).split('\n').length;
}

function scanAssignments(file, content) {
  const envAssignment = /^(?:export[ \t]+)?(JWT_SECRET|MYSQL_PASSWORD|AGENCY_BOOTSTRAP_GM_PASSWORD|TLDRAW_LICENSE_KEY|VITE_TLDRAW_LICENSE_KEY)[ \t]*=[ \t]*([^\r\n#]*)/gim;
  for (const match of content.matchAll(envAssignment)) {
    if (!isPlaceholder(match[2])) {
      failures.push(`${file}:${lineNumber(content, match.index)} contains a non-placeholder ${match[1]} value`);
    }
  }

  const jsonPassword = /"(?:password|client_secret|private_key)"\s*:\s*"([^"]+)"/gi;
  for (const match of content.matchAll(jsonPassword)) {
    if (!isPlaceholder(match[1])) {
      failures.push(`${file}:${lineNumber(content, match.index)} contains a non-placeholder credential value`);
    }
  }

  const credentialUrl = /\b(?:https?|mysql|mariadb):\/\/[^/\s:@]+:[^/\s@]+@/gi;
  for (const match of content.matchAll(credentialUrl)) {
    failures.push(`${file}:${lineNumber(content, match.index)} contains credentials embedded in a URL`);
  }
}

function scanFile(file) {
  const absolute = path.join(root, file);
  for (const [pattern, description] of forbiddenPaths) {
    if (pattern.test(file)) failures.push(`${file} is a forbidden ${description}`);
  }

  const size = fs.statSync(absolute).size;
  if (size > 5 * 1024 * 1024) {
    failures.push(`${file} is ${(size / 1024 / 1024).toFixed(1)} MB; review large binaries before publishing`);
  }
  if (size > 2 * 1024 * 1024) return;

  const buffer = fs.readFileSync(absolute);
  if (buffer.includes(0)) return;
  const content = buffer.toString('utf8');

  for (const [pattern, description] of tokenPatterns) {
    pattern.lastIndex = 0;
    const match = pattern.exec(content);
    if (match) {
      failures.push(`${file}:${lineNumber(content, match.index)} contains a possible ${description}`);
    }
  }
  scanAssignments(file, content);
}

function main() {
  const files = gitCandidateFiles();
  files.forEach(scanFile);

  console.log(`AgencyOS release security scan: ${files.length} candidate files`);
  if (!failures.length) {
    console.log('  PASS  No forbidden release files or high-confidence secrets were found.');
    return;
  }

  failures.forEach(message => console.error(`  FAIL  ${message}`));
  console.error(`\n${failures.length} release blocker(s) found.`);
  process.exitCode = 1;
}

main();
