import { api, session } from '../api/client.js';
import { Link } from '../router.jsx';
import { setLocale } from '../lib/i18n.js';
import { Button } from './ui.jsx';

export const Brand = ({ to = '/' }) => (
    <Link to={to} className="flex items-center gap-2">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary font-headline-sm text-headline-sm font-bold text-on-primary">M</span>
        <span className="font-headline-sm text-headline-sm font-bold tracking-tight text-on-surface">Mawid</span>
    </Link>
);

/** Switches between English and Arabic; emails and notifications follow the account's language. */
export function LanguageButton({ className = '' }) {
    const arabic = document.documentElement.lang === 'ar';
    return (
        <Button
            className={`btn language rounded-full px-3 py-1.5 font-label-sm text-label-sm text-on-surface-variant hover:bg-surface-container-low ${className}`}
            onClick={async () => {
                setLocale(arabic ? 'en' : 'ar');
                if (session.user) session.setUser((await api.patch('/me', { locale: arabic ? 'en' : 'ar' })).data);
            }}
        >
            {arabic ? 'English' : 'العربية'}
        </Button>
    );
}
