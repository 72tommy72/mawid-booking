/** Toasts and modal dialogs, opened from anywhere and rendered once by <Overlays />. */
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { errorMessage, t } from '../lib/i18n.js';
import { Field, Form, SubmitButton } from './form.jsx';
import { btn, Ms } from './kit.jsx';

let state = { toasts: [], dialogs: [] };
let nextId = 1;
const listeners = new Set();
const update = (change) => {
    state = { ...state, ...change };
    listeners.forEach((fn) => fn());
};
const subscribe = (fn) => {
    listeners.add(fn);
    return () => listeners.delete(fn);
};

export function toast(message, kind = '') {
    const id = nextId++;
    update({ toasts: [...state.toasts, { id, message, kind }] });
    setTimeout(() => update({ toasts: state.toasts.filter((x) => x.id !== id) }), 5000);
}
export function toastError(error) {
    console.error(error);
    toast(errorMessage(error), 'error');
}

/**
 * Open a modal. `render(close)` returns its content. Resolves with the value given to close()
 * (undefined when dismissed).
 */
export function showDialog(render, { className = '', dismissible = true } = {}) {
    return new Promise((resolve) => {
        const id = nextId++;
        const close = (result) => {
            if (!state.dialogs.some((d) => d.id === id)) return;
            update({ dialogs: state.dialogs.filter((d) => d.id !== id) });
            resolve(result);
        };
        update({ dialogs: [...state.dialogs, { id, render, close, className: /photo|drawer/.test(className) ? className : `sheet ${className}`, dismissible }] });
    });
}
export const closeDialogs = () => state.dialogs.forEach((d) => d.close());

/**
 * A modal with a form. `submit(values)` runs the request; the dialog stays open with the error
 * if it fails. `fields` are <Field> props. Resolves true on success, false when dismissed.
 */
export function formDialog({ title, text, fields = [], children, confirm, cancel, icon, note, danger = false, submit }) {
    return showDialog((close) => (
        <Form
            className="flex flex-col gap-space-md p-space-lg"
            onSubmit={async (values) => {
                await submit?.(values);
                close(true);
            }}
        >
            <span className="sm:hidden w-10 h-1 rounded-full bg-outline-variant self-center -mt-2" />
            <div className="flex items-start gap-space-sm">
                {icon && (
                    <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${danger ? 'bg-error-container text-error' : 'bg-primary-fixed text-primary'}`}>
                        <Ms name={icon} />
                    </span>
                )}
                <div className="min-w-0">
                    <h2 className="font-headline-sm text-headline-sm text-on-surface">{title}</h2>
                    {text && <p className="font-body-md text-body-md text-on-surface-variant">{text}</p>}
                </div>
            </div>
            {children}
            {fields.map((f) => (
                <Field key={f.name} {...f} />
            ))}
            {note && (
                <p className="flex items-start gap-space-sm rounded-xl bg-surface-container p-space-sm font-body-sm text-body-sm text-on-surface">
                    <Ms name="info" className="text-[18px] text-primary" />
                    {note}
                </p>
            )}
            <div className="flex flex-col gap-space-sm sm:flex-row-reverse">
                <SubmitButton className={`sm:flex-1 ${danger ? btn.danger : btn.primary}`}>{confirm ?? t('Save')}</SubmitButton>
                <button type="button" className={`sm:flex-1 ${btn.soft}`} onClick={() => close()}>
                    {cancel ?? t('Close')}
                </button>
            </div>
        </Form>
    )).then(Boolean);
}
export const confirmDialog = (options) => formDialog({ confirm: t('Confirm'), ...options });

function Dialog({ dialog }) {
    const ref = useRef(null);
    useEffect(() => {
        if (!ref.current.open) ref.current.showModal();
    }, []);
    return (
        <dialog
            ref={ref}
            className={dialog.className}
            onCancel={(event) => {
                event.preventDefault();
                if (dialog.dismissible) dialog.close();
            }}
            // the browser may close it anyway (Escape pressed twice): show it again if it must stay
            onClose={() => (dialog.dismissible ? dialog.close() : ref.current?.showModal())}
        >
            {dialog.render(dialog.close)}
        </dialog>
    );
}

export function Overlays() {
    const { toasts, dialogs } = useSyncExternalStore(subscribe, () => state);
    return (
        <>
            {dialogs.map((d) => (
                <Dialog key={d.id} dialog={d} />
            ))}
            <div id="toasts" aria-live="polite" className="fixed bottom-24 inset-x-0 z-[100] flex flex-col items-center gap-space-sm px-margin pointer-events-none">
                {toasts.map((x) => (
                    <div key={x.id} className={`toast ${x.kind} max-w-sm px-space-md py-3 rounded-xl shadow-lg font-label-md text-label-md ${x.kind === 'error' ? 'bg-error text-on-error' : 'bg-inverse-surface text-inverse-on-surface'}`}>
                        {x.message}
                    </div>
                ))}
            </div>
        </>
    );
}
