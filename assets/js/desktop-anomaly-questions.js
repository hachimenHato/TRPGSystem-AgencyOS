(function () {
  'use strict';

  const state = {
    token: '',
    polls: [],
    notices: [],
    submitting: false
  };

  const elements = {
    promptOverlay: document.getElementById('anomalyQuestionPromptOverlay'),
    promptTarget: document.getElementById('anomalyQuestionPromptTarget'),
    promptMeta: document.getElementById('anomalyQuestionPromptMeta'),
    promptText: document.getElementById('anomalyQuestionPromptText'),
    answerA: document.getElementById('anomalyQuestionPromptAnswerA'),
    answerB: document.getElementById('anomalyQuestionPromptAnswerB'),
    answerAInput: document.getElementById('anomalyQuestionPromptChoiceA'),
    answerBInput: document.getElementById('anomalyQuestionPromptChoiceB'),
    promptQueue: document.getElementById('anomalyQuestionPromptQueue'),
    promptSubmit: document.getElementById('anomalyQuestionPromptSubmit'),
    unlockOverlay: document.getElementById('anomalyUnlockNoticeOverlay'),
    unlockTitle: document.getElementById('anomalyUnlockNoticeTitle'),
    unlockText: document.getElementById('anomalyUnlockNoticeText'),
    unlockTag: document.getElementById('anomalyUnlockNoticeTag'),
    unlockAcknowledge: document.getElementById('anomalyUnlockNoticeAcknowledge')
  };

  async function request(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (state.token) headers.Authorization = `Bearer ${state.token}`;
    if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
    const response = await fetch(path, { ...options, headers, credentials: 'same-origin' });
    if (!response.ok) {
      let message = '机构问答服务暂时不可用';
      try {
        const payload = await response.json();
        message = payload.error || message;
      } catch (_error) {}
      const error = new Error(message);
      error.status = response.status;
      throw error;
    }
    return response.json();
  }

  function selectedAnswer() {
    if (elements.answerAInput?.checked) return 'a';
    if (elements.answerBInput?.checked) return 'b';
    return null;
  }

  function renderPrompt() {
    const poll = state.polls[0];
    if (!poll) {
      elements.promptOverlay?.classList.remove('open');
      renderUnlockNotice();
      return;
    }
    elements.unlockOverlay?.classList.remove('open');
    elements.promptTarget.textContent = `你认为${poll.targetAgentName || '该特工'}对于下面的问题会怎么选？`;
    elements.promptMeta.textContent = '';
    elements.promptText.textContent = poll.question;
    elements.answerA.textContent = poll.answerA;
    elements.answerB.textContent = poll.answerB;
    elements.answerAInput.checked = false;
    elements.answerBInput.checked = false;
    elements.promptQueue.textContent = state.polls.length > 1 ? `提交后还有 ${state.polls.length - 1} 项待答` : '必须选择一个答案后提交';
    elements.promptSubmit.disabled = true;
    elements.promptOverlay.classList.add('open');
    window.setTimeout(() => elements.answerAInput?.focus(), 0);
  }

  function renderUnlockNotice() {
    const notice = state.notices[0];
    if (!notice || state.polls.length) {
      elements.unlockOverlay?.classList.remove('open');
      return;
    }
    elements.unlockTitle.textContent = `${notice.agentName} · 手册权限已解锁`;
    elements.unlockText.textContent = `${notice.anomalyName}异常的「${notice.abilityName}」为人所知轨道已经完成。对应高墙文件现已加入你的额外手册权限。`;
    elements.unlockTag.textContent = notice.tag;
    elements.unlockAcknowledge.disabled = false;
    elements.unlockOverlay.classList.add('open');
  }

  function render() {
    renderPrompt();
  }

  async function refresh() {
    if (!state.token) return;
    try {
      const payload = await request('/api/anomaly-questions/pending');
      state.polls = Array.isArray(payload.polls) ? payload.polls : [];
      state.notices = Array.isArray(payload.unlockNotices) ? payload.unlockNotices : [];
      render();
    } catch (error) {
      if (error.status === 401) reset();
      else console.warn('Anomaly question refresh failed:', error.message);
    }
  }

  async function submitAnswer() {
    const poll = state.polls[0];
    const answer = selectedAnswer();
    if (!poll || !answer || state.submitting) return;
    state.submitting = true;
    elements.promptSubmit.disabled = true;
    try {
      await request(`/api/anomaly-questions/polls/${encodeURIComponent(poll.id)}/respond`, {
        method: 'POST',
        body: JSON.stringify({ answer })
      });
      state.polls = state.polls.filter(item => item.id !== poll.id);
      await refresh();
    } catch (error) {
      elements.promptQueue.textContent = error.message;
      elements.promptSubmit.disabled = false;
    } finally {
      state.submitting = false;
    }
  }

  async function acknowledgeUnlock() {
    const notice = state.notices[0];
    if (!notice) return;
    elements.unlockAcknowledge.disabled = true;
    try {
      await request(`/api/anomaly-questions/unlock-notices/${encodeURIComponent(notice.id)}/acknowledge`, {
        method: 'POST',
        body: '{}'
      });
      state.notices = state.notices.filter(item => item.id !== notice.id);
      renderUnlockNotice();
    } catch (error) {
      elements.unlockText.textContent = error.message;
      elements.unlockAcknowledge.disabled = false;
    }
  }

  function attach({ token } = {}) {
    state.token = String(token || '');
    refresh();
  }

  function reset() {
    state.token = '';
    state.polls = [];
    state.notices = [];
    state.submitting = false;
    elements.promptOverlay?.classList.remove('open');
    elements.unlockOverlay?.classList.remove('open');
  }

  elements.answerAInput?.addEventListener('change', () => { elements.promptSubmit.disabled = !selectedAnswer(); });
  elements.answerBInput?.addEventListener('change', () => { elements.promptSubmit.disabled = !selectedAnswer(); });
  elements.promptSubmit?.addEventListener('click', submitAnswer);
  elements.unlockAcknowledge?.addEventListener('click', acknowledgeUnlock);

  window.AgencyAnomalyQuestions = {
    attach,
    refresh,
    reset,
    handleOpened: refresh,
    handleResolved: refresh,
    handleUnlocked: refresh
  };
})();
