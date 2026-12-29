/** A small history router: enough for this app, with no extra dependency. */
import { useEffect, useSyncExternalStore } from 'react';

const listeners = new Set();
const subscribe = (fn) => {
    listeners.add(fn);
    window.addEventListener('popstate', fn);
    return () => {
        listeners.delete(fn);
        window.removeEventListener('popstate', fn);
    };
};
const snapshot = () => location.pathname + location.search + location.hash;

export function navigate(to, { replace = false } = {}) {
    const url = new URL(to, location.href);
    // `inApp` lets the back arrow know there is a screen of this app to return to
    if (replace) history.replaceState(history.state, '', url);
    else history.pushState({ inApp: true }, '', url);
    listeners.forEach((fn) => fn());
}

/** The current location; components using it re-render when it changes. */
export function useLocation() {
    const href = useSyncExternalStore(subscribe, snapshot);
    const url = new URL(href, location.origin);
    return { path: url.pathname, search: url.search, hash: url.hash, query: url.searchParams };
}

/** `?a=1` of the current page with some parameters changed (empty values are removed). */
export function withQuery(change) {
    const params = new URLSearchParams(location.search);
    for (const [key, value] of Object.entries(change)) {
        if (value) params.set(key, value);
        else params.delete(key);
    }
    return `${location.pathname}?${params}`;
}

export function matchRoute(routes, path) {
    for (const route of routes) {
        const pattern = new RegExp(`^${route.path.replace(/:(\w+)/g, '(?<$1>[^/]+)')}/?$`);
        const found = pattern.exec(path);
        if (found) return { route, params: { ...found.groups } };
    }
    return null;
}

export function Link({ to, children, onClick, disabled, className = '', ...props }) {
    return (
        <a
            {...props}
            href={to}
            className={disabled ? `${className} disabled` : className}
            aria-disabled={disabled || undefined}
            onClick={(event) => {
                onClick?.(event);
                if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                if (disabled) return;
                navigate(to);
                window.scrollTo(0, 0);
            }}
        >
            {children}
        </a>
    );
}

/** Redirect while rendering. */
export function Navigate({ to }) {
    useEffect(() => {
        navigate(to, { replace: true });
    }, [to]);
    return null;
}
