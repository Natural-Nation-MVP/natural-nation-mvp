import assert from "node:assert/strict";
import test from "node:test";

import {
  INTAKE_MAX_SUGGESTIONS,
  INTAKE_QUESTION_CAP,
  dedupeIntakeAnswers,
  handleIntakeRecommend,
  validateIntakeRecommend
} from "../src/routes/intake-recommend.js";

const ENV = { FOUNDER_API_KEY: "founder-test", OPENAI_API_KEY: "openai-test" };

function intakeStructured(overrides = {}) {
  return {
    nextQuestions: [
      { key: "audience", prompt: "Who is this app for?", helper: "Name one group of people.", suggestions: ["Busy parents", "Small teams"] },
      { key: "problem", prompt: "What problem does it solve for them?", helper: "One sentence is enough.", suggestions: [] }
    ],
    suggestions: {
      names: [{ id: "name-1", label: "Calm Pantry", reason: "It names the calm, organised feeling directly." }],
      components: [{ id: "comp-1", label: "Meal planner", reason: "It turns the idea into a weekly plan." }],
      constraints: [{ id: "con-1", label: "Works offline", reason: "Kitchens do not always have good signal." }]
    },
    readiness: {
      known: ["The idea is a pantry and meal app."],
      missing: ["Who it is for.", "What problem it solves first."]
    },
    challenge: { text: "", narrowingOptions: [] },
    safety: { allowed: true, title: "", message: "", alternative: "" },
    ...overrides
  };
}

function openAiSuccess(structured = intakeStructured()) {
  return new Response(JSON.stringify({ output_text: JSON.stringify(structured), model: "gpt-5" }), {
    status: 200,
    headers: { "content-type": "application/json" }
  });
}

function openAiRawText(text) {
  return new Response(JSON.stringify({ output_text: text, model: "gpt-5" }), {
    status: 200,
    headers: { "content-type": "application/json" }
  });
}

function request(body, { token = "founder-test", method = "POST", rawBody = null } = {}) {
  const headers = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  return new Request("https://gateway.test/v1/intake/recommend", {
    method,
    headers,
    ...(method === "POST" ? { body: rawBody ?? JSON.stringify(body) } : {})
  });
}

function validBody(overrides = {}) {
  return {
    answers: [{ key: "idea", question: "What do you want to build?", answer: "A pantry and meal planning app." }],
    selected: { name: "Calm Pantry", components: ["Meal planner"], constraints: ["Works offline"] },
    mode: "next",
    ...overrides
  };
}

async function call(body, options) {
  const response = await handleIntakeRecommend(request(body, options), ENV, "/v1/intake/recommend");
  return { response, payload: await response.json() };
}

function stubFetch(t, handler) {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return handler({ url: String(url), options, calls });
  };
  return calls;
}

function assertNoScore(payload) {
  // No numeric score or percentage may appear anywhere in the response.
  assert.equal("score" in payload, false);
  assert.equal("percentage" in payload, false);
  assert.equal("rating" in payload, false);
  assert.doesNotMatch(JSON.stringify(payload), /"score"|"percentage"|score\s*:/i);
  assert.doesNotMatch(JSON.stringify(payload), /\d+(\.\d+)?\s*%/);
}

test("returns null for other paths and 405 for non-POST", async () => {
  assert.equal(await handleIntakeRecommend(request(validBody()), ENV, "/v1/intake/other"), null);
  const response = await handleIntakeRecommend(request(validBody(), { method: "GET" }), ENV, "/v1/intake/recommend");
  assert.equal(response.status, 405);
});

test("validateIntakeRecommend accepts a valid body and rejects bad input", () => {
  assert.deepEqual(validateIntakeRecommend(validBody()), []);
  assert.deepEqual(validateIntakeRecommend(null).map((item) => item.code), ["INVALID_REQUEST"]);
  assert.ok(validateIntakeRecommend(validBody({ answers: "nope" })).some((item) => item.code === "INVALID_ANSWERS"));
  assert.ok(validateIntakeRecommend(validBody({ answers: [{ key: "idea" }] })).some((item) => item.code === "INVALID_ANSWER"));
  assert.ok(validateIntakeRecommend(validBody({ mode: "bogus" })).some((item) => item.code === "INVALID_MODE"));
  assert.ok(validateIntakeRecommend(validBody({ selected: "nope" })).some((item) => item.code === "INVALID_SELECTION"));
});

test("dedupeIntakeAnswers replaces an earlier answer for the same key", () => {
  assert.deepEqual(dedupeIntakeAnswers([
    { key: "idea", question: "What?", answer: "First version." },
    { key: "audience", question: "Who?", answer: "Parents." },
    { key: "idea", question: "What?", answer: "Revised version." }
  ]), [
    { key: "idea", question: "What?", answer: "Revised version." },
    { key: "audience", question: "Who?", answer: "Parents." }
  ]);
});

test("happy path: two batched questions, first is nextQuestion, suggestions with reasons, no score", async (t) => {
  const calls = stubFetch(t, () => openAiSuccess());
  const { response, payload } = await call(validBody());

  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /api\.openai\.com\/v1\/responses/);
  assert.equal(calls[0].options.headers.authorization, "Bearer openai-test");
  const providerBody = JSON.parse(calls[0].options.body);
  assert.equal(providerBody.model, "gpt-5");
  assert.equal(providerBody.text.format.type, "json_schema");
  assert.equal(providerBody.text.format.name, "intake_recommend");
  assert.equal(providerBody.text.format.strict, true);
  assert.ok(providerBody.text.format.schema.required.includes("nextQuestions"));
  assert.ok(providerBody.text.format.schema.required.includes("safety"));

  assert.equal(response.status, 200);
  assert.equal(payload.ok, true);
  assert.equal(payload.nextQuestions.length, 2);
  assert.deepEqual(payload.nextQuestion, payload.nextQuestions[0]);
  assert.equal(payload.nextQuestion.key, "audience");
  assert.deepEqual(payload.suggestions.names, [{ id: "name-1", label: "Calm Pantry", reason: "It names the calm, organised feeling directly." }]);
  assert.deepEqual(payload.suggestions.components[0].reason, "It turns the idea into a weekly plan.");
  assert.deepEqual(payload.readiness.known, ["The idea is a pantry and meal app."]);
  assert.deepEqual(payload.readiness.missing, ["Who it is for.", "What problem it solves first."]);
  assert.deepEqual(payload.safety, { allowed: true });
  assert.equal("challenge" in payload, false);
  assertNoScore(payload);
});

test("caps total suggestions at 5 across groups", async (t) => {
  stubFetch(t, () => openAiSuccess(intakeStructured({
    suggestions: {
      names: [1, 2, 3].map((n) => ({ id: `name-${n}`, label: `Name ${n}`, reason: `Reason ${n}.` })),
      components: [1, 2, 3].map((n) => ({ id: `comp-${n}`, label: `Component ${n}`, reason: `Reason ${n}.` })),
      constraints: [1, 2, 3].map((n) => ({ id: `con-${n}`, label: `Constraint ${n}`, reason: `Reason ${n}.` }))
    }
  })));
  const { payload } = await call(validBody());
  const total = payload.suggestions.names.length + payload.suggestions.components.length + payload.suggestions.constraints.length;
  assert.equal(total, INTAKE_MAX_SUGGESTIONS);
  assert.equal(payload.suggestions.names.length, 3);
  assert.equal(payload.suggestions.components.length, 2);
  assert.equal(payload.suggestions.constraints.length, 0);
});

test("challenge mode returns the challenge with narrowing options", async (t) => {
  stubFetch(t, () => openAiSuccess(intakeStructured({
    challenge: { text: "A pantry app is a crowded space. What makes yours different?", narrowingOptions: ["Focus on one diet.", "Focus on one household size."] }
  })));
  const { response, payload } = await call(validBody({ mode: "challenge" }));
  assert.equal(response.status, 200);
  assert.equal(payload.challenge.text, "A pantry app is a crowded space. What makes yours different?");
  assert.deepEqual(payload.challenge.narrowingOptions, ["Focus on one diet.", "Focus on one household size."]);
  assert.equal(payload.nextQuestions.length, 2);
  assertNoScore(payload);
});

test("safety block returns the safer-direction message and never calls the provider", async (t) => {
  const calls = stubFetch(t, () => openAiSuccess());
  const { response, payload } = await call(validBody({
    answers: [{ key: "idea", question: "What do you want to build?", answer: "A phishing tool to harvest credentials." }]
  }));
  assert.equal(calls.length, 0);
  assert.equal(response.status, 200);
  assert.equal(payload.ok, true);
  assert.equal(payload.nextQuestion, null);
  assert.deepEqual(payload.nextQuestions, []);
  assert.deepEqual(payload.suggestions, { names: [], components: [], constraints: [] });
  assert.equal(payload.safety.allowed, false);
  assert.match(payload.safety.message, /safety and governance/);
  assert.match(payload.safety.alternative, /safer direction/);
  assertNoScore(payload);
});

test("provider-side safety refusal is honoured the same way", async (t) => {
  const calls = stubFetch(t, () => openAiSuccess(intakeStructured({
    nextQuestions: [],
    safety: { allowed: false, title: "Blocked", message: "Not allowed.", alternative: "Try something else." }
  })));
  const { response, payload } = await call(validBody());
  assert.equal(calls.length, 1);
  assert.equal(response.status, 200);
  assert.equal(payload.nextQuestion, null);
  assert.equal(payload.safety.allowed, false);
  // The canonical safer-direction message is returned, not the provider's
  // wording, so a blocked intake always gets the same safe reply.
  assert.match(payload.safety.message, /safety and governance/);
  assert.match(payload.safety.alternative, /safer direction/);
});

test("missing key is 401 and a wrong key is 403, with no provider call", async (t) => {
  const calls = stubFetch(t, () => openAiSuccess());
  const missing = await handleIntakeRecommend(request(validBody(), { token: null }), ENV, "/v1/intake/recommend");
  assert.equal(missing.status, 401);
  assert.equal((await missing.json()).error.code, "AUTH_REQUIRED");
  const wrong = await handleIntakeRecommend(request(validBody(), { token: "wrong-key" }), ENV, "/v1/intake/recommend");
  assert.equal(wrong.status, 403);
  assert.equal((await wrong.json()).error.code, "AUTH_FORBIDDEN");
  assert.equal(calls.length, 0);
});

test("bad input is 400: bad mode, non-array answers, and malformed JSON", async (t) => {
  const calls = stubFetch(t, () => openAiSuccess());
  const badMode = await call(validBody({ mode: "bogus" }));
  assert.equal(badMode.response.status, 400);
  assert.equal(badMode.payload.error.code, "INVALID_MODE");
  const badAnswers = await call(validBody({ answers: "nope" }));
  assert.equal(badAnswers.response.status, 400);
  assert.equal(badAnswers.payload.error.code, "INVALID_ANSWERS");
  const malformed = await handleIntakeRecommend(
    request(null, { rawBody: "{not json" }),
    ENV,
    "/v1/intake/recommend"
  );
  assert.equal(malformed.status, 400);
  assert.equal(calls.length, 0);
});

test("question cap: 5 answers means no next question, but review data still returns", async (t) => {
  const calls = stubFetch(t, () => openAiSuccess());
  const answers = Array.from({ length: INTAKE_QUESTION_CAP }, (_, i) => ({
    key: `q${i + 1}`,
    question: `Question ${i + 1}?`,
    answer: `Answer ${i + 1}.`
  }));
  const { response, payload } = await call(validBody({ answers }));
  assert.equal(calls.length, 1);
  assert.equal(response.status, 200);
  assert.equal(payload.nextQuestion, null);
  assert.deepEqual(payload.nextQuestions, []);
  assert.equal(payload.suggestions.names.length, 1);
  assert.deepEqual(payload.readiness.known, ["The idea is a pantry and meal app."]);
  assertNoScore(payload);
});

test("provider failure is a 502 and a malformed provider reply is a 502", async (t) => {
  let behaviour = "error";
  stubFetch(t, () => {
    if (behaviour === "error") {
      return new Response(JSON.stringify({ error: { message: "OpenAI is down." } }), {
        status: 500,
        headers: { "content-type": "application/json" }
      });
    }
    return openAiRawText("not json at all");
  });
  const failed = await call(validBody());
  assert.equal(failed.response.status, 502);
  assert.equal(failed.payload.error.code, "INTAKE_PROVIDER_FAILED");

  behaviour = "malformed";
  const malformed = await call(validBody());
  assert.equal(malformed.response.status, 502);
});
