import { api, session } from '../../api/client.js';
import Load from '../../components/Load.jsx';
import { HoursEditor, TimeOffSection } from '../../components/availability.jsx';
import { Head } from '../../components/studio.jsx';

export const Hours = ({ user }) => (
    <>
        <Head crumbs={['Operations', 'Working hours']} title="Working hours" subtitle="Customers can only book inside these hours." />
        <Load load={() => api.get(`/providers/${user.id}/working-hours`)}>
            {({ data }) => (
                <HoursEditor
                    hours={data.hours}
                    timezone={data.timezone}
                    onSave={async (hours, timezone) => {
                        await api.put('/providers/me/working-hours', { timezone, hours });
                        session.setUser((await api.get('/me')).data);
                    }}
                />
            )}
        </Load>
    </>
);

export function TimeOff({ user }) {
    return (
        <>
            <Head crumbs={['Operations', 'Time off']} title="Time off & blocked periods" subtitle="Block holidays, conferences and closures. Existing bookings are not cancelled automatically." />
            <Load load={() => api.get('/providers/me/time-off', { from: new Date().toISOString() })}>
                {({ data }, reload) => <TimeOffSection items={data} base="/providers/me/time-off" timezone={user.timezone} reload={reload} />}
            </Load>
        </>
    );
}
