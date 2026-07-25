const TOKEN_KEY = 'agencyOS_auth_token';

export class ApiError extends Error {
  constructor(message, status = 0, code = '') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

function authHeaders() {
  const token = localStorage.getItem(TOKEN_KEY);
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function request(path, options = {}) {
  const headers = {
    Accept: 'application/json',
    ...authHeaders(),
    ...(options.headers || {})
  };
  const init = {
    method: options.method || 'GET',
    credentials: 'same-origin',
    cache: options.cache || 'no-store',
    headers
  };

  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }

  const response = await fetch(path, init);
  const contentType = response.headers.get('content-type') || '';
  let payload = null;
  if (contentType.includes('application/json')) {
    payload = await response.json().catch(() => null);
  } else {
    const text = await response.text().catch(() => '');
    if (text.trim()) payload = { error: text.trim().slice(0, 240) };
  }

  if (!response.ok) {
    throw new ApiError(
      payload?.error || `请求失败（HTTP ${response.status}）`,
      response.status,
      payload?.code || ''
    );
  }
  return payload;
}

export async function loadAdminData() {
  const session = await request('/api/auth/session');
  if (session?.user?.role !== 'gm') {
    throw new ApiError('仅总经理可访问管理后台', 403, 'GM_REQUIRED');
  }

  const [
    statuses,
    arcReference,
    currentMission,
    reports,
    mail,
    users,
    approvals,
    manualTags,
    manualConfig
  ] = await Promise.all([
    request('/api/statuses'),
    request('/api/arc-reference'),
    request('/api/current-mission'),
    request('/api/missions'),
    request('/api/in-mail'),
    request('/api/users'),
    request('/api/agent-approvals'),
    request('/api/manual/tags').catch(() => ({ tags: [] })),
    request('/api/manual/config').catch(() => ({ trackTagSlots: {} }))
  ]);

  return {
    user: session.user,
    statuses,
    arcReference,
    currentMission: currentMission?.mission || null,
    reports: Array.isArray(reports?.missions) ? reports.missions : [],
    mail: Array.isArray(mail?.emails) ? mail.emails : [],
    users: Array.isArray(users?.users) ? users.users : [],
    approvals: Array.isArray(approvals?.requests) ? approvals.requests : [],
    manualTags: Array.isArray(manualTags?.tags) ? manualTags.tags : [],
    manualConfig: manualConfig && typeof manualConfig === 'object' ? manualConfig : {}
  };
}

export function socketAuth() {
  const token = localStorage.getItem(TOKEN_KEY);
  return token ? { token } : {};
}
