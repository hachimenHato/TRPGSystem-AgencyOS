const path = require('path');

const excludedPublicFiles = new Set([
  '启动.md',
  'docs/TLDRAW_HOBBY_LICENSE_APPLICATION.md',
  'docs/OPEN_SOURCE_RELEASE.md',
  'docs/PROJECT_AUDIT.md',
  'docs/CLEAN_REIMPLEMENTATION_SPEC.md',
  'docs/CHANGELOG.md'
]);

function normalizeReleasePath(file) {
  return String(file || '')
    .split(path.sep).join('/')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '');
}

function isPublicReleaseFile(file) {
  return !excludedPublicFiles.has(normalizeReleasePath(file));
}

module.exports = {
  excludedPublicFiles,
  isPublicReleaseFile,
  normalizeReleasePath
};
