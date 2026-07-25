(function () {
  'use strict';

  const state = {
    bootstrap: null,
    items: [],
    categories: [],
    sources: [],
    agencyRanks: [],
    catalogPage: 1,
    catalogPages: 1,
    catalogTotal: 0,
    selectedId: null,
    history: [],
    historyPage: 1,
    historyPages: 1,
    historyTotal: 0,
    editorMode: 'create',
    editorItem: null,
    pendingImage: null,
    pendingImageUrl: null,
    removeImage: false,
    confirmAction: null,
    socket: null,
    reloadTimer: null,
    toastTimer: null,
    searchTimer: null
  };

  const elements = {};

  function cacheElements() {
    [
      'connectionLamp', 'connectionText', 'identityPlate', 'catalogSearch', 'categoryFilter',
      'sourceFilter', 'availabilityFilter', 'refreshCatalogBtn', 'createItemBtn', 'catalogCount', 'catalogList',
      'catalogPrevBtn', 'catalogNextBtn', 'catalogPageText', 'recordCode', 'emptyDetail',
      'itemDetail', 'detailImageWell', 'detailCategory', 'detailAvailability', 'detailName', 'detailSource',
      'detailPrice', 'detailDescription', 'detailConditions', 'detailNotes', 'purchaseBtn',
      'purchaseBtnLabel', 'editItemBtn', 'deleteItemBtn', 'actionReason', 'accountPaneTitle',
      'clearanceTag', 'accountSummary', 'inventoryCount', 'inventoryList', 'historyHeading',
      'historyList', 'refreshHistoryBtn', 'historyPrevBtn', 'historyNextBtn', 'historyPageText',
      'statusMessage', 'catalogRevision', 'itemEditorOverlay', 'itemEditorTitle', 'itemEditorForm',
      'editName', 'editCategory', 'editSource', 'editPrice', 'editSortOrder', 'editDescription',
      'editConditionType', 'editRequiredRank', 'requiredRankField', 'editNotes', 'editDownlisted',
      'editImageAlt', 'categorySuggestions', 'sourceSuggestions', 'editorImagePreview',
      'editImageFile', 'chooseImageBtn', 'removeImageBtn', 'saveItemBtn', 'editorError',
      'confirmOverlay', 'confirmTitle', 'confirmMessage', 'confirmIcon', 'confirmError',
      'confirmActionBtn', 'confirmCancelBtn', 'confirmCloseBtn', 'toast'
    ].forEach(id => {
      elements[id] = document.getElementById(id);
    });
  }

  async function api(path, options = {}) {
    const response = await fetch(path, {
      credentials: 'same-origin',
      ...options,
      headers: {
        ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
        ...(options.headers || {})
      }
    });
    const contentType = response.headers.get('content-type') || '';
    const payload = contentType.includes('application/json')
      ? await response.json().catch(() => ({}))
      : { error: await response.text().catch(() => '') };
    if (!response.ok) {
      const error = new Error(payload.error || `请求失败（HTTP ${response.status}）`);
      error.code = payload.code;
      error.status = response.status;
      throw error;
    }
    return payload;
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function formatDate(value) {
    if (!value) return '--';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return new Intl.DateTimeFormat('zh-CN', {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(date);
  }

  function imageMarkup(item, className = '') {
    if (item?.imageUrl) {
      return `<img class="${className}" src="${escapeHtml(item.imageUrl)}" alt="${escapeHtml(item.imageAlt || item.name || '申领物图片')}" loading="lazy">`;
    }
    return '<span class="image-placeholder" aria-hidden="true"></span>';
  }

  function setStatus(message) {
    elements.statusMessage.textContent = message || '系统待命';
  }

  function showToast(message, type = 'info') {
    clearTimeout(state.toastTimer);
    elements.toast.textContent = message;
    elements.toast.className = `toast visible${type === 'error' ? ' error' : ''}`;
    state.toastTimer = setTimeout(() => {
      elements.toast.className = 'toast';
    }, 3200);
  }

  function setConnection(online, text) {
    elements.connectionLamp.className = `connection-lamp ${online ? 'online' : 'offline'}`;
    elements.connectionText.textContent = text;
  }

  function refreshIcons() {
    window.lucide?.createIcons({ attrs: { 'stroke-width': 1.8 } });
  }

  function renderIdentity() {
    const bootstrap = state.bootstrap;
    if (!bootstrap) return;
    const isGm = bootstrap.user.role === 'gm';
    const displayName = isGm
      ? (bootstrap.user.displayName || bootstrap.user.username)
      : (bootstrap.agent?.name || bootstrap.user.displayName || bootstrap.user.username);
    elements.identityPlate.innerHTML = `
      <span class="identity-role">${isGm ? '总经理 · 目录维护权限' : '特工 · 申领账户'}</span>
      <strong title="${escapeHtml(displayName)}">${escapeHtml(displayName)}</strong>`;
    document.querySelectorAll('.gm-only').forEach(node => { node.hidden = !isGm; });
    document.querySelectorAll('.player-only').forEach(node => { node.hidden = isGm; });
    elements.accountPaneTitle.textContent = isGm ? '目录管理摘要' : '特工申领账户';
    elements.clearanceTag.textContent = isGm ? 'GM CLEARANCE' : (bootstrap.agent ? 'BOUND' : 'UNBOUND');
    elements.historyHeading.textContent = isGm ? '全机构申领记录' : '我的申领记录';
  }

  function renderAccount() {
    const bootstrap = state.bootstrap;
    if (!bootstrap) return;
    const isGm = bootstrap.user.role === 'gm';
    const agent = bootstrap.agent;
    if (isGm) {
      elements.accountSummary.innerHTML = `
        <div class="gm-summary">
          <strong>总经理目录权限</strong>
          <span>${state.catalogTotal} 项登记物资 · ${state.categories.length} 个分类 · ${state.sources.length} 个来源</span>
        </div>`;
      elements.inventoryCount.textContent = '--';
      elements.inventoryList.innerHTML = '<div class="side-empty">总经理账号不绑定个人库存</div>';
    } else if (agent) {
      elements.accountSummary.innerHTML = `
        <div class="balance-display">
          <span>可用嘉奖</span>
          <strong>${Number(agent.commendations) || 0}</strong>
        </div>
        <div class="agent-name-line" title="${escapeHtml(agent.name || '')}">绑定特工：${escapeHtml(agent.name || '--')}${agent.aka ? ` · ${escapeHtml(agent.aka)}` : ''}</div>`;
      const inventory = Array.isArray(agent.inventory) ? agent.inventory : [];
      elements.inventoryCount.textContent = String(inventory.length);
      elements.inventoryList.innerHTML = inventory.length
        ? inventory.map(item => `
          <div class="inventory-entry">
            <span class="inventory-thumbnail">${imageMarkup(item)}</span>
            <span class="inventory-copy">
              <strong title="${escapeHtml(item?.name || '')}">${escapeHtml(item?.name || '未命名申领物')}</strong>
              <span class="inventory-source">${escapeHtml(item?.sourceAttribution || item?.category || '机构配发')}</span>
              ${item?.notes ? `<span class="inventory-notes">${escapeHtml(item.notes)}</span>` : ''}
              <span>${item?.acquiredAt ? `申领于 ${escapeHtml(formatDate(item.acquiredAt))}` : '机构配发库存'}</span>
            </span>
          </div>`).join('')
        : '<div class="side-empty">当前库存为空</div>';
    } else {
      elements.accountSummary.innerHTML = `
        <div class="gm-summary">
          <strong>未绑定可用特工</strong>
          <span>完成特工绑定后可使用嘉奖申领物资</span>
        </div>`;
      elements.inventoryCount.textContent = '0';
      elements.inventoryList.innerHTML = '<div class="side-empty">无可读取库存</div>';
    }
  }

  function renderHistory() {
    elements.historyList.innerHTML = state.history.length
      ? state.history.map(entry => {
        const ownerLine = state.bootstrap?.user?.role === 'gm'
          ? `${escapeHtml(entry.agentName || entry.displayName || entry.username || '未知特工')} · `
          : '';
        return `
          <div class="history-entry">
            <strong title="${escapeHtml(entry.itemName)}">${escapeHtml(entry.itemName || '已删除目录项')}</strong>
            <span>${ownerLine}${escapeHtml(formatDate(entry.purchasedAt))}</span>
            <span class="history-cost">-${entry.cost} 嘉奖 · 余额 ${entry.balanceAfter}</span>
          </div>`;
      }).join('')
      : '<div class="side-empty">暂无申领记录</div>';
    elements.historyPageText.textContent = `${state.historyPage} / ${state.historyPages}`;
    elements.historyPrevBtn.disabled = state.historyPage <= 1;
    elements.historyNextBtn.disabled = state.historyPage >= state.historyPages;
  }

  function renderCategoryOptions() {
    const currentCategory = elements.categoryFilter.value;
    const currentSource = elements.sourceFilter.value;
    elements.categoryFilter.innerHTML = '<option value="">全部分类</option>' + state.categories
      .map(category => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`)
      .join('');
    elements.categoryFilter.value = state.categories.includes(currentCategory) ? currentCategory : '';
    elements.categorySuggestions.innerHTML = state.categories
      .map(category => `<option value="${escapeHtml(category)}"></option>`)
      .join('');
    elements.sourceFilter.innerHTML = '<option value="">全部来源</option>' + state.sources
      .map(source => `<option value="${escapeHtml(source)}">${escapeHtml(source)}</option>`)
      .join('');
    elements.sourceFilter.value = state.sources.includes(currentSource) ? currentSource : '';
    elements.sourceSuggestions.innerHTML = state.sources
      .map(source => `<option value="${escapeHtml(source)}"></option>`)
      .join('');
    elements.editRequiredRank.innerHTML = state.agencyRanks
      .map(rank => `<option value="${escapeHtml(rank)}">${escapeHtml(rank)}</option>`)
      .join('');
  }

  function renderCatalog() {
    elements.catalogCount.textContent = `${state.catalogTotal} 项`;
    elements.catalogPageText.textContent = `${state.catalogPage} / ${state.catalogPages}`;
    elements.catalogPrevBtn.disabled = state.catalogPage <= 1;
    elements.catalogNextBtn.disabled = state.catalogPage >= state.catalogPages;
    if (!state.items.length) {
      elements.catalogList.innerHTML = '<div class="side-empty">当前筛选条件下没有申领物</div>';
      state.selectedId = null;
      renderDetail();
      return;
    }
    if (!state.items.some(item => item.id === state.selectedId)) state.selectedId = state.items[0].id;
    elements.catalogList.innerHTML = state.items.map(item => `
      <button class="catalog-entry${item.id === state.selectedId ? ' selected' : ''}${item.isAvailable ? '' : ' unavailable'}" type="button" data-item-id="${escapeHtml(item.id)}">
        <span class="entry-thumbnail">${imageMarkup(item)}</span>
        <span class="entry-copy">
          <span class="entry-name">${escapeHtml(item.name)}</span>
          <span class="entry-meta"><span class="entry-category">${escapeHtml(item.category)}</span><span class="entry-status${item.isAvailable ? '' : ' offline'}">${item.isAvailable ? '已上架' : '已下架'}</span></span>
          <span class="entry-source" title="${escapeHtml(item.sourceAttribution)}">${escapeHtml(item.sourceAttribution)}</span>
          <span class="entry-cost-line"><span class="entry-cost">花费 ${item.price} 嘉奖</span><span>${item.hasImage ? '图档' : '文本档'}</span></span>
        </span>
      </button>`).join('');
    elements.catalogList.querySelectorAll('[data-item-id]').forEach(button => {
      button.addEventListener('click', () => {
        state.selectedId = button.dataset.itemId;
        renderCatalog();
        renderDetail();
      });
    });
    renderDetail();
  }

  function selectedItem() {
    return state.items.find(item => item.id === state.selectedId) || null;
  }

  function setRecordText(element, value, fallback) {
    const text = String(value || '').trim();
    element.textContent = text || fallback;
    element.classList.toggle('empty-copy', !text);
  }

  function agentMeetsRank(agent, requiredRank) {
    const actualIndex = state.agencyRanks.indexOf(String(agent?.agencyTitle || ''));
    const requiredIndex = state.agencyRanks.indexOf(String(requiredRank || ''));
    return actualIndex >= 0 && requiredIndex >= 0 && actualIndex >= requiredIndex;
  }

  function renderDetail() {
    const item = selectedItem();
    elements.emptyDetail.hidden = Boolean(item);
    elements.itemDetail.hidden = !item;
    if (!item) {
      elements.recordCode.textContent = 'NO RECORD';
      return;
    }
    const bootstrap = state.bootstrap;
    const isGm = bootstrap?.user?.role === 'gm';
    const agent = bootstrap?.agent;
    elements.recordCode.textContent = item.id.toUpperCase();
    elements.detailImageWell.innerHTML = imageMarkup(item);
    elements.detailCategory.textContent = item.category || '未分类';
    elements.detailAvailability.textContent = item.isAvailable ? '已上架' : '已下架';
    elements.detailAvailability.classList.toggle('unavailable', !item.isAvailable);
    elements.detailName.textContent = item.name;
    elements.detailSource.textContent = item.sourceAttribution || '机构目录';
    elements.detailPrice.textContent = String(item.price);
    setRecordText(elements.detailDescription, item.description, '暂无物资说明');
    setRecordText(elements.detailConditions, item.claimConditions, '无额外申领条件');
    setRecordText(elements.detailNotes, item.notes, '暂无机构备注');

    if (!isGm) {
      let reason = '';
      if (!agent) reason = '当前账号未绑定可用特工';
      else if (!item.isAvailable) reason = '此项物资已经下架';
      else if (item.claimConditionType === 'controlled') reason = '管控物资不可由特工自行购买';
      else if (item.claimConditionType === 'rank' && !agentMeetsRank(agent, item.requiredRank)) {
        reason = `职位序列不足，需要达到${item.requiredRank}及以上`;
      }
      else if ((Number(agent.commendations) || 0) < item.price) reason = `嘉奖不足，当前可用 ${Number(agent.commendations) || 0}`;
      elements.purchaseBtn.disabled = Boolean(reason);
      elements.purchaseBtnLabel.textContent = `花费 ${item.price} 嘉奖申领`;
      elements.actionReason.textContent = reason;
    } else {
      elements.actionReason.textContent = item.isAvailable
        ? (item.claimConditionType === 'controlled' ? '目录状态：已上架 · 管控物资不可购买' : '目录状态：已上架')
        : '目录状态：已下架，仅总经理可见';
    }
    refreshIcons();
  }

  async function loadBootstrap({ useIncludedHistory = false } = {}) {
    const data = await api('/api/requisitions/bootstrap');
    state.bootstrap = data;
    if (useIncludedHistory && data.history) applyHistory(data.history);
    renderIdentity();
    renderAccount();
  }

  async function loadCatalog({ preserveSelection = true } = {}) {
    setStatus('正在同步申领物目录');
    const params = new URLSearchParams({
      page: String(state.catalogPage),
      pageSize: '12',
      query: elements.catalogSearch.value.trim(),
      category: elements.categoryFilter.value,
      sourceAttribution: elements.sourceFilter.value,
      availability: elements.availabilityFilter.value
    });
    const data = await api(`/api/requisitions/catalog?${params}`);
    state.items = Array.isArray(data.items) ? data.items : [];
    state.categories = Array.isArray(data.categories) ? data.categories : [];
    state.sources = Array.isArray(data.sources) ? data.sources : [];
    state.agencyRanks = Array.isArray(data.agencyRanks)
      ? data.agencyRanks
      : (Array.isArray(state.bootstrap?.agencyRanks) ? state.bootstrap.agencyRanks : []);
    state.catalogPage = data.pagination?.page || 1;
    state.catalogPages = data.pagination?.pages || 1;
    state.catalogTotal = data.pagination?.total || 0;
    if (!preserveSelection) state.selectedId = null;
    renderCategoryOptions();
    renderCatalog();
    renderAccount();
    elements.catalogRevision.textContent = `目录同步：${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`;
    setStatus('目录同步完成');
  }

  function applyHistory(data) {
    state.history = Array.isArray(data.purchases) ? data.purchases : [];
    state.historyPage = data.pagination?.page || 1;
    state.historyPages = data.pagination?.pages || 1;
    state.historyTotal = data.pagination?.total || 0;
    renderHistory();
  }

  async function loadHistory(page = state.historyPage) {
    const data = await api(`/api/requisitions/purchases?page=${encodeURIComponent(page)}&pageSize=8`);
    applyHistory(data);
  }

  function closeEditor() {
    elements.itemEditorOverlay.hidden = true;
    elements.editorError.textContent = '';
    if (state.pendingImageUrl) URL.revokeObjectURL(state.pendingImageUrl);
    state.pendingImageUrl = null;
    state.pendingImage = null;
    state.removeImage = false;
    elements.editImageFile.value = '';
  }

  function renderEditorImage() {
    if (state.pendingImageUrl) {
      elements.editorImagePreview.innerHTML = `<img src="${escapeHtml(state.pendingImageUrl)}" alt="待上传图片预览">`;
      return;
    }
    if (!state.removeImage && state.editorItem?.imageUrl) {
      elements.editorImagePreview.innerHTML = imageMarkup(state.editorItem);
      return;
    }
    elements.editorImagePreview.innerHTML = '<span class="image-placeholder" aria-hidden="true"></span>';
  }

  function syncConditionEditor() {
    const requiresRank = elements.editConditionType.value === 'rank';
    elements.requiredRankField.hidden = !requiresRank;
    elements.editRequiredRank.required = requiresRank;
  }

  function openEditor(item = null) {
    state.editorMode = item ? 'edit' : 'create';
    state.editorItem = item;
    state.pendingImage = null;
    state.removeImage = false;
    elements.itemEditorTitle.textContent = item ? '编辑申领物档案' : '新建申领物档案';
    elements.editName.value = item?.name || '';
    elements.editCategory.value = item?.category || '常规装备';
    elements.editSource.value = item?.sourceAttribution || '';
    elements.editPrice.value = String(item?.price ?? 0);
    elements.editSortOrder.value = String(item?.sortOrder ?? state.catalogTotal);
    elements.editDescription.value = item?.description || '';
    elements.editConditionType.value = item?.claimConditionType || 'unrestricted';
    elements.editRequiredRank.value = item?.requiredRank || state.agencyRanks[0] || '见习生';
    elements.editNotes.value = item?.notes || '';
    elements.editDownlisted.checked = item ? !item.isAvailable : false;
    elements.editImageAlt.value = item?.imageAlt || '';
    elements.editorError.textContent = '';
    syncConditionEditor();
    renderEditorImage();
    elements.itemEditorOverlay.hidden = false;
    elements.editName.focus();
    refreshIcons();
  }

  async function saveEditor(event) {
    event.preventDefault();
    const payload = {
      name: elements.editName.value.trim(),
      category: elements.editCategory.value.trim() || '常规装备',
      sourceAttribution: elements.editSource.value.trim(),
      price: Number.parseInt(elements.editPrice.value, 10) || 0,
      sortOrder: Number.parseInt(elements.editSortOrder.value, 10) || 0,
      description: elements.editDescription.value.trim(),
      claimConditionType: elements.editConditionType.value,
      requiredRank: elements.editConditionType.value === 'rank' ? elements.editRequiredRank.value : null,
      notes: elements.editNotes.value.trim(),
      isAvailable: !elements.editDownlisted.checked,
      imageAlt: elements.editImageAlt.value.trim()
    };
    if (!payload.name) {
      elements.editorError.textContent = '请输入申领物名称';
      elements.editName.focus();
      return;
    }
    if (!payload.sourceAttribution) {
      elements.editorError.textContent = '请输入来源归属';
      elements.editSource.focus();
      return;
    }
    elements.saveItemBtn.disabled = true;
    elements.editorError.textContent = '';
    try {
      const data = state.editorMode === 'create'
        ? await api('/api/requisitions/items', { method: 'POST', body: JSON.stringify(payload) })
        : await api(`/api/requisitions/items/${encodeURIComponent(state.editorItem.id)}`, { method: 'PATCH', body: JSON.stringify(payload) });
      let savedItem = data.item;
      if (state.pendingImage) {
        const formData = new FormData();
        formData.append('image', state.pendingImage);
        const imageResult = await api(`/api/requisitions/items/${encodeURIComponent(savedItem.id)}/image`, {
          method: 'PUT',
          body: formData
        });
        savedItem = imageResult.item;
      } else if (state.removeImage && savedItem.hasImage) {
        const imageResult = await api(`/api/requisitions/items/${encodeURIComponent(savedItem.id)}/image`, { method: 'DELETE' });
        savedItem = imageResult.item;
      }
      state.selectedId = savedItem.id;
      closeEditor();
      await loadCatalog();
      showToast(state.editorMode === 'create' ? '申领物档案已建立' : '申领物档案已更新');
    } catch (error) {
      elements.editorError.textContent = error.message;
    } finally {
      elements.saveItemBtn.disabled = false;
    }
  }

  function openConfirm(options) {
    state.confirmAction = options.action;
    elements.confirmTitle.textContent = options.title || '请确认';
    elements.confirmMessage.innerHTML = options.message || '';
    elements.confirmActionBtn.textContent = options.actionLabel || '确认';
    elements.confirmActionBtn.classList.toggle('danger-button', options.danger === true);
    elements.confirmError.textContent = '';
    elements.confirmOverlay.hidden = false;
    refreshIcons();
  }

  function closeConfirm() {
    if (elements.confirmActionBtn.disabled) return;
    elements.confirmOverlay.hidden = true;
    elements.confirmError.textContent = '';
    state.confirmAction = null;
  }

  async function runConfirmAction() {
    if (typeof state.confirmAction !== 'function') return;
    elements.confirmActionBtn.disabled = true;
    elements.confirmError.textContent = '';
    try {
      await state.confirmAction();
      elements.confirmOverlay.hidden = true;
      state.confirmAction = null;
    } catch (error) {
      elements.confirmError.textContent = error.message;
    } finally {
      elements.confirmActionBtn.disabled = false;
    }
  }

  function requestPurchase() {
    const item = selectedItem();
    const agent = state.bootstrap?.agent;
    if (!item || !agent || elements.purchaseBtn.disabled) return;
    openConfirm({
      title: '确认申领物资',
      actionLabel: '确认购买',
      message: `
        <strong>${escapeHtml(item.name)}</strong><br>
        将从特工 ${escapeHtml(agent.name)} 的账户扣除 <strong>${item.price} 嘉奖</strong>。<br>
        当前 ${Number(agent.commendations) || 0} → 申领后 ${(Number(agent.commendations) || 0) - item.price}`,
      action: async () => {
        const requestToken = window.crypto?.randomUUID
          ? `purchase:${window.crypto.randomUUID()}`
          : `purchase:${Date.now()}:${Math.random().toString(36).slice(2)}`;
        const result = await api(`/api/requisitions/items/${encodeURIComponent(item.id)}/purchase`, {
          method: 'POST',
          body: JSON.stringify({ requestToken })
        });
        if (result.agent) await loadBootstrap();
        renderDetail();
        await loadHistory(1);
        showToast(`${item.name} 已加入特工库存`);
      }
    });
  }

  function requestDelete() {
    const item = selectedItem();
    if (!item) return;
    openConfirm({
      title: '删除申领物档案',
      actionLabel: '确认删除',
      danger: true,
      message: `确认从机构目录删除 <strong>${escapeHtml(item.name)}</strong>？<br>既有特工库存与历史申领流水不会被删除。`,
      action: async () => {
        await api(`/api/requisitions/items/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
        state.selectedId = null;
        await loadCatalog({ preserveSelection: false });
        showToast('申领物目录项已删除');
      }
    });
  }

  function scheduleReload(kind) {
    clearTimeout(state.reloadTimer);
    state.reloadTimer = setTimeout(async () => {
      try {
        if (kind === 'catalog') await loadCatalog();
        else {
          await loadBootstrap();
          await loadHistory(state.historyPage);
          renderDetail();
        }
      } catch (error) {
        setStatus(error.message);
      }
    }, 180);
  }

  function connectSocket() {
    if (typeof window.io !== 'function') return;
    state.socket = window.io({ transports: ['websocket', 'polling'] });
    state.socket.on('connect', () => setConnection(true, '机构网络在线'));
    state.socket.on('disconnect', () => setConnection(false, '机构网络连接中断'));
    state.socket.on('connect_error', () => setConnection(false, '机构网络重连中'));
    state.socket.on('requisition:catalogChanged', () => scheduleReload('catalog'));
    state.socket.on('requisition:purchased', event => {
      if (state.bootstrap?.user?.role === 'gm' || Number(event?.userId) === Number(state.bootstrap?.user?.id)) {
        scheduleReload('account');
      }
    });
    state.socket.on('agencyData:changed', event => {
      if (event?.resource === 'statuses') scheduleReload('account');
    });
  }

  function bindEvents() {
    elements.refreshCatalogBtn.addEventListener('click', () => loadCatalog().catch(handleTopError));
    elements.refreshHistoryBtn.addEventListener('click', () => loadHistory().catch(handleTopError));
    elements.catalogPrevBtn.addEventListener('click', () => {
      if (state.catalogPage <= 1) return;
      state.catalogPage -= 1;
      loadCatalog({ preserveSelection: false }).catch(handleTopError);
    });
    elements.catalogNextBtn.addEventListener('click', () => {
      if (state.catalogPage >= state.catalogPages) return;
      state.catalogPage += 1;
      loadCatalog({ preserveSelection: false }).catch(handleTopError);
    });
    elements.historyPrevBtn.addEventListener('click', () => {
      if (state.historyPage > 1) loadHistory(state.historyPage - 1).catch(handleTopError);
    });
    elements.historyNextBtn.addEventListener('click', () => {
      if (state.historyPage < state.historyPages) loadHistory(state.historyPage + 1).catch(handleTopError);
    });
    elements.catalogSearch.addEventListener('input', () => {
      clearTimeout(state.searchTimer);
      state.searchTimer = setTimeout(() => {
        state.catalogPage = 1;
        loadCatalog({ preserveSelection: false }).catch(handleTopError);
      }, 260);
    });
    elements.categoryFilter.addEventListener('change', () => {
      state.catalogPage = 1;
      loadCatalog({ preserveSelection: false }).catch(handleTopError);
    });
    elements.sourceFilter.addEventListener('change', () => {
      state.catalogPage = 1;
      loadCatalog({ preserveSelection: false }).catch(handleTopError);
    });
    elements.availabilityFilter.addEventListener('change', () => {
      state.catalogPage = 1;
      loadCatalog({ preserveSelection: false }).catch(handleTopError);
    });
    elements.createItemBtn.addEventListener('click', () => openEditor());
    elements.editItemBtn.addEventListener('click', () => openEditor(selectedItem()));
    elements.deleteItemBtn.addEventListener('click', requestDelete);
    elements.purchaseBtn.addEventListener('click', requestPurchase);
    elements.itemEditorForm.addEventListener('submit', saveEditor);
    elements.editConditionType.addEventListener('change', syncConditionEditor);
    document.querySelectorAll('[data-close-editor]').forEach(button => button.addEventListener('click', closeEditor));
    elements.chooseImageBtn.addEventListener('click', () => elements.editImageFile.click());
    elements.editImageFile.addEventListener('change', () => {
      const file = elements.editImageFile.files?.[0];
      if (!file) return;
      if (file.size > 8 * 1024 * 1024) {
        elements.editorError.textContent = '图片不能超过 8 MB';
        elements.editImageFile.value = '';
        return;
      }
      if (state.pendingImageUrl) URL.revokeObjectURL(state.pendingImageUrl);
      state.pendingImage = file;
      state.pendingImageUrl = URL.createObjectURL(file);
      state.removeImage = false;
      renderEditorImage();
    });
    elements.removeImageBtn.addEventListener('click', () => {
      if (state.pendingImageUrl) URL.revokeObjectURL(state.pendingImageUrl);
      state.pendingImageUrl = null;
      state.pendingImage = null;
      state.removeImage = true;
      elements.editImageFile.value = '';
      renderEditorImage();
    });
    elements.confirmActionBtn.addEventListener('click', runConfirmAction);
    elements.confirmCancelBtn.addEventListener('click', closeConfirm);
    elements.confirmCloseBtn.addEventListener('click', closeConfirm);
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return;
      if (!elements.confirmOverlay.hidden) closeConfirm();
      else if (!elements.itemEditorOverlay.hidden) closeEditor();
    });
  }

  function handleTopError(error) {
    setStatus(error.message);
    showToast(error.message, 'error');
  }

  async function init() {
    cacheElements();
    bindEvents();
    refreshIcons();
    try {
      await loadBootstrap({ useIncludedHistory: true });
      await loadCatalog({ preserveSelection: false });
      connectSocket();
      setConnection(true, '机构网络在线');
    } catch (error) {
      setConnection(false, error.status === 401 ? '登录已失效' : '机构服务不可用');
      elements.catalogList.innerHTML = `<div class="side-empty">${escapeHtml(error.message)}</div>`;
      setStatus(error.message);
    }
  }

  window.addEventListener('DOMContentLoaded', init);
}());
