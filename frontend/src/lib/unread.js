const listeners = new Set();
/** Call after reading notifications so the badge updates at once. */
export const unreadChanged = () => listeners.forEach((fn) => fn());
export function onUnreadChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
}
