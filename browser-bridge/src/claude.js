(function runClaudeBridge() {
  const QUOTA_MESSAGE = 'ai-quota-deck:quota';
  const REFRESH_MESSAGE = 'ai-quota-deck:refresh';
  const DATA_KEY = 'aiQuotaDeckClaudeData';
  const FETCH_TIME_KEY = 'aiQuotaDeckClaudeFetchTime';
  const NEXT_KEY = 'aiQuotaDeckClaudeNextFetch';
  // Claude answers 429 when asked too often, so even a forced refresh waits.
  // Slightly under two alarm ticks, so timer jitter does not cost a third.
  const MIN_INTERVAL_MS = 5.5 * 60 * 1000;
  const REFUSED_INTERVAL_MS = 30 * 60 * 1000;

  let inFlight = false;

  function pushQuota(data, observedAtMs) {
    chrome.runtime.sendMessage({
      type: QUOTA_MESSAGE,
      version: 1,
      provider: 'claude',
      observed_at: Math.floor(observedAtMs / 1000),
      payload: data
    }, () => void chrome.runtime.lastError);
  }

  async function get(path) {
    const response = await fetch(path, {
      credentials: 'same-origin',
      redirect: 'error',
      headers: { Accept: 'application/json' }
    });
    return response.ok ? { data: await response.json() } : { status: response.status };
  }

  // Which organization the page itself is using. Read here, never forwarded.
  function activeOrganizationId() {
    return /(?:^|;\s*)lastActiveOrg=([0-9a-f-]{36})(?:;|$)/i.exec(document.cookie)?.[1] ?? null;
  }

  async function fetchUsage() {
    const organizations = await get('/api/organizations');
    if (!organizations.data) return organizations;
    const organization = AiQuotaDeckClaudeParser.selectOrganization(
      organizations.data,
      activeOrganizationId()
    );
    if (!organization) return {};
    const usage = await get(`/api/organizations/${organization.uuid}/usage`);
    if (!usage.data) return usage;
    const limits = AiQuotaDeckClaudeParser.parseUsage(usage.data);
    if (!limits.length) return {};
    return { data: { ...AiQuotaDeckClaudeParser.parsePlan(organization), limits } };
  }

  async function refresh() {
    if (inFlight) return;
    inFlight = true;
    try {
      const stored = await chrome.storage.local.get([DATA_KEY, FETCH_TIME_KEY, NEXT_KEY]);
      const now = Date.now();
      const next = stored[NEXT_KEY];
      // The upper bound recovers from a clock that was once set far ahead.
      if (Number.isFinite(next) && now < next && next - now <= REFUSED_INTERVAL_MS) {
        if (stored[DATA_KEY]) pushQuota(stored[DATA_KEY], stored[FETCH_TIME_KEY]);
        return;
      }
      // Claimed before the request, so other claude.ai tabs stand down, and
      // required to succeed: without it nothing would limit the request rate.
      await chrome.storage.local.set({ [NEXT_KEY]: now + MIN_INTERVAL_MS });
      const result = await fetchUsage();
      if (result.status === 429) {
        await chrome.storage.local.set({ [NEXT_KEY]: now + REFUSED_INTERVAL_MS });
      }
      if (!result.data) return;
      const fetchedAt = Date.now();
      pushQuota(result.data, fetchedAt);
      await chrome.storage.local.set({ [DATA_KEY]: result.data, [FETCH_TIME_KEY]: fetchedAt });
    } catch (error) {
      // Signed out, offline, or a changed response. The deck keeps showing the
      // last reading with its age.
    } finally {
      inFlight = false;
    }
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === REFRESH_MESSAGE) void refresh();
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) void refresh();
  });

  void refresh();
})();
