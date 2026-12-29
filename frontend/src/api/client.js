/** The only place that talks to the backend: session, token refresh, errors. */
import { getLocale } from '../lib/i18n.js';

const BASE = '/api/v1';
const FLAG = 'mawid.signedIn';
let accessToken = null;
let currentUser = null;
let refreshing = null;
const listeners = new Set();

export const store = {
    get(key) { try { return localStorage.getItem(key); } catch { return null; } },
    set(key, value) {
        try {
            if (value === null || value === undefined) localStorage.removeItem(key);
            else localStorage.setItem(key, value);
        } catch { /* storage unavailable: preferences are not remembered */ }
    },
};

export class ApiError extends Error {
    constructor(status, error = {}, retryAfter) {
        super(error.message || `HTTP ${status}`);
        this.status = status;
        this.code = error.code || 'UNKNOWN';
        this.details = error.details;
        this.requestId = error.requestId;
        this.retryAfter = retryAfter;
    }
}

const emit = (reason) => listeners.forEach((fn) => fn(reason));

export const session = {
    get user() { return currentUser; },
    get signedIn() { return Boolean(accessToken); },
    /** For React's useSyncExternalStore. Listeners also get the reason of the change. */
    subscribe(fn) {
        listeners.add(fn);
        return () => listeners.delete(fn);
    },
    /** Apply a Session answer (login, 2FA, refresh). */
    start(data) {
        accessToken = data.accessToken;
        // a token refresh must not re-render the app when the account did not change
        if (JSON.stringify(currentUser) !== JSON.stringify(data.user)) currentUser = data.user;
        store.set(FLAG, '1');
        emit('user');
    },
    setUser(user) { currentUser = user; emit('user'); },
    end(reason = 'signed-out') {
        const had = Boolean(accessToken);
        accessToken = null;
        currentUser = null;
        store.set(FLAG, null);
        if (had) emit(reason);
    },
    /** On page load: restore the session from the refresh cookie. */
    async restore() {
        if (store.get(FLAG)) await refresh().catch(() => {});
    },
};

async function send(method, path, { body, query, headers = {} } = {}) {
    const url = new URL(BASE + path, location.origin);
    for (const [k, v] of Object.entries(query ?? {})) {
        if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
    }
    const init = { method, headers: { 'Accept-Language': getLocale(), ...headers }, credentials: 'same-origin' };
    if (accessToken) init.headers.Authorization = `Bearer ${accessToken}`;
    if (body instanceof FormData) init.body = body;
    else if (body !== undefined) {
        init.headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(body);
    }
    let res;
    try {
        res = await fetch(url, init);
    } catch {
        throw new ApiError(0, { code: 'NETWORK_ERROR', message: 'Network error' });
    }
    if (res.status === 204) return { data: null };
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new ApiError(res.status, json?.error, Number(res.headers.get('retry-after')) || undefined);
    if (!json) throw new ApiError(res.status, { code: 'BAD_RESPONSE', message: 'Unexpected response' });
    return json;
}

/**
 * Rotate the refresh token. Only one rotation may run at a time, across tabs too: sending an
 * already used token makes the API revoke the whole session (REFRESH_TOKEN_REUSED).
 */
function refresh() {
    const rotate = async () => {
        try {
            const { data } = await send('POST', '/auth/refresh', { body: {} });
            session.start(data);
        } catch (e) {
            if (e.status === 401 || e.status === 403) session.end('expired');
            throw e;
        }
    };
    refreshing ??= (navigator.locks ? navigator.locks.request('mawid.refresh', rotate) : rotate())
        .finally(() => { refreshing = null; });
    return refreshing;
}

const SESSION_OVER = new Set(['ACCOUNT_DISABLED', 'UNAUTHORIZED']);
const STALE_TOKEN = new Set(['TOKEN_EXPIRED', 'INVALID_TOKEN']);

async function call(method, path, options) {
    const tokenUsed = accessToken;
    try {
        return await send(method, path, options);
    } catch (e) {
        if (e.status !== 401 || !tokenUsed) throw e;
        if (STALE_TOKEN.has(e.code)) {
            if (accessToken === tokenUsed) await refresh();
            return send(method, path, options);
        }
        if (SESSION_OVER.has(e.code)) session.end('expired');
        throw e;
    }
}

/** Each returns the whole envelope: `{ data, meta? }`. */
export const api = {
    get: (path, query) => call('GET', path, { query }),
    post: (path, body, headers) => call('POST', path, { body, headers }),
    put: (path, body) => call('PUT', path, { body }),
    patch: (path, body) => call('PATCH', path, { body }),
    del: (path, body, query) => call('DELETE', path, { body, query }),
};

/** All pages of an offset-paginated list (small lists such as a provider's own services). */
export async function allPages(path, query = {}) {
    const items = [];
    for (let page = 1; page <= 20; page++) {
        const { data, meta } = await api.get(path, { ...query, page, limit: 50 });
        items.push(...data);
        if (!meta || page >= meta.totalPages) break;
    }
    return items;
}

const keys = new Map();
/**
 * POST with an Idempotency-Key: a retry of the same intent (same path and body) after a network
 * failure or a 5xx reuses the key, so it cannot book or refund twice.
 */
export async function postOnce(path, body) {
    const intent = `${currentUser?.id} ${path} ${JSON.stringify(body ?? null)}`;
    if (!keys.has(intent)) {
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        keys.set(intent, Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(''));
    }
    try {
        const result = await api.post(path, body, { 'Idempotency-Key': keys.get(intent) });
        keys.delete(intent);
        return result;
    } catch (e) {
        const retryable = e.status === 0 || e.status >= 500 || e.code === 'IDEMPOTENCY_IN_PROGRESS';
        if (!retryable) keys.delete(intent);
        throw e;
    }
}
