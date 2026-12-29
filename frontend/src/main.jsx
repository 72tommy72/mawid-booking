import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { Spinner } from './components/ui.jsx';
import { session, store } from './api/client.js';
import { getLocale, setLocale } from './lib/i18n.js';
import './fonts.css';
import './styles.css';

setLocale(getLocale());

// A photo whose file is gone (an image deleted from storage, or the demo photos never uploaded)
// hides itself: the container keeps its shape and colour instead of showing a broken-image icon.
document.addEventListener(
    'error',
    (event) => {
        if (event.target instanceof HTMLImageElement) event.target.classList.add('photo-missing');
    },
    true,
);
const root = createRoot(document.getElementById('root'));
root.render(<Spinner />);

// restore the session from the refresh cookie before the first page decides who is looking
session.restore().then(() => {
    if (session.user && !store.get('mawid.locale')) setLocale(session.user.locale);
    root.render(
        <StrictMode>
            <App />
        </StrictMode>,
    );
});
