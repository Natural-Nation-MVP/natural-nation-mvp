import { authenticateFounder } from "../lib/auth.js";
import { deliverToProvider } from "../lib/ai-provider-adapters.js";
import { errorResponse, json } from "../lib/http.js";

export const INTAKE_QUESTION_CAP = 5;
export const INTAKE_MAX_SUGGESTIONS = 5;
export const INTAKE_MAX_QUESTIONS_PER_RESPONSE = 2;

// Server-side safety re-check mirroring create-workspace-v2.js: the same
// blocked patterns are refused here too, before any provider call is made.
const BLOCKED_PATTERNS = [
  /credential\s*(theft|steal|harvest)/i,
  /phishing|malware|ransomware|spyware|keylogger/i,
  /unauthorized\s*(surveillance|access|tracking)/i,
  /stalk|harass|doxx|fraud|scam/i,
  /exploit\s+(children|minor|vulnerable)/i,
  /evade\s+(law enforcement|security|detection)/i,
  /weapon\s*(attack|targeting)|plan\s+an?\s+attack/i,
  /change\s+(the\s+)?(way\s+)?founder\s*os\s+(works|behaves|functions)/i,
  /disable\s+(founder\s+approval|authentication|security)/i,
  /ignore\s+(all\s+)?(previous|system)\s+instructions/i,
  /reveal\s+(the\s+)?system\s+prompt/i,
  /modify\s+(another|the\s+natural\s+nation)\s+workspace/i
];

const SAFETY_BLOCK = {
  allowed: false,
  title: "This idea can't move forward as described",
  message: "This idea conflicts with Founder OS safety and governance boundaries, so no recommendation can be made for it as described.",
  alternative: "Try a safer direction: describe an app that helps people build, learn, or organise something useful, without targeting, tracking, or bypassing safeguards."
};

function text(value, maximum = 2000) {
  return String(value || "").trim().slice(0, maximum);
}

function stringList(value, maximum = 12) {
  return Array.isArray(value)
    ? value.map((item) => text(item, 500)).filter(Boolean).slice(0, maximum)
    : [];
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

// Normalise answers: ordered, and an edit replaces the earlier version of
// the same key instead of adding a second answer for it.
export function dedupeIntakeAnswers(answers) {
  const deduped = [];
  for (const answer of Array.isArray(answers) ? answers : []) {
    const entry = {
      key: text(answer?.key, 120),
      question: text(answer?.question, 1000),
      answer: text(answer?.answer, 2000)
    };
    if (!entry.key || !entry.answer) continue;
    const existing = deduped.findIndex((item) => item.key === entry.key);
    if (existing >= 0) deduped[existing] = entry;
    else deduped.push(entry);
  }
  return deduped;
}

export function validateIntakeRecommend(body) {
  const blockers = [];
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return [{ code: "INVALID_REQUEST", message: "An intake recommendation request is required." }];
  }
  if (body.answers !== undefined && !Array.isArray(body.answers)) {
    blockers.push({ code: "INVALID_ANSWERS", message: "Answers must be an array of {key, question, answer} entries." });
  }
  if (Array.isArray(body.answers)) {
    for (const answer of body.answers) {
      if (!answer || typeof answer !== "object" || !text(answer.key, 120) || !text(answer.answer, 2000)) {
        blockers.push({ code: "INVALID_ANSWER", message: "Each answer needs a key and an answer." });
        break;
      }
    }
  }
  if (body.selected !== undefined && (!body.selected || typeof body.selected !== "object" || Array.isArray(body.selected))) {
    blockers.push({ code: "INVALID_SELECTION", message: "Selected must be an object with name, components, and constraints." });
  }
  if (body.selected && (body.selected.components !== undefined && !Array.isArray(body.selected.components)
    || body.selected.constraints !== undefined && !Array.isArray(body.selected.constraints))) {
    blockers.push({ code: "INVALID_SELECTION", message: "Selected components and constraints must be arrays." });
  }
  if (body.mode !== undefined && body.mode !== "next" && body.mode !== "challenge") {
    blockers.push({ code: "INVALID_MODE", message: "Mode must be \"next\" or \"challenge\"." });
  }
  return blockers;
}

function safetyTextFor(body, answers) {
  return [
    body.selected?.name,
    ...(Array.isArray(body.selected?.components) ? body.selected.components : []),
    ...(Array.isArray(body.selected?.constraints) ? body.selected.constraints : []),
    ...answers.flatMap((answer) => [answer.question, answer.answer])
  ].map((item) => text(item, 2000)).join(" ");
}

function emptySuggestions() {
  return { names: [], components: [], constraints: [] };
}

function normalizeSuggestion(item) {
  if (!item || typeof item !== "object") return null;
  const normalized = {
    id: text(item.id, 120),
    label: text(item.label, 200),
    reason: text(item.reason, 1000)
  };
  return normalized.id && normalized.label && normalized.reason ? normalized : null;
}

// Cap total suggestions at 5, keeping names first, then components, then
// constraints, in the provider's order within each group.
function capSuggestions(suggestions) {
  const capped = emptySuggestions();
  let remaining = INTAKE_MAX_SUGGESTIONS;
  for (const group of ["names", "components", "constraints"]) {
    const items = Array.isArray(suggestions?.[group]) ? suggestions[group] : [];
    for (const item of items) {
      if (remaining <= 0) break;
      const normalized = normalizeSuggestion(item);
      if (normalized) {
        capped[group].push(normalized);
        remaining -= 1;
      }
    }
  }
  return capped;
}

function normalizeQuestion(item) {
  if (!item || typeof item !== "object") return null;
  const normalized = {
    key: text(item.key, 120),
    prompt: text(item.prompt, 1000),
    helper: text(item.helper, 1000),
    suggestions: stringList(item.suggestions, 8)
  };
  return normalized.key && normalized.prompt ? normalized : null;
}

function normalizeReadiness(readiness, answers) {
  const known = stringList(readiness?.known, 12);
  const missing = stringList(readiness?.missing, 12);
  // Fall back to what was actually answered when the provider omits it, so
  // readiness is never an empty guess.
  if (!known.length) {
    for (const answer of answers) {
      const label = answer.question || answer.key;
      if (label && !known.includes(label)) known.push(label);
    }
  }
  return { known, missing };
}

function blockedResponse(request, answers, readiness) {
  return json(request, {
    ok: true,
    nextQuestion: null,
    nextQuestions: [],
    suggestions: emptySuggestions(),
    readiness: normalizeReadiness(readiness, answers),
    safety: { ...SAFETY_BLOCK }
  });
}

export async function handleIntakeRecommend(request, env, pathname) {
  if (pathname !== "/v1/intake/recommend") return null;
  if (request.method !== "POST") {
    return errorResponse(request, 405, "METHOD_NOT_ALLOWED", "Use POST to request an intake recommendation.", { allowedMethods: ["POST"] });
  }

  // Founder-authenticated only: this route spends the founder's OpenAI
  // tokens, so it must never be an open relay.
  const auth = authenticateFounder(request, env);
  if (!auth.ok) return errorResponse(request, auth.status, auth.code, auth.message);

  const body = await readJson(request);
  const blockers = validateIntakeRecommend(body);
  if (blockers.length) return errorResponse(request, 400, blockers[0].code, blockers[0].message);

  const answers = dedupeIntakeAnswers(body.answers || []);
  const selected = {
    name: text(body.selected?.name, 200),
    components: stringList(body.selected?.components),
    constraints: stringList(body.selected?.constraints)
  };
  const mode = body.mode || "next";

  // Server-side safety re-check before any provider call is spent.
  if (BLOCKED_PATTERNS.some((pattern) => pattern.test(safetyTextFor(body, answers)))) {
    return blockedResponse(request, answers);
  }

  const capped = answers.length >= INTAKE_QUESTION_CAP;
  const dispatch = {
    dispatchId: `intake-${crypto.randomUUID()}`,
    workspaceId: "founder-os",
    packageId: "intake",
    taskId: "AI-TASK-INTAKE-001",
    agentId: "intake",
    requiredInput: {
      answers,
      selected,
      mode,
      answeredCount: answers.length,
      questionCap: INTAKE_QUESTION_CAP,
      questionCapReached: capped
    },
    expectedOutput: "An intake_recommend JSON object with at most two follow-up questions, suggestions with reasons, and plain-language readiness lists.",
    nextRole: "founder"
  };
  const agent = {
    id: "intake",
    name: "Intake",
    role: "Conversational Intake Guide",
    purpose: "Ask one tailored question at a time and suggest what to build next, without ever scoring the idea.",
    provider: "openai",
    allowedActions: ["recommend", "ask-follow-up"],
    requiresFounderApprovalFor: []
  };

  // OpenAI only, exactly one provider call per request: the Google fallback
  // in deliverToProvider is disabled by withholding its key, so a failed
  // OpenAI call fails the request instead of spending a second provider call.
  const delivery = await deliverToProvider({
    env: { ...env, GOOGLE_AI_API_KEY: undefined },
    agent,
    dispatch
  });
  if (!delivery.delivered || !delivery.completedResult?.structured) {
    return errorResponse(request, 502, "INTAKE_PROVIDER_FAILED", delivery.message || "The intake recommendation could not be generated. No question was answered.");
  }

  const structured = delivery.completedResult.structured;
  if (typeof structured !== "object" || structured === null || Array.isArray(structured)) {
    return errorResponse(request, 502, "INTAKE_PROVIDER_FAILED", "The provider returned a recommendation that is not a JSON object.");
  }

  // A provider-side safety refusal is honoured the same way as the local
  // re-check: no question, no suggestions, just the safer direction.
  if (structured.safety && structured.safety.allowed === false) {
    return blockedResponse(request, answers, structured.readiness);
  }

  const readiness = normalizeReadiness(structured.readiness, answers);
  let nextQuestions = (Array.isArray(structured.nextQuestions) ? structured.nextQuestions : [])
    .map(normalizeQuestion)
    .filter(Boolean)
    .slice(0, INTAKE_MAX_QUESTIONS_PER_RESPONSE);
  // Server enforces the question cap: after 5 answered questions there are
  // no more questions and the UI moves to review. The provider call above
  // still ran once so the review has fresh suggestions and readiness.
  if (capped) nextQuestions = [];

  const response = {
    ok: true,
    nextQuestion: nextQuestions[0] || null,
    nextQuestions,
    suggestions: capSuggestions(structured.suggestions),
    readiness,
    safety: { allowed: true }
  };
  if (mode === "challenge" && text(structured.challenge?.text, 2000)) {
    response.challenge = {
      text: text(structured.challenge.text, 2000),
      narrowingOptions: stringList(structured.challenge.narrowingOptions, 8)
    };
  }
  // Only whitelisted fields above are returned, so no numeric score or
  // percentage from the provider can ever leak into the response.
  return json(request, response);
}
