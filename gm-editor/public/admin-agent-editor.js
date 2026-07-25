import {
  ARC_GROUPS,
  LIFECYCLE_OPTIONS,
  QA_QUALITIES,
  agencyRating,
  agencyTitle,
  asList,
  asNumber,
  asText,
  escapeAttribute,
  escapeHtml,
  lifecycleLabel,
  namedText,
  pathAttribute,
  referenceOptions
} from './admin-model.js';

function input(path, value, options = {}) {
  const type = options.type || 'text';
  const extra = [
    `data-bind-path="${pathAttribute(path)}"`,
    options.valueType ? `data-value-type="${escapeAttribute(options.valueType)}"` : '',
    options.min != null ? `min="${options.min}"` : '',
    options.max != null ? `max="${options.max}"` : '',
    options.step != null ? `step="${options.step}"` : '',
    options.placeholder ? `placeholder="${escapeAttribute(options.placeholder)}"` : '',
    options.attributes || ''
  ].filter(Boolean).join(' ');

  if (type === 'textarea') {
    return `<textarea rows="${options.rows || 3}" ${extra}>${escapeHtml(value)}</textarea>`;
  }
  if (type === 'checkbox') {
    return `<input type="checkbox" ${value ? 'checked' : ''} ${extra}>`;
  }
  return `<input type="${type}" value="${escapeAttribute(value ?? '')}" ${extra}>`;
}

function select(path, value, options, attributes = '') {
  const normalized = asText(value);
  return `
    <select data-bind-path="${pathAttribute(path)}" ${attributes}>
      <option value="">未选择</option>
      ${options.map(([optionValue, label]) => `
        <option value="${escapeAttribute(optionValue)}" ${optionValue === normalized ? 'selected' : ''}>${escapeHtml(label)}</option>
      `).join('')}
    </select>
  `;
}

function field(label, control, classes = '') {
  return `<label class="field ${classes}"><span>${escapeHtml(label)}</span>${control}</label>`;
}

function command(label, action, attributes = '', classes = '') {
  return `<button class="classic-button small ${classes}" type="button" data-agent-action="${action}" ${attributes}>${escapeHtml(label)}</button>`;
}

function initials(value) {
  const text = asText(value);
  return (text.slice(0, 2) || 'TA').toUpperCase();
}

function renderIdentity(agent) {
  const title = agencyTitle(agent);
  const rating = agencyRating(agent);
  return `
    <section class="editor-section">
      <h2>身份与任职状态</h2>
      <div class="agent-summary">
        <span class="agent-summary-avatar">
          ${agent.profilePic
            ? `<img src="${escapeAttribute(agent.profilePic)}" alt="">`
            : `<span>${escapeHtml(initials(agent.name))}</span>`}
        </span>
        <span class="agent-summary-copy">
          <strong>${escapeHtml(agent.name)}</strong>
          <small>${escapeHtml(agent.aka || '无代号')} / ${escapeHtml(title)}</small>
        </span>
        <span class="status-chip ${escapeAttribute(agent.lifecycleStatus)}">${escapeHtml(lifecycleLabel(agent.lifecycleStatus))}</span>
      </div>
      <div class="form-grid three-columns">
        ${field('姓名', input(['name'], agent.name))}
        ${field('代号', input(['aka'], agent.aka))}
        ${field('人称代词', input(['pronouns'], agent.pronouns))}
        ${field('特工状态', select(['lifecycleStatus'], agent.lifecycleStatus, LIFECYCLE_OPTIONS, 'data-agent-lifecycle'))}
        ${field('机构头衔', `<output class="derived-field" data-derived-title>${escapeHtml(title)}</output>`)}
        ${field('机构评级', `<output class="derived-field" data-derived-rating>${escapeHtml(rating)}</output>`)}
        ${field('头像地址', input(['profilePic'], agent.profilePic, { placeholder: 'https://… 或站内资源路径' }), 'field-wide')}
        <label class="check-field identity-mechanism">
          ${input(['flag'], agent.flag, { type: 'checkbox', valueType: 'boolean' })}
          <span class="mechanism-symbol flag-symbol" aria-hidden="true"></span>
          <span>红旗</span>
        </label>
        <label class="check-field identity-mechanism">
          ${input(['socks'], agent.socks, { type: 'checkbox', valueType: 'boolean' })}
          <span class="mechanism-symbol socks-symbol" aria-hidden="true"></span>
          <span>袜子</span>
        </label>
      </div>
      <div class="metric-strip">
        <label class="metric-cell"><span>嘉奖</span>${input(['嘉奖'], asNumber(agent.嘉奖), { type: 'number', min: 0, step: 1, valueType: 'number' })}</label>
        <label class="metric-cell"><span>申诫</span>${input(['申诫'], asNumber(agent.申诫), { type: 'number', min: 0, step: 1, valueType: 'number' })}</label>
        <label class="metric-cell overload"><span>过载</span>${input(['过载'], asNumber(agent.过载), { type: 'number', min: 0, step: 1, valueType: 'number' })}</label>
        <label class="metric-cell"><span>QA 剩余点数</span>${input(['qaPoints'], asNumber(agent.qaPoints), { type: 'number', min: 0, step: 1, valueType: 'number' })}</label>
        <label class="metric-cell"><span>察看期</span>${input(['察看期'], asNumber(agent.察看期), { type: 'number', min: 0, step: 1, valueType: 'number' })}</label>
        <label class="metric-cell"><span>MVP</span>${input(['mvp'], asNumber(agent.mvp), { type: 'number', min: 0, step: 1, valueType: 'number' })}</label>
      </div>
    </section>
  `;
}

function renderQa(agent) {
  return `
    <section class="editor-section">
      <h2>QA 资质资源</h2>
      <div class="qa-grid">
        ${QA_QUALITIES.map(quality => {
          const maximum = Math.max(0, Math.trunc(asNumber(agent.qa?.[quality])));
          const current = Math.max(0, Math.trunc(asNumber(agent.qaCurrent?.[quality], maximum)));
          return `
            <div class="qa-cell">
              <strong>${escapeHtml(quality)}</strong>
              <label><span>当前</span>${input(['qaCurrent', quality], current, { type: 'number', min: 0, step: 1, valueType: 'number' })}</label>
              <label><span>上限</span>${input(['qa', quality], maximum, { type: 'number', min: 0, step: 1, valueType: 'number' })}</label>
            </div>
          `;
        }).join('')}
      </div>
    </section>
  `;
}

function renderAnomaly(agent, reference) {
  const arc = agent.arc.异常;
  const options = referenceOptions(reference, '异常').map(option => [option.value, option.label]);
  return `
    <div class="arc-block anomaly">
      <header><strong>异常</strong><span>${escapeHtml(arc.choice || '未选择')}</span></header>
      <div class="arc-block-body">
        ${field('异常类型', select(['arc', '异常', 'choice'], arc.choice, options, 'data-arc-choice="异常"'))}
        <div class="section-row">
          <h2>异常能力</h2>
          ${command('添加能力', 'add-ability')}
        </div>
        <div class="ability-list">
          ${arc.abilities.length ? arc.abilities.map((ability, index) => renderAbility(ability, index)).join('') : '<p class="section-help">尚未记录异常能力。选择异常后可自动带入参考资料。</p>'}
        </div>
      </div>
    </div>
  `;
}

function renderAbility(ability = {}, index) {
  const known = ability.wellKnown && typeof ability.wellKnown === 'object'
    ? ability.wellKnown
    : { a: 0, b: 0 };
  return `
    <article class="ability-card">
      <header>
        <strong>${escapeHtml(asText(ability.name) || `能力 ${index + 1}`)}</strong>
        <span>
          ${command('发起问答', 'launch-question', `data-index="${index}"`)}
          ${command('删除', 'remove-ability', `data-index="${index}"`, 'danger')}
        </span>
      </header>
      <div class="ability-card-body">
        <div class="form-grid">
          ${field('能力名称', input(['arc', '异常', 'abilities', index, 'name'], asText(ability.name)))}
          <label class="check-field">
            ${input(['arc', '异常', 'abilities', index, '已练习'], Boolean(ability.已练习), { type: 'checkbox', valueType: 'boolean' })}
            <span>已练习</span>
          </label>
          ${field('能力内容', input(['arc', '异常', 'abilities', index, 'description'], asText(ability.description || ability.text), { type: 'textarea', rows: 5 }), 'field-wide')}
        </div>
        <div class="well-known-grid">
          <div class="well-known-choice">
            <label class="field"><span>选项 A 为人所知</span>${input(['arc', '异常', 'abilities', index, 'wellKnown', 'a'], asNumber(known.a), { type: 'number', min: 0, max: 3, step: 1, valueType: 'number' })}</label>
            <span class="known-cells" aria-label="${Math.max(0, Math.min(3, asNumber(known.a)))} / 3">
              ${Array.from({ length: 3 }, (_, cell) => `<i class="${cell < asNumber(known.a) ? 'filled' : ''}"></i>`).join('')}
            </span>
          </div>
          <div class="well-known-choice">
            <label class="field"><span>选项 B 为人所知</span>${input(['arc', '异常', 'abilities', index, 'wellKnown', 'b'], asNumber(known.b), { type: 'number', min: 0, max: 3, step: 1, valueType: 'number' })}</label>
            <span class="known-cells" aria-label="${Math.max(0, Math.min(3, asNumber(known.b)))} / 3">
              ${Array.from({ length: 3 }, (_, cell) => `<i class="${cell < asNumber(known.b) ? 'filled' : ''}"></i>`).join('')}
            </span>
          </div>
        </div>
      </div>
    </article>
  `;
}

function namedFeatureFields(label, path, value) {
  const feature = namedText(value, '');
  return `
    ${field(`${label}名称`, input([...path, 'name'], feature.name))}
    ${field(`${label}内容`, input([...path, 'description'], feature.description, { type: 'textarea', rows: 3 }))}
  `;
}

function renderReality(agent, reference) {
  const arc = agent.arc.现实;
  const options = referenceOptions(reference, '现实').map(option => [option.value, option.label]);
  return `
    <div class="arc-block reality">
      <header><strong>现实</strong><span>${escapeHtml(arc.choice || '未选择')}</span></header>
      <div class="arc-block-body">
        <div class="form-grid">
          ${field('现实类型', select(['arc', '现实', 'choice'], arc.choice, options, 'data-arc-choice="现实"'), 'field-wide')}
          ${field('割裂进度', input(['arc', '现实', '割裂进度'], asNumber(arc.割裂进度), { type: 'number', min: 0, max: 4, step: 1, valueType: 'number' }))}
          ${field('对象源头', input(['arc', '现实', '对象源头'], asText(arc.对象源头)))}
          ${namedFeatureFields('现实触发器', ['arc', '现实', '现实触发器'], arc.现实触发器)}
          ${namedFeatureFields('过载解除', ['arc', '现实', '过载解除'], arc.过载解除)}
        </div>
        <div class="section-row">
          <h2>人际关系</h2>
          ${command('添加关系', 'add-relationship')}
        </div>
        <div class="relationship-list">
          ${arc.关系.length ? arc.关系.map((relationship, index) => renderRelationship(relationship, index)).join('') : '<p class="section-help">尚未记录人际关系。</p>'}
        </div>
      </div>
    </div>
  `;
}

function renderRelationship(relationship = {}, index) {
  const closeness = Math.max(0, Math.min(9, asNumber(relationship.closeness ?? relationship.link)));
  return `
    <article class="relationship-card">
      <header>
        <strong>${escapeHtml(asText(relationship.name) || `关系 ${index + 1}`)}</strong>
        ${command('删除', 'remove-relationship', `data-index="${index}"`, 'danger')}
      </header>
      <div class="relationship-card-body form-grid">
        ${field('关系人', input(['arc', '现实', '关系', index, 'name'], asText(relationship.name)))}
        ${field('对象 / 扮演者', input(['arc', '现实', '关系', index, 'actor'], asText(relationship.actor)))}
        ${field('关系描述', input(['arc', '现实', '关系', index, 'description'], asText(relationship.description), { type: 'textarea', rows: 3 }), 'field-wide')}
        ${field('收益名称', input(['arc', '现实', '关系', index, 'benefit'], asText(relationship.benefit)))}
        ${field('连结', `${input(['arc', '现实', '关系', index, 'closeness'], closeness, {
          type: 'number',
          min: 0,
          max: 9,
          step: 1,
          valueType: 'number',
          attributes: 'data-link-value'
        })}
          <span class="link-cells" data-link-cells>
            ${Array.from({ length: 9 }, (_, cell) => `<i class="${cell < closeness ? 'filled' : ''}" data-link-cell="${cell + 1}" title="连结 ${cell + 1}"></i>`).join('')}
          </span>`)}
        ${field('收益描述', input(['arc', '现实', '关系', index, 'benefitDescription'], asText(relationship.benefitDescription || relationship.bonus), { type: 'textarea', rows: 3 }), 'field-wide')}
        <label class="check-field field-wide">
          ${input(['arc', '现实', '关系', index, 'benefitActive'], Boolean(relationship.benefitActive), { type: 'checkbox', valueType: 'boolean' })}
          <span>收益当前生效</span>
        </label>
      </div>
    </article>
  `;
}

function renderCompetency(agent, reference) {
  const arc = agent.arc.职能;
  const options = referenceOptions(reference, '职能').map(option => [option.value, option.label]);
  const directive = namedText(arc.首要指令, '');
  const initialItem = namedText(arc.初始申领物, '');
  return `
    <div class="arc-block competency">
      <header><strong>职能</strong><span>${escapeHtml(arc.choice || '未选择')}</span></header>
      <div class="arc-block-body form-grid">
        ${field('职能类型', select(['arc', '职能', 'choice'], arc.choice, options, 'data-arc-choice="职能"'), 'field-wide')}
        ${field('首要指令名称', input(['arc', '职能', '首要指令', 'name'], directive.name))}
        ${field('首要指令内容', input(['arc', '职能', '首要指令', 'description'], directive.description, { type: 'textarea', rows: 3 }))}
        ${field('许可行为（每行一项）', input(['arc', '职能', '许可行为'], asList(arc.许可行为).join('\n'), { type: 'textarea', rows: 5, valueType: 'list-lines' }), 'field-wide')}
        ${field('初始申领物名称', input(['arc', '职能', '初始申领物', 'name'], initialItem.name))}
        ${field('初始申领物内容', input(['arc', '职能', '初始申领物', 'description'], initialItem.description, { type: 'textarea', rows: 3 }))}
      </div>
    </div>
  `;
}

function renderArc(agent, reference) {
  return `
    <section class="editor-section">
      <h2>异常、现实与职能</h2>
      <div class="arc-editor">
        ${renderAnomaly(agent, reference)}
        ${renderReality(agent, reference)}
        ${renderCompetency(agent, reference)}
      </div>
    </section>
  `;
}

function renderInventory(agent) {
  return `
    <section class="editor-section">
      <div class="section-row"><h2>申领物与库存</h2>${command('添加条目', 'add-inventory')}</div>
      <div class="inventory-list">
        ${agent.申领物.length ? agent.申领物.map((entry, index) => {
          const item = typeof entry === 'string' ? { name: entry, description: '' } : entry || {};
          return `
            <div class="inventory-row">
              ${field('名称', input(['申领物', index, 'name'], asText(item.name)))}
              ${field('内容说明', input(['申领物', index, 'description'], asText(item.description || item.text), { type: 'textarea', rows: 2 }))}
              ${command('删除', 'remove-inventory', `data-index="${index}"`, 'danger')}
            </div>
          `;
        }).join('') : '<p class="section-help">暂无申领物。</p>'}
      </div>
    </section>
  `;
}

function renderTracks(agent, trackTagSlots = {}) {
  const renderCells = (track, group, markers = {}) => {
    const marked = Math.max(0, Math.min(30, asNumber(track?.marked)));
    const struck = Math.max(0, Math.min(30, asNumber(track?.struck)));
    return `
      <span class="track-cells ${escapeAttribute(group)}" data-track-cells>
        ${Array.from({ length: 30 }, (_, index) => {
          const number = index + 1;
          const marker = asText(markers?.[String(index)]).toUpperCase();
          const classes = [
            number <= marked ? 'marked' : '',
            index >= 30 - struck ? 'struck' : '',
            index > 0 ? 'connected' : '',
            index >= 15 ? 'reverse' : '',
            index === 15 ? 'turn' : '',
            marker ? 'has-marker' : ''
          ].filter(Boolean).join(' ');
          const column = index < 15 ? index + 1 : 30 - index;
          const row = index < 15 ? 1 : 2;
          return `
            <i
              class="${classes}"
              data-track-cell="${number}"
              style="grid-column:${column};grid-row:${row}"
              title="第 ${number} 格${marker ? ` · ${escapeAttribute(marker)}` : ''}"
            ><span>${escapeHtml(marker || number)}</span></i>
          `;
        }).join('')}
      </span>
    `;
  };
  const core = ARC_GROUPS.map(group => `
    <div class="track-row track-${escapeAttribute(group)}">
      <div class="track-heading">
        <strong>${escapeHtml(group)}</strong>
        <small>${group === '职能' ? '标记进度决定机构头衔' : '从左标记，从右划除'}</small>
      </div>
      <div class="track-inputs">
        <label><span>标记</span>${input(['wallTracks', group, 'marked'], asNumber(agent.wallTracks[group]?.marked), { type: 'number', min: 0, max: 30, step: 1, valueType: 'number', attributes: 'data-track-value="marked"' })}</label>
        <label><span>划除</span>${input(['wallTracks', group, 'struck'], asNumber(agent.wallTracks[group]?.struck), { type: 'number', min: 0, max: 30, step: 1, valueType: 'number', attributes: 'data-track-value="struck"' })}</label>
      </div>
      ${renderCells(agent.wallTracks[group], group, trackTagSlots?.[group])}
    </div>
  `).join('');
  const custom = agent.customTracks.map((track, index) => `
    <div class="track-row">
      <div class="track-heading">
        ${input(['customTracks', index, 'name'], asText(track.name), { placeholder: '轨道名称' })}
        ${command('删除', 'remove-custom-track', `data-index="${index}"`, 'danger')}
      </div>
      <div class="track-inputs">
        <label><span>标记</span>${input(['customTracks', index, 'marked'], asNumber(track.marked), { type: 'number', min: 0, max: 30, step: 1, valueType: 'number', attributes: 'data-track-value="marked"' })}</label>
        <label><span>划除</span>${input(['customTracks', index, 'struck'], asNumber(track.struck), { type: 'number', min: 0, max: 30, step: 1, valueType: 'number', attributes: 'data-track-value="struck"' })}</label>
      </div>
      ${renderCells(track, 'custom')}
    </div>
  `).join('');
  return `
    <section class="editor-section">
      <div class="section-row"><h2>轨道</h2>${command('添加自定义轨道', 'add-custom-track')}</div>
      <div class="track-grid">${core}</div>
      ${custom ? `<div class="track-grid custom-track-grid">${custom}</div>` : ''}
    </section>
  `;
}

function onboardingLeaves(value, path = []) {
  if (value == null || ['string', 'number', 'boolean'].includes(typeof value)) {
    return [{ path, value }];
  }
  if (Array.isArray(value)) {
    if (!value.length) return [];
    return value.flatMap((entry, index) => onboardingLeaves(entry, [...path, index]));
  }
  if (typeof value === 'object') {
    return Object.entries(value).flatMap(([key, entry]) => onboardingLeaves(entry, [...path, key]));
  }
  return [];
}

const ONBOARDING_LABELS = Object.freeze({
  name: '特工姓名',
  pronouns: '称谓代词',
  badgeName: '证件姓名',
  badgePronouns: '证件称谓代词',
  anomalyContact: '异常体接触经过',
  agencyFound: '机构接触经过',
  manifestation: '能力显化形式',
  coffee: '咖啡偏好',
  workHistory: '过往工作经历',
  officeSkills: '办公软件熟练度',
  teamValue: '团队协作价值',
  emergencyContact: '紧急联系人',
  emergencyRelation: '紧急联系人关系',
  salary: '年薪',
  supplement: '补充说明',
  realityChoice: '现实选择',
  realityQuestions: '现实专项问卷',
  qualificationAnswers: '职能资质问卷',
  qualificationQuestions: '职能资质问卷',
  question: '问题',
  answer: '回答',
  selectedAnomaly: '异常选择',
  selectedReality: '现实选择',
  selectedCompetency: '职能选择',
  completedAt: '完成时间'
});

function onboardingLabel(path) {
  return path.map(part => {
    if (Number.isInteger(part)) return `第 ${part + 1} 项`;
    return ONBOARDING_LABELS[part] || String(part);
  }).join(' / ');
}

function renderOnboarding(agent) {
  const leaves = onboardingLeaves(agent.入职问卷);
  return `
    <section class="editor-section">
      <h2>入职问卷</h2>
      <div class="onboarding-editor">
        ${leaves.length ? leaves.map(({ path, value }) => `
          <label class="onboarding-row">
            <strong>${escapeHtml(onboardingLabel(path))}</strong>
            ${typeof value === 'boolean'
              ? `<span class="check-field">${input(['入职问卷', ...path], value, { type: 'checkbox', valueType: 'boolean' })}<span>是</span></span>`
              : input(['入职问卷', ...path], value, {
                type: String(value).length > 90 ? 'textarea' : 'text',
                rows: 3,
                valueType: typeof value === 'number' ? 'number' : ''
              })}
          </label>
        `).join('') : '<p class="section-help">该特工尚无入职问卷记录。问卷由职业生涯初始化流程生成。</p>'}
      </div>
    </section>
  `;
}

function normalizedTagList(value) {
  return [...new Set(
    asList(value)
      .map(tag => asText(tag).trim().toUpperCase())
      .filter(Boolean)
  )].sort((left, right) => left.localeCompare(right, 'zh-CN'));
}

function trackUnlockedTags(agent, trackTagSlots = {}) {
  const tracks = agent.wallTracks || {};
  const tags = [];
  Object.entries(trackTagSlots || {}).forEach(([trackName, slots]) => {
    const marked = Math.max(0, asNumber(tracks?.[trackName]?.marked));
    Object.entries(slots || {}).forEach(([indexText, tag]) => {
      const index = Number.parseInt(indexText, 10);
      if (Number.isInteger(index) && index < marked) tags.push(tag);
    });
  });
  return normalizedTagList(tags);
}

function renderReadOnlyTagGroup(label, tags, emptyText, className = '') {
  return `
    <div class="permission-tag-group ${escapeAttribute(className)}">
      <strong>${escapeHtml(label)}</strong>
      <div class="tag-list">
        ${tags.length
          ? tags.map(tag => `<span class="tag-chip">${escapeHtml(tag)}</span>`).join('')
          : `<span class="record-meta">${escapeHtml(emptyText)}</span>`}
      </div>
    </div>
  `;
}

function renderManualTags(agent, availableTags = [], trackTagSlots = {}) {
  const manualTags = normalizedTagList(agent.manualUnlockTags);
  const permanentTags = normalizedTagList(agent.unlockedHighWallTags);
  const trackTags = trackUnlockedTags(agent, trackTagSlots);
  const effectiveTags = normalizedTagList([...manualTags, ...permanentTags, ...trackTags]);
  const options = availableTags
    .map(tag => asText(typeof tag === 'string' ? tag : tag?.tag || tag?.id || tag?.name).toUpperCase())
    .filter(tag => tag && !manualTags.includes(tag))
    .sort((left, right) => left.localeCompare(right, 'zh-CN'));
  return `
    <section class="editor-section">
      <h2>额外手册权限</h2>
      <p class="section-help">总经理可在此追加授权。问答、事件和轨道产生的权限只读显示，最终有效权限会用于手册与受限文件鉴权。</p>
      <div class="permission-tag-group permission-manual-group">
        <strong>总经理额外授权（可编辑）</strong>
        <div class="tag-editor">
          <select data-manual-tag-select>
            <option value="">选择高墙标记…</option>
            ${options.map(tag => `<option value="${escapeAttribute(tag)}">${escapeHtml(tag)}</option>`).join('')}
          </select>
          ${command('增加权限', 'add-manual-tag', '', 'primary')}
        </div>
        <div class="tag-list manual-tag-list">
          ${manualTags.length
            ? manualTags.map((tag, index) => `
                <span class="tag-chip manual">
                  ${escapeHtml(tag)}
                  <button type="button" data-agent-action="remove-manual-tag" data-index="${index}" data-tag="${escapeAttribute(tag)}" title="移除 ${escapeAttribute(tag)}">×</button>
                </span>
              `).join('')
            : '<span class="record-meta">暂无总经理额外授权</span>'}
        </div>
      </div>
      <div class="permission-derived-grid">
        ${renderReadOnlyTagGroup('问答 / 事件永久解锁（只读）', permanentTags, '暂无永久解锁标记', 'permission-permanent-group')}
        ${renderReadOnlyTagGroup('轨道自动解锁（只读）', trackTags, '当前轨道标记数尚未触发解锁', 'permission-track-group')}
      </div>
      ${renderReadOnlyTagGroup('最终有效权限', effectiveTags, '该特工暂无高墙文件权限', 'permission-effective-group')}
    </section>
  `;
}

export function renderAgentEditor(agent, reference, manualTags = [], trackTagSlots = {}) {
  return [
    renderIdentity(agent),
    renderQa(agent),
    renderArc(agent, reference),
    renderInventory(agent),
    renderTracks(agent, trackTagSlots),
    renderManualTags(agent, manualTags, trackTagSlots),
    renderOnboarding(agent)
  ].join('');
}
