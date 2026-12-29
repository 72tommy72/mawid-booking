/** Screens: business_profile, calendar_sync, getting_started_as_a_provider. */
import { useState } from 'react';
import { api } from '../../api/client.js';
import { Link } from '../../router.jsx';
import { ago, date } from '../../lib/format.js';
import { currentPosition } from '../../lib/browser.js';
import { myServices } from '../../lib/services.js';
import Load from '../../components/Load.jsx';
import { Button } from '../../components/ui.jsx';
import { Field, Form, SubmitButton } from '../../components/form.jsx';
import { confirmDialog, toast } from '../../components/overlays.jsx';
import { Img, MapPreview, Ms } from '../../components/kit.jsx';
import { Head, Note, panel, Panel, Pill, sbtn } from '../../components/studio.jsx';

export function BusinessProfile({ user }) {
    return (
        <Load load={() => Promise.all([api.get('/providers/me/profile'), api.get('/providers/cities'), api.get(`/providers/${user.id}`).then((r) => r.data, () => null)])}>
            {([{ data: p }, { data: cities }, publicPage], reload) => <ProfileForm profile={p} cities={cities} publicPage={publicPage} reload={reload} user={user} />}
        </Load>
    );
}

const fields = (p) => ({ ...p, latitude: p.location?.latitude ?? '', longitude: p.location?.longitude ?? '' });

function ProfileForm({ profile: p, cities, publicPage, user }) {
    const areas = [...new Set(cities.flatMap((c) => c.areas.map((a) => a.area)))];
    // the preview and the strength meter follow what is typed
    const [draft, setDraft] = useState(() => fields(p));
    const follow = (e) => e.target.name && setDraft((d) => ({ ...d, [e.target.name]: e.target.value }));
    const located = draft.latitude !== '' && draft.longitude !== '';
    const location = located ? { latitude: Number(draft.latitude), longitude: Number(draft.longitude) } : null;
    const checks = [
        ['Business name', draft.businessName], ['About', draft.bio], ['Phone', draft.contactPhone],
        ['City and area', draft.city && draft.area], ['Address', draft.addressLine], ['Map location', located],
    ];
    const strength = Math.round((checks.filter(([, ok]) => ok).length / checks.length) * 100);
    const reset = () => {
        document.getElementById('business-profile').reset();
        setDraft(fields(p));
    };
    const actions = (
        <>
            <button type="button" className={sbtn.soft} onClick={reset}>
                <Ms name="undo" className="text-[18px]" />
                Discard changes
            </button>
            <button type="submit" form="business-profile" className={sbtn.primary}>
                <Ms name="check" className="text-[18px]" />
                Save changes
            </button>
        </>
    );
    return (
        <>
            <Head crumbs={['Marketing', 'Business profile']} title="Business profile" subtitle="Your public name, location and contact details.">
                {actions}
            </Head>
            <div className="grid grid-cols-1 items-start gap-space-lg xl:grid-cols-[minmax(0,1fr)_340px]">
                <div onInput={follow} className="min-w-0">
                    <Form
                        id="business-profile"
                        className="flex flex-col gap-space-lg"
                        onSubmit={async ({ latitude, longitude, businessName, ...rest }) => {
                            const lat = latitude === '' ? undefined : latitude;
                            const lng = longitude === '' ? undefined : longitude;
                            if ((lat === undefined) !== (lng === undefined)) throw { code: 'CUSTOM', message: 'Give both latitude and longitude, or neither' };
                            const nullable = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, v || null]));
                            await api.patch('/providers/me/profile', { businessName, ...nullable, location: lat === undefined ? null : { latitude: lat, longitude: lng } });
                            toast('Saved');
                        }}
                    >
                        <Panel title="Basic information" icon="storefront" subtitle="Shown in search results and on your page">
                            <Field name="businessName" label="Business name" value={p.businessName} required minLength={2} maxLength={120} />
                            <Field name="bio" label="About" type="textarea" value={p.bio} maxLength={2000} hint={`${(draft.bio ?? '').length} / 2000`} />
                            <Field name="contactPhone" label="Public phone" type="tel" value={p.contactPhone} />
                        </Panel>
                        <Panel title="Location" icon="location_on" subtitle="Where customers visit you">
                            <div className="grid grid-cols-1 gap-space-md md:grid-cols-2">
                                <Field name="city" label="City" value={p.city} list="cities" />
                                <Field name="area" label="Area" value={p.area} list="areas" />
                            </div>
                            <datalist id="cities">
                                {cities.map((c) => (
                                    <option key={c.city} value={c.city} />
                                ))}
                            </datalist>
                            <datalist id="areas">
                                {areas.map((a) => (
                                    <option key={a} value={a} />
                                ))}
                            </datalist>
                            <Field name="addressLine" label="Street address" value={p.addressLine} maxLength={200} />
                            <div className="grid grid-cols-1 items-end gap-space-md md:grid-cols-[1fr_1fr_auto]">
                                <Field name="latitude" label="Latitude" type="number" step="any" min={-90} max={90} value={p.location?.latitude} />
                                <Field name="longitude" label="Longitude" type="number" step="any" min={-180} max={180} value={p.location?.longitude} />
                                <Button
                                    className={`${sbtn.tint} !h-11`}
                                    onClick={async () => {
                                        const here = await currentPosition();
                                        const form = document.getElementById('business-profile');
                                        form.elements.latitude.value = here.latitude;
                                        form.elements.longitude.value = here.longitude;
                                        setDraft((d) => ({ ...d, ...here }));
                                    }}
                                >
                                    <Ms name="my_location" className="text-[18px]" />
                                    Use my location
                                </Button>
                            </div>
                            {location && <MapPreview location={location} className="h-56" />}
                            <Note icon="info">Without a map location you don't appear in “near me” searches.</Note>
                            <div className="flex justify-end">
                                <SubmitButton className={sbtn.primary}>
                                    <Ms name="save" className="text-[18px]" />
                                    Save
                                </SubmitButton>
                            </div>
                        </Panel>
                    </Form>
                </div>
                <aside className="flex flex-col gap-space-md">
                    <div className={`preview flex flex-col gap-space-sm p-space-md ${panel}`}>
                        <p className="flex items-center gap-2 font-label-md text-label-md">
                            <Ms name="visibility" className="text-[18px] text-primary" />
                            Live public preview
                        </p>
                        <Img src={publicPage?.avatar?.url} icon="storefront" className="aspect-[16/9] w-full rounded-xl" />
                        <h2 className="font-title-md text-title-md">{draft.businessName || user.name}</h2>
                        <p className="font-body-sm text-body-sm text-on-surface-variant">{[draft.area, draft.city].filter(Boolean).join(', ') || 'No area yet'}</p>
                        {publicPage?.rating?.count > 0 && (
                            <p className="font-body-sm text-body-sm">
                                ★ {publicPage.rating.average.toFixed(1)} ({publicPage.rating.count} reviews)
                            </p>
                        )}
                        {draft.bio && <p dir="auto" className="line-clamp-3 font-body-sm text-body-sm">{draft.bio}</p>}
                        {draft.contactPhone && <p dir="ltr" className="font-label-md text-label-md">{draft.contactPhone}</p>}
                        <Link className={sbtn.tint} to={`/providers/${user.id}`}>
                            View public page
                        </Link>
                    </div>
                    <div className={`flex flex-col gap-space-sm p-space-md ${panel}`}>
                        <div className="flex justify-between font-title-md text-title-md">
                            Profile strength <span className="text-primary">{strength}%</span>
                        </div>
                        <span className="h-2 rounded-full bg-surface-container-high">
                            <span className="block h-full rounded-full bg-primary" style={{ width: `${strength}%` }} />
                        </span>
                        <ul className="grid grid-cols-2 gap-1 font-body-sm text-body-sm">
                            {checks.map(([label, ok]) => (
                                <li key={label} className={`flex items-center gap-1 ${ok ? '' : 'text-on-surface-variant'}`}>
                                    <Ms name={ok ? 'check_circle' : 'radio_button_unchecked'} className={`text-[16px] ${ok ? 'text-tertiary' : ''}`} />
                                    {label}
                                </li>
                            ))}
                        </ul>
                    </div>
                </aside>
            </div>
        </>
    );
}

const GUIDES = {
    google: ['Google Calendar', [['Open Google Calendar', 'Use a computer browser.'], ['Add from URL', 'Next to “Other calendars” press +, then “From URL”.'], ['Paste and confirm', 'Paste your link and press “Add calendar”.']]],
    apple: ['Apple Calendar', [['Open Calendar', 'On a Mac or iPhone.'], ['New subscription', 'Choose “New Calendar Subscription”.'], ['Paste and subscribe', 'Paste your link and confirm.']]],
    outlook: ['Outlook', [['Open Outlook calendar', 'On the web.'], ['Add calendar', 'Choose “Subscribe from web”.'], ['Paste and import', 'Paste your link, name it and save.']]],
};

export function CalendarSync() {
    // the link is only returned when it is created
    const [feed, setFeed] = useState(null);
    const [guide, setGuide] = useState('google');
    return (
        <>
            <Head crumbs={['Operations', 'Calendar sync']} title="Calendar sync" subtitle="See your bookings in Google Calendar, Apple Calendar or Outlook." />
            <Load load={() => api.get('/providers/me/calendar-feed')}>
                {({ data: status }, reload) => {
                    const create = async () => {
                        if (status.active && !(await confirmDialog({ icon: 'autorenew', title: 'Get a new link?', text: 'The old link stops working.', confirm: 'Get a new link' }))) return;
                        const { data } = await api.post('/providers/me/calendar-feed');
                        setFeed(data);
                        await reload();
                    };
                    return (
                        <div className="calendar card flex max-w-3xl flex-col gap-space-lg">
                            <Panel
                                title="Private calendar link"
                                icon="link"
                                action={<Pill tone={status.active ? 'green' : 'grey'}>{status.active ? 'Active' : 'Off'}</Pill>}
                            >
                                <p className="font-body-md text-body-md">Subscribed calendars update when bookings are made, moved or cancelled.</p>
                                {feed ? (
                                    <div className="flex flex-col gap-space-sm rounded-xl bg-surface-container-low p-space-md">
                                        <p className="font-label-sm text-label-sm uppercase tracking-wider text-on-surface-variant">Your subscription address</p>
                                        <input className="code w-full rounded-lg bg-surface-container-lowest p-space-sm font-body-sm text-body-sm" dir="ltr" readOnly value={feed.url} aria-label="Calendar link" onFocus={(e) => e.target.select()} />
                                        <div className="flex flex-wrap gap-space-sm">
                                            <button type="button" className={sbtn.smallPrimary} onClick={() => navigator.clipboard?.writeText(feed.url).then(() => toast('Copied'))}>
                                                <Ms name="content_copy" className="text-[16px]" />
                                                Copy link
                                            </button>
                                            {feed.webcalUrl.startsWith('webcal:') && (
                                                <a className={sbtn.small} href={feed.webcalUrl}>
                                                    <Ms name="open_in_new" className="text-[16px]" />
                                                    Open in calendar app
                                                </a>
                                            )}
                                        </div>
                                        <Note tone="amber" icon="shield">Copy it now, it is shown once. Treat it like a password: anyone with it can see your schedule.</Note>
                                    </div>
                                ) : (
                                    <Note icon="shield">{status.active ? 'The link is shown only when it is created. Get a new one if you lost it.' : 'No link yet. Create one to start.'}</Note>
                                )}
                                {status.active && (
                                    <dl className="grid grid-cols-2 gap-space-md">
                                        <div className="rounded-xl bg-surface-container-low p-space-md">
                                            <dt className="font-body-sm text-body-sm text-on-surface-variant">Created</dt>
                                            <dd className="font-title-md text-title-md">{date(status.createdAt)}</dd>
                                        </div>
                                        <div className="rounded-xl bg-surface-container-low p-space-md">
                                            <dt className="font-body-sm text-body-sm text-on-surface-variant">Last read by a calendar</dt>
                                            <dd className="font-title-md text-title-md">{status.lastFetchedAt ? ago(status.lastFetchedAt) : 'Not yet'}</dd>
                                        </div>
                                    </dl>
                                )}
                                <div className="flex flex-wrap gap-space-sm">
                                    <Button className={status.active ? sbtn.tint : sbtn.primary} onClick={create}>
                                        <Ms name="autorenew" className="text-[18px]" />
                                        {status.active ? 'Get a new link' : 'Create link'}
                                    </Button>
                                    {status.active && (
                                        <Button
                                            className={sbtn.dangerSoft}
                                            onClick={async () => {
                                                if (!(await confirmDialog({ icon: 'link_off', title: 'Turn off the calendar feed?', text: 'Subscribed calendars stop updating.', confirm: 'Turn off', danger: true }))) return;
                                                await api.del('/providers/me/calendar-feed');
                                                setFeed(null);
                                                await reload();
                                            }}
                                        >
                                            <Ms name="link_off" className="text-[18px]" />
                                            Turn off calendar feed
                                        </Button>
                                    )}
                                </div>
                            </Panel>
                            <Panel title="Set it up" icon="menu_book">
                                <div className="flex flex-wrap gap-1 rounded-xl bg-surface-container-low p-1" role="tablist">
                                    {Object.entries(GUIDES).map(([id, [name]]) => (
                                        <button key={id} type="button" role="tab" aria-selected={guide === id} className={`flex-1 rounded-lg px-3 py-2 font-label-md text-label-md ${guide === id ? 'bg-primary-container text-on-primary' : ''}`} onClick={() => setGuide(id)}>
                                            {name}
                                        </button>
                                    ))}
                                </div>
                                <ol className="grid grid-cols-1 gap-space-md md:grid-cols-3">
                                    {GUIDES[guide][1].map(([title, text], i) => (
                                        <li key={title} className="rounded-xl bg-surface-container-low p-space-md">
                                            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary-fixed font-label-md text-label-md text-primary">{i + 1}</span>
                                            <p className="pt-space-sm font-label-md text-label-md font-bold">{title}</p>
                                            <p className="font-body-sm text-body-sm text-on-surface-variant">{text}</p>
                                        </li>
                                    ))}
                                </ol>
                            </Panel>
                        </div>
                    );
                }}
            </Load>
        </>
    );
}

export function Setup({ user }) {
    return (
        <Load load={() => Promise.all([myServices(), api.get(`/providers/${user.id}/working-hours`)])}>
            {([services, { data: hours }]) => {
                const steps = [
                    { done: Boolean(user.timezone), icon: 'public', title: 'Set your time zone', text: user.timezone, href: '/provider/hours', action: 'Change time zone' },
                    { done: hours.hours.length > 0, icon: 'schedule', title: 'Add your working hours', text: 'Your weekly opening hours decide which times can be booked.', href: '/provider/hours', action: 'Set hours' },
                    { done: services.length > 0, icon: 'auto_awesome', title: 'Publish your first service', text: 'Add its name, duration, buffer and price.', href: '/provider/services/new', action: 'Create service' },
                ];
                const done = steps.filter((s) => s.done).length;
                const current = steps.findIndex((s) => !s.done);
                return (
                    <div className="setup mx-auto flex w-full max-w-2xl flex-col gap-space-md">
                        <div>
                            <Pill tone="blue">New provider setup</Pill>
                            <h1 className="pt-space-sm font-headline-lg text-headline-lg">Welcome, {user.name.split(' ')[0]} — let's get you bookable</h1>
                            <p className="font-body-md text-body-md text-on-surface-variant">Complete these steps to open your calendar for bookings.</p>
                        </div>
                        <div className={`flex flex-col gap-space-sm p-space-md ${panel}`}>
                            <div className="flex items-center justify-between">
                                <h2 className="font-title-md text-title-md">Your setup progress</h2>
                                <Pill tone="blue" dot={false}>
                                    {done} of {steps.length} done
                                </Pill>
                            </div>
                            <span className="h-2 rounded-full bg-surface-container-high" role="progressbar" aria-valuenow={done} aria-valuemax={steps.length}>
                                <span className="block h-full rounded-full bg-primary" style={{ width: `${(done / steps.length) * 100}%` }} />
                            </span>
                        </div>
                        {steps.map((s, i) => (
                            <article key={s.title} className={`step card flex gap-space-md p-space-md ${panel} ${i === current ? 'border-s-4 border-primary' : ''}`}>
                                <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full ${s.done ? 'bg-tertiary-fixed text-tertiary' : 'bg-primary-fixed text-primary'}`}>
                                    <Ms name={s.done ? 'check_circle' : s.icon} />
                                </span>
                                <div className="flex min-w-0 flex-1 flex-col gap-space-sm">
                                    <div className="flex items-center justify-between">
                                        <span className="font-label-md text-label-md text-on-surface-variant">Step {i + 1}</span>
                                        <Pill tone={s.done ? 'green' : i === current ? 'blue' : 'grey'}>{s.done ? 'Completed' : i === current ? 'In progress' : 'Upcoming'}</Pill>
                                    </div>
                                    <h3 className="font-headline-sm text-headline-sm">{s.title}</h3>
                                    <p className="font-body-sm text-body-sm text-on-surface-variant">{s.text}</p>
                                    <Link className={`${i === current ? sbtn.primary : s.done ? sbtn.soft : sbtn.tint} !h-11 self-stretch`} to={s.href}>
                                        {s.action}
                                        <Ms name="arrow_forward" className="text-[18px]" />
                                    </Link>
                                </div>
                            </article>
                        ))}
                        <Note icon="lightbulb" title="How bookings work in Mawid">
                            Customers see only the times inside your working hours, minus time off and existing bookings.
                        </Note>
                        <Link className={`${sbtn.tint} !h-12`} to={`/providers/${user.id}`}>
                            <Ms name="visibility" className="text-[18px]" />
                            Preview how customers see your profile
                        </Link>
                    </div>
                );
            }}
        </Load>
    );
}
