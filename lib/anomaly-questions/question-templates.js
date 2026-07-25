const fs = require('fs');
const path = require('path');

const TAG_PATTERN = /^[A-Z]\d{1,2}$/;

function cleanText(value, maximum = 2000) {
  return String(value ?? '').trim().slice(0, maximum);
}

function normalizeTemplate(value, index) {
  if (!value || typeof value !== 'object') return null;
  const abilityName = cleanText(value.abilityName, 160);
  const aliases = Array.isArray(value.aliases)
    ? value.aliases.map(alias => cleanText(alias, 160)).filter(Boolean)
    : [];
  const template = {
    id: cleanText(value.id, 128),
    anomalyName: cleanText(value.anomalyName, 64),
    abilityName,
    aliases: [...new Set([abilityName, ...aliases].filter(Boolean))],
    sourcePage: Math.max(0, Math.trunc(Number(value.sourcePage) || 0)),
    question: cleanText(value.question),
    answerA: cleanText(value.answerA),
    tagA: cleanText(value.tagA, 8).toUpperCase(),
    answerB: cleanText(value.answerB),
    tagB: cleanText(value.tagB, 8).toUpperCase(),
    sortOrder: Math.max(0, Math.trunc(Number(value.sortOrder) || index))
  };

  if (!template.id
    || !template.anomalyName
    || !template.abilityName
    || !template.question
    || !template.answerA
    || !template.answerB
    || !TAG_PATTERN.test(template.tagA)
    || !TAG_PATTERN.test(template.tagB)) {
    return null;
  }
  return template;
}

function loadAnomalyQuestionTemplates(filePath) {
  const target = filePath || path.resolve(__dirname, '..', '..', 'data', 'anomaly-question-templates.json');
  if (!fs.existsSync(target)) return [];
  const parsed = JSON.parse(fs.readFileSync(target, 'utf8'));
  const source = Array.isArray(parsed) ? parsed : parsed?.templates;
  if (!Array.isArray(source)) {
    throw new Error(`Invalid anomaly-question template file: ${target}`);
  }
  const templates = source.map(normalizeTemplate).filter(Boolean);
  const ids = new Set();
  for (const template of templates) {
    if (ids.has(template.id)) throw new Error(`Duplicate anomaly-question template id: ${template.id}`);
    ids.add(template.id);
  }
  return templates;
}

module.exports = {
  TAG_PATTERN,
  loadAnomalyQuestionTemplates,
  normalizeTemplate
};
