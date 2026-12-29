import { useCallback, useEffect, useRef, useState } from 'react';
import { ErrorState, Spinner, Button } from './ui.jsx';
import { api } from '../api/client.js';
import { t } from '../lib/i18n.js';

/**
 * Loads a page's data: `load()` runs once when mounted (pages are remounted when the address
 * changes), then `children(data, reload)` renders it. reload() keeps the old data on screen.
 */
/**
 * `quiet` is for extras: nothing is drawn while loading or when it fails. `frame` wraps the
 * loading and error states, for pages whose frame is drawn together with their data.
 */
export default function Load({ load, children, quiet = false, frame = (state) => state }) {
    const [state, setState] = useState({});
    const [version, setVersion] = useState(0);
    const loader = useRef(load);
    loader.current = load;
    // one request per version, also when React runs effects twice in development
    const request = useRef({ version: -1 });
    const waiting = useRef([]);
    const reload = useCallback(
        () =>
            new Promise((resolve) => {
                waiting.current.push(resolve);
                setVersion((v) => v + 1);
            }),
        [],
    );

    useEffect(() => {
        let live = true;
        if (request.current.version !== version) request.current = { version, promise: loader.current() };
        const settle = (next) => {
            if (!live) return;
            setState({ ...next, version });
            waiting.current.splice(0).forEach((resolve) => resolve());
        };
        request.current.promise.then(
            (data) => settle({ data, loaded: true }),
            (error) => {
                console.error(error);
                settle({ error });
            },
        );
        return () => {
            live = false;
        };
    }, [version]);

    if (quiet && !state.loaded) return null;
    if (state.error) return frame(<ErrorState error={state.error} onRetry={reload} />);
    if (!state.loaded) return frame(<Spinner />);
    return children(state.data, reload);
}

/** A keyset-paginated list with "Load more". */
export function CursorList({ path, query, empty, children }) {
    return (
        <Load load={() => api.get(path, query)}>
            {(first) => <Pages first={first} path={path} query={query} empty={empty} render={children} />}
        </Load>
    );
}

function Pages({ first, path, query, empty, render }) {
    const [list, setList] = useState({ items: first.data, cursor: first.meta.nextCursor });
    useEffect(() => setList({ items: first.data, cursor: first.meta.nextCursor }), [first]);
    if (!list.items.length) return empty;
    return (
        <>
            <div className="list flex flex-col gap-space-md">{list.items.map((item) => render(item))}</div>
            {list.cursor && (
                <Button
                    className="btn outline mt-space-md w-full h-11 flex items-center justify-center rounded-xl bg-surface-container-lowest shadow-sm font-label-md text-label-md text-on-surface"
                    onClick={async () => {
                        const next = await api.get(path, { ...query, cursor: list.cursor });
                        setList((l) => ({ items: [...l.items, ...next.data], cursor: next.meta.nextCursor }));
                    }}
                >
                    {t('Load more')}
                </Button>
            )}
        </>
    );
}
