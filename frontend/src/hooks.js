import { useSyncExternalStore } from 'react';
import { session } from './api/client.js';
import { getLocale, subscribeLocale } from './lib/i18n.js';

export const useUser = () => useSyncExternalStore(session.subscribe, () => session.user);
export const useLocale = () => useSyncExternalStore(subscribeLocale, getLocale);

/** Whether the window matches a CSS media query, following changes. */
export function useMedia(query) {
    return useSyncExternalStore(
        (changed) => {
            const list = window.matchMedia(query);
            list.addEventListener('change', changed);
            return () => list.removeEventListener('change', changed);
        },
        () => window.matchMedia(query).matches,
    );
}
