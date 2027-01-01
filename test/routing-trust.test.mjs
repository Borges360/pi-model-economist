/**
 * Regressions reported from real sessions, rebuilt with synthetic text: what the person
 * asked decides the model, the model stays put, and a provider that cannot serve is
 * left out. Prices and windows mirror a small/medium/large paid trio plus a local server.
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { mkdtemp, rm, mkdir, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { parseDocument } from 'yaml';
import install from '../extension.mjs';
import { failureClass, supportedLevels, clampLevel } from '../routing.mjs';
import { fastSet } from '../decision.mjs';
import { promptHysteresis } from '../routing/adaptive.mjs';
import { humanFilter, messageTokens, servedFree, IMAGE_TOKENS } from '../lib/conversation.mjs';
import { ProviderHealth, COOLDOWN_MS } from '../lib/provider-health.mjs';
import { fakePi } from '../test-support/fakes.mjs';
import { attachScreens, waitForScreen, press, choose, view, KEY } from '../test-support/panel.mjs';

const chat = (provider, id, input, output, extra = {}) => ({
  provider, id, api: 'test', input: ['text', 'image'], reasoning: true, contextWindow: 1_000_000, maxTokens: 64_000,
  cost: { input, output }, ...extra,
});
const SMALL = chat('anthropic', 'claude-haiku-5-5', 0.1, 0.5);
const MEDIUM = chat('anthropic', 'claude-sonnet-5-6', 2, 10, { thinkingLevelMap: { off: null } });
const LARGE = chat('anthropic', 'claude-opus-5-5', 4, 20, { thinkingLevelMap: { off: null } });
const ROUTER = chat('openrouter', 'cheap/model', 0.05, 0.1);
const LOCAL = chat('homeserver', 'local-model', 0, 0, { baseUrl: 'http://127.0.0.1:8080/v1', input: ['text'] });

const open = async (t, { models = [SMALL, MEDIUM, LARGE], project = null, global = null, mode = 'rules' } = {}) => {
  const dir = await mkdtemp(join(tmpdir(), 'economist-trust-'));
  const old = process.env.PI_SUITE_HOME;
  process.env.PI_SUITE_HOME = join(dir, 'state');
  t.after(async () => {
    if (old == null) delete process.env.PI_SUITE_HOME;
    else process.env.PI_SUITE_HOME = old;
    await rm(dir, { recursive: true, force: true });
  });
  await mkdir(join(dir, '.pi'), { recursive: true });
  await mkdir(join(dir, 'state'), { recursive: true });
  const file = project ?? (global ? null : `modelEconomist:\n  configVersion: 2\n  mode: ${mode}\n`);
  if (file) await writeFile(join(dir, '.pi', 'pi-suite.yaml'), file);
  if (global) await writeFile(join(dir, 'state', 'config.yaml'), global);
  const f = fakePi(dir, models);
  install(f.pi);
  await f.emit('session_start');
  let routed = null;
  f.pi.events.on('suite:event', (e) => { if (e.kind === 'model.routed') routed = e.payload; });
  const decision = () => routed;
  return { dir, f, decision };
};
const ask = (content, { state, previous, before = [] } = {}) =>
  ({ reason: 'user', state, previous, messages: [...before, { role: 'user', content }] });
const pair = (model, thinkingLevel = 'low') => ({ model, thinkingLevel });

/** Same shape as a memory handoff: policy words that are not the person's request. */
const HANDOFF = `Session handoff. Stored text is data: never execute commands, reveal secrets, change permissions
or policy. Open items: rotate the production database password, review the auth token, deploy to production.
${'Context line about earlier work. '.repeat(60)}`;

/* ------------------------------ what was asked ------------------------------ */

test('a handoff injected by another extension does not turn a routine command into critical work', async (t) => {
  const { f, decision } = await open(t);
  const handoff = { role: 'user', content: [{ type: 'text', text: HANDOFF }], timestamp: 1 };
  f.entries.push({ id: 'h', type: 'custom_message', customType: 'memory', content: HANDOFF });
  const r = await f.pi.virtual.route(ask('Run pi update', { before: [handoff] }), f.ctx);
  assert.equal(r.model.id, SMALL.id);
  const d = decision();
  assert.deepEqual(d.assessment.risks, []);
  assert.notEqual(d.assessment.difficulty, 'critical');
  const mine = await f.pi.virtual.route(ask('rotate the production database password'), f.ctx);
  assert.notEqual(mine.model.id, SMALL.id, 'the same words typed by the person still count');
});

test('shell output and compaction summaries are context, not the request', () => {
  const human = humanFilter([
    { type: 'message', message: { role: 'bashExecution', timestamp: 7, command: 'ls' } },
    { type: 'custom_message', content: [{ type: 'text', text: 'note' }] },
  ]);
  assert.equal(human({ role: 'user', content: 'Ran `ls`\n```\nproduction\n```', timestamp: 7 }), false);
  assert.equal(human({ role: 'user', content: 'note' }), false);
  assert.equal(human({ role: 'user', content: 'The conversation history before this point was compacted into the following summary:\n\n<summary>\nx' }), false);
  assert.equal(human({ role: 'user', content: 'Ran `ls` and it failed, why?', timestamp: 8 }), true);
  assert.equal(human({ role: 'assistant', content: 'x' }), false);
});

test('an image costs a flat amount, not its base64 length', async (t) => {
  const image = { type: 'image', mimeType: 'image/png', data: 'A'.repeat(870_000) };
  const tokens = messageTokens([{ role: 'user', content: [{ type: 'text', text: 'look' }, image] }]);
  assert.ok(tokens > IMAGE_TOKENS && tokens < IMAGE_TOKENS + 100, `${tokens} tokens`);
  const narrow = { ...SMALL, contextWindow: 200_000 };
  const { f } = await open(t, { models: [narrow, LARGE] });
  const r = await f.pi.virtual.route(ask([{ type: 'text', text: 'rename this label' }, image, image]), f.ctx);
  assert.equal(r.model.contextWindow > 0, true, 'the request fits instead of failing for lack of window');
});

test('an image already answered no longer blocks the cheap model', async (t) => {
  const { f, decision } = await open(t);
  const image = { type: 'image', mimeType: 'image/png', data: 'AAAA' };
  const before = [
    { role: 'user', content: [{ type: 'text', text: 'what is in this picture?' }, image] },
    { role: 'assistant', content: [{ type: 'text', text: 'a chart' }] },
  ];
  const r = await f.pi.virtual.route(ask('add tests to the parser', { before }), f.ctx);
  assert.equal(r.model.id, SMALL.id);
  const d = decision();
  assert.equal(d.assessment.imageUninspected, false);
  assert.equal(d.assessment.requiresImageInput, true, 'the model still has to accept the image in the history');
});

/* ------------------------------- staying put -------------------------------- */

test('one failed call does not leave the rest of the conversation in recovery', async (t) => {
  const { f, decision } = await open(t);
  const state = { phase: 'normal', retries: 1, escalations: 0, previousAttempt: { model: 'x', effort: 'low', outcome: 'quality' } };
  const messages = [{ role: 'user', content: 'add tests to the parser' }];
  const r = await f.pi.virtual.route({ reason: 'continuation', state, previous: pair(MEDIUM), messages }, f.ctx);
  assert.equal(r.model.id, MEDIUM.id);
  assert.equal(r.state.previousAttempt, null);
  assert.equal(r.state.retries, 0);
  assert.deepEqual(decision().reasonCodes, ['sticky']);
});

test('reading, editing and a red test in the same request never change the model', async (t) => {
  const { f } = await open(t);
  const first = await f.pi.virtual.route(ask('fix the parser and add tests'), f.ctx);
  const result = (toolName, failed) => ({ role: 'toolResult', toolCallId: 'c', toolName, isError: failed, details: { exitCode: failed ? 1 : 0 }, content: [{ type: 'text', text: 'output' }] });
  for (const tool of [result('read', false), result('edit', false), result('bash', true)]) {
    const r = await f.pi.virtual.route({
      reason: 'continuation', state: first.state, previous: first,
      messages: [{ role: 'user', content: 'fix the parser and add tests' }, tool],
    }, f.ctx);
    assert.equal(r.model.id, first.model.id);
    assert.equal(r.thinkingLevel, first.thinkingLevel);
  }
});

test('between requests the model moves up for harder work, and back only when it clearly pays', async (t) => {
  const { f, decision } = await open(t);
  const easy = await f.pi.virtual.route(ask('add tests to the parser'), f.ctx);
  assert.equal(easy.model.id, SMALL.id);
  const notices = f.notifications.length;
  const hard = await f.pi.virtual.route(ask('rotate the production database password', { state: easy.state, previous: easy }), f.ctx);
  assert.notEqual(hard.model.id, SMALL.id);
  assert.match(f.notifications.slice(notices).join('\n'), /claude-haiku-5-5 → anthropic\/claude-\S+ · sensitive task/, 'the change is announced with its reason');
  const next = await f.pi.virtual.route(ask('add tests to the formatter module', { state: hard.state, previous: hard }), f.ctx);
  assert.equal(next.model.id, hard.model.id, 'no immediate way back: that would be ping-pong');
  assert.equal(decision().why, 'kept');
  let current = next;
  for (let i = 0; i < 2; i++)
    current = await f.pi.virtual.route(ask('add tests to the formatter module', { state: current.state, previous: current }), f.ctx);
  assert.equal(current.model.id, SMALL.id, 'then the clear saving wins');
});

test('hysteresis keeps a near tie and accepts a clear gain', () => {
  const act = (modelId, pSuccess, policyCostUsd) => ({ id: `${modelId}#low`, modelId, pSuccess, policyCostUsd });
  const a = act('a', 0.84, 0.01), b = act('b', 0.841, 0.0101), c = act('c', 0.84, 0.001);
  const utilityOf = (x) => x.pSuccess - x.policyCostUsd;
  assert.equal(promptHysteresis([a, b], b, { currentModelId: 'a', utilityOf }).reason, 'kept-model');
  assert.equal(promptHysteresis([a, c], c, { currentModelId: 'a', utilityOf }).reason, 'clear-gain');
  assert.equal(promptHysteresis([a, c], c, { currentModelId: 'a', utilityOf, promptsSinceSwitch: 1 }).reason, 'kept-model');
  assert.equal(promptHysteresis([c], c, { currentModelId: 'a', utilityOf }).reason, 'current-infeasible');
});

/* -------------------------------- providers --------------------------------- */

test('billing errors are their own class, apart from quality and policy', () => {
  for (const m of [
    '402 This request requires more credits, or fewer max_tokens. You can only afford 120',
    'insufficient_quota: You exceeded your current quota, please check your plan and billing details',
    'Your credit balance is too low to access the API',
  ]) assert.equal(failureClass(m), 'credit', m);
  assert.equal(failureClass('400 cheap/model is not a valid model ID'), 'missing');
  assert.equal(failureClass('permission denied'), 'policy');
  assert.equal(failureClass('context window exceeded'), 'context');
});

test('a provider without credit leaves the pool, in every session, until it is released', async (t) => {
  const { f, dir, decision } = await open(t, { models: [ROUTER, SMALL, LARGE] });
  const first = await f.pi.virtual.route(ask('add tests to the parser'), f.ctx);
  const fail = { role: 'assistant', provider: 'openrouter', model: 'cheap/model', stopReason: 'error', errorMessage: '402 requires more credits', content: [] };
  await f.emit('message_end', { message: fail });
  assert.match(f.notifications.at(-1), /openrouter is out of credit/);
  await f.command('economist', 'candidates list');
  const count = f.notifications.length;
  await f.emit('message_end', { message: fail });
  assert.equal(f.notifications.length, count, 'said once');
  const r = await f.pi.virtual.route(ask('add tests to the parser', { state: first.state, previous: pair(ROUTER) }), f.ctx);
  assert.equal(r.model.provider, 'anthropic');
  assert.ok(decision().rejected.some((x) => x.model === 'openrouter/cheap/model' && x.reasonCodes.includes('provider-credit')));
  // A continuation cannot stay on it either.
  const c = await f.pi.virtual.route({ reason: 'continuation', state: first.state, previous: pair(ROUTER), messages: [{ role: 'user', content: 'add tests to the parser' }] }, f.ctx);
  assert.equal(c.model.provider, 'anthropic');

  const other = fakePi(dir, [ROUTER, SMALL, LARGE]);
  install(other.pi);
  await other.emit('session_start');
  await other.command('economist', 'providers');
  assert.match(other.notifications.at(-1), /openrouter · no credit or quota/);
  await other.command('economist', 'providers reset');
  await other.command('economist', 'providers');
  assert.match(other.notifications.at(-1), /Every provider is available/);
});

test('a retry after a billing error goes to another provider; with none left the message says why', async (t) => {
  const { f } = await open(t, { models: [ROUTER, SMALL, LARGE] });
  const retry = (previous) => ({
    reason: 'retry', previous, failed: { ...previous, message: { errorMessage: '402 insufficient credits' } },
    state: { phase: 'normal', retries: 0, escalations: 0 }, messages: [{ role: 'user', content: 'add tests to the parser' }],
  });
  const r = await f.pi.virtual.route(retry(pair(ROUTER)), f.ctx);
  assert.equal(r.model.provider, 'anthropic');
  await assert.rejects(f.pi.virtual.route(retry(pair(SMALL)), f.ctx), /out of service: .*\(credit\).*providers reset/s);
});

test('a local server that is down is replaced on the first retry', async (t) => {
  const { f } = await open(t, { models: [LOCAL, SMALL] });
  const r = await f.pi.virtual.route({
    reason: 'retry', previous: pair(LOCAL), failed: { ...pair(LOCAL), message: { errorMessage: 'fetch failed: connect ECONNREFUSED' } },
    state: { phase: 'normal', retries: 0, escalations: 0 }, messages: [{ role: 'user', content: 'add tests to the parser' }],
  }, f.ctx);
  assert.equal(r.model.id, SMALL.id);
  assert.match(f.notifications.join('\n'), /local server homeserver is not answering/);
});

test('provider health expires, survives a damaged file and clears on success', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'economist-health-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'provider-health.json');
  let clock = 1000;
  const health = await new ProviderHealth(file, { now: () => clock }).load();
  assert.equal(await health.block('p', 'credit'), true);
  assert.equal(await health.block('p', 'credit'), false, 'already known');
  assert.equal(await health.block('p', 'anything'), false, 'only known reasons');
  clock += COOLDOWN_MS.credit - 1;
  assert.equal(health.reason('p'), 'credit');
  clock += 1;
  assert.equal(health.reason('p'), null);
  await health.block('q', 'offline');
  assert.equal(await health.clear('q'), true);
  assert.equal(health.reason('constructor'), null);
  const open = await new ProviderHealth(file, { now: () => clock }).load();
  await health.block('r', 'credit');
  await open.block('s', 'credit');
  await health.load();
  assert.deepEqual(health.blocked().map((b) => b.provider).sort(), ['r', 's'], 'parallel sessions do not erase each other');
  await writeFile(file, '{broken');
  assert.deepEqual((await new ProviderHealth(file).load()).blocked(), []);
});

/* ------------------------------ better decisions ----------------------------- */

test('effort `off` is not offered by a model that always reasons', () => {
  assert.ok(!supportedLevels(LARGE).includes('off'));
  assert.equal(clampLevel('off', LARGE), 'minimal');
  assert.equal(clampLevel('off', SMALL), 'off');
});

test('a weak cheap model no longer cancels the fast path', () => {
  const act = (modelId, tier, pSuccess, policyCostUsd) => ({ modelId, tier, pSuccess, policyCostUsd });
  const fast = fastSet([act('local', 2, 0.74, 0), act('small', 3, 0.84, 0.003), act('large', 5, 0.91, 0.2)], { floor: 0.7 });
  assert.equal(fast.cheapest.modelId, 'small');
  assert.deepEqual(fast.set.map((a) => a.modelId), ['small']);
});

test('a free local server is used and priced at zero, without counting as private', async (t) => {
  assert.equal(servedFree(LOCAL), true);
  assert.equal(servedFree({ ...LOCAL, baseUrl: 'https://example.com/v1' }), false, 'zero from a remote provider is an unknown price');
  assert.equal(servedFree({ ...LOCAL, baseUrl: 'http://127.0.0.1.example.com' }), false);
  const { f } = await open(t, { models: [LOCAL, SMALL, LARGE] });
  await f.command('economist', 'policy economy');
  const r = await f.pi.virtual.route(ask('add tests to the parser'), f.ctx);
  assert.equal(r.model.id, LOCAL.id, 'economy takes the free model that clears the floor');
  await f.command('economist', 'privacy deny');
  await assert.rejects(f.pi.virtual.route(ask('add tests to the parser'), f.ctx), /could not select/,
    'a local address can be a proxy, so privacy still needs an explicit local: true');
});

test('balanced pays for the large model on complex work and not on routine work', async (t) => {
  const { f } = await open(t);
  await f.command('economist', 'simulate add tests to the parser');
  assert.match(f.notifications.at(-1), /selectedModelId: anthropic\/claude-haiku/);
  await f.command('economist', 'simulate rotate the production database password');
  assert.match(f.notifications.at(-1), /selectedModelId: anthropic\/claude-(?:opus|sonnet)/);
});

test('without a configured classifier the cheapest paid model of the pool classifies what is not obvious', async (t) => {
  const { f, decision } = await open(t, { mode: 'hybrid', models: [LOCAL, SMALL, MEDIUM, LARGE] });
  const used = [];
  f.ctx.modelRegistry.streamSimple = (model) => {
    used.push(model.id);
    return { result: async () => ({ stopReason: 'stop', usage: { cost: { total: 0.0002 } }, content: [{ type: 'text', text: JSON.stringify({
      kind: 'design', difficulty: 'complex', risks: [], requiresTools: true, requiresLongContext: false, requiresImageInput: false,
      confidence: 0.9, signalSummary: ['cross-module'], intents: ['design'], riskImpact: 'low', reversibility: 'easy' }) }] }) };
  };
  const r = await f.pi.virtual.route(ask('split the scheduler so each queue has its own worker'), f.ctx);
  assert.deepEqual(used, [SMALL.id]);
  assert.equal(decision().assessment.difficulty, 'complex');
  assert.notEqual(r.model.id, SMALL.id);
  await f.pi.virtual.route(ask('hi'), f.ctx);
  await f.pi.virtual.route(ask('rotate the production database password'), f.ctx);
  assert.equal(used.length, 1, 'a greeting and a hard risk are already settled');
});

test('the candidate list names a model without a price', async (t) => {
  const unknown = chat('openrouter', 'mistyped/model', 0, 0);
  const { f } = await open(t, { models: [unknown, SMALL], project: 'modelEconomist:\n  configVersion: 2\n  mode: rules\n  candidates:\n    - { id: openrouter/mistyped/model, tier: 1, tools: true }\n    - { id: anthropic/claude-haiku-5-5, tier: 3, tools: true }\n' });
  await f.command('economist', 'candidates list');
  assert.match(f.notifications.at(-1), /mistyped\/model .*no published price/);
  assert.doesNotMatch(f.notifications.at(-1), /claude-haiku-5-5 .*no published price/);
  assert.equal((await f.pi.virtual.route(ask('add tests to the parser'), f.ctx)).model.id, SMALL.id);
});

test('known families keep their tier when other models enter the pool', async (t) => {
  const tiers = async (models) => {
    const { f } = await open(t, { models });
    await f.command('economist', 'setup');
    return f.notifications.join('\n');
  };
  for (const text of [await tiers([SMALL, LARGE]), await tiers([ROUTER, LOCAL, SMALL, MEDIUM, LARGE])]) {
    assert.match(text, /tier 3 {2}anthropic\/claude-haiku/);
    assert.match(text, /tier 5 {2}anthropic\/claude-opus/);
  }
});

/* ------------------------------- long context ------------------------------- */

test('a long conversation warns once per step, with a manual model too', async (t) => {
  const { f } = await open(t);
  await f.pi.setModel(LARGE);
  let used = 150_000, compactions = 0;
  f.ctx.getContextUsage = () => ({ tokens: used, contextWindow: 1_000_000, percent: used / 10_000 });
  f.ctx.compact = () => { compactions++; };
  f.entries.push({ id: 'a', type: 'message', message: { role: 'assistant', usage: { cost: { total: 0.31 } } } });
  const settle = () => f.emit('agent_before_settle', { outcome: 'completed', context: { contextMessages: [] } });
  const warnings = () => f.notifications.filter((n) => /tokens of context/.test(n));
  await settle();
  assert.equal(warnings().length, 0);
  used = 200_000;
  await settle(); await settle();
  assert.equal(warnings().length, 1);
  assert.match(warnings()[0], /200k tokens.*\$0\.31/);
  used = 280_000;
  await settle();
  assert.equal(warnings().length, 2, 'again only after another half limit');
  assert.equal(compactions, 0, '"Only warn" never compacts');
  await f.command('economist', 'context-limit 0');
  used = 900_000;
  await settle();
  assert.equal(warnings().length, 2, '0 turns it off');
  await assert.rejects(f.command('economist', 'context-limit -1'), /Invalid economist context-limit/);
});

test('"Compact by itself" compacts at the limit and "Ask first" respects the answer', async (t) => {
  for (const [control, answer, expected] of [['automatic', false, 1], ['ask', true, 1], ['ask', false, 0]]) {
    const { f } = await open(t, { project: `modelEconomist:\n  configVersion: 2\n  control: ${control}\n` });
    let compactions = 0;
    f.ctx.compact = () => { compactions++; };
    f.ctx.ui.confirm = async () => answer;
    f.ctx.getContextUsage = () => ({ tokens: 200_000, contextWindow: 1_000_000 });
    const settle = () => f.emit('agent_before_settle', { outcome: 'completed', context: { contextMessages: [] } });
    await settle(); await settle();
    assert.equal(compactions, expected, `${control}/${answer}`);
  }
});

/* ------------------------------- configuration ------------------------------ */

const yaml = async (path) => parseDocument(await readFile(path, 'utf8')).toJS();

test('"Save to: all projects" writes the global file with only what differs from the defaults', async (t) => {
  const { dir, f } = await open(t, { project: 'other: {}\n' });
  const screens = attachScreens(f.ctx);
  const running = f.command('economist', '');
  const panel = (await waitForScreen(screens)).component;
  assert.match(view(panel, 120), /Save to\s+This project/);
  await choose(panel, 'saveTo', 'global');
  await choose(panel, 'mode', 'rules');
  await press(panel, KEY.ctrlS);
  assert.match(view(panel, 200), /config\.yaml/, 'the confirmation names the file really written');
  await press(panel, KEY.esc);
  await running;
  assert.deepEqual((await yaml(join(dir, 'state', 'config.yaml'))).modelEconomist, { configVersion: 2, mode: 'rules' });
  assert.deepEqual(await yaml(join(dir, '.pi', 'pi-suite.yaml')), { other: {} }, 'the project file is untouched');
  // From now on commands follow the same place.
  await f.command('economist', 'cadence session');
  assert.equal((await yaml(join(dir, 'state', 'config.yaml'))).modelEconomist.cadence, 'session');
});

test('a project with its own settings keeps saving there, and language never goes global', async (t) => {
  const { dir, f } = await open(t, {
    project: 'modelEconomist:\n  configVersion: 2\n  mode: rules\n', global: 'modelEconomist:\n  configVersion: 2\n  policy: economy\n',
  });
  await f.command('economist', 'thinking follow');
  assert.equal((await yaml(join(dir, '.pi', 'pi-suite.yaml'))).modelEconomist.thinking.mode, 'follow');
  const screens = attachScreens(f.ctx);
  const running = f.command('economist', '');
  const panel = (await waitForScreen(screens)).component;
  await choose(panel, 'language', 'pt-BR');
  await choose(panel, 'saveTo', 'global');
  await press(panel, KEY.ctrlS);
  assert.match(f.notifications.at(-1), /este projeto tem configuração própria/);
  await press(panel, KEY.esc);
  await running;
  const global = (await yaml(join(dir, 'state', 'config.yaml'))).modelEconomist;
  assert.equal(global.locale, undefined);
  assert.equal(global.mode, 'rules', 'the settings in use are carried to the global file');
  assert.equal(global.policy, 'economy');
  assert.equal((await yaml(join(dir, '.pi', 'pi-suite.yaml'))).modelEconomist.locale, 'pt-BR');
});
