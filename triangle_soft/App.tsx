import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Archive,
  BriefcaseBusiness,
  ClipboardList,
  Gauge,
  HeartHandshake,
  IdCard,
  LockKeyhole,
  Minus,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Triangle
} from 'lucide-react';
import { jsonBody, requestJson } from './api';
import {
  ArcReference,
  CareerQuestion,
  CareerReference,
  CareerResponse,
  EMPTY_TRACK,
  FALLBACK_STATS,
  JsonRecord,
  OnboardingField,
  ReferenceEntry,
  Relationship,
  TrackProgress,
  agencyRating,
  agencyTitle,
  arcChoice,
  asList,
  asNumber,
  asText,
  buildInitializationAgent,
  buildQuestionStats,
  clampInteger,
  cloneAgent,
  mergeReferenceDetails,
  namedText,
  normalizeCareerAgent,
  normalizeRelationship,
  normalizeTrack,
  qaCurrent,
  qaMaximum,
  referenceName
} from './model';
import {
  IconButton,
  LabeledField,
  Readout,
  StatusMessage,
  Stepper,
  SystemButton,
  WindowPanel
} from './components/SystemUi';

type ViewKey = 'overview' | 'onboarding' | 'anomaly' | 'reality' | 'competency' | 'worklife' | 'records';

const VIEW_ITEMS: Array<{ key: ViewKey; label: string; icon: React.ReactNode }> = [
  { key: 'overview', label: '首页', icon: <IdCard size={16} /> },
  { key: 'onboarding', label: '入职问卷', icon: <ClipboardList size={16} /> },
  { key: 'anomaly', label: '异常', icon: <Sparkles size={16} /> },
  { key: 'reality', label: '现实', icon: <HeartHandshake size={16} /> },
  { key: 'competency', label: '职能', icon: <BriefcaseBusiness size={16} /> },
  { key: 'worklife', label: '平衡', icon: <Gauge size={16} /> },
  { key: 'records', label: '记录', icon: <Archive size={16} /> }
];

const DEFAULT_ONBOARDING_FIELDS: OnboardingField[] = [
  { key: 'name', label: '特工姓名', type: 'text', required: true },
  { key: 'pronouns', label: '称谓代词', type: 'text' }
];

function referenceOptions(reference: ArcReference | null, group: keyof ArcReference): ReferenceEntry[] {
  return Array.isArray(reference?.[group]) ? reference![group]! : [];
}

function selectionKey(entry: ReferenceEntry | null): string {
  return asText(entry?.id || entry?.name);
}

function summaryText(value: unknown, maximum = 92): string {
  const text = asText(value).replace(/\s+/g, ' ');
  return text.length > maximum ? `${text.slice(0, maximum)}…` : text;
}

function referenceSummary(entry: ReferenceEntry, title: string): string {
  const direct = summaryText(entry.description);
  if (direct) return direct;
  if (title.includes('异常')) {
    const ability = asList(entry.abilities)[0] || {};
    return summaryText(`${asText(ability.name)}：${asText(ability.description || ability.text)}`);
  }
  if (title.includes('现实')) {
    const trigger = namedText(entry.现实触发器, '现实触发器');
    return summaryText(`${trigger.name}：${trigger.description}`);
  }
  if (title.includes('职能')) {
    const directive = namedText(entry.首要指令, '首要指令');
    return summaryText(`${directive.name} ${directive.description}`);
  }
  return '机构档案尚无公开摘要';
}

function ReferencePicker({
  title,
  entries,
  selected,
  onSelect
}: {
  title: string;
  entries: ReferenceEntry[];
  selected: ReferenceEntry | null;
  onSelect: (entry: ReferenceEntry) => void;
}) {
  return (
    <WindowPanel title={title} code={`${entries.length} ENTRIES`} className="reference-picker">
      {entries.length ? (
        <div className="reference-option-list">
          {entries.map(entry => {
            const key = selectionKey(entry);
            const active = key === selectionKey(selected);
            return (
              <button
                type="button"
                key={key}
                className={active ? 'reference-option active' : 'reference-option'}
                onClick={() => onSelect(entry)}
              >
                <span className="reference-option-mark"><Triangle size={15} fill="currentColor" /></span>
                <span>
                  <strong>{referenceName(entry)}</strong>
                  <small>{referenceSummary(entry, title)}</small>
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="configuration-empty">尚未配置该类目。请由总经理导入私有 ARC 资料。</div>
      )}
    </WindowPanel>
  );
}

function QualificationQuestions({
  questions,
  answers,
  onAnswer
}: {
  questions: CareerQuestion[];
  answers: Record<number, number>;
  onAnswer: (questionIndex: number, optionIndex: number) => void;
}) {
  if (!questions.length) {
    return <div className="configuration-empty">该职能尚未配置资质问卷。</div>;
  }
  return (
    <div className="question-list">
      {questions.slice(0, 3).map((question, questionIndex) => (
        <fieldset className="question-block" key={`${question.question}-${questionIndex}`}>
          <legend>{questionIndex + 1}. {question.question}</legend>
          {(question.options || []).map((option, optionIndex) => (
            <label className="question-option" key={`${option.text}-${optionIndex}`}>
              <input
                type="radio"
                name={`qualification-${questionIndex}`}
                checked={answers[questionIndex] === optionIndex}
                onChange={() => onAnswer(questionIndex, optionIndex)}
              />
              <span>{option.text}</span>
              {option.bonusStat ? <small>+{asNumber(option.bonusAmount)} {option.bonusStat}</small> : null}
            </label>
          ))}
        </fieldset>
      ))}
    </div>
  );
}

function InitializationView({
  arcReference,
  careerReference,
  busy,
  onSubmit
}: {
  arcReference: ArcReference | null;
  careerReference: CareerReference | null;
  busy: boolean;
  onSubmit: (agent: JsonRecord) => Promise<void>;
}) {
  const fields = careerReference?.onboardingFields?.length
    ? careerReference.onboardingFields
    : DEFAULT_ONBOARDING_FIELDS;
  const stats = careerReference?.stats?.length ? careerReference.stats : FALLBACK_STATS;
  const [answers, setAnswers] = useState<JsonRecord>({});
  const [anomaly, setAnomaly] = useState<ReferenceEntry | null>(null);
  const [reality, setReality] = useState<ReferenceEntry | null>(null);
  const [competency, setCompetency] = useState<ReferenceEntry | null>(null);
  const [realityAnswers, setRealityAnswers] = useState<string[]>(['', '', '']);
  const [qualificationAnswers, setQualificationAnswers] = useState<Record<number, number>>({});
  const [error, setError] = useState('');

  const qualificationQuestions = useMemo(() => {
    if (!competency) return [];
    const name = referenceName(competency);
    const id = asText(competency.id);
    return careerReference?.competencyQuestions?.[name]
      || careerReference?.competencyQuestions?.[id]
      || careerReference?.competencyQuestions?.default
      || [];
  }, [careerReference, competency]);

  const realityQuestions = asList(reality?.onboardingQuestions).slice(0, 3).map(asText);

  const submit = async () => {
    setError('');
    if (!asText(answers.name || answers.badgeName)) {
      setError('请填写特工姓名。');
      return;
    }
    if (!anomaly || !reality || !competency) {
      setError('请完成异常、现实和职能选择。');
      return;
    }
    if (realityQuestions.some((_question, index) => !asText(realityAnswers[index]))) {
      setError('请回答所选现实的三项问题。');
      return;
    }
    if (qualificationQuestions.slice(0, 3).some((_question, index) => qualificationAnswers[index] == null)) {
      setError('请回答职能资质的三项问题。');
      return;
    }

    const qualificationStats = buildQuestionStats(stats, qualificationQuestions, qualificationAnswers);
    await onSubmit(buildInitializationAgent({
      answers,
      anomaly,
      reality,
      competency,
      realityAnswers,
      qualificationStats
    }));
  };

  return (
    <main className="initialization">
      <header className="initialization-heading">
        <span className="institution-mark" aria-hidden="true"></span>
        <div>
          <p>PERSONNEL INTAKE / FORM 98-C</p>
          <h1>初始化特工档案</h1>
          <span>提交后进入总经理审批队列。</span>
        </div>
      </header>

      <WindowPanel title="入职问卷" code="REQUIRED">
        <div className="form-grid onboarding-form-grid">
          {fields.map(field => (
            <LabeledField key={field.key} label={field.label}>
              {field.type === 'textarea' ? (
                <textarea
                  rows={3}
                  required={field.required}
                  value={asText(answers[field.key])}
                  onChange={event => setAnswers(current => ({ ...current, [field.key]: event.target.value }))}
                />
              ) : (
                <input
                  type="text"
                  required={field.required}
                  value={asText(answers[field.key])}
                  onChange={event => setAnswers(current => ({ ...current, [field.key]: event.target.value }))}
                />
              )}
            </LabeledField>
          ))}
        </div>
      </WindowPanel>

      <div className="initialization-arc-grid">
        <ReferencePicker title="选择异常" entries={referenceOptions(arcReference, '异常')} selected={anomaly} onSelect={setAnomaly} />
        <ReferencePicker
          title="选择现实"
          entries={referenceOptions(arcReference, '现实')}
          selected={reality}
          onSelect={entry => {
            setReality(entry);
            setRealityAnswers(['', '', '']);
          }}
        />
        <ReferencePicker
          title="选择职能"
          entries={referenceOptions(arcReference, '职能')}
          selected={competency}
          onSelect={entry => {
            setCompetency(entry);
            setQualificationAnswers({});
          }}
        />
      </div>

      <WindowPanel title="现实专项问卷" code={reality ? referenceName(reality) : 'WAITING'}>
        {realityQuestions.length ? (
          <div className="form-grid">
            {realityQuestions.map((question, index) => (
              <LabeledField key={`${question}-${index}`} label={`${index + 1}. ${question}`}>
                <textarea
                  rows={3}
                  value={realityAnswers[index] || ''}
                  onChange={event => setRealityAnswers(current => {
                    const next = [...current];
                    next[index] = event.target.value;
                    return next;
                  })}
                />
              </LabeledField>
            ))}
          </div>
        ) : (
          <div className="configuration-empty">选择现实后显示其专项问题。</div>
        )}
      </WindowPanel>

      <WindowPanel title="职能资质问卷" code={competency ? referenceName(competency) : 'WAITING'}>
        <QualificationQuestions
          questions={qualificationQuestions}
          answers={qualificationAnswers}
          onAnswer={(questionIndex, optionIndex) => setQualificationAnswers(current => ({
            ...current,
            [questionIndex]: optionIndex
          }))}
        />
      </WindowPanel>

      {error ? <StatusMessage kind="error">{error}</StatusMessage> : null}
      <div className="initialization-actions">
        <SystemButton tone="primary" disabled={busy} onClick={submit}>
          {busy ? <RefreshCw size={16} className="spin" /> : <ClipboardList size={16} />}
          {busy ? '正在提交' : '提交初始化审批'}
        </SystemButton>
      </div>
    </main>
  );
}

function NamedFeature({ label, value }: { label: string; value: unknown }) {
  const item = namedText(value, label);
  return (
    <div className="named-feature">
      <span>{label}</span>
      <strong>{item.name || '—'}</strong>
      <p>{item.description || '暂无说明'}</p>
    </div>
  );
}

function ArcSummary({
  group,
  agent,
  reference
}: {
  group: keyof ArcReference;
  agent: JsonRecord;
  reference: ArcReference | null;
}) {
  const selected = mergeReferenceDetails(agent, reference, group);
  const stored = agent.arc?.[group] || {};
  const details = group === '异常'
    ? asList(stored.abilities).map((ability, index) => {
        const standard = asList(selected?.abilities).find(entry => asText(entry.name) === asText(ability.name));
        const merged = { ...standard, ...ability };
        return {
          label: asText(merged.name) || `能力 ${index + 1}`,
          value: summaryText(merged.description || merged.text, 118)
        };
      }).slice(0, 3)
    : group === '现实'
      ? [
          { label: '现实触发器', value: summaryText(namedText(stored.现实触发器 || selected?.现实触发器).description, 118) },
          { label: '过载解除', value: summaryText(namedText(stored.过载解除 || selected?.过载解除).description, 118) }
        ]
      : [
          { label: '首要指令', value: summaryText(namedText(stored.首要指令 || selected?.首要指令).description, 118) },
          { label: '许可行为', value: asList(stored.许可行为).length ? asList(stored.许可行为).map(asText).join('；') : asList(selected?.许可行为).map(asText).join('；') }
        ];
  return (
    <div className={`arc-summary arc-${group}`}>
      <span>{group}</span>
      <strong>{arcChoice(agent, group) || '未配置'}</strong>
      <div className="arc-summary-details">
        {details.filter(detail => detail.value).map((detail, index) => (
          <p key={`${detail.label}-${index}`}><b>{detail.label}</b><small>{detail.value}</small></p>
        ))}
        {!details.some(detail => detail.value) ? <p><small>机构档案中暂无公开摘要。</small></p> : null}
      </div>
    </div>
  );
}

function QaResourceGrid({
  agent,
  stats,
  hasDraft,
  busy,
  onLimit,
  onCurrent,
  onPoints,
  onRestore
}: {
  agent: JsonRecord;
  stats: string[];
  hasDraft: boolean;
  busy: boolean;
  onLimit: (stat: string, delta: number) => void;
  onCurrent: (stat: string, delta: number) => void;
  onPoints: (delta: number) => void;
  onRestore: () => void;
}) {
  const points = clampInteger(agent.qaPoints ?? agent.totalGrowthPoints, 0, 999);
  return (
    <WindowPanel title="QA 资源表" code={hasDraft ? 'PENDING' : 'LIVE'}>
      <div className="qa-toolbar">
        <span>剩余点数</span>
        <IconButton label="减少剩余点数" disabled={busy || points <= 0} onClick={() => onPoints(-1)}><Minus size={14} /></IconButton>
        <output>{points}</output>
        <IconButton label="增加剩余点数" disabled={busy} onClick={() => onPoints(1)}><Plus size={14} /></IconButton>
        <SystemButton compact disabled={busy || hasDraft} onClick={onRestore}>全部恢复</SystemButton>
      </div>
      {hasDraft ? (
        <p className="pending-note">当前显示的是待审批内容。消耗、恢复会在审批完成前锁定。</p>
      ) : null}
      <div className="qa-grid">
        {stats.map(stat => {
          const maximum = qaMaximum(agent, stat);
          const current = Math.min(maximum, qaCurrent(agent, stat));
          return (
            <div className="qa-stat" key={stat}>
              <header><strong>{stat}</strong><span>{current} / {maximum}</span></header>
              <div className="qa-triangle-meter" aria-label={`${stat}当前 ${current}，上限 ${maximum}`}>
                {Array.from({ length: 9 }, (_item, index) => (
                  <i
                    key={index}
                    className={[
                      'qa-triangle',
                      index % 2 === 0 ? 'up' : 'down',
                      index < current ? 'filled' : index < maximum ? 'available' : 'locked'
                    ].join(' ')}
                    title={`第 ${index + 1} 点${index < current ? '可用' : index < maximum ? '已消耗' : '未解锁'}`}
                  ><span>{index + 1}</span></i>
                ))}
              </div>
              <div className="qa-actions">
                <div className="qa-action-group">
                  <span>保证上限</span>
                  <IconButton label={`降低${stat}上限`} disabled={busy || maximum <= 0} onClick={() => onLimit(stat, -1)}><Minus size={13} /></IconButton>
                  <output>{maximum}</output>
                  <IconButton label={`提高${stat}上限`} disabled={busy || points <= 0 || maximum >= 9} onClick={() => onLimit(stat, 1)}><Plus size={13} /></IconButton>
                </div>
                <div className="qa-action-group qa-current-resource">
                  <span>当前资源</span>
                  <SystemButton
                    compact
                    className="qa-consume-button"
                    aria-label={`消耗${stat}一点当前资源`}
                    disabled={busy || hasDraft || current <= 0}
                    onClick={() => onCurrent(stat, -1)}
                  >
                    消耗 -1
                  </SystemButton>
                  <output>{current}</output>
                  <IconButton label={`恢复${stat}`} disabled={busy || hasDraft || current >= maximum} onClick={() => onCurrent(stat, 1)}><Plus size={13} /></IconButton>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </WindowPanel>
  );
}

function TrackEditor({
  label,
  value,
  markers,
  disabled,
  onChange
}: {
  label: string;
  value: TrackProgress;
  markers?: Record<string, string>;
  disabled: boolean;
  onChange: (value: TrackProgress) => void;
}) {
  const track = normalizeTrack(value);
  const explanation = label.startsWith('职能')
    ? '填写职能轨道时，可提升一项资质的保证上限。'
    : label.startsWith('现实')
      ? '填写现实轨道时，可提升一段人际关系的连结。'
      : '填写异常轨道时，可选择练习能力或推进“为人所知”。';
  return (
    <div className={`track-editor track-${label.replace('轨道', '')}`}>
      <header>
        <strong>{label}</strong>
        <span>填写 {track.marked} · 划除 {track.struck}</span>
      </header>
      <p className="track-explanation">{explanation} 由左向右填写，划除从轨道末端向左推进；带标记的格子对应已配置的高墙档案。</p>
      <div className="track-cells">
        {Array.from({ length: 30 }, (_item, index) => {
          const number = index + 1;
          const marker = asText(markers?.[String(index)]).toUpperCase();
          const className = [
            number <= track.marked ? 'marked' : '',
            index >= 30 - track.struck ? 'struck' : '',
            marker ? 'has-marker' : ''
          ].filter(Boolean).join(' ');
          return (
            <span
              className="track-node"
              key={number}
              style={{ gridColumn: index < 15 ? index + 1 : 30 - index, gridRow: index < 15 ? 1 : 2 }}
            >
              <i className={className} title={`${label}第 ${number} 格${marker ? ` · ${marker}` : ''}`}>
                <span>{marker || number}</span>
              </i>
              {index < 29 ? <b aria-hidden="true"></b> : null}
            </span>
          );
        })}
      </div>
      <div className="track-controls">
        <Stepper
          label="填写"
          value={track.marked}
          maximum={30}
          disabled={disabled}
          onChange={marked => onChange({ ...track, marked })}
        />
        <Stepper
          label="划除"
          value={track.struck}
          maximum={30}
          disabled={disabled}
          onChange={struck => onChange({ ...track, struck })}
        />
      </div>
    </div>
  );
}

function App() {
  const [career, setCareer] = useState<CareerResponse | null>(null);
  const [agent, setAgent] = useState<JsonRecord | null>(null);
  const [arcReference, setArcReference] = useState<ArcReference | null>(null);
  const [careerReference, setCareerReference] = useState<CareerReference | null>(null);
  const [manualConfig, setManualConfig] = useState<JsonRecord>({});
  const [catalogItems, setCatalogItems] = useState<JsonRecord[]>([]);
  const [view, setView] = useState<ViewKey>('overview');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [newRecordName, setNewRecordName] = useState('');
  const [newRecordMaximum, setNewRecordMaximum] = useState(5);
  const refreshSerial = useRef(0);

  const stats = careerReference?.stats?.length ? careerReference.stats : FALLBACK_STATS;
  const hasDraft = Boolean(career?.hasDraft);

  const load = useCallback(async (silent = false) => {
    const serial = ++refreshSerial.current;
    if (!silent) setLoading(true);
    setError('');
    try {
      const [careerData, arcData, referenceData, catalogData, manualData] = await Promise.all([
        requestJson<CareerResponse>('/api/career/me'),
        requestJson<ArcReference>('/api/arc-reference').catch(() => ({})),
        requestJson<CareerReference>('/api/data/career-reference').catch(() => ({})),
        requestJson<{ items?: JsonRecord[] }>('/api/items').catch(() => ({ items: [] })),
        requestJson<JsonRecord>('/api/manual/config').catch(() => ({}))
      ]);
      if (serial !== refreshSerial.current) return;
      setCareer(careerData);
      setAgent(normalizeCareerAgent(careerData.effectiveAgent || careerData.agent));
      setArcReference(arcData);
      setCareerReference(referenceData);
      setCatalogItems(Array.isArray(catalogData.items) ? catalogData.items : []);
      setManualConfig(manualData);
      setNotice(careerData.hasDraft ? '存在待审批内容' : '实际档案已同步');
    } catch (loadError) {
      if (serial !== refreshSerial.current) return;
      setError(loadError instanceof Error ? loadError.message : '职业生涯档案加载失败');
    } finally {
      if (serial === refreshSerial.current && !silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const refresh = () => void load(true);
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type === 'agencyData:changed' && ['statuses', 'items', 'arc-reference'].includes(event.data?.resource)) {
        refresh();
      }
    };
    const onVisibility = () => {
      if (!document.hidden) refresh();
    };
    window.addEventListener('focus', refresh);
    window.addEventListener('message', onMessage);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener('message', onMessage);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [load]);

  const commitDraft = async (next: JsonRecord, success = '已送交审批') => {
    setAgent(next);
    setBusy(true);
    setError('');
    try {
      const result = await requestJson<{ draft?: JsonRecord | null; unchanged?: boolean }>('/api/career/me/draft', {
        method: 'PUT',
        ...jsonBody({ agent: next })
      });
      const draftPayload = result.draft?.payload;
      setCareer(current => current ? { ...current, hasDraft: Boolean(result.draft), draft: result.draft || null } : current);
      setAgent(normalizeCareerAgent(draftPayload || next));
      setNotice(result.unchanged ? '没有检测到需要审批的变化' : success);
    } catch (mutationError) {
      setError(mutationError instanceof Error ? mutationError.message : '审批草稿保存失败');
      await load(true);
    } finally {
      setBusy(false);
    }
  };

  const commitActual = async (next: JsonRecord, success = '实际档案已更新') => {
    setAgent(next);
    setBusy(true);
    setError('');
    try {
      const result = await requestJson<{ agent: JsonRecord }>('/api/career/me/actual', {
        method: 'PATCH',
        ...jsonBody({ agent: next })
      });
      const committed = normalizeCareerAgent(result.agent);
      setAgent(committed);
      setCareer(current => current ? { ...current, agent: committed, effectiveAgent: committed } : current);
      setNotice(success);
    } catch (mutationError) {
      setError(mutationError instanceof Error ? mutationError.message : '实际档案保存失败');
      await load(true);
    } finally {
      setBusy(false);
    }
  };

  const mutateDraft = (mutator: (next: JsonRecord) => void, success?: string) => {
    if (!agent || busy) return;
    const next = cloneAgent(agent);
    mutator(next);
    void commitDraft(next, success);
  };

  const mutateActual = (mutator: (next: JsonRecord) => void, success?: string) => {
    if (!agent || busy || hasDraft) return;
    const next = cloneAgent(agent);
    mutator(next);
    void commitActual(next, success);
  };

  const submitInitialization = async (payload: JsonRecord) => {
    setBusy(true);
    setError('');
    try {
      await requestJson('/api/career/me/init', {
        method: 'POST',
        ...jsonBody({ agent: payload })
      });
      setNotice('初始化资料已提交审批');
      await load(true);
    } catch (initializationError) {
      setError(initializationError instanceof Error ? initializationError.message : '初始化提交失败');
      throw initializationError;
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return <div className="center-screen"><StatusMessage kind="loading">正在接入职业生涯档案</StatusMessage></div>;
  }

  if (error && !career) {
    return <div className="center-screen"><StatusMessage kind="error" action={() => void load()}>{error}</StatusMessage></div>;
  }

  if (career?.gm) {
    return (
      <div className="center-screen">
        <StatusMessage kind="info">总经理账号没有个人职业生涯档案。请在管理后台审批特工提交内容。</StatusMessage>
      </div>
    );
  }

  if (career?.needsBinding || !agent) {
    return (
      <>
        {error ? <div className="global-error"><StatusMessage kind="error">{error}</StatusMessage></div> : null}
        <InitializationView
          arcReference={arcReference}
          careerReference={careerReference}
          busy={busy}
          onSubmit={submitInitialization}
        />
      </>
    );
  }

  const anomalyReference = mergeReferenceDetails(agent, arcReference, '异常');
  const realityReference = mergeReferenceDetails(agent, arcReference, '现实');
  const competencyReference = mergeReferenceDetails(agent, arcReference, '职能');
  const storedAnomalyAbilities = asList(agent.arc?.异常?.abilities);
  const referenceAnomalyAbilities = asList(anomalyReference?.abilities);
  const anomalyAbilities = storedAnomalyAbilities.length
    ? storedAnomalyAbilities.map(ability => {
        const standard = referenceAnomalyAbilities.find(entry => asText(entry.name) === asText(ability.name));
        return {
          ...standard,
          ...ability,
          description: asText(ability.description || ability.text || standard?.description || standard?.text)
        };
      })
    : referenceAnomalyAbilities;
  const realityTrigger = agent.arc?.现实?.现实触发器 || realityReference?.现实触发器;
  const overloadRelief = agent.arc?.现实?.过载解除 || realityReference?.过载解除;
  const primeDirective = agent.arc?.职能?.首要指令 || competencyReference?.首要指令;
  const authorizedActivities = asList(agent.arc?.职能?.许可行为).length
    ? asList(agent.arc?.职能?.许可行为)
    : asList(competencyReference?.许可行为);
  const initialItem = agent.arc?.职能?.初始申领物 || competencyReference?.初始申领物;
  const initialItemName = namedText(initialItem, '初始申领物').name;
  const inventory = asList(agent.申领物).filter(item => namedText(item).name !== initialItemName);
  const relationships = asList(agent.arc?.现实?.关系).map((item, index) => normalizeRelationship(item, index));

  const updateQaLimit = (stat: string, delta: number) => mutateDraft(next => {
    next.qa = next.qa || {};
    next.qaCurrent = next.qaCurrent || {};
    const maximum = qaMaximum(next, stat);
    const points = clampInteger(next.qaPoints ?? next.totalGrowthPoints, 0, 999);
    if (delta > 0 && points <= 0) return;
    const updated = Math.max(0, maximum + delta);
    next.qa[stat] = updated;
    next.qaCurrent[stat] = Math.min(qaCurrent(next, stat), updated);
    next.qaPoints = Math.max(0, points - delta);
  }, `${stat}上限变更已送交审批`);

  const updateQaCurrent = (stat: string, delta: number) => mutateActual(next => {
    next.qaCurrent = next.qaCurrent || {};
    next.qaCurrent[stat] = clampInteger(qaCurrent(next, stat) + delta, 0, qaMaximum(next, stat));
  }, `${stat}资源已更新`);

  const updateQaPoints = (delta: number) => mutateDraft(next => {
    next.qaPoints = Math.max(0, clampInteger(next.qaPoints ?? next.totalGrowthPoints, 0, 999) + delta);
  }, '剩余点数变更已送交审批');

  const restoreQa = () => mutateActual(next => {
    next.qaCurrent = Object.fromEntries(stats.map(stat => [stat, qaMaximum(next, stat)]));
  }, '全部 QA 资源已恢复');

  const renderOverview = () => (
    <div className="view-stack">
      <div className="identity-grid">
        <WindowPanel title="身份档案" code={asText(agent.lifecycleStatus || 'ACTIVE').toUpperCase()}>
          <div className="identity-record">
            <span className="identity-seal"><Triangle size={28} fill="currentColor" /></span>
            <div>
              <span>AGENT RECORD</span>
              <h2>{asText(agent.name) || '未命名特工'}</h2>
              <p>{asText(agent.aka) || '暂无代号'}</p>
            </div>
          </div>
          <div className="form-grid compact-grid">
            <LabeledField label="称谓代词" hint="离开输入框后进入审批">
              <input
                key={asText(agent.pronouns || agent.人称代词)}
                type="text"
                defaultValue={asText(agent.pronouns || agent.人称代词)}
                onBlur={event => {
                  const value = event.target.value.trim();
                  if (value === asText(agent.pronouns || agent.人称代词)) return;
                  mutateDraft(next => {
                    next.pronouns = value;
                    next.人称代词 = value;
                  }, '称谓代词已送交审批');
                }}
              />
            </LabeledField>
            <Readout label="机构头衔" value={agencyTitle(agent)} />
            <Readout label="机构评级" value={agencyRating(agent)} />
          </div>
        </WindowPanel>

        <WindowPanel title="绩效与状态" code="READ ONLY">
          <div className="performance-grid">
            <Readout label="嘉奖" value={asNumber(agent.嘉奖)} tone="blue" />
            <Readout label="申诫" value={asNumber(agent.申诫)} tone="red" />
            <Readout label="过载" value={asNumber(agent.过载)} tone="gold" />
            <Readout label="MVP" value={asNumber(agent.mvp)} />
            <Readout label="察看期" value={asNumber(agent.察看期)} />
          </div>
        </WindowPanel>
      </div>

      <QaResourceGrid
        agent={agent}
        stats={stats}
        hasDraft={hasDraft}
        busy={busy}
        onLimit={updateQaLimit}
        onCurrent={updateQaCurrent}
        onPoints={updateQaPoints}
        onRestore={restoreQa}
      />

      <WindowPanel title="ARC 摘要" code="PERSONNEL CLEARANCE">
        <div className="arc-summary-grid">
          <ArcSummary group="异常" agent={agent} reference={arcReference} />
          <ArcSummary group="现实" agent={agent} reference={arcReference} />
          <ArcSummary group="职能" agent={agent} reference={arcReference} />
        </div>
      </WindowPanel>

    </div>
  );

  const onboardingFields = careerReference?.onboardingFields?.length
    ? careerReference.onboardingFields
    : DEFAULT_ONBOARDING_FIELDS;

  const renderOnboarding = () => (
    <WindowPanel title="入职问卷" code="APPROVAL CONTROLLED">
      <div className="form-grid onboarding-form-grid">
        {onboardingFields.map(field => {
          const onboarding = agent.入职问卷 || {};
          const current = field.key === 'name'
            ? asText(onboarding.badgeName || agent.name)
            : field.key === 'pronouns'
              ? asText(onboarding.badgePronouns || agent.pronouns || agent.人称代词)
              : asText(onboarding[field.key]);
          const save = (value: string) => {
            if (value === current) return;
            mutateDraft(next => {
              next.入职问卷 = next.入职问卷 || {};
              next.入职问卷[field.key] = value;
              if (field.key === 'name') {
                next.name = value;
                next.入职问卷.badgeName = value;
              }
              if (field.key === 'pronouns') {
                next.pronouns = value;
                next.人称代词 = value;
                next.入职问卷.badgePronouns = value;
              }
            }, `${field.label}已送交审批`);
          };
          return (
            <LabeledField key={`${field.key}-${current}`} label={field.label}>
              {field.type === 'textarea' ? (
                <textarea rows={3} defaultValue={current} onBlur={event => save(event.target.value.trim())} />
              ) : (
                <input type="text" defaultValue={current} onBlur={event => save(event.target.value.trim())} />
              )}
            </LabeledField>
          );
        })}
        {asList(agent.入职问卷?.realityQuestions).map((item, index) => (
          <LabeledField key={`reality-question-${index}`} label={asText(item.question) || `现实问题 ${index + 1}`}>
            <textarea
              rows={3}
              defaultValue={asText(item.answer)}
              onBlur={event => {
                const value = event.target.value.trim();
                if (value === asText(item.answer)) return;
                mutateDraft(next => {
                  const questions = asList(next.入职问卷?.realityQuestions);
                  questions[index] = { ...questions[index], answer: value };
                  next.入职问卷.realityQuestions = questions;
                }, '现实专项回答已送交审批');
              }}
            />
          </LabeledField>
        ))}
      </div>
    </WindowPanel>
  );

  const renderAnomaly = () => (
    <div className="view-stack">
      <WindowPanel title={`异常 · ${arcChoice(agent, '异常') || '未配置'}`} code="ANOMALOUS CAPABILITY">
        <p className="section-lead">{anomalyReference ? referenceSummary(anomalyReference, '异常') : '机构参考目录中暂无异常摘要。'}</p>
      </WindowPanel>
      <div className="ability-list">
        {anomalyAbilities.map((ability, index) => {
          const item = typeof ability === 'object' ? ability : { name: asText(ability) };
          const wellKnown = item.wellKnown || {};
          return (
            <article className="ability-entry" key={`${item.name || 'ability'}-${index}`}>
              <header>
                <span>{String(index + 1).padStart(2, '0')}</span>
                <div><strong>{asText(item.name) || `能力 ${index + 1}`}</strong><small>ANOMALY PROCEDURE</small></div>
                <label className="classic-check">
                  <input
                    type="checkbox"
                    checked={Boolean(item.已练习)}
                    disabled={busy}
                    onChange={event => mutateDraft(next => {
                      const abilities = asList(next.arc?.异常?.abilities);
                      abilities[index] = { ...abilities[index], 已练习: event.target.checked };
                      next.arc.异常.abilities = abilities;
                    }, '练习状态已送交审批')}
                  />
                  <span>已练习</span>
                </label>
              </header>
              <p>{asText(item.description) || '暂无能力说明。'}</p>
              <footer>
                <span>为人所知 A</span><MeterBoxes value={asNumber(wellKnown.a)} maximum={3} />
                <span>为人所知 B</span><MeterBoxes value={asNumber(wellKnown.b)} maximum={3} />
              </footer>
            </article>
          );
        })}
      </div>
    </div>
  );

  const saveRelationship = (index: number, relationship: Relationship | null) => mutateDraft(next => {
    const list = asList(next.arc?.现实?.关系).map((item, itemIndex) => normalizeRelationship(item, itemIndex));
    if (relationship) list[index] = relationship;
    else list.splice(index, 1);
    next.arc = next.arc || {};
    next.arc.现实 = next.arc.现实 || {};
    next.arc.现实.关系 = list;
  }, '人际关系已送交审批');

  const renderReality = () => (
    <div className="view-stack">
      <WindowPanel title={`现实 · ${arcChoice(agent, '现实') || '未配置'}`} code="REALITY ANCHOR">
        <div className="feature-grid">
          <NamedFeature label="现实触发器" value={realityTrigger} />
          <NamedFeature label="过载解除" value={overloadRelief} />
        </div>
        <div className="form-grid compact-grid reality-controls">
          <div className="rupture-editor">
            <Stepper
              label="割裂进度"
              value={clampInteger(agent.arc?.现实?.割裂进度 ?? agent.exposure, 0, 4)}
              maximum={4}
              disabled={busy}
              onChange={value => mutateDraft(next => {
                next.arc = next.arc || {};
                next.arc.现实 = next.arc.现实 || {};
                next.arc.现实.割裂进度 = value;
              }, '割裂进度已送交审批')}
            />
            <MeterBoxes value={clampInteger(agent.arc?.现实?.割裂进度 ?? agent.exposure, 0, 4)} maximum={4} />
            <small>达到上限后，请与总经理确认现实变化。</small>
          </div>
          <LabeledField label="对象源头" hint="离开输入框后进入审批">
            <input
              key={asText(agent.arc?.现实?.对象源头)}
              type="text"
              defaultValue={asText(agent.arc?.现实?.对象源头)}
              onBlur={event => {
                const value = event.target.value.trim();
                if (value === asText(agent.arc?.现实?.对象源头)) return;
                mutateDraft(next => {
                  next.arc = next.arc || {};
                  next.arc.现实 = next.arc.现实 || {};
                  next.arc.现实.对象源头 = value;
                }, '对象源头已送交审批');
              }}
            />
          </LabeledField>
        </div>
      </WindowPanel>

      <WindowPanel title="人际关系" code={`${relationships.length} RECORDS`}>
        <div className="relationship-list">
          {relationships.map((relationship, index) => (
            <RelationshipEditor
              key={relationship.id}
              value={relationship}
              busy={busy}
              onSave={value => saveRelationship(index, value)}
              onDelete={() => saveRelationship(index, null)}
            />
          ))}
          <SystemButton
            disabled={busy}
            onClick={() => saveRelationship(relationships.length, normalizeRelationship({}, relationships.length))}
          >
            <Plus size={15} />新增关系
          </SystemButton>
        </div>
      </WindowPanel>
    </div>
  );

  const renderCompetency = () => (
    <div className="view-stack">
      <WindowPanel title={`职能 · ${arcChoice(agent, '职能') || '未配置'}`} code="AUTHORIZED DUTIES">
        <NamedFeature label="首要指令" value={primeDirective} />
        <div className="authorized-list">
          <span>许可行为</span>
          {authorizedActivities.length
            ? authorizedActivities.map((activity, index) => <p key={`${activity}-${index}`}>{index + 1}. {asText(activity)}</p>)
            : <p>暂无许可行为。</p>}
        </div>
      </WindowPanel>
      <WindowPanel title="初始申领物" code="READ ONLY">
        <NamedFeature label="机构配发" value={initialItem} />
      </WindowPanel>
      <WindowPanel title="库存" code={`${inventory.length} ITEMS`}>
        <div className="inventory-list">
          {inventory.length ? inventory.map((entry, index) => {
            const item = namedText(entry, `物品 ${index + 1}`);
            const catalog = catalogItems.find(value =>
              asText(value.id) === asText(entry.catalogItemId || entry.id)
              || asText(value.name) === item.name
            );
            return (
              <article key={`${item.name}-${index}`}>
                {catalog?.imageUrl || entry.imageUrl ? <img src={catalog?.imageUrl || entry.imageUrl} alt="" /> : <span className="inventory-placeholder"><Archive size={22} /></span>}
                <div>
                  <strong>{item.name}</strong>
                  <p>{item.description || asText(catalog?.description) || '暂无说明'}</p>
                  <small>{asText(entry.sourceAttribution || catalog?.sourceAttribution || entry.来源归属)}</small>
                  {asText(entry.notes || catalog?.notes || entry.机构备注) ? <em>{asText(entry.notes || catalog?.notes || entry.机构备注)}</em> : null}
                </div>
              </article>
            );
          }) : <div className="configuration-empty">当前没有额外库存。</div>}
        </div>
      </WindowPanel>
    </div>
  );

  const renderWorklife = () => (
    <div className="view-stack">
      <WindowPanel title="工作与生活平衡" code="APPROVAL CONTROLLED">
        <p className="balance-directive">在任意轨道填写一格时，其他轨道需要分别从末端划除一格。三条轨道的填写和划除方向相反。</p>
        <div className="performance-grid compact-performance">
          <Readout label="MVP" value={asNumber(agent.mvp)} />
          <Readout label="察看期" value={asNumber(agent.察看期)} />
        </div>
      </WindowPanel>
      {(['异常', '现实', '职能'] as const).map(group => (
        <TrackEditor
          key={group}
          label={`${group}轨道`}
          value={normalizeTrack(agent.wallTracks?.[group] || EMPTY_TRACK)}
          markers={manualConfig?.trackTagSlots?.[group] || {}}
          disabled={busy}
          onChange={value => mutateDraft(next => {
            next.wallTracks = next.wallTracks || {};
            next.wallTracks[group] = value;
          }, `${group}轨道已送交审批`)}
        />
      ))}
    </div>
  );

  const records = asList(agent.customTracks);
  const renderRecords = () => (
    <WindowPanel title="自定义记录" code="DIRECT WRITE">
      {hasDraft ? <p className="pending-note">审批期间记录仍可直接写入实际档案。</p> : null}
      <div className="record-create">
        <LabeledField label="记录名称">
          <input value={newRecordName} onChange={event => setNewRecordName(event.target.value)} />
        </LabeledField>
        <LabeledField label="上限">
          <input type="number" min="1" max="30" value={newRecordMaximum} onChange={event => setNewRecordMaximum(clampInteger(event.target.value, 1, 30))} />
        </LabeledField>
        <SystemButton
          tone="primary"
          disabled={busy || !newRecordName.trim()}
          onClick={() => {
            const next = cloneAgent(agent);
            next.customTracks = [...records, {
              id: `record-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
              name: newRecordName.trim(),
              value: 0,
              max: newRecordMaximum
            }];
            setNewRecordName('');
            void commitActual(next, '记录已新增');
          }}
        >
          <Plus size={15} />新增记录
        </SystemButton>
      </div>
      <div className="record-list">
        {records.map((record, index) => {
          const maximum = clampInteger(record.max, 1, 30);
          const value = clampInteger(record.value, 0, maximum);
          return (
            <article key={asText(record.id) || `${record.name}-${index}`} className="custom-record">
            <div className="custom-record-head">
              <LabeledField label="记录名称">
                <input
                  key={`${asText(record.id)}-name-${asText(record.name)}`}
                  defaultValue={asText(record.name)}
                  onBlur={event => {
                    const name = event.target.value.trim();
                    if (!name || name === asText(record.name)) return;
                    const next = cloneAgent(agent);
                    next.customTracks[index] = { ...record, name };
                    void commitActual(next, '记录名称已更新');
                  }}
                />
              </LabeledField>
              <LabeledField label="上限（最多 30）">
                <input
                  key={`${asText(record.id)}-max-${maximum}`}
                  type="number"
                  min="1"
                  max="30"
                  defaultValue={maximum}
                  onBlur={event => {
                    const max = clampInteger(event.target.value, 1, 30);
                    if (max === maximum) return;
                    const next = cloneAgent(agent);
                    next.customTracks[index] = { ...record, max, value: Math.min(value, max) };
                    void commitActual(next, '记录上限已更新');
                  }}
                />
              </LabeledField>
              <output>{value} / {maximum}</output>
            </div>
            <div className="custom-record-strip" role="group" aria-label={`${asText(record.name)} ${value}/${maximum}`}>
              <span className="record-start" aria-hidden="true"></span>
              {Array.from({ length: maximum }, (_item, cellIndex) => {
                const number = cellIndex + 1;
                const active = number <= value;
                return (
                  <button
                    type="button"
                    key={number}
                    className={active ? 'active' : ''}
                    disabled={busy}
                    title={`将记录调整为 ${active && number === value ? number - 1 : number}`}
                    onClick={() => {
                      const next = cloneAgent(agent);
                      next.customTracks[index] = {
                        ...record,
                        value: active && number === value ? number - 1 : number,
                        max: maximum
                      };
                      void commitActual(next, '记录已更新');
                    }}
                  >{number}</button>
                );
              })}
              <span className="record-end" aria-hidden="true"></span>
            </div>
            <footer>
              <small>点击格子直接写入实际档案</small>
              <IconButton
                label="删除记录"
                disabled={busy}
                onClick={() => {
                  if (!window.confirm(`删除记录“${asText(record.name)}”？`)) return;
                  const next = cloneAgent(agent);
                  next.customTracks.splice(index, 1);
                  void commitActual(next, '记录已删除');
                }}
              ><Trash2 size={14} /></IconButton>
            </footer>
            </article>
          );
        })}
        {!records.length ? <div className="configuration-empty">尚未创建自定义记录。</div> : null}
      </div>
    </WindowPanel>
  );

  const views: Record<ViewKey, () => React.ReactNode> = {
    overview: renderOverview,
    onboarding: renderOnboarding,
    anomaly: renderAnomaly,
    reality: renderReality,
    competency: renderCompetency,
    worklife: renderWorklife,
    records: renderRecords
  };

  return (
    <div className="career-shell">
      <header className="career-titlebar">
        <div className="career-brand">
          <span className="institution-mark" aria-hidden="true"></span>
          <div><strong>三角机构</strong><small>PERSONNEL DEVELOPMENT FILE</small></div>
        </div>
        <div className="career-status">
          <span className={hasDraft ? 'status-lamp pending' : 'status-lamp online'}></span>
          <span>{notice}</span>
          <IconButton label="刷新档案" disabled={busy} onClick={() => void load(true)}><RefreshCw size={15} /></IconButton>
        </div>
      </header>

      <div className="career-layout">
        <aside className="career-sidebar">
          <div className="sidebar-identity">
            <span className="sidebar-badge"><Triangle size={25} fill="currentColor" /></span>
            <strong>{asText(agent.name) || '未命名特工'}</strong>
            <small>{agencyTitle(agent)}</small>
          </div>
          <nav>
            {VIEW_ITEMS.map(item => (
              <button
                type="button"
                key={item.key}
                className={view === item.key ? 'active' : ''}
                onClick={() => setView(item.key)}
              >
                {item.icon}<span>{item.label}</span>
              </button>
            ))}
          </nav>
          <div className="sidebar-clearance">
            <LockKeyhole size={15} />
            <span>档案权限</span>
            <strong>{hasDraft ? '待审批' : '已同步'}</strong>
          </div>
        </aside>

        <main className="career-content">
          {error ? <StatusMessage kind="error">{error}</StatusMessage> : null}
          {busy ? <div className="save-strip"><Activity size={14} className="spin" />正在写入机构档案</div> : null}
          {views[view]()}
        </main>
      </div>
    </div>
  );
}

function MeterBoxes({ value, maximum }: { value: number; maximum: number }) {
  const count = clampInteger(value, 0, maximum);
  return (
    <span className="meter-boxes">
      {Array.from({ length: maximum }, (_item, index) => <i key={index} className={index < count ? 'filled' : ''}></i>)}
    </span>
  );
}

function RelationshipEditor({
  value,
  busy,
  onSave,
  onDelete
}: {
  value: Relationship;
  busy: boolean;
  onSave: (value: Relationship) => void;
  onDelete: () => void;
}) {
  const [draft, setDraft] = useState(value);
  const committed = useRef(JSON.stringify(value));
  useEffect(() => {
    setDraft(value);
    committed.current = JSON.stringify(value);
  }, [value]);
  useEffect(() => {
    if (busy) return;
    const serialized = JSON.stringify(draft);
    if (serialized === committed.current) return;
    const timer = window.setTimeout(() => {
      committed.current = serialized;
      onSave(draft);
    }, 650);
    return () => window.clearTimeout(timer);
  }, [busy, draft, onSave]);
  return (
    <article className="relationship-editor">
      <div className="form-grid compact-grid">
        <LabeledField label="关系人"><input value={draft.name} onChange={event => setDraft(current => ({ ...current, name: event.target.value }))} /></LabeledField>
        <LabeledField label="对象 / 扮演者"><input value={draft.actor} onChange={event => setDraft(current => ({ ...current, actor: event.target.value }))} /></LabeledField>
        <LabeledField label="关系描述"><textarea rows={2} value={draft.description} onChange={event => setDraft(current => ({ ...current, description: event.target.value }))} /></LabeledField>
        <LabeledField label="收益名称"><input value={draft.benefit} onChange={event => setDraft(current => ({ ...current, benefit: event.target.value }))} /></LabeledField>
        <LabeledField label="收益描述"><textarea rows={2} value={draft.benefitDescription} onChange={event => setDraft(current => ({ ...current, benefitDescription: event.target.value }))} /></LabeledField>
        <div className="relationship-link">
          <Stepper label="连结" value={draft.closeness} maximum={9} disabled={busy} onChange={closeness => setDraft(current => ({ ...current, closeness }))} />
          <MeterBoxes value={draft.closeness} maximum={9} />
        </div>
      </div>
      <footer>
        <label className="classic-check">
          <input type="checkbox" checked={draft.benefitActive} onChange={event => setDraft(current => ({ ...current, benefitActive: event.target.checked }))} />
          <span>收益已启用</span>
        </label>
        <small className="auto-submit-note">{busy ? '正在同步' : '修改将自动送交审批'}</small>
        <IconButton label="删除关系" disabled={busy} onClick={() => {
          if (window.confirm(`删除关系“${draft.name || '未命名'}”？`)) onDelete();
        }}><Trash2 size={14} /></IconButton>
      </footer>
    </article>
  );
}

export default App;
