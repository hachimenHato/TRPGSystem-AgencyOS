export type JsonRecord = Record<string, any>;

export interface NamedText {
  name: string;
  description: string;
}

export interface ReferenceEntry extends JsonRecord {
  id?: string;
  name?: string;
}

export interface ArcReference {
  异常?: ReferenceEntry[];
  现实?: ReferenceEntry[];
  职能?: ReferenceEntry[];
}

export interface CareerQuestionOption {
  text: string;
  bonusStat?: string;
  bonusAmount?: number;
}

export interface CareerQuestion {
  question: string;
  options: CareerQuestionOption[];
}

export interface OnboardingField {
  key: string;
  label: string;
  type?: 'text' | 'textarea';
  required?: boolean;
}

export interface CareerReference {
  version?: number;
  stats?: string[];
  onboardingFields?: OnboardingField[];
  competencyQuestions?: Record<string, CareerQuestion[]>;
}

export interface CareerResponse {
  user?: JsonRecord;
  gm?: boolean;
  needsBinding: boolean;
  hasDraft?: boolean;
  agent: JsonRecord | null;
  draft?: JsonRecord | null;
  effectiveAgent: JsonRecord | null;
}

export interface Relationship extends JsonRecord {
  id: string;
  name: string;
  actor: string;
  description: string;
  benefit: string;
  benefitDescription: string;
  benefitActive: boolean;
  closeness: number;
}

export interface TrackProgress {
  marked: number;
  struck: number;
}

export const FALLBACK_STATS = [
  '专注',
  '共情',
  '气场',
  '欺瞒',
  '主动',
  '专业',
  '活力',
  '坚毅',
  '诡秘'
];

export const EMPTY_TRACK: TrackProgress = Object.freeze({ marked: 0, struck: 0 });

const AGENCY_TITLES = [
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
];

const AGENCY_RATINGS = [
  '评级良好',
  '有待改进',
  '亟待改进',
  '那个员工',
  '独自午餐',
  '被动攻击的目标',
  '未被邀请参加派对',
  '我们曾对你寄予厚望',
  '尚有改变的时间',
  '请不要这么做'
];

export function cloneAgent<T>(value: T): T {
  return typeof structuredClone === 'function'
    ? structuredClone(value)
    : JSON.parse(JSON.stringify(value));
}

export function asList(value: unknown): any[] {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return [];
  return value
    .split(/[、/；;\n]+/)
    .map(item => item.trim())
    .filter(Boolean);
}

export function asText(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

export function asNumber(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function clampInteger(value: unknown, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, Math.trunc(asNumber(value))));
}

export function namedText(value: unknown, fallbackName = ''): NamedText {
  if (value && typeof value === 'object') {
    const item = value as JsonRecord;
    return {
      name: asText(item.name) || fallbackName,
      description: asText(item.description ?? item.text)
    };
  }
  const raw = asText(value);
  return { name: fallbackName || raw, description: raw };
}

export function referenceName(entry: ReferenceEntry | null | undefined): string {
  return asText(entry?.name || entry?.id);
}

export function findReference(
  reference: ArcReference | null,
  group: keyof ArcReference,
  selected: unknown
): ReferenceEntry | null {
  const key = asText(selected);
  if (!key) return null;
  return (reference?.[group] || []).find(entry => {
    const id = asText(entry.id);
    const name = asText(entry.name);
    return key === id || key === name;
  }) || null;
}

export function normalizeRelationship(value: JsonRecord = {}, index = 0): Relationship {
  return {
    ...value,
    id: asText(value.id) || `relationship-${Date.now()}-${index}`,
    name: asText(value.name),
    actor: asText(value.actor),
    description: asText(value.description),
    benefit: asText(value.benefit),
    benefitDescription: asText(value.benefitDescription ?? value.bonus),
    benefitActive: Boolean(value.benefitActive),
    closeness: clampInteger(value.closeness ?? value.link ?? 0, 0, 9)
  };
}

export function normalizeTrack(value: unknown): TrackProgress {
  const item = value && typeof value === 'object' ? value as JsonRecord : {};
  return {
    marked: clampInteger(item.marked, 0, 30),
    struck: clampInteger(item.struck, 0, 30)
  };
}

export function agencyTitle(agent: JsonRecord): string {
  const marked = normalizeTrack(agent.wallTracks?.职能).marked;
  const index = marked <= 1 ? 0 : Math.min(AGENCY_TITLES.length - 1, 1 + Math.floor((marked - 2) / 3));
  return AGENCY_TITLES[index];
}

export function agencyRating(agent: JsonRecord): string {
  const marked = normalizeTrack(agent.wallTracks?.异常).marked;
  const index = marked <= 1 ? 0 : Math.min(AGENCY_RATINGS.length - 1, 1 + Math.floor((marked - 2) / 3));
  return AGENCY_RATINGS[index];
}

export function qaMaximum(agent: JsonRecord, stat: string): number {
  return clampInteger(agent.qa?.[stat], 0, 99);
}

export function qaCurrent(agent: JsonRecord, stat: string): number {
  return clampInteger(agent.qaCurrent?.[stat] ?? qaMaximum(agent, stat), 0, qaMaximum(agent, stat));
}

export function arcChoice(agent: JsonRecord, group: keyof ArcReference): string {
  return asText(agent.arc?.[group]?.choice);
}

export function mergeReferenceDetails(
  agent: JsonRecord,
  reference: ArcReference | null,
  group: keyof ArcReference
): ReferenceEntry | null {
  return findReference(reference, group, arcChoice(agent, group));
}

export function normalizeCareerAgent(agent: JsonRecord | null): JsonRecord | null {
  if (!agent) return null;
  const next = cloneAgent(agent);
  next.arc = next.arc && typeof next.arc === 'object' ? next.arc : {};
  next.qa = next.qa && typeof next.qa === 'object' ? next.qa : {};
  next.qaCurrent = next.qaCurrent && typeof next.qaCurrent === 'object' ? next.qaCurrent : {};
  next.wallTracks = next.wallTracks && typeof next.wallTracks === 'object' ? next.wallTracks : {};
  next.customTracks = Array.isArray(next.customTracks) ? next.customTracks : [];
  next.入职问卷 = next.入职问卷 && typeof next.入职问卷 === 'object' ? next.入职问卷 : {};
  next.申领物 = Array.isArray(next.申领物) ? next.申领物 : [];
  return next;
}

export function buildQuestionStats(
  stats: string[],
  questions: CareerQuestion[],
  answers: Record<number, number>
): Record<string, number> {
  const result = Object.fromEntries(stats.map(stat => [stat, 0]));
  questions.forEach((question, questionIndex) => {
    const selected = question.options?.[answers[questionIndex]];
    const stat = asText(selected?.bonusStat);
    if (!stat || !(stat in result)) return;
    result[stat] = clampInteger(
      result[stat] + asNumber(selected.bonusAmount, 0),
      0,
      99
    );
  });
  return result;
}

export function buildInitializationAgent(input: {
  answers: JsonRecord;
  anomaly: ReferenceEntry;
  reality: ReferenceEntry;
  competency: ReferenceEntry;
  realityAnswers: string[];
  qualificationStats: Record<string, number>;
}): JsonRecord {
  const { answers, anomaly, reality, competency, realityAnswers, qualificationStats } = input;
  const name = asText(answers.name || answers.badgeName);
  const pronouns = asText(answers.pronouns || answers.badgePronouns);
  const realityQuestions = asList(reality.onboardingQuestions);
  const onboarding = {
    ...answers,
    badgeName: name,
    badgePronouns: pronouns,
    realityChoice: referenceName(reality),
    realityQuestions: realityQuestions.slice(0, 3).map((question, index) => ({
      question: asText(question),
      answer: asText(realityAnswers[index])
    }))
  };

  const anomalyAbilities = asList(anomaly.abilities).map(ability => ({
    ...cloneAgent(ability),
    已练习: Boolean(ability?.已练习),
    wellKnown: ability?.wellKnown && typeof ability.wellKnown === 'object'
      ? cloneAgent(ability.wellKnown)
      : { a: 0, b: 0 }
  }));

  return {
    name,
    aka: name,
    pronouns,
    人称代词: pronouns,
    lifecycleStatus: 'active',
    disabled: false,
    qa: qualificationStats,
    qaCurrent: { ...qualificationStats },
    qaPoints: 0,
    嘉奖: 0,
    申诫: 0,
    过载: 0,
    mvp: 0,
    察看期: 0,
    入职问卷: onboarding,
    arc: {
      异常: {
        choice: referenceName(anomaly),
        abilities: anomalyAbilities
      },
      现实: {
        choice: referenceName(reality),
        割裂进度: 0,
        对象源头: '',
        关系: [],
        ...(reality.现实触发器 ? { 现实触发器: cloneAgent(reality.现实触发器) } : {}),
        ...(reality.过载解除 ? { 过载解除: cloneAgent(reality.过载解除) } : {})
      },
      职能: {
        choice: referenceName(competency),
        ...(competency.首要指令 ? { 首要指令: cloneAgent(competency.首要指令) } : {}),
        许可行为: asList(competency.许可行为),
        ...(competency.初始申领物 ? { 初始申领物: cloneAgent(competency.初始申领物) } : {})
      }
    },
    wallTracks: {
      异常: { marked: 0, struck: 0 },
      现实: { marked: 0, struck: 0 },
      职能: { marked: 0, struck: 0 }
    },
    申领物: competency.初始申领物 ? [cloneAgent(competency.初始申领物)] : [],
    customTracks: []
  };
}
