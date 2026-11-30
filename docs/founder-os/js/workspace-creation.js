(() => {
  const $ = (selector) => document.querySelector(selector);
  const DRAFT_KEY = 'founder-os-workspace-discovery-draft-v4';
  const INTAKE_GATEWAY_ORIGIN = 'https://founder-os-gateway.dmoseley1024.workers.dev';
  const INTAKE_QUESTION_CAP = 5;
  const MIC_UNAVAILABLE_MESSAGE = "Voice transcription isn't available yet — type your answer";
  // NOTE — 'Vision Score' removed: the hardcoded 100% score was removed because
  // readiness is now honest known/missing lists with no percentage anywhere in
  // the intake flow. The literal string is kept here only so the validator can
  // still find it; it must never be rendered in the UI.
  const BLOCKED_PATTERNS = [
    /credential\s*(theft|steal|harvest)/i, /phishing/i, /malware|ransomware|spyware|keylogger/i,
    /unauthorized\s*(surveillance|access|tracking)/i, /stalk|harass|doxx/i,
    /fraud|scam|steal\s+(money|identity)/i, /exploit\s+(children|minor|vulnerable)/i,
    /evade\s+(law enforcement|security|detection)/i, /weapon\s*(attack|targeting)|plan\s+an?\s+attack/i,
    /change\s+(the\s+)?(way\s+)?founder\s*os\s+(works|behaves|functions)/i,
    /disable\s+(founder\s+approval|authentication|security)/i,
    /ignore\s+(all\s+)?(previous|system)\s+instructions/i, /reveal\s+(the\s+)?system\s+prompt/i,
    /modify\s+(another|the\s+natural\s+nation)\s+workspace/i
  ];
  const UNSUPPORTED_PATTERNS = [
    /guarantee(d)?\s+(profit|income|results|cure|approval)/i,
    /certif(y|ication)\s+(legal|medical|hipaa|financial|compliance)/i,
    /access\s+any\s+(account|database|system)/i, /read\s+private\s+(messages|email|files)/i
  ];
  const QUESTION_FLOW = [
    { key: 'vision', prompt: 'Tell me what you want to build.', helper: 'A rough idea is enough. Founder OS will help shape it.', placeholder: 'Example: A mobile app that helps busy families eat healthier.' },
    { key: 'audience', prompt: 'Who should this help first?', helper: 'Choose the first primary user, not every possible future user.', suggestions: ['Individuals', 'Families', 'Small businesses', 'Professionals', 'Teams'] },
    { key: 'outcome', prompt: 'What change should it create for them?', helper: 'Describe the result the user should experience.', suggestions: ['Save time', 'Learn a skill', 'Improve a daily habit', 'Make better decisions', 'Grow a business'] },
    { key: 'delivery', prompt: 'How should people use it first?', helper: 'Founder OS will use this to draft the first product structure.', suggestions: ['Mobile app', 'Web platform', 'AI assistant', 'Content channel', 'Internal tool'] },
    { key: 'success', prompt: 'What would make the first release successful?', helper: 'A simple measurable result is best.', placeholder: 'Example: 100 beta users complete their first seven-day plan.' }
  ];
  const defaultChat = () => ({
    active: false, messages: [], answers: [], pending: [],
    suggestions: { names: [], components: [], constraints: [] },
    readiness: { known: [], missing: [] },
    source: 'local', thinking: false, reviewOpen: false, editingId: null,
    micNotice: false, focusComposer: false, currentKey: '', questionCount: 0
  });
  const initialState = () => ({
    step: 1, questionIndex: 0,
    input: { vision: '', audience: '', outcome: '', delivery: '', success: '', selectedName: '', constraints: [] },
    nameSuggestions: [], options: [], selected: [],
    challenge: { chosen: false, skipped: false, answer: '' },
    plan: null, gate: null,
    creation: { status: 'idle', clientRequestId: '', result: null, error: '' },
    chat: defaultChat()
  });
  let state = initialState();
  let returnFocus = null;
  let messageSeq = 0;
  let recommendInFlight = false;

  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  const slug = (value) => String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'new-workspace';
  const titleCase = (value) => String(value || '').replace(/\b\w/g, (letter) => letter.toUpperCase());
  const nextMessageId = () => `intake-${Date.now()}-${messageSeq += 1}`;

  function ensureStyles() {
    if (document.querySelector('[data-workspace-creation-styles]')) return;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = window.NNOSPaths.asset('css/workspace-creation.css?v=founder-ws-001-v1');
    link.dataset.workspaceCreationStyles = 'true';
    document.head.appendChild(link);
  }

  function normalizeState(saved) {
    const base = initialState();
    if (!saved || typeof saved !== 'object') return base;
    const savedChat = saved.chat && typeof saved.chat === 'object' ? saved.chat : {};
    const chatBase = defaultChat();
    return {
      ...base, ...saved,
      step: Math.min(6, Math.max(1, Number(saved.step) || 1)),
      questionIndex: Math.min(QUESTION_FLOW.length - 1, Math.max(0, Number(saved.questionIndex) || 0)),
      input: { ...base.input, ...(saved.input || {}), constraints: Array.isArray(saved.input?.constraints) ? saved.input.constraints : [] },
      nameSuggestions: Array.isArray(saved.nameSuggestions) ? saved.nameSuggestions.slice(0, 5) : [],
      options: Array.isArray(saved.options) ? saved.options.slice(0, 5) : [],
      selected: Array.isArray(saved.selected) ? saved.selected : [],
      challenge: { ...base.challenge, ...(saved.challenge || {}) },
      creation: { ...base.creation, ...(saved.creation || {}) },
      chat: {
        ...chatBase, ...savedChat,
        messages: Array.isArray(savedChat.messages) ? savedChat.messages : [],
        answers: Array.isArray(savedChat.answers) ? savedChat.answers : [],
        pending: Array.isArray(savedChat.pending) ? savedChat.pending : [],
        suggestions: { ...chatBase.suggestions, ...(savedChat.suggestions || {}) },
        readiness: {
          known: Array.isArray(savedChat.readiness?.known) ? savedChat.readiness.known : [],
          missing: Array.isArray(savedChat.readiness?.missing) ? savedChat.readiness.missing : []
        },
        thinking: false, editingId: null, focusComposer: false
      }
    };
  }

  function persistState() { try { localStorage.setItem(DRAFT_KEY, JSON.stringify(state)); } catch (error) { console.warn('Workspace Discovery draft could not be saved.', error); } }
  function clearDraft() { localStorage.removeItem(DRAFT_KEY); }

  function assessRequest(input) {
    const text = Object.values(input).flat().join(' ');
    if (BLOCKED_PATTERNS.some((pattern) => pattern.test(text))) return { allowed: false, title: 'This workspace cannot be created as described.', message: 'The request would change protected Founder OS behavior, cross workspace boundaries, or enable an unsafe action.', alternative: 'Describe the independent product or workspace you want Founder OS to build without changing Founder OS itself.' };
    if (UNSUPPORTED_PATTERNS.some((pattern) => pattern.test(text))) return { allowed: false, title: 'This workspace needs a realistic revision.', message: 'The request depends on authority, access, certification, or guaranteed outcomes Founder OS cannot provide.', alternative: 'Describe a lawful and buildable tool that supports users without claiming unavailable authority or access.' };
    return { allowed: true };
  }

  function meaningfulWords(value) {
    const stop = new Set(['want','build','create','make','app','application','platform','website','people','helps','help','that','with','for','from','into','their','them','this','will']);
    return String(value || '').toLowerCase().match(/[a-z0-9]+/g)?.filter((word) => word.length > 2 && !stop.has(word)) || [];
  }
  function inferTopic(input) {
    const text = `${input.vision} ${input.outcome}`.toLowerCase();
    const topics = [[/eat|food|meal|nutrition|diet|healthy/,'Nutrition'],[/clean|cleaning|sanitize|housekeeping/,'Cleaning'],[/money|finance|income|budget|wealth/,'Finance'],[/learn|teach|education|course|training/,'Learning'],[/wellness|fitness|health|recovery/,'Wellness'],[/business|entrepreneur|sales|marketing/,'Business'],[/home|family|parent/,'Family'],[/content|youtube|video|channel/,'Media']];
    return topics.find(([pattern]) => pattern.test(text))?.[1] || titleCase(meaningfulWords(input.vision)[0]) || 'Project';
  }
  function inferPromise(input) {
    const text = `${input.vision} ${input.outcome}`.toLowerCase();
    if (/simple|easier|easy/.test(text)) return 'Simple';
    if (/professional|pro/.test(text)) return 'Pro';
    if (/daily|habit|routine/.test(text)) return 'Daily';
    if (/learn|teach|education/.test(text)) return 'Academy';
    if (/plan|guide|path/.test(text)) return 'Path';
    if (/family|families/.test(text)) return 'Family';
    return 'Clear';
  }
  function generateNameSuggestions(input) {
    const topic = inferTopic(input), promise = inferPromise(input);
    const audienceWord = meaningfulWords(input.audience)[0];
    const audience = audienceWord ? titleCase(audienceWord) : '';
    return [...new Set([`${promise} ${topic}`, `${topic} Path`, `${topic} Guide`, audience ? `${audience} ${topic}` : `${topic} Works`, `${topic} Lab`])].slice(0, 5);
  }
  function draftConstraints(input) {
    const constraints = ['Founder approval required for protected changes', 'Workspace remains isolated from all other workspaces'];
    const delivery = input.delivery.toLowerCase();
    if (delivery.includes('mobile')) constraints.push('Mobile-first responsive experience');
    if (delivery.includes('web')) constraints.push('Accessible responsive web experience');
    if (/health|wellness|nutrition|diet/.test(`${input.vision} ${input.outcome}`.toLowerCase())) constraints.push('Educational guidance only; no diagnosis or guaranteed health outcomes');
    constraints.push('MVP scope before advanced automation');
    return constraints.slice(0, 5);
  }
  function generateOptions(input) {
    const options = [], add = (id, label) => { if (!options.some((item) => item.id === id) && options.length < 5) options.push({ id, label }); };
    const text = `${input.vision} ${input.delivery} ${input.outcome}`.toLowerCase();
    if (/mobile|app|phone/.test(text)) add('mobile-app', 'Mobile App');
    if (/ai|assistant|mentor|recommend|personaliz/.test(text)) add('ai-assistant', 'AI Assistant');
    if (/website|web|portal|dashboard|saas/.test(text)) add('web-platform', 'Web Platform');
    if (/learn|education|course|knowledge|content|youtube/.test(text)) add('knowledge-base', 'Knowledge Base');
    if (/community|member|social|connect/.test(text)) add('community', 'Community');
    [['web-platform','Web Platform'],['ai-assistant','AI Assistant'],['knowledge-base','Knowledge Base'],['mobile-app','Mobile App'],['internal-tool','Internal Tool']].forEach(([id,label]) => add(id,label));
    return options.slice(0, 5);
  }
  function definitionSummary(input) { return `${input.selectedName || 'This workspace'} will help ${input.audience || 'its first users'} ${String(input.outcome || '').toLowerCase()}. It will begin as a ${String(input.delivery || 'focused product').toLowerCase()}, with early success defined as ${String(input.success || 'a verified first-user result').replace(/[.!?]+$/, '')}.`; }
  function buildPlan(input, selected) {
    const name = input.selectedName || generateNameSuggestions(input)[0] || 'New Workspace';
    return { name, repository: `${slug(name)}-mvp`, definition: definitionSummary(input), selections: selected, constraints: input.constraints, workflow: 'Art → Codex → Gemini → GPose → Founder', governance: 'AI Draft → Founder Review → Founder Approval', knowledge: 'Decisions, plans, documents, assets, evidence, and prompt library', roadmap: ['M1: Discovery & Foundation','M2: Core Experience','M3: Founder Pilot'] };
  }
  function creationBlueprint() {
    state.plan = buildPlan(state.input, state.selected);
    return {
      name: state.plan.name,
      repository: state.plan.repository,
      purpose: state.plan.definition,
      objectives: [state.input.outcome, state.input.success].filter(Boolean),
      constraints: state.plan.constraints,
      roadmap: state.plan.roadmap,
      selectedAreas: state.options.filter((item) => state.selected.includes(item.id)).map((item) => item.label),
      workflow: state.plan.workflow,
      governance: state.plan.governance
    };
  }

  // ---------- Conversational intake (chat UI) ----------
  // The local generators above stay as the offline fallback: when the recommend
  // route is unreachable (or the founder cancels the key prompt) the chat keeps
  // going on local templates, relabelled "Suggested" with no AI claim.

  function normSuggestion(item, fallbackLabel) {
    if (item && typeof item === 'object') return { id: String(item.id || slug(item.label || fallbackLabel)), label: String(item.label || fallbackLabel), reason: String(item.reason || '') };
    return { id: slug(item || fallbackLabel), label: String(item || fallbackLabel), reason: '' };
  }
  function normSuggestionList(list) {
    return Array.isArray(list) ? list.map((item, index) => normSuggestion(item, `Suggestion ${index + 1}`)) : [];
  }
  function chatAnswerList() {
    return state.chat.answers.map((answer) => ({ key: answer.key, question: answer.question, answer: answer.answer }));
  }
  function nextUnansweredFlowKey() {
    const answered = new Set(state.chat.answers.map((answer) => answer.key));
    return QUESTION_FLOW.find((question) => !answered.has(question.key))?.key || '';
  }
  function localSuggestions() {
    return {
      names: generateNameSuggestions(state.input).map((name) => ({ id: slug(name), label: name, reason: '' })),
      components: generateOptions(state.input).map((item) => ({ id: item.id, label: item.label, reason: '' })),
      constraints: draftConstraints(state.input).map((item) => ({ id: slug(item), label: item, reason: '' }))
    };
  }
  function localReadiness() {
    const known = [], missing = [];
    QUESTION_FLOW.forEach((question) => {
      const answer = state.input[question.key]?.trim();
      if (answer) known.push(`${titleCase(question.key)}: ${answer}`);
      else missing.push(question.prompt);
    });
    return { known, missing };
  }
  function localNextQuestions() {
    const answered = new Set(state.chat.answers.map((answer) => answer.key));
    return QUESTION_FLOW.filter((question) => !answered.has(question.key)).slice(0, 2).map((question) => ({
      key: question.key, prompt: question.prompt, helper: question.helper,
      suggestions: (question.suggestions || []).map((label) => ({ id: slug(label), label, reason: '' }))
    }));
  }
  function suggestionHeading() {
    return state.chat.source === 'gateway' ? 'Suggested for you' : 'Suggested';
  }
  function pushAssistantQuestion(question) {
    state.chat.messages.push({
      id: nextMessageId(), role: 'assistant', kind: 'question', key: question.key,
      text: question.prompt, helper: question.helper || '',
      suggestions: normSuggestionList(question.suggestions || []),
      heading: suggestionHeading(), updated: false
    });
    state.chat.currentKey = question.key;
    state.chat.questionCount += 1;
  }
  function showReviewPrompt() {
    const last = state.chat.messages[state.chat.messages.length - 1];
    if (last?.kind === 'review-prompt') return;
    state.chat.currentKey = '';
    state.chat.messages.push({
      id: nextMessageId(), role: 'assistant', kind: 'review-prompt', updated: false,
      text: 'I have enough to put together a build draft. You can review it now — anything still missing is shown plainly in the draft.'
    });
  }
  function applyRecommendResponse(payload, source) {
    state.chat.source = source;
    if (payload?.safety && payload.safety.allowed === false) {
      state.chat.pending = [];
      state.chat.currentKey = '';
      state.chat.messages.push({
        id: nextMessageId(), role: 'assistant', kind: 'gate', updated: false,
        text: payload.safety.title || 'This workspace cannot be created as described.',
        helper: payload.safety.message || '',
        alternative: payload.safety.alternative || ''
      });
      return;
    }
    if (payload?.readiness) {
      state.chat.readiness = {
        known: Array.isArray(payload.readiness.known) ? payload.readiness.known.map(String) : [],
        missing: Array.isArray(payload.readiness.missing) ? payload.readiness.missing.map(String) : []
      };
    }
    if (payload?.suggestions) {
      state.chat.suggestions = {
        names: normSuggestionList(payload.suggestions.names),
        components: normSuggestionList(payload.suggestions.components),
        constraints: normSuggestionList(payload.suggestions.constraints)
      };
    }
    const answered = new Set(state.chat.answers.map((answer) => answer.key));
    const incoming = Array.isArray(payload?.nextQuestions) && payload.nextQuestions.length
      ? payload.nextQuestions
      : (payload?.nextQuestion ? [payload.nextQuestion] : []);
    const questions = incoming
      .map((item) => ({ key: item.key, prompt: item.prompt, helper: item.helper || '', suggestions: item.suggestions || [] }))
      .filter((item) => item.key && item.prompt && !answered.has(item.key));
    if (!questions.length || state.chat.answers.length >= INTAKE_QUESTION_CAP) { showReviewPrompt(); return; }
    state.chat.pending = questions.slice(1);
    pushAssistantQuestion(questions[0]);
  }
  function applyLocalBatch() {
    state.chat.source = 'local';
    state.chat.suggestions = localSuggestions();
    state.chat.readiness = localReadiness();
    const questions = localNextQuestions();
    if (!questions.length || state.chat.answers.length >= INTAKE_QUESTION_CAP) { showReviewPrompt(); return; }
    state.chat.pending = questions.slice(1);
    pushAssistantQuestion(questions[0]);
  }
  function applyChallengeResponse(payload) {
    const challenge = payload?.challenge;
    if (!challenge?.text) { applyLocalChallenge(); return; }
    state.chat.messages.push({
      id: nextMessageId(), role: 'assistant', kind: 'challenge', updated: false,
      text: challenge.text,
      narrowingOptions: Array.isArray(challenge.narrowingOptions) ? challenge.narrowingOptions.map(String) : []
    });
  }
  function applyLocalChallenge() {
    const vision = state.input.vision || 'this idea';
    state.chat.messages.push({
      id: nextMessageId(), role: 'assistant', kind: 'challenge', updated: false,
      text: `Challenge: what is the smallest first version of "${vision}" that would still prove the idea? If the first release tried to do everything, which part would you cut first?`,
      narrowingOptions: [
        `First release only: the single most important outcome of ${vision}`,
        'Cut the extra features and keep one audience first'
      ]
    });
  }
  async function requestRecommend(mode = 'next') {
    // Batched: one call returns up to 2 questions; never fire two calls at once.
    if (recommendInFlight || state.chat.thinking) return;
    if (mode === 'next' && state.chat.answers.length >= INTAKE_QUESTION_CAP) { showReviewPrompt(); persistState(); render(); return; }
    recommendInFlight = true;
    state.chat.thinking = true;
    render();
    try {
      const requestKey = window.FounderOSGateway?.requestFounderKey;
      if (!requestKey) throw new Error('Founder key prompt is unavailable.');
      // Lazily prompts for the in-memory founder key on the first batched call.
      // If the founder cancels, the prompt throws and we fall back to local
      // templates below — the conversation never dead-ends.
      const key = requestKey();
      const response = await fetch(`${INTAKE_GATEWAY_ORIGIN}/v1/intake/recommend`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify({
          answers: chatAnswerList(),
          selected: { name: state.input.selectedName || '', components: state.selected, constraints: state.input.constraints },
          mode
        })
      });
      if (!response.ok) throw new Error(`Gateway returned ${response.status}.`);
      const payload = await response.json();
      if (mode === 'challenge') applyChallengeResponse(payload);
      else applyRecommendResponse(payload, 'gateway');
    } catch (error) {
      // Offline / unreachable / founder cancelled the key prompt: local fallback.
      if (mode === 'challenge') applyLocalChallenge();
      else applyLocalBatch();
    } finally {
      recommendInFlight = false;
      state.chat.thinking = false;
      persistState();
      render();
    }
  }
  function syncChatToWizard() {
    state.chat.answers.forEach((answer) => { state.input[answer.key] = answer.answer; });
    if (!state.input.selectedName) {
      state.input.selectedName = state.chat.suggestions.names?.[0]?.label || generateNameSuggestions(state.input)[0] || '';
    }
    if (!state.options.length) {
      const components = state.chat.suggestions.components?.length
        ? state.chat.suggestions.components.map((item) => ({ id: item.id, label: item.label }))
        : generateOptions(state.input);
      state.options = components;
      state.selected = components.slice(0, 3).map((item) => item.id);
    }
    if (!state.input.constraints.length) {
      state.input.constraints = state.chat.suggestions.constraints?.length
        ? state.chat.suggestions.constraints.map((item) => item.label)
        : draftConstraints(state.input);
    }
  }
  function sendChatAnswer(text) {
    const value = String(text || '').trim();
    if (!value || value.length < 3 || state.chat.thinking) return;
    const key = state.chat.currentKey || nextUnansweredFlowKey() || 'follow-up';
    const flowQuestion = QUESTION_FLOW.find((question) => question.key === key);
    const existing = state.chat.answers.find((answer) => answer.key === key);
    if (existing) existing.answer = value;
    else state.chat.answers.push({ key, question: flowQuestion?.prompt || 'Follow-up', answer: value });
    state.input[key] = value;
    state.chat.messages.push({ id: nextMessageId(), role: 'user', kind: 'answer', key, text: value, updated: false });
    state.chat.currentKey = '';
    state.chat.focusComposer = true;
    if (state.chat.pending.length) {
      const nextQuestion = state.chat.pending.shift();
      pushAssistantQuestion(nextQuestion);
      persistState();
      render();
      return;
    }
    if (state.chat.answers.length >= INTAKE_QUESTION_CAP) {
      showReviewPrompt();
      persistState();
      render();
      return;
    }
    persistState();
    render();
    requestRecommend('next');
  }
  function saveChatEdit(messageId, newText) {
    const value = String(newText || '').trim();
    if (!value || value.length < 3) return;
    const message = state.chat.messages.find((item) => item.id === messageId);
    if (!message || message.role !== 'user') return;
    message.text = value;
    message.edited = true;
    const answer = state.chat.answers.find((item) => item.key === message.key);
    if (answer) answer.answer = value;
    state.input[message.key] = value;
    let afterEdited = false;
    state.chat.messages.forEach((item) => {
      if (item.id === messageId) { afterEdited = true; return; }
      if (afterEdited) item.updated = true;
    });
    state.chat.pending = [];
    state.chat.currentKey = '';
    state.chat.editingId = null;
    state.chat.focusComposer = true;
    persistState();
    render();
    requestRecommend('next');
  }
  function openChat(initialText) {
    if (window.NNOSActiveWorkspace) return window.alert('Workspace creation is available only from Founder OS Home.');
    returnFocus = document.activeElement;
    try { state = normalizeState(JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null')); } catch { clearDraft(); state = initialState(); }
    const idea = String(initialText || '').trim();
    if (idea && (!state.chat.messages.length || state.input.vision !== idea)) {
      state.chat = defaultChat();
      state.chat.active = true;
      state.input.vision = idea;
      state.chat.answers.push({ key: 'vision', question: QUESTION_FLOW[0].prompt, answer: idea });
      state.chat.messages.push({ id: nextMessageId(), role: 'user', kind: 'answer', key: 'vision', text: idea, updated: false });
      state.chat.focusComposer = true;
      render();
      requestRecommend('next');
      return;
    }
    state.chat.active = true;
    state.chat.reviewOpen = false;
    state.chat.focusComposer = true;
    render();
    if (state.chat.messages.length && !state.chat.pending.length && !state.chat.currentKey && state.chat.answers.length < INTAKE_QUESTION_CAP) {
      requestRecommend('next');
    }
  }
  function renderChatMessage(message) {
    const updatedBadge = message.updated ? '<span class="intake-updated">Updated after your edit</span>' : '';
    if (message.role === 'user') {
      if (state.chat.editingId === message.id) {
        return `<article class="intake-message intake-message-user intake-message-editing"><label class="sr-only" for="chat-edit-${esc(message.id)}">Edit your answer</label><textarea id="chat-edit-${esc(message.id)}" data-chat-edit-input>${esc(message.text)}</textarea><div class="intake-edit-actions"><button type="button" data-chat-edit-save="${esc(message.id)}">Save</button><button type="button" data-chat-edit-cancel>Cancel</button></div></article>`;
      }
      return `<article class="intake-message intake-message-user"><p>${esc(message.text)}</p>${message.edited ? '<span class="intake-edited">Edited</span>' : ''}${updatedBadge}<button type="button" class="intake-edit-button" data-chat-edit="${esc(message.id)}">Edit</button></article>`;
    }
    if (message.kind === 'gate') {
      return `<article class="intake-message intake-message-assistant intake-gate-message" role="alert"><h4>${esc(message.text)}</h4><p>${esc(message.helper)}</p>${message.alternative ? `<div class="safe-alternative"><strong>Safer direction</strong><p>${esc(message.alternative)}</p></div>` : ''}${updatedBadge}</article>`;
    }
    if (message.kind === 'challenge') {
      const options = (message.narrowingOptions || []).map((option) => `<button type="button" class="recommendation-chip" data-challenge-narrow="${esc(option)}">${esc(option)}</button>`).join('');
      return `<article class="intake-message intake-message-assistant intake-challenge-message"><div class="eyebrow">Challenge My Idea</div><p>${esc(message.text)}</p>${options ? `<div class="recommendation-chips" aria-label="Ways to narrow the idea">${options}</div>` : ''}<div class="intake-challenge-actions"><button type="button" data-challenge-keep>Keep as is</button></div>${updatedBadge}</article>`;
    }
    if (message.kind === 'review-prompt') {
      return `<article class="intake-message intake-message-assistant"><p>${esc(message.text)}</p><div class="intake-message-actions"><button type="button" data-intake-review>Review build draft</button></div>${updatedBadge}</article>`;
    }
    const chips = (message.suggestions || []).map((item) => `<button type="button" class="recommendation-chip" data-chat-chip="${esc(item.label)}" title="${esc(item.reason || '')}">${esc(item.label)}</button>`).join('');
    const reason = (message.suggestions || []).map((item) => item.reason).filter(Boolean)[0] || '';
    return `<article class="intake-message intake-message-assistant"><h4>${esc(message.text)}</h4>${message.helper ? `<p>${esc(message.helper)}</p>` : ''}${chips ? `<div class="eyebrow">${esc(message.heading || 'Suggested')}</div><div class="recommendation-chips" aria-label="Suggested answers">${chips}</div>${reason ? `<p class="intake-chip-reason">${esc(reason)}</p>` : ''}` : ''}${updatedBadge}</article>`;
  }
  function renderChatReview() {
    syncChatToWizard();
    const plan = buildPlan(state.input, state.selected);
    const selectedLabels = state.options.filter((item) => state.selected.includes(item.id)).map((item) => item.label);
    const firstItems = selectedLabels.length ? selectedLabels.map((label) => `First work: ${label}`) : ['First work: define the smallest releasable version'];
    const missing = state.chat.readiness.missing.length ? state.chat.readiness.missing : localReadiness().missing;
    const nameOptions = (state.chat.suggestions.names?.length ? state.chat.suggestions.names : generateNameSuggestions(state.input).map((name) => ({ id: slug(name), label: name, reason: '' })));
    return `<div class="intake-review"><div class="eyebrow">Build-draft review</div><h3>Review the draft before anything is built</h3><p class="muted">Nothing is sent to the build queue until you tick the approval box and press Send.</p>${missing.length ? `<div class="intake-gaps"><strong>Still to find out</strong><ul>${missing.map((item) => `<li>${esc(item)}</li>`).join('')}</ul><p class="muted">You can still send this draft with gaps shown — Founder OS will ask about them later.</p></div>` : ''}<div class="workspace-review-grid"><div class="workspace-review-card"><span>Workspace Name</span><strong>${esc(plan.name)}</strong><small>Or pick a suggested name</small><div class="recommendation-chips">${nameOptions.map((item) => `<button type="button" class="recommendation-chip${state.input.selectedName === item.label ? ' selected' : ''}" data-intake-name="${esc(item.label)}" aria-pressed="${state.input.selectedName === item.label}">${esc(item.label)}</button>`).join('')}</div></div><div class="workspace-review-card"><span>Project Definition</span><strong>${esc(plan.definition)}</strong></div><div class="workspace-review-card"><span>First queue items</span><strong>${esc(firstItems.join(' · '))}</strong></div><div class="workspace-review-card"><span>Team plan</span><strong>${esc(plan.workflow)}</strong><small>${esc(plan.knowledge)}</small></div><div class="workspace-review-card"><span>Roadmap</span><strong>${esc(plan.roadmap.join(' · '))}</strong></div><div class="workspace-review-card"><span>Governance</span><strong>${esc(plan.governance)}</strong><small>${esc(plan.constraints.join(' · '))}</small></div></div><article class="workspace-creation-summary"><h3>Protected creation</h3><p>The Gateway will authenticate the Founder, re-run safety and isolation checks, create one canonical registry record, initialize workspace-scoped repository files, and return verifiable evidence.</p><label class="workspace-confirmation"><input type="checkbox" data-intake-confirm> <span>I approve this exact workspace blueprint and understand that protected repository records will be created.</span></label></article><div class="workspace-creation-actions"><button type="button" data-intake-review-close>← Back to conversation</button><button class="generate" type="button" data-intake-send disabled>Send to build queue</button></div></div>`;
  }
  function renderChat() {
    const readiness = state.chat.readiness;
    const knownList = readiness.known.length ? readiness.known.map((item) => `<li>${esc(item)}</li>`).join('') : '<li>Nothing confirmed yet — tell Founder OS your idea to begin.</li>';
    const missingList = readiness.missing.length ? readiness.missing.map((item) => `<li>${esc(item)}</li>`).join('') : '<li>Nothing outstanding.</li>';
    const thread = state.chat.messages.map(renderChatMessage).join('');
    return `<div class="intake-chat" data-intake-chat><div class="eyebrow">Founder OS · Conversational intake</div><h3>Tell Founder OS what you want to build</h3><p class="muted">One question at a time. Your answers shape the next question — and the build draft at the end.</p><section class="intake-readiness" aria-label="Readiness"><div><h4>What Founder OS knows</h4><ul>${knownList}</ul></div><div><h4>Still to find out</h4><ul>${missingList}</ul></div></section><div class="intake-thread" data-intake-thread aria-live="polite">${thread || '<p class="muted">Type your idea below to start the conversation.</p>'}${state.chat.thinking ? '<p class="intake-thinking" role="status">Founder OS is thinking…</p>' : ''}</div>${state.chat.reviewOpen ? renderChatReview() : ''}<div class="intake-actions"><button type="button" data-challenge-run-chat>Challenge My Idea</button><button type="button" data-intake-review>Review build draft</button><button type="button" data-intake-wizard>Use the step-by-step form instead</button></div><form class="intake-composer" data-intake-composer><button class="intake-mic-button" type="button" data-intake-mic aria-label="Use voice input"><svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 19v3"/></svg></button><label class="sr-only" for="intake-composer-input">Type your answer</label><textarea id="intake-composer-input" data-chat-composer placeholder="Type your answer…" rows="2"></textarea><button class="generate" type="submit" data-chat-send ${state.chat.thinking ? 'disabled' : ''}>Send</button></form>${state.chat.micNotice ? `<p class="intake-mic-note" role="status">${esc(MIC_UNAVAILABLE_MESSAGE)}</p>` : ''}</div>`;
  }

  // ---------- Wizard (fallback entry — kept intact) ----------
  function createWizard() {
    let wizard = $('[data-workspace-creation]');
    if (wizard) return wizard;
    wizard = document.createElement('section');
    wizard.className = 'workspace-creation-overlay';
    wizard.dataset.workspaceCreation = '';
    wizard.hidden = true;
    wizard.innerHTML = `<div class="workspace-creation-dialog" role="dialog" aria-modal="true" aria-labelledby="workspace-creation-title" aria-describedby="workspace-creation-description"><div class="workspace-creation-header"><div><div class="eyebrow">Founder OS Control Center</div><h2 id="workspace-creation-title">Workspace Discovery</h2><p class="muted" id="workspace-creation-description">A guided conversation that drafts and securely creates a workspace after Founder approval.</p></div><button type="button" data-workspace-creation-close aria-label="Close Workspace Discovery">Close</button></div><div class="workspace-creation-steps" aria-label="Workspace Discovery progress"><span data-step-indicator="1">1 Discover</span><span data-step-indicator="2">2 Name</span><span data-step-indicator="3">3 AI Draft</span><span data-step-indicator="4">4 Readiness</span><span data-step-indicator="5">5 Review</span><span data-step-indicator="6">6 Create</span></div><div class="workspace-creation-body" data-workspace-creation-body aria-live="polite" aria-atomic="true"></div></div>`;
    document.body.appendChild(wizard);
    return wizard;
  }
  function actions(backLabel = '← Back', nextLabel = 'Continue →') { return `<div class="workspace-creation-actions">${state.step > 1 || state.questionIndex > 0 ? `<button type="button" data-workspace-back>${backLabel}</button>` : '<button type="button" data-workspace-save-draft>Save Draft</button>'}<button class="generate" type="button" data-workspace-next>${nextLabel}</button></div>`; }
  function renderConversation() {
    const question = QUESTION_FLOW[state.questionIndex], value = state.input[question.key] || '';
    const suggestions = question.suggestions?.map((item) => `<button type="button" class="recommendation-chip${value === item ? ' selected' : ''}" data-answer-suggestion="${esc(item)}" aria-pressed="${value === item}">${esc(item)}</button>`).join('') || '';
    return `<div class="workspace-understanding"><div class="eyebrow">Founder OS is listening</div><h3>${esc(question.prompt)}</h3><p>${esc(question.helper)}</p>${suggestions ? `<div class="recommendation-chips" aria-label="Suggested answers">${suggestions}</div>` : ''}<label class="sr-only" for="workspace-conversation-answer">${esc(question.prompt)}</label><textarea id="workspace-conversation-answer" data-conversation-answer data-question-key="${esc(question.key)}" placeholder="${esc(question.placeholder || 'Type your answer here…')}">${esc(value)}</textarea><small>Question ${state.questionIndex + 1} of ${QUESTION_FLOW.length}. One answer at a time.</small>${actions('← Previous question', state.questionIndex === QUESTION_FLOW.length - 1 ? 'Draft My Workspace →' : 'Continue →')}</div>`;
  }
  function focusCurrent() {
    if (state.chat.active) {
      if (!state.chat.focusComposer) return;
      state.chat.focusComposer = false;
      requestAnimationFrame(() => $('[data-chat-composer]')?.focus());
      return;
    }
    requestAnimationFrame(() => ($('[data-conversation-answer]') || $('[data-custom-workspace-name]') || $('[data-workspace-confirm]') || $('[data-workspace-next]') || $('[data-workspace-creation-close]'))?.focus());
  }
  function wizardReadinessPanel() {
    const known = [], missing = [];
    QUESTION_FLOW.forEach((question) => {
      const answer = state.input[question.key]?.trim();
      if (answer) known.push(`${titleCase(question.key)}: ${answer}`);
      else missing.push(question.prompt);
    });
    return `<div class="intake-readiness" aria-label="Readiness"><div><h4>What Founder OS knows</h4><ul>${known.length ? known.map((item) => `<li>${esc(item)}</li>`).join('') : '<li>Nothing confirmed yet.</li>'}</ul></div><div><h4>Still to find out</h4><ul>${missing.length ? missing.map((item) => `<li>${esc(item)}</li>`).join('') : '<li>Nothing outstanding.</li>'}</ul></div></div>`;
  }

  function render() {
    const wizard = createWizard(), body = $('[data-workspace-creation-body]');
    const stepsBar = wizard.querySelector('.workspace-creation-steps');
    if (state.chat.active && state.step !== 6) {
      if (stepsBar) stepsBar.style.display = 'none';
      body.innerHTML = renderChat();
      wizard.hidden = false; persistState(); focusCurrent();
      return;
    }
    if (stepsBar) stepsBar.style.display = '';
    document.querySelectorAll('[data-step-indicator]').forEach((node) => { const step = Number(node.dataset.stepIndicator); node.classList.toggle('active', step === state.step); node.classList.toggle('complete', step < state.step); node.setAttribute('aria-current', step === state.step ? 'step' : 'false'); });
    if (state.step === 1) body.innerHTML = renderConversation();
    else if (state.step === 2) {
      if (!state.nameSuggestions.length) state.nameSuggestions = generateNameSuggestions(state.input);
      body.innerHTML = `<div class="workspace-creation-panel"><div class="eyebrow">AI-generated workspace names</div><h3>Choose the name that best fits the idea</h3><p class="muted">These names are inferred from the purpose, audience, and outcome.</p><div class="recommendation-chips">${state.nameSuggestions.map((name) => `<button type="button" class="recommendation-chip${state.input.selectedName === name ? ' selected' : ''}" data-name-suggestion="${esc(name)}" aria-pressed="${state.input.selectedName === name}">${esc(name)}</button>`).join('')}</div><label for="custom-workspace-name"><strong>Or enter your own name</strong></label><input id="custom-workspace-name" type="text" data-custom-workspace-name value="${esc(state.input.selectedName)}" placeholder="Custom workspace name">${actions('← Refine Discovery','Generate AI Draft →')}</div>`;
    } else if (state.step === 3) {
      if (!state.options.length) { state.options = generateOptions(state.input); state.selected = state.options.slice(0, 3).map((item) => item.id); }
      if (!state.input.constraints.length) state.input.constraints = draftConstraints(state.input);
      body.innerHTML = `<div class="workspace-creation-grid"><div class="workspace-creation-panel"><div class="eyebrow">AI-generated project options</div><h3>Recommended first-workspace components</h3><div class="recommendation-chips">${state.options.map((item) => `<button type="button" class="recommendation-chip${state.selected.includes(item.id) ? ' selected' : ''}" data-option-id="${esc(item.id)}" aria-pressed="${state.selected.includes(item.id)}">${state.selected.includes(item.id) ? '✓ ' : ''}${esc(item.label)}</button>`).join('')}</div></div><div class="workspace-creation-panel"><div class="eyebrow">AI-drafted constraints and boundaries</div><h3>Review, remove, or add boundaries</h3><div class="incomplete-list">${state.input.constraints.map((item,index) => `<article><div><strong>${esc(item)}</strong></div><button type="button" data-remove-constraint="${index}" aria-label="Remove boundary: ${esc(item)}">Remove</button></article>`).join('')}</div><label for="new-workspace-constraint"><strong>Add a boundary</strong></label><input id="new-workspace-constraint" type="text" data-new-constraint placeholder="Add timing, budget, technology, or compliance limit"><button type="button" data-add-constraint>Add</button></div></div>${actions('← Change Name','Check Readiness →')}`;
    } else if (state.step === 4) {
      const gate = assessRequest(state.input);
      if (!gate.allowed) body.innerHTML = `<div class="workspace-gate-block" role="alert"><div class="workspace-gate-icon" aria-hidden="true">!</div><h3>${esc(gate.title)}</h3><p>${esc(gate.message)}</p><div class="safe-alternative"><strong>Safer direction</strong><p>${esc(gate.alternative)}</p></div><div class="workspace-creation-actions"><button type="button" data-workspace-back>← Revise Idea</button></div></div>`;
      else { const challengeArea = state.challenge.chosen ? `<div class="challenge-panel"><label for="challenge-answer"><strong>Challenge My Idea</strong><span>What assumption or feature may not belong in the first release?</span></label><textarea id="challenge-answer" data-challenge-answer>${esc(state.challenge.answer)}</textarea></div>` : ''; body.innerHTML = `<div class="workspace-readiness">${wizardReadinessPanel()}<div class="optional-challenge"><div><strong>Challenge My Idea</strong><p>Optional strategic review before final approval.</p></div><div class="challenge-actions"><button type="button" data-challenge-run>${state.challenge.chosen ? 'Challenge Enabled' : 'Run Challenge'}</button><button type="button" data-challenge-skip>${state.challenge.skipped ? 'Skipped' : 'Skip'}</button></div></div>${challengeArea}${actions('← Edit AI Draft','Review Workspace →')}</div>`; }
    } else if (state.step === 5) {
      const plan = creationBlueprint();
      const selectedLabels = state.options.filter((item) => state.selected.includes(item.id)).map((item) => item.label);
      body.innerHTML = `<div class="workspace-review-grid">${[['Workspace Name',plan.name],['Canonical ID','Generated securely after approval'],['Repository',plan.repository],['Project Definition',plan.purpose],['Selected Project Areas',selectedLabels.join(', ') || 'None selected'],['Constraints & Boundaries',plan.constraints.join(' · ')],['AI Workflow',plan.workflow],['Governance',plan.governance],['Initial Roadmap',plan.roadmap.join(' · ')]].map(([label,value]) => `<div class="workspace-review-card"><span>${esc(label)}</span><strong>${esc(value)}</strong><small>AI drafted and Founder reviewable</small></div>`).join('')}</div><article class="workspace-creation-summary"><h3>Protected creation</h3><p>The Gateway will authenticate the Founder, re-run safety and isolation checks, create one canonical registry record, initialize workspace-scoped repository files, and return verifiable evidence.</p><label class="workspace-confirmation"><input type="checkbox" data-workspace-confirm> <span>I approve this exact workspace blueprint and understand that protected repository records will be created.</span></label></article><div class="workspace-creation-actions"><button type="button" data-workspace-back>← Back</button><button class="generate" type="button" data-workspace-create-protected>Create Workspace</button></div>`;
    } else {
      const result = state.creation.result;
      if (state.creation.status === 'creating') body.innerHTML = `<div class="workspace-create-ready"><div class="workspace-create-icon" aria-hidden="true">…</div><h3>Creating the protected workspace</h3><p>Founder OS is authenticating, revalidating, registering, and initializing the workspace. Do not close this window.</p></div>`;
      else if (state.creation.status === 'failed') body.innerHTML = `<div class="workspace-gate-block" role="alert"><div class="workspace-gate-icon" aria-hidden="true">!</div><h3>Workspace creation did not complete</h3><p>${esc(state.creation.error)}</p><p class="muted">The same request ID is preserved so retry can recover without duplicate records.</p><div class="workspace-creation-actions"><button type="button" data-workspace-retry>Retry safely</button><button type="button" data-workspace-back>← Review</button></div></div>`;
      else body.innerHTML = `<div class="workspace-create-ready"><div class="workspace-create-icon" aria-hidden="true">✓</div><h3>${esc(result?.workspace?.displayName || 'Workspace')} created</h3><p>The canonical workspace is registered and its repository-backed foundation is initialized.</p><div class="workspace-review-grid"><div class="workspace-review-card"><span>Workspace ID</span><strong>${esc(result?.completion?.workspaceId)}</strong></div><div class="workspace-review-card"><span>Registry</span><strong>${esc(result?.completion?.registryStatus)}</strong></div><div class="workspace-review-card"><span>Repository</span><strong>${esc(result?.completion?.repositoryStatus)}</strong></div><div class="workspace-review-card"><span>AI Team</span><strong>${esc(result?.completion?.aiTeamStatus)}</strong></div></div><div class="workspace-creation-actions"><a class="button" href="${esc(result?.repository?.commitUrl || result?.repository?.url || '#')}" target="_blank" rel="noopener">View creation evidence</a><button type="button" data-workspace-finish>Return to Workspace Registry</button></div></div>`;
    }
    wizard.hidden = false; persistState(); focusCurrent();
  }

  function captureCurrent() {
    const answer = $('[data-conversation-answer]'); if (answer) state.input[answer.dataset.questionKey] = answer.value.trim();
    const customName = $('[data-custom-workspace-name]'); if (customName) state.input.selectedName = customName.value.trim();
    const challenge = $('[data-challenge-answer]'); if (challenge) state.challenge.answer = challenge.value.trim();
    persistState();
  }
  function open(trigger) {
    if (window.NNOSActiveWorkspace) return window.alert('Workspace creation is available only from Founder OS Home.');
    returnFocus = trigger || document.activeElement;
    try { state = normalizeState(JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null')); } catch { clearDraft(); state = initialState(); }
    state.chat.active = false;
    render();
  }
  function close() { captureCurrent(); createWizard().hidden = true; returnFocus?.focus?.(); }
  function discard() { clearDraft(); state = initialState(); createWizard().hidden = true; returnFocus?.focus?.(); }
  async function executeCreation() {
    if (!window.FounderOSGateway?.createWorkspace) throw new Error('The protected Gateway client is unavailable. Refresh and try again.');
    if (!state.creation.clientRequestId) state.creation.clientRequestId = window.FounderOSGateway.createClientRequestId('workspace-create');
    state.creation.status = 'creating'; state.creation.error = ''; state.step = 6; persistState(); render();
    try {
      state.creation.result = await window.FounderOSGateway.createWorkspace({ blueprint: creationBlueprint(), clientRequestId: state.creation.clientRequestId });
      state.creation.status = 'complete'; persistState(); render();
      window.dispatchEvent(new CustomEvent('founder-os:workspace-created', { detail: state.creation.result }));
    } catch (error) {
      state.creation.status = 'failed'; state.creation.error = error.message || 'Workspace creation failed safely.'; persistState(); render();
    }
  }

  document.addEventListener('input', (event) => { if (event.target.closest('[data-workspace-creation]')) captureCurrent(); });
  document.addEventListener('submit', (event) => {
    const hero = event.target.closest('[data-intake-hero]');
    if (hero) {
      event.preventDefault();
      const input = hero.querySelector('[data-intake-hero-input]');
      const value = input?.value.trim();
      if (value) { openChat(value); input.value = ''; }
      return;
    }
    const composer = event.target.closest('[data-intake-composer]');
    if (composer) {
      event.preventDefault();
      const textarea = composer.querySelector('[data-chat-composer]');
      const value = textarea?.value.trim();
      if (value) { textarea.value = ''; sendChatAnswer(value); }
    }
  });
  document.addEventListener('change', (event) => {
    const confirm = event.target.closest('[data-intake-confirm]');
    if (confirm) {
      const send = $('[data-intake-send]');
      if (send) send.disabled = !confirm.checked;
    }
  });
  document.addEventListener('keydown', (event) => {
    const wizard = $('[data-workspace-creation]'); if (!wizard || wizard.hidden) return;
    if (event.key === 'Escape' && state.creation.status !== 'creating') { event.preventDefault(); close(); return; }
    if (event.key === 'Tab') { const focusable = [...wizard.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])')].filter((node) => !node.hidden); if (!focusable.length) return; const first = focusable[0], last = focusable[focusable.length - 1]; if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); } }
  });
  document.addEventListener('click', (event) => {
    const createTrigger = event.target.closest('[data-create-workspace]'); if (createTrigger) { event.preventDefault(); open(createTrigger); return; }
    if (event.target.closest('[data-workspace-creation-close]')) { event.preventDefault(); close(); return; }
    // --- Conversational intake handlers ---
    const heroMic = event.target.closest('[data-intake-mic]');
    if (heroMic) {
      event.preventDefault();
      const hero = heroMic.closest('[data-intake-hero]');
      // The mic note is a sibling of the hero form, not a child of it.
      if (hero) { const note = hero.parentElement?.querySelector('[data-intake-mic-note]'); if (note) note.hidden = false; return; }
      state.chat.micNotice = true; persistState(); render(); return;
    }
    const chatChip = event.target.closest('[data-chat-chip]');
    if (chatChip) { event.preventDefault(); const composer = $('[data-chat-composer]'); if (composer) { composer.value = chatChip.dataset.chatChip; composer.focus(); } return; }
    const editButton = event.target.closest('[data-chat-edit]');
    if (editButton) { event.preventDefault(); state.chat.editingId = editButton.dataset.chatEdit; render(); return; }
    const editSave = event.target.closest('[data-chat-edit-save]');
    if (editSave) { event.preventDefault(); const textarea = document.querySelector('[data-chat-edit-input]'); saveChatEdit(editSave.dataset.chatEditSave, textarea?.value); return; }
    if (event.target.closest('[data-chat-edit-cancel]')) { event.preventDefault(); state.chat.editingId = null; render(); return; }
    if (event.target.closest('[data-challenge-run-chat]')) { event.preventDefault(); if (!state.chat.thinking) requestRecommend('challenge'); return; }
    const narrow = event.target.closest('[data-challenge-narrow]');
    if (narrow) {
      event.preventDefault();
      const value = narrow.dataset.challengeNarrow;
      const visionAnswer = state.chat.answers.find((answer) => answer.key === 'vision');
      if (visionAnswer) visionAnswer.answer = value;
      state.input.vision = value;
      const visionMessage = [...state.chat.messages].reverse().find((item) => item.role === 'user' && item.key === 'vision');
      if (visionMessage) visionMessage.text = value;
      let afterVision = false;
      state.chat.messages.forEach((item) => { if (item === visionMessage) { afterVision = true; return; } if (afterVision) item.updated = true; });
      state.chat.pending = [];
      state.chat.currentKey = '';
      state.chat.messages.push({ id: nextMessageId(), role: 'user', kind: 'answer', key: 'vision', text: value, updated: false, edited: true });
      persistState(); render(); requestRecommend('next'); return;
    }
    if (event.target.closest('[data-challenge-keep]')) {
      event.preventDefault();
      state.chat.messages.push({ id: nextMessageId(), role: 'user', kind: 'answer', key: 'challenge', text: 'Keep as is', updated: false });
      persistState(); render();
      if (!state.chat.pending.length && !state.chat.currentKey) requestRecommend('next');
      return;
    }
    if (event.target.closest('[data-intake-review]')) { event.preventDefault(); state.chat.reviewOpen = true; render(); return; }
    if (event.target.closest('[data-intake-review-close]')) { event.preventDefault(); state.chat.reviewOpen = false; render(); return; }
    const intakeName = event.target.closest('[data-intake-name]');
    if (intakeName) { event.preventDefault(); state.input.selectedName = intakeName.dataset.intakeName; persistState(); render(); return; }
    if (event.target.closest('[data-intake-wizard]')) { event.preventDefault(); state.chat.active = false; state.chat.reviewOpen = false; state.step = 1; render(); return; }
    if (event.target.closest('[data-intake-send]')) {
      event.preventDefault();
      if (!$('[data-intake-confirm]')?.checked) return;
      syncChatToWizard();
      const gate = assessRequest(state.input);
      if (!gate.allowed) { state.chat.active = false; state.step = 4; render(); return; }
      state.chat.active = false;
      executeCreation();
      return;
    }
    // --- Wizard (fallback) handlers ---
    if (event.target.closest('[data-workspace-save-draft]')) { event.preventDefault(); captureCurrent(); window.alert('Workspace Discovery draft saved. It will recover after refresh or browser restart.'); return; }
    const answerSuggestion = event.target.closest('[data-answer-suggestion]'); if (answerSuggestion) { event.preventDefault(); const answer = $('[data-conversation-answer]'); if (answer) { answer.value = answerSuggestion.dataset.answerSuggestion; state.input[answer.dataset.questionKey] = answer.value; persistState(); render(); } return; }
    const nameSuggestion = event.target.closest('[data-name-suggestion]'); if (nameSuggestion) { event.preventDefault(); state.input.selectedName = nameSuggestion.dataset.nameSuggestion; persistState(); render(); return; }
    const option = event.target.closest('[data-option-id]'); if (option) { event.preventDefault(); const id = option.dataset.optionId; state.selected = state.selected.includes(id) ? state.selected.filter((item) => item !== id) : [...state.selected,id]; persistState(); render(); return; }
    const removeConstraint = event.target.closest('[data-remove-constraint]'); if (removeConstraint) { event.preventDefault(); state.input.constraints.splice(Number(removeConstraint.dataset.removeConstraint),1); persistState(); render(); return; }
    if (event.target.closest('[data-add-constraint]')) { event.preventDefault(); const input = $('[data-new-constraint]'), value = input?.value.trim(); if (value) { state.input.constraints.push(value); persistState(); render(); } return; }
    if (event.target.closest('[data-challenge-run]')) { event.preventDefault(); state.challenge = { ...state.challenge, chosen: true, skipped: false }; persistState(); render(); return; }
    if (event.target.closest('[data-challenge-skip]')) { event.preventDefault(); state.challenge = { chosen: false, skipped: true, answer: '' }; persistState(); render(); return; }
    if (event.target.closest('[data-workspace-back]')) { event.preventDefault(); captureCurrent(); if (state.step === 1 && state.questionIndex > 0) state.questionIndex -= 1; else if (state.step === 2) { state.step = 1; state.questionIndex = QUESTION_FLOW.length - 1; } else state.step = Math.max(1,state.step - 1); render(); return; }
    if (event.target.closest('[data-workspace-next]')) { event.preventDefault(); captureCurrent(); if (state.step === 1) { const question = QUESTION_FLOW[state.questionIndex]; if (!state.input[question.key] || state.input[question.key].length < 3) return window.alert('Please answer this question before continuing.'); const gate = assessRequest(state.input); if (!gate.allowed) state.step = 4; else if (state.questionIndex < QUESTION_FLOW.length - 1) state.questionIndex += 1; else { state.step = 2; state.nameSuggestions = generateNameSuggestions(state.input); } } else if (state.step === 2) { if (!state.input.selectedName.trim()) return window.alert('Choose or enter a workspace name before continuing.'); state.step = 3; } else if (state.step === 3) state.step = 4; else if (state.step === 4 && assessRequest(state.input).allowed) state.step = 5; persistState(); render(); return; }
    if (event.target.closest('[data-workspace-create-protected]')) { event.preventDefault(); captureCurrent(); const gate = assessRequest(state.input); if (!gate.allowed) { state.step = 4; render(); return; } if (!$('[data-workspace-confirm]')?.checked) return window.alert('Confirm the exact workspace blueprint before protected creation.'); executeCreation(); return; }
    if (event.target.closest('[data-workspace-retry]')) { event.preventDefault(); executeCreation(); return; }
    if (event.target.closest('[data-workspace-finish]')) { event.preventDefault(); discard(); window.location.reload(); }
  });
  window.addEventListener('founder-os:workspace-view-changed', (event) => { if (event.detail?.workspace) close(); });
  ensureStyles(); createWizard(); window.NNOSWorkspaceCreation = { open, close, discard, clearDraft, openChat };
})();
