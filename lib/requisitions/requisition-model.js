const AGENCY_RANKS = Object.freeze([
  '见习生',
  '专员',
  '高级专员',
  '助理总监',
  '总监',
  '地区总监',
  '副总裁',
  '高级副总裁',
  '执行副总裁',
  '主席'
]);

const CLAIM_CONDITION_TYPES = Object.freeze({
  UNRESTRICTED: 'unrestricted',
  RANK: 'rank',
  CONTROLLED: 'controlled'
});

const DEFAULT_SOURCE_ATTRIBUTION = '机构目录';
const CORE_RULEBOOK_SOURCE = '核心规则书·仅特工手册';

const RULEBOOK_IMAGE_GROUPS = Object.freeze([
  { file: 'official-mug.png', names: ['三角机构官方马克杯 12盎司', '三角机构官方马克杯 18盎司'] },
  { file: 'paperclip.png', names: ['便利回形针租赁', '便利回形针购买'] },
  { file: 'storage-locker.png', names: ['小型储物柜租赁', '大型储物柜租赁', '小型储物柜购买', '大型储物柜购买'] },
  { file: 'meal-plan.png', names: ['单次任务膳食计划', '永久膳食计划'] },
  { file: 'charity-donation.png', names: ['慈善捐款'] },
  { file: 'car-service.png', names: ['汽车服务宾客通行证', '汽车服务终身会员'] },
  { file: 'disclosure-agreement.png', names: ['信息披露协议宾客通行证', '信息披露协议会员'] },
  { file: 'official-jacket.png', names: ['三角机构官方运动夹克'] },
  { file: 'triangle-home-card.png', names: ['三角家居 1000美元礼品卡', '三角家居 3,000,000美元礼品卡'] },
  { file: 'department-transfer.png', names: ['部门调动申请 首次', '部门调动申请 非首次'] },
  { file: 'history-revision.png', names: ['历史修正申请'] },
  { file: 'lmz-helicopter.png', names: ['LMZ「破天者」执政官级直升机 基础款', 'LMZ「破天者」执政官级直升机 防火款'] }
]);

const CORE_RULEBOOK_ITEM_NAMES = new Set(RULEBOOK_IMAGE_GROUPS.flatMap(group => group.names));

function normalizeConditionType(value) {
  const candidate = String(value || '').trim().toLowerCase();
  return Object.values(CLAIM_CONDITION_TYPES).includes(candidate)
    ? candidate
    : CLAIM_CONDITION_TYPES.UNRESTRICTED;
}

function normalizeRequiredRank(value) {
  const candidate = String(value || '').trim();
  return AGENCY_RANKS.includes(candidate) ? candidate : null;
}

function inferCatalogDefaults(name, source = {}) {
  const itemName = String(name || '').trim();
  let claimConditionType = normalizeConditionType(
    source.claimConditionType ?? source.claim_condition_type
  );
  let requiredRank = normalizeRequiredRank(source.requiredRank ?? source.required_rank);

  if (!source.claimConditionType && !source.claim_condition_type) {
    const prefixedRank = AGENCY_RANKS.find(rank => itemName.startsWith(`(${rank})`));
    if (prefixedRank) {
      claimConditionType = CLAIM_CONDITION_TYPES.RANK;
      requiredRank = prefixedRank;
    }
  }

  if (claimConditionType !== CLAIM_CONDITION_TYPES.RANK) requiredRank = null;
  if (claimConditionType === CLAIM_CONDITION_TYPES.RANK && !requiredRank) {
    requiredRank = AGENCY_RANKS[0];
  }

  let sourceAttribution = String(
    source.sourceAttribution ?? source.source_attribution ?? ''
  ).trim();
  if (!sourceAttribution) {
    if (CORE_RULEBOOK_ITEM_NAMES.has(itemName)) sourceAttribution = CORE_RULEBOOK_SOURCE;
    else if (itemName.startsWith('(高级专员)')) sourceAttribution = '高级专员申领物';
    else if (itemName.startsWith('(总监)')) sourceAttribution = '总监申领物';
    else sourceAttribution = DEFAULT_SOURCE_ATTRIBUTION;
  }

  return { claimConditionType, requiredRank, sourceAttribution };
}

function formatClaimCondition(type, requiredRank) {
  switch (normalizeConditionType(type)) {
    case CLAIM_CONDITION_TYPES.RANK:
      return `需求职位序列：${normalizeRequiredRank(requiredRank) || AGENCY_RANKS[0]}及以上`;
    case CLAIM_CONDITION_TYPES.CONTROLLED:
      return '管控：不可由特工自行购买';
    default:
      return '无额外申领条件（无限制）';
  }
}

function rankMeetsRequirement(actualRank, requiredRank) {
  const actualIndex = AGENCY_RANKS.indexOf(String(actualRank || '').trim());
  const requiredIndex = AGENCY_RANKS.indexOf(String(requiredRank || '').trim());
  return actualIndex >= 0 && requiredIndex >= 0 && actualIndex >= requiredIndex;
}

module.exports = {
  AGENCY_RANKS,
  CLAIM_CONDITION_TYPES,
  CORE_RULEBOOK_ITEM_NAMES,
  CORE_RULEBOOK_SOURCE,
  DEFAULT_SOURCE_ATTRIBUTION,
  RULEBOOK_IMAGE_GROUPS,
  formatClaimCondition,
  inferCatalogDefaults,
  normalizeConditionType,
  normalizeRequiredRank,
  rankMeetsRequirement
};
