/** The area the visitor is browsing in, remembered in this browser. Screen: choose_your_area. */
import { useState, useSyncExternalStore } from 'react';
import { api, store } from '../api/client.js';
import { t, pick } from '../lib/i18n.js';
import { currentPosition } from '../lib/browser.js';
import { Button } from './ui.jsx';
import { btn, IconButton, Ms } from './kit.jsx';
import { showDialog } from './overlays.jsx';

const KEY = 'mawid.area';
const read = () => {
    try {
        return JSON.parse(store.get(KEY)) ?? {};
    } catch {
        return {};
    }
};
// one value for every component that shows or changes it
let current = read();
const listeners = new Set();
const subscribe = (changed) => {
    listeners.add(changed);
    return () => listeners.delete(changed);
};

export const areaName = (area) =>
    area.near ? t('Near me') : area.area ? pick(area.area, area.areaAr) : area.city ? pick(area.city, area.cityAr) : t('All areas');

export function useArea() {
    const area = useSyncExternalStore(subscribe, () => current);
    const remember = (next) => {
        store.set(KEY, JSON.stringify(next));
        current = next;
        listeners.forEach((changed) => changed());
    };
    const choose = async () => {
        const { data: cities } = await api.get('/providers/cities');
        const next = await showDialog((close) => <AreaPicker cities={cities} current={area} choose={close} />, { className: 'screen' });
        if (next) remember(next);
    };
    return [area, choose, remember];
}

const providers = (n) => (n === 1 ? t('1 provider') : t('{n} providers', { n }));

const Radio = ({ checked, onChange, title, count }) => (
    <label className={`area flex items-center justify-between gap-space-sm p-3 rounded-lg cursor-pointer transition-colors ${checked ? 'bg-surface-container-high/60' : 'hover:bg-surface-container-low'}`}>
        <span className="flex items-center gap-space-sm">
            <span className={`w-5 h-5 rounded-full flex items-center justify-center ${checked ? 'bg-primary shadow-inner' : 'bg-surface-container-high'}`}>
                {checked && <span className="w-2 h-2 rounded-full bg-surface-container-lowest" />}
            </span>
            <span className="font-title-md text-title-md text-on-surface">{title}</span>
        </span>
        {count !== undefined && (
            <span className="font-tabular-data text-tabular-data text-primary px-2 py-0.5 rounded-full bg-surface-container-lowest shadow-sm">{providers(count)}</span>
        )}
        <input className="sr-only" type="radio" name="area" checked={checked} onChange={onChange} />
    </label>
);

function AreaPicker({ cities, current, choose }) {
    const [selected, setSelected] = useState(current.near ? {} : current);
    const [open, setOpen] = useState(current.city ?? cities[0]?.city);
    const [filter, setFilter] = useState('');
    // the filter matches the city or area in either language
    const matches = (text, textAr) =>
        [text, textAr].filter(Boolean).some((v) => v.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()));
    const shown = cities
        .map((c) => ({
            ...c,
            areas: matches(c.city, c.cityAr) ? c.areas : c.areas.filter((a) => matches(a.area, a.areaAr)),
        }))
        .filter((c) => matches(c.city, c.cityAr) || c.areas.length);
    const is = (value) => (selected.city ?? '') === (value.city ?? '') && (selected.area ?? '') === (value.area ?? '');
    const label = pick(selected.area, selected.areaAr) || pick(selected.city, selected.cityAr) || t('All areas');

    return (
        <div className="min-h-full flex flex-col bg-surface">
            <header className="sticky top-0 z-10 h-16 px-gutter flex items-center gap-space-sm bg-surface/85 backdrop-blur-xl shadow-[0_1px_8px_rgba(0,0,0,0.04)]">
                <IconButton icon="arrow_back" flip label={t('Close')} onClick={() => choose()} />
                <h2 className="font-title-md text-title-md text-on-surface">{t('Location')}</h2>
            </header>
            <div className="flex-1 flex flex-col gap-space-lg px-margin py-space-md">
                <div className="flex flex-col gap-space-sm">
                    <span className="flex items-center gap-space-xs text-primary font-label-sm text-label-sm uppercase tracking-wider font-semibold">
                        <Ms name="explore" className="text-[18px]" />
                        {t('Location discovery')}
                    </span>
                    <h3 className="font-headline-lg-mobile text-headline-lg-mobile text-on-surface">{t('Where should we look?')}</h3>
                    <p className="font-body-md text-body-md text-on-surface-variant">{t('Choose a city or neighborhood to discover nearby clinics and specialists.')}</p>
                </div>
                <Button
                    className="btn near-me w-full bg-primary text-on-primary rounded-xl p-space-md shadow-md flex items-center gap-space-md text-start active:scale-[0.98] transition-transform"
                    onClick={async () => {
                        const p = await currentPosition();
                        choose({ near: `${p.latitude},${p.longitude}` });
                    }}
                >
                    <span className="w-11 h-11 rounded-full bg-white/20 flex items-center justify-center shrink-0">
                        <Ms name="my_location" />
                    </span>
                    <span>
                        <span className="block font-title-md text-title-md leading-tight">{t('Use my current location')}</span>
                        <span className="block font-body-sm text-body-sm text-on-primary-container mt-0.5">{t('Shows the closest providers first')}</span>
                    </span>
                </Button>
                <div className="flex items-center gap-space-sm">
                    <span className="flex-1 h-px bg-surface-container-highest" />
                    <span className="font-label-sm text-label-sm text-secondary uppercase tracking-widest px-space-xs">{t('Or pick an area')}</span>
                    <span className="flex-1 h-px bg-surface-container-highest" />
                </div>
                <label className="relative flex items-center">
                    <Ms name="search" className="absolute start-3.5 text-secondary text-[22px] pointer-events-none" />
                    <input
                        className="w-full h-11 ps-11 pe-4 bg-surface-container-lowest text-on-surface placeholder:text-outline font-body-md text-body-md rounded-xl shadow-sm"
                        type="search"
                        placeholder={t('Search city or neighborhood...')}
                        aria-label={t('Search city or neighborhood...')}
                        value={filter}
                        onChange={(e) => setFilter(e.target.value)}
                    />
                </label>
                <div className="flex flex-col gap-space-sm">
                    <div className="bg-surface-container-lowest rounded-xl shadow-sm p-1.5">
                        <Radio title={t('All areas')} checked={is({})} onChange={() => setSelected({})} />
                    </div>
                    {shown.map((c) => {
                        const expanded = open === c.city || filter.trim() !== '';
                        return (
                            <div className="bg-surface-container-lowest rounded-xl shadow-sm overflow-hidden" key={c.city}>
                                <button type="button" className="w-full p-space-md flex items-center justify-between text-start hover:bg-surface-container-low transition-colors" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : c.city)}>
                                    <span className="flex items-center gap-space-sm">
                                        <span className="w-9 h-9 rounded-lg bg-surface-container flex items-center justify-center">
                                            <Ms name="location_city" className="text-primary text-[20px]" />
                                        </span>
                                        <span>
                                            <span className="block font-title-md text-title-md text-on-surface">{pick(c.city, c.cityAr)}</span>
                                            <span className="block font-body-sm text-body-sm text-secondary">{providers(c.providersCount)}</span>
                                        </span>
                                    </span>
                                    <Ms name="expand_more" className={`text-secondary text-[20px] transition-transform ${expanded ? 'rotate-180' : ''}`} />
                                </button>
                                {expanded && (
                                    <div className="px-space-md pb-space-md flex flex-col gap-1.5">
                                        <Radio title={t('All of {city}', { city: pick(c.city, c.cityAr) })} count={c.providersCount} checked={is({ city: c.city })} onChange={() => setSelected({ city: c.city, cityAr: c.cityAr })} />
                                        {c.areas.map((a) => (
                                            <Radio key={a.area} title={pick(a.area, a.areaAr)} count={a.providersCount} checked={is({ city: c.city, area: a.area })} onChange={() => setSelected({ city: c.city, cityAr: c.cityAr, area: a.area, areaAr: a.areaAr })} />
                                        ))}
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
                <div className="p-space-md rounded-xl bg-surface-container-low flex items-start gap-space-sm">
                    <Ms name="verified_user" className="text-primary text-[20px] mt-0.5" />
                    <div className="flex-1">
                        <p className="font-label-sm text-label-sm text-on-surface font-semibold">{t('Location privacy')}</p>
                        <p className="font-body-sm text-body-sm text-on-surface-variant mt-0.5">{t('Your location is only used to sort results by distance, and is remembered in this browser.')}</p>
                    </div>
                </div>
            </div>
            <div className="sticky bottom-0 p-space-md bg-surface/90 backdrop-blur-xl">
                <button type="button" className={`confirm-area w-full ${btn.primary}`} onClick={() => choose(selected)}>
                    {t('Confirm location ({name})', { name: label })}
                    <Ms name="arrow_forward" flip className="text-[18px]" />
                </button>
            </div>
        </div>
    );
}
