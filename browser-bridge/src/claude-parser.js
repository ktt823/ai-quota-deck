(function exposeClaudeParser(root) {
  const MAX_LIMITS = 8;
  // Older response fields, for accounts that do not get the `limits` list yet.
  const LEGACY = [
    ['five_hour', 'session', null],
    ['seven_day', 'weekly_all', null],
    ['seven_day_opus', 'weekly_scoped', 'Opus'],
    ['seven_day_sonnet', 'weekly_scoped', 'Sonnet']
  ];

  function text(value, maxLength) {
    return typeof value === 'string' && value.length > 0 && value.length <= maxLength
      ? value
      : null;
  }

  function limit(kind, percent, resetsAt, model, severity) {
    if (!/^[a-z_]{1,32}$/.test(kind) || !Number.isFinite(percent) || percent < 0) return null;
    return {
      kind,
      percent: Math.min(100, percent),
      resets_at: text(resetsAt, 40),
      severity: text(severity, 16),
      scope: model ? { model: { display_name: model } } : null
    };
  }

  /** Copies only the quota fields: nothing else in the response leaves the tab. */
  function parseUsage(data) {
    const listed = (Array.isArray(data?.limits) ? data.limits : [])
      .map((entry) => limit(
        text(entry?.kind, 32) ?? '',
        entry?.percent,
        entry?.resets_at,
        text(entry?.scope?.model?.display_name, 40),
        entry?.severity
      ))
      .filter(Boolean);
    if (listed.length) return listed.slice(0, MAX_LIMITS);
    return LEGACY
      .filter(([field]) => data?.[field])
      .map(([field, kind, model]) => limit(
        kind,
        data[field].utilization,
        data[field].resets_at,
        model
      ))
      .filter(Boolean);
  }

  /**
   * The organization the page is using. Without that hint, only an unambiguous
   * one counts: showing another organization's figures is worse than none.
   */
  function selectOrganization(organizations, activeId) {
    const usable = (Array.isArray(organizations) ? organizations : []).filter((entry) =>
      /^[0-9a-f-]{36}$/i.test(entry?.uuid ?? '')
      && Array.isArray(entry.capabilities)
      && entry.capabilities.includes('chat'));
    return usable.find(({ uuid }) => uuid === activeId)
      ?? (usable.length === 1 ? usable[0] : null);
  }

  function parsePlan(organization) {
    const type = organization.capabilities.find((entry) =>
      typeof entry === 'string' && /^claude_[a-z_]{1,24}$/.test(entry));
    const tier = text(organization.rate_limit_tier, 64);
    return {
      plan_type: type ?? null,
      rate_limit_tier: tier && /^[a-z0-9_]+$/.test(tier) ? tier : null
    };
  }

  root.AiQuotaDeckClaudeParser = { parseUsage, selectOrganization, parsePlan };
  if (typeof module !== 'undefined') module.exports = root.AiQuotaDeckClaudeParser;
})(globalThis);
