/**
 * Forms are uncontrolled: values are read from the DOM on submit. <Form> handles the busy state,
 * prevents double submits and shows the API's field errors next to their inputs.
 */
import { createContext, useContext, useRef, useState } from 'react';
import { errorMessage } from '../lib/i18n.js';
import { Banner } from './ui.jsx';
import { btn } from './kit.jsx';

const FormContext = createContext({ busy: false, fieldErrors: {}, formError: null });

/** Checkboxes → booleans, number inputs → numbers (blank → undefined), text trimmed. */
function formValues(form) {
    const values = {};
    for (const el of form.elements) {
        if (!el.name) continue;
        if (el.type === 'checkbox') values[el.name] = el.checked;
        else if (el.type === 'radio') {
            if (el.checked) values[el.name] = el.value;
        } else if (el.type === 'number') values[el.name] = el.value === '' ? undefined : Number(el.value);
        else if (el.type === 'file') values[el.name] = el.files[0];
        else if (el.type === 'password') values[el.name] = el.value;
        else values[el.name] = el.value.trim();
    }
    return values;
}

/** Splits an API error into messages for fields this form has, and one for the rest. */
function readError(error, form) {
    const fieldErrors = {};
    const rest = [];
    if (error.code === 'VALIDATION_ERROR' && Array.isArray(error.details)) {
        for (const d of error.details) {
            const name = String(d.path).split('.')[0];
            if (form.elements.namedItem(name)) fieldErrors[name] = d.message;
            else rest.push(`${d.path}: ${d.message}`);
        }
        if (!rest.length && Object.keys(fieldErrors).length) return { fieldErrors, formError: null };
    }
    return { fieldErrors, formError: rest.length ? rest.join(' · ') : errorMessage(error) };
}

export function Form({ onSubmit, children, ...props }) {
    const [status, setStatus] = useState({ busy: false, fieldErrors: {}, formError: null });
    const busy = useRef(false);
    return (
        <FormContext.Provider value={status}>
            <form
                {...props}
                onSubmit={async (event) => {
                    event.preventDefault();
                    if (busy.current) return;
                    busy.current = true;
                    const form = event.currentTarget;
                    const values = formValues(form);
                    setStatus({ busy: true, fieldErrors: {}, formError: null });
                    try {
                        await onSubmit(values, form);
                        setStatus({ busy: false, fieldErrors: {}, formError: null });
                    } catch (error) {
                        console.error(error);
                        setStatus({ busy: false, ...readError(error, form) });
                    } finally {
                        busy.current = false;
                    }
                }}
            >
                {children}
            </form>
        </FormContext.Provider>
    );
}

/** The form's own error, for forms whose submit button sits elsewhere (`form="<id>"`). */
export function FormError() {
    const { formError } = useContext(FormContext);
    return formError ? (
        <div className="form-error w-full basis-full">
            <Banner kind="error">{formError}</Banner>
        </div>
    ) : null;
}

export function SubmitButton({ className = btn.primary, children }) {
    const { busy } = useContext(FormContext);
    return (
        <>
            <FormError />
            <button type="submit" className={busy ? `${className} busy` : className} aria-busy={busy}>
                {children}
            </button>
        </>
    );
}

const control =
    'input w-full rounded-xl bg-surface-container-lowest [dialog_&]:bg-surface-container-low text-on-surface font-body-md text-body-md placeholder:text-outline shadow-sm focus:bg-surface-container-low transition-colors aria-invalid:ring-1 aria-invalid:ring-error';

/** The API's message for one field of the surrounding form. */
export const useFieldError = (name) => useContext(FormContext).fieldErrors[name];

/** One labelled control. `value` is the initial value. */
export function Field({ name, label, type = 'text', value, options, hint, presets, ...props }) {
    const error = useContext(FormContext).fieldErrors[name];
    if (type === 'checkbox') {
        return (
            <label className="check flex items-start gap-space-sm font-label-md text-label-md text-on-surface cursor-pointer">
                <input type="checkbox" name={name} defaultChecked={Boolean(value)} className="w-5 h-5 shrink-0 accent-primary" {...props} />
                <span>
                    {label}
                    {hint && <span className="block font-body-sm text-body-sm text-on-surface-variant">{hint}</span>}
                </span>
            </label>
        );
    }
    const common = {
        name,
        defaultValue: value ?? '',
        'aria-invalid': error ? true : undefined,
        ...props,
        className: `${control} ${type === 'textarea' ? 'p-3 min-h-24' : 'h-11 px-4'}`,
    };
    return (
        <label className="field flex flex-col gap-1.5 min-w-0">
            <span className="font-label-md text-label-md text-on-surface font-semibold">{label}</span>
            {presets && (
                <span className="presets flex flex-wrap gap-1.5">
                    {presets.map((text) => (
                        <button
                            type="button"
                            key={text}
                            className="rounded-full bg-surface-container px-3 py-1 font-label-sm text-label-sm text-on-surface hover:bg-primary-fixed"
                            onClick={(e) => {
                                const area = e.currentTarget.closest('label').querySelector('textarea, input');
                                area.value = text;
                                area.focus();
                            }}
                        >
                            {text}
                        </button>
                    ))}
                </span>
            )}
            {type === 'select' ? (
                <select {...common}>
                    {options.map(([v, text]) => (
                        <option key={v} value={v}>
                            {text}
                        </option>
                    ))}
                </select>
            ) : type === 'textarea' ? (
                <textarea {...common} />
            ) : (
                <input type={type} {...common} />
            )}
            {error && <span className="error-text font-body-sm text-body-sm text-error">{error}</span>}
            {hint && <small className="font-body-sm text-body-sm text-on-surface-variant">{hint}</small>}
        </label>
    );
}
