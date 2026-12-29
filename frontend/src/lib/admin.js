/** PROVIDER_APPLICATION → Provider application */
export const label = (v) => String(v).replaceAll('_', ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase());
export const page = (query) => query.get('page') || 1;
export const reasonField = (name = 'reason', text = 'Reason', required = true) => ({ name, label: text, type: 'textarea', required, minLength: 3, maxLength: 500 });
