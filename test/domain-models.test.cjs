const assert = require('node:assert/strict');
const test = require('node:test');

const { markdownPreview, renderChatMarkdown } = require('../lib/chat/markdown');
const {
  AGENCY_RANKS,
  CLAIM_CONDITION_TYPES,
  normalizeConditionType,
  rankMeetsRequirement
} = require('../lib/requisitions/requisition-model');
const { localDateKey, monthBounds } = require('../lib/attendance/mysql-attendance-repository');
const path = require('node:path');
const {
  loadAnomalyQuestionTemplates
} = require('../lib/anomaly-questions/question-templates');
const { applyTableAndColumnComments } = require('../lib/mysql-schema-utils');
const {
  excludedPublicFiles,
  isPublicReleaseFile
} = require('../scripts/release-policy.cjs');

test('chat markdown sanitizes active content and hardens external links', () => {
  const html = renderChatMarkdown('[安全链接](https://example.com) [危险链接](javascript:alert(1)) <script>alert(1)</script>');
  assert.match(html, /href="https:\/\/example\.com"/);
  assert.match(html, /target="_blank"/);
  assert.match(html, /rel="noopener noreferrer"/);
  assert.doesNotMatch(html, /href="javascript:/i);
  assert.doesNotMatch(html, /<script/i);
});

test('chat preview is plain, compact text', () => {
  const preview = markdownPreview('**加粗** [链接](https://example.com) `代码`', 12);
  assert.ok(preview.length <= 12);
  assert.doesNotMatch(preview, /[*`\[\]()]/);
});

test('requisition rank conditions follow the canonical rank order', () => {
  assert.equal(normalizeConditionType('unknown'), CLAIM_CONDITION_TYPES.UNRESTRICTED);
  assert.equal(rankMeetsRequirement(AGENCY_RANKS[4], AGENCY_RANKS[2]), true);
  assert.equal(rankMeetsRequirement(AGENCY_RANKS[1], AGENCY_RANKS[2]), false);
  assert.equal(rankMeetsRequirement('not-a-rank', AGENCY_RANKS[0]), false);
});

test('attendance date helpers preserve one local calendar day', () => {
  assert.equal(localDateKey(new Date(2024, 1, 29, 12, 0, 0)), '2024-02-29');
  const bounds = monthBounds('2024-02');
  assert.equal(bounds.month, '2024-02');
  assert.deepEqual(
    [bounds.start.getFullYear(), bounds.start.getMonth(), bounds.start.getDate()],
    [2024, 1, 1]
  );
  assert.deepEqual(
    [bounds.end.getFullYear(), bounds.end.getMonth(), bounds.end.getDate()],
    [2024, 2, 1]
  );
});

test('anomaly question templates have unique IDs and valid unlock tags', () => {
  const ANOMALY_QUESTION_TEMPLATES = loadAnomalyQuestionTemplates(
    path.join(__dirname, '..', 'data', 'anomaly-question-templates.example.json')
  );
  assert.ok(ANOMALY_QUESTION_TEMPLATES.length > 0);
  const ids = ANOMALY_QUESTION_TEMPLATES.map(template => template.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const template of ANOMALY_QUESTION_TEMPLATES) {
    assert.ok(template.anomalyName);
    assert.ok(template.abilityName);
    assert.ok(template.question);
    assert.ok(template.answerA);
    assert.ok(template.answerB);
    assert.match(template.tagA, /^[A-Z](?:[1-9]|1\d)$/);
    assert.match(template.tagB, /^[A-Z](?:[1-9]|1\d)$/);
  }
});

test('schema comments avoid redundant ALTER TABLE statements', async () => {
  const queries = [];
  const pool = {
    async query(sql, params = []) {
      queries.push({ sql, params });
      return [[
        { tableComment: '用户表', columnName: 'id', columnComment: '用户 ID' },
        { tableComment: '用户表', columnName: 'name', columnComment: '显示名称' }
      ]];
    }
  };

  await applyTableAndColumnComments(pool, 'users', '用户表', [
    { name: 'id', definition: 'INT NOT NULL', comment: '用户 ID' },
    { name: 'name', definition: 'VARCHAR(120) NOT NULL', comment: '显示名称' }
  ]);

  assert.equal(queries.length, 1);
  assert.match(queries[0].sql, /information_schema\.TABLES/);
  assert.deepEqual(queries[0].params, ['users']);
});

test('schema comments only alter mismatched metadata', async () => {
  const queries = [];
  const pool = {
    async query(sql, params = []) {
      queries.push({ sql, params });
      if (/information_schema\.TABLES/.test(sql)) {
        return [[
          { tableComment: '旧表备注', columnName: 'id', columnComment: '用户 ID' },
          { tableComment: '旧表备注', columnName: 'name', columnComment: '旧字段备注' }
        ]];
      }
      return [[], []];
    }
  };

  await applyTableAndColumnComments(pool, 'users', '用户表', [
    { name: 'id', definition: 'INT NOT NULL', comment: '用户 ID' },
    { name: 'name', definition: 'VARCHAR(120) NOT NULL', comment: '显示名称' }
  ]);

  assert.equal(queries.length, 3);
  assert.match(queries[1].sql, /ALTER TABLE `users` COMMENT/);
  assert.match(queries[2].sql, /MODIFY COLUMN `name`/);
  assert.doesNotMatch(queries[2].sql, /MODIFY COLUMN `id`/);
});

test('public release policy excludes maintainer-only documents', () => {
  assert.ok(excludedPublicFiles.size > 0);
  for (const file of excludedPublicFiles) {
    assert.equal(isPublicReleaseFile(file), false, file);
  }
  assert.equal(isPublicReleaseFile('README.md'), true);
  assert.equal(isPublicReleaseFile('docs/DEPLOYMENT.md'), true);
  assert.equal(isPublicReleaseFile('docs\\TLDRAW_HOBBY_LICENSE_APPLICATION.md'), false);
});
