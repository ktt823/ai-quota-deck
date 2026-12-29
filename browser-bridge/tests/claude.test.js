const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const parser = require('../src/claude-parser.js');

const ORG = '11111111-2222-3333-4444-555555555555';
const OTHER = '99999999-2222-3333-4444-555555555555';
const flush = async () => {
  for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve));
};
const organization = (uuid, extra = {}) => ({
  uuid,
  name: 'private name',
  capabilities: ['chat', 'claude_max'],
  rate_limit_tier: 'default_claude_max_5x',
  ...extra
});
const usage = {
  account_email: 'private email',
  limits: [{
    kind: 'session',
    percent: 12,
    resets_at: '2027-01-01T00:00:00Z',
    severity: 'normal',
    scope: null,
    note: 'private note'
  }]
};

test('only quota fields are copied', () => {
  assert.deepEqual(parser.parseUsage(usage), [{
    kind: 'session',
    percent: 12,
    resets_at: '2027-01-01T00:00:00Z',
    severity: 'normal',
    scope: null
  }]);
  assert.deepEqual(parser.parsePlan(organization(ORG)), {
    plan_type: 'claude_max',
    rate_limit_tier: 'default_claude_max_5x'
  });
});

test('older flat fields still work', () => {
  const limits = parser.parseUsage({
    five_hour: { utilization: 5, resets_at: null },
    seven_day: { utilization: 6 },
    seven_day_opus: { utilization: 7 },
    seven_day_sonnet: null
  });
  assert.deepEqual(limits.map(({ kind, percent }) => [kind, percent]), [
    ['session', 5], ['weekly_all', 6], ['weekly_scoped', 7]
  ]);
  assert.equal(limits[2].scope.model.display_name, 'Opus');
});

test('implausible values are dropped', () => {
  assert.deepEqual(parser.parseUsage(null), []);
  assert.deepEqual(parser.parseUsage({ limits: [
    { kind: 'session', percent: '12' },
    { kind: 'session', percent: -1 },
    { kind: '<b>', percent: 1 },
    null
  ] }), []);
  assert.equal(parser.parseUsage({
    limits: Array.from({ length: 50 }, () => ({ kind: 'session', percent: 1 }))
  }).length, 8);
});

test('the organization is never guessed', () => {
  const both = [organization(OTHER), organization(ORG)];
  assert.equal(parser.selectOrganization(both, ORG).uuid, ORG);
  assert.equal(parser.selectOrganization(both, null), null);
  assert.equal(parser.selectOrganization([organization(ORG)], null).uuid, ORG);
  assert.equal(parser.selectOrganization([organization('../../account')], null), null);
  assert.equal(parser.selectOrganization([organization(ORG, { capabilities: ['api'] })], ORG), null);
});

function run({ responses, storageFails = false }) {
  const requested = [];
  const pushed = [];
  const stored = {};
  let onMessage;
  const context = vm.createContext({
    document: { hidden: true, cookie: `a=b; lastActiveOrg=${ORG}`, addEventListener() {} },
    chrome: {
      runtime: {
        lastError: null,
        sendMessage(message, callback) { pushed.push(message); callback(); },
        onMessage: { addListener(listener) { onMessage = listener; } }
      },
      storage: {
        local: {
          async get() { return { ...stored }; },
          async set(values) {
            if (storageFails) throw new Error('simulated storage failure');
            Object.assign(stored, values);
          }
        }
      }
    },
    async fetch(url, options) {
      requested.push([url, options.method ?? 'GET', options.redirect]);
      return responses[url] ?? { ok: false, status: 404 };
    },
    AiQuotaDeckClaudeParser: parser,
    Date
  });
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, '..', 'src', 'claude.js'), 'utf8'),
    context
  );
  return { requested, pushed, stored, refresh: () => onMessage({ type: 'ai-quota-deck:refresh' }) };
}

const json = (value) => ({ ok: true, async json() { return value; } });
const signedIn = {
  '/api/organizations': json([organization(OTHER), organization(ORG)]),
  [`/api/organizations/${ORG}/usage`]: json(usage)
};

test('two fixed reads, then only quota leaves the tab', async () => {
  const page = run({ responses: signedIn });
  await flush();
  assert.deepEqual(page.requested, [
    ['/api/organizations', 'GET', 'error'],
    [`/api/organizations/${ORG}/usage`, 'GET', 'error']
  ]);
  assert.equal(page.pushed.length, 1);
  assert.equal(page.pushed[0].provider, 'claude');
  const outside = JSON.stringify([page.pushed, page.stored]);
  assert.doesNotMatch(outside, /private/);
  assert.doesNotMatch(outside, new RegExp(ORG));
});

test('repeated refreshes reuse the last reading instead of asking again', async () => {
  const page = run({ responses: signedIn });
  await flush();
  page.refresh();
  await flush();
  assert.equal(page.requested.length, 2);
  assert.equal(page.pushed.length, 2);
  assert.equal(page.pushed[1].observed_at, page.pushed[0].observed_at);
});

test('a rate limit pauses requests for half an hour', async () => {
  const page = run({ responses: { '/api/organizations': { ok: false, status: 429 } } });
  await flush();
  assert.equal(page.pushed.length, 0);
  assert.ok(page.stored.aiQuotaDeckClaudeNextFetch - Date.now() > 29 * 60 * 1000);
  page.refresh();
  await flush();
  assert.equal(page.requested.length, 1);
});

test('without working storage nothing is requested', async () => {
  const page = run({ responses: signedIn, storageFails: true });
  await flush();
  assert.equal(page.requested.length, 0);
});
