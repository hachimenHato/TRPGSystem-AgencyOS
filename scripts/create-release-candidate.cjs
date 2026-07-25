const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { isPublicReleaseFile } = require('./release-policy.cjs');

const root = path.resolve(__dirname, '..');
const artifactsRoot = path.join(root, 'artifacts');
const destination = path.join(artifactsRoot, 'release-candidate');

function run(command, args) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  });
  if (result.status !== 0) {
    throw new Error((result.stderr || result.stdout).trim() || `${command} failed`);
  }
  return result.stdout;
}

function candidateFiles() {
  return run('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'])
    .split('\0')
    .filter(Boolean)
    .map(file => file.replace(/\\/g, '/'))
    .filter(isPublicReleaseFile)
    .filter(file => {
      const absolute = path.join(root, file);
      return fs.existsSync(absolute) && fs.statSync(absolute).isFile();
    });
}

function assertSafeDestination() {
  const relative = path.relative(artifactsRoot, destination);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error('Release destination must remain inside artifacts/');
  }
}

function main() {
  const scan = spawnSync(process.execPath, [path.join(root, 'scripts', 'security-scan.cjs')], {
    cwd: root,
    stdio: 'inherit'
  });
  if (scan.status !== 0) process.exit(scan.status || 1);

  assertSafeDestination();
  fs.rmSync(destination, { recursive: true, force: true });
  fs.mkdirSync(destination, { recursive: true });

  const files = candidateFiles();
  for (const file of files) {
    const source = path.join(root, file);
    const target = path.join(destination, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(source, target);
  }

  console.log(`Release candidate staged at ${destination}`);
  console.log(`Copied ${files.length} candidate files without Git history or ignored local data.`);
  console.log('Review README.md, SECURITY.md, and THIRD_PARTY_NOTICES.md before publishing this directory.');
}

main();
