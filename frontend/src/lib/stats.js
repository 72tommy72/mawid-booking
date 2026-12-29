import { money } from './format.js';

export const percent = (v) => (v === null || v === undefined ? '—' : `${Math.round(v * 1000) / 10}%`);
export const revenue = (list) => (list.length ? list.map((r) => money(r.amount, r.currency)).join(' + ') : money(0));
export const periodQuery = (days) => {
    const to = new Date();
    return { from: new Date(to - days * 86400000).toISOString(), to: to.toISOString() };
};
export const PERIODS = [['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['365', 'Last year']];
export const periodOf = (query) => (PERIODS.some(([v]) => v === query.get('days')) ? query.get('days') : '30');
