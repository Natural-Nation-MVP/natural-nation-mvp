import fs from 'node:fs';

const files = {
  route: 'services/founder-os-gateway/src/routes/intake-recommend.js',
  index: 'services/founder-os-gateway/src/index.js',
  contracts: 'services/founder-os-gateway/src/lib/provider-contracts.js',
  routeTests: 'services/founder-os-gateway/test/intake-recommend.test.mjs',
  creation: 'docs/founder-os/js/workspace-creation.js',
  canonicalIndex: 'docs/founder-os/index.html',
  styles: 'docs/founder-os/css/workspace-creation.css'
};

for (const path of Object.values(files)) {
  if (!fs.existsSync(path)) throw new Error(`INTAKE-RECOMMEND missing required file: ${path}`);
}

const route = fs.readFileSync(files.route, 'utf8');
const index = fs.readFileSync(files.index, 'utf8');
const contracts = fs.readFileSync(files.contracts, 'utf8');
const routeTests = fs.readFileSync(files.routeTests, 'utf8');
const creation = fs.readFileSync(files.creation, 'utf8');
const canonicalIndex = fs.readFileSync(files.canonicalIndex, 'utf8');
const styles = fs.readFileSync(files.styles, 'utf8');

// Route is registered in the gateway.
for (const contract of [
  "import { handleIntakeRecommend } from \"./routes/intake-recommend.js\";",
  'handleIntakeRecommend(request, env, pathname)'
]) {
  if (!index.includes(contract)) throw new Error(`Intake recommend route is not registered: ${contract}`);
}

// Route is founder-authenticated and token-batched.
for (const contract of [
  'authenticateFounder(request, env)',
  'INTAKE_QUESTION_CAP = 5',
  'INTAKE_MAX_QUESTIONS_PER_RESPONSE = 2',
  'INTAKE_MAX_SUGGESTIONS = 5',
  '"/v1/intake/recommend"',
  'AI-TASK-INTAKE-001',
  'nextQuestions',
  'readiness'
]) {
  if (!route.includes(contract)) throw new Error(`Intake recommend route contract missing: ${contract}`);
}

// The route never returns a score: no score/percentage key may exist in the
// response shape (mentions inside comments do not count as keys).
for (const forbidden of [/score\s*:/, /percentage\s*:/]) {
  if (forbidden.test(route)) throw new Error(`Intake recommend route exposes a score field: ${forbidden}`);
}
if (!route.includes('safety')) throw new Error('Intake recommend route has no safety re-check.');

// Contract AI-TASK-INTAKE-001 exists with a strict schema that forbids scores.
for (const contract of [
  '"AI-TASK-INTAKE-001"',
  'intake_recommend',
  'maxItems: 2',
  'Never include a numeric score'
]) {
  if (!contracts.includes(contract)) throw new Error(`Intake recommend contract missing: ${contract}`);
}

// Gateway tests cover the route.
for (const contract of [
  'intake-recommend',
  'challenge',
  'cap',
  '401',
  '403'
]) {
  if (!routeTests.includes(contract)) throw new Error(`Intake recommend tests do not cover: ${contract}`);
}

// The chat UI calls the route batched, one question at a time, never twice at once.
for (const contract of [
  '/v1/intake/recommend',
  'recommendInFlight',
  'Founder OS is thinking',
  'INTAKE_QUESTION_CAP = 5',
  "requestFounderKey"
]) {
  if (!creation.includes(contract)) throw new Error(`Conversational intake UI contract missing: ${contract}`);
}

// Honest readiness, honest labels: gateway chips read "Suggested for you",
// local fallback chips read "Suggested" with no AI claim.
if (!creation.includes("'Suggested for you'")) throw new Error('Gateway suggestion heading "Suggested for you" is missing.');
if (!creation.includes("'Suggested'")) throw new Error('Local fallback suggestion heading "Suggested" is missing.');

// 'Vision Score' survives only as the documented-removal comment: exactly one
// occurrence, on a comment line. No percentage may be rendered anywhere else:
// every line containing '%' must be a comment line.
const visionScoreLines = creation.split('\n').filter((line) => line.includes('Vision Score'));
if (visionScoreLines.length !== 1) throw new Error(`'Vision Score' must occur exactly once (the removal comment); found ${visionScoreLines.length}.`);
if (!visionScoreLines[0].trim().startsWith('//')) throw new Error(`'Vision Score' must occur only in a code comment, never in rendered UI.`);
for (const line of creation.split('\n')) {
  if (line.includes('%') && !line.trim().startsWith('//')) {
    throw new Error('A percentage is rendered in the intake UI outside the removal comment.');
  }
}

// Hero entry exists and the old wizard entry is kept as the fallback.
for (const contract of [
  'data-intake-hero',
  'Tell Founder OS what you want to build',
  'data-intake-mic',
  'data-create-workspace'
]) {
  if (!canonicalIndex.includes(contract)) throw new Error(`Conversational intake hero contract missing: ${contract}`);
}
if (!creation.includes('Use the step-by-step form instead')) {
  throw new Error('The step-by-step wizard fallback entry is missing from the chat UI.');
}

// The hero form must survive the founder-ux-002.js launch-panel rewrite:
// founder-ux-002.js replaces the entire innerHTML of .command-center-hero
// on load, so the hero form and mic note must live OUTSIDE that article,
// in their own intake-hero-panel sibling.
const heroArticleOpen = canonicalIndex.indexOf('<article class="glass-panel command-center-hero">');
const heroArticleClose = canonicalIndex.indexOf('</article>', heroArticleOpen);
if (heroArticleOpen === -1 || heroArticleClose === -1) throw new Error('The command-center hero article is missing.');
const heroArticle = canonicalIndex.slice(heroArticleOpen, heroArticleClose);
if (heroArticle.includes('data-intake-hero') || heroArticle.includes('data-intake-mic-note')) {
  throw new Error('The intake hero form must live outside .command-center-hero, which founder-ux-002.js rewrites on load.');
}
const heroPanelOpen = canonicalIndex.indexOf('<article class="glass-panel intake-hero-panel">');
if (heroPanelOpen === -1) throw new Error('The intake hero panel is missing.');
const heroPanelClose = canonicalIndex.indexOf('</article>', heroPanelOpen);
if (heroPanelClose === -1 || !canonicalIndex.slice(heroPanelOpen, heroPanelClose).includes('data-intake-hero')) {
  throw new Error('The intake hero form must live inside its own intake-hero-panel article.');
}

// Build-draft review: gaps shown plainly, approval checkbox gates Send.
for (const contract of [
  'Still to find out',
  'You can still send this draft with gaps shown',
  'data-intake-confirm',
  'data-intake-send disabled'
]) {
  if (!creation.includes(contract)) throw new Error(`Conversational intake review contract missing: ${contract}`);
}

// Mic renders but honestly reports voice as unavailable until Gap 2.
if (!creation.includes("Voice transcription isn't available yet")) {
  throw new Error('The honest mic-unavailable message is missing from the intake UI.');
}

// Chat styles exist.
for (const contract of ['intake-chat', 'intake-readiness', 'intake-composer', 'intake-mic-button']) {
  if (!styles.includes(contract)) throw new Error(`Conversational intake style missing: ${contract}`);
}

console.log('INTAKE-RECOMMEND route registration, batched contract, cap-5, honest readiness, and honest labels passed.');
