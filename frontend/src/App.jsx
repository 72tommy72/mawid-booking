import { useEffect } from 'react';
import { session } from './api/client.js';
import { useLocale, useUser } from './hooks.js';
import { matchRoute, navigate, Navigate, useLocation } from './router.jsx';
import { Studio } from './components/studio.jsx';
import { Screen } from './components/kit.jsx';
import { ErrorState } from './components/ui.jsx';
import { closeDialogs, Overlays } from './components/overlays.jsx';
import { routes } from './routes.js';

export default function App() {
    const user = useUser();
    const locale = useLocale();
    const { path, search, query } = useLocation();
    const match = matchRoute(routes, path);
    const route = match?.route;

    useEffect(() => {
        closeDialogs();
    }, [path, search]);
    useEffect(
        () =>
            session.subscribe((reason) => {
                if (reason === 'expired') navigate('/session-expired', { replace: true });
            }),
        [],
    );

    let content;
    let blocked = null;
    if (!route) blocked = { status: 404, code: 'NOT_FOUND' };
    else if (route.auth && !user) content = <Navigate to={`/login?next=${encodeURIComponent(path + search)}`} />;
    else if (route.role && user.role !== route.role) blocked = { status: 403, code: 'FORBIDDEN' };
    else {
        const Page = route.page;
        content = <Page params={match.params} query={query} path={path} user={user} />;
    }
    if (blocked) {
        content = (
            <Screen title="Mawid" back="/">
                <ErrorState error={blocked} />
            </Screen>
        );
    }
    // remounted when the address or the language changes, so every page loads fresh data
    const key = `${locale} ${user?.id} ${path}${search}`;
    const area = route?.area && user?.role === route.role ? route.area : null;
    return (
        <>
            {area && !blocked ? (
                <Studio area={area} path={path}>
                    <div className="flex min-w-0 flex-col gap-space-lg" key={key}>
                        {content}
                    </div>
                </Studio>
            ) : (
                <div key={key}>{content}</div>
            )}
            <Overlays />
        </>
    );
}
