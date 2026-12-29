import { config } from '../config/env';
import { DEFAULT_LOCALE, formatDate, formatWhen, Locale, type LocaleCode } from '../i18n/locale';
import type { OutgoingEmail } from './mailer';

/**
 * Every email and in-app notice, in English and Arabic. Each message is written once per language
 * as lines with emphasis markers; `render` turns them into an HTML email (escaped, right-to-left
 * for Arabic), its plain-text part, or an in-app notice, so the channels never say different things.
 */

export function escapeHtml(value: string): string {
    return value.replace(
        /[&<>"']/g,
        (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
    );
}

/** Formatting of interpolated values: escaped with <b> emphasis for HTML, verbatim for text. */
interface Fmt {
    e: (v: string) => string;
    b: (v: string) => string;
}
const HTML: Fmt = { e: escapeHtml, b: (v) => `<b>${v}</b>` };
const TEXT: Fmt = { e: (v) => v, b: (v) => v };

interface Message {
    subject: string;
    /** Heading of the HTML email; defaults to the subject. */
    title?: string;
    /** Greets the recipient by name first (not for messages to an address without an account). */
    greet?: string;
    /** Empty lines are dropped (optional parts like a reason). */
    lines: string[];
    action?: { label: string; url: string };
}

interface Addressee {
    email: string;
    name: string;
    locale: LocaleCode;
}

const COMMON = {
    en: {
        greeting: (name: string) => `Hi ${name},`,
        buttonFallback: "If the button doesn't work, open this link:",
        reason: (r: string) => `Reason: ${r}`,
        notes: (n: string) => `Notes: ${n}`,
        deletedUser: 'Deleted user',
    },
    ar: {
        greeting: (name: string) => `مرحبًا ${name}،`,
        buttonFallback: 'إذا لم يعمل الزر، افتح هذا الرابط:',
        reason: (r: string) => `السبب: ${r}`,
        notes: (n: string) => `ملاحظات: ${n}`,
        deletedUser: 'مستخدم محذوف',
    },
} satisfies Record<LocaleCode, unknown>;

function layout(locale: LocaleCode, title: string, paragraphs: string[], action?: Message['action']): string {
    const rtl = locale === Locale.ar;
    const dir = rtl ? 'rtl' : 'ltr';
    const align = rtl ? 'right' : 'left';
    const font = rtl ? 'Tahoma,Segoe UI,Arial,sans-serif' : 'Segoe UI,Arial,sans-serif';
    const body = paragraphs.map((p) => `<p style="margin:0 0 16px;line-height:1.6">${p}</p>`).join('');
    const url = action ? escapeHtml(action.url) : '';
    const button = action
        ? `<p style="margin:24px 0"><a href="${url}" style="background:#4F46E5;color:#fff;padding:12px 20px;border-radius:8px;text-decoration:none;display:inline-block">${escapeHtml(action.label)}</a></p>
           <p style="font-size:12px;color:#6B7280">${escapeHtml(COMMON[locale].buttonFallback)} <span dir="ltr">${url}</span></p>`
        : '';
    return `<!doctype html><html lang="${locale}" dir="${dir}"><body style="font-family:${font};background:#F9FAFB;padding:24px">
<div dir="${dir}" style="max-width:520px;margin:auto;background:#fff;border-radius:12px;padding:32px;color:#111827;text-align:${align}">
<h1 style="font-size:20px;margin:0 0 16px">${escapeHtml(title)}</h1>${body}${button}
</div></body></html>`;
}

/** Renders a message written as `build(fmt)` into an email for `to` in `locale`. */
function render(to: string, locale: LocaleCode, build: (f: Fmt) => Message): OutgoingEmail {
    const html = build(HTML);
    const text = build(TEXT);
    const paragraphs = (m: Message, f: Fmt) => [
        ...(m.greet !== undefined ? [COMMON[locale].greeting(f.e(m.greet))] : []),
        ...m.lines.filter(Boolean),
    ];
    const textAction = text.action ? `\n\n${text.action.label}: ${text.action.url}` : '';
    return {
        to,
        subject: text.subject,
        html: layout(locale, html.title ?? html.subject, paragraphs(html, HTML), html.action),
        text: `${paragraphs(text, TEXT).join('\n\n')}${textAction}\n`,
    };
}

const link = (path: string, token?: string) =>
    `${config.appUrl}${path}${token ? `?token=${encodeURIComponent(token)}` : ''}`;

// ---------------------------------------------------------------------------
// Account
// ---------------------------------------------------------------------------

export function verificationEmail(to: Addressee, token: string): OutgoingEmail {
    const action = (label: string) => ({ label, url: link('/verify-email', token) });
    return render(to.email, to.locale, () =>
        to.locale === Locale.ar
            ? {
                  subject: 'تأكيد بريدك الإلكتروني',
                  title: 'أكّد بريدك الإلكتروني',
                  greet: to.name,
                  lines: ['أكّد عنوان بريدك الإلكتروني لإكمال إنشاء حسابك. تنتهي صلاحية الرابط خلال 24 ساعة.'],
                  action: action('تأكيد البريد'),
              }
            : {
                  subject: 'Verify your email address',
                  title: 'Verify your email',
                  greet: to.name,
                  lines: ['Confirm your email address to finish creating your account. The link expires in 24 hours.'],
                  action: action('Verify email'),
              },
    );
}

export function passwordResetEmail(to: Addressee, token: string): OutgoingEmail {
    const action = (label: string) => ({ label, url: link('/reset-password', token) });
    return render(to.email, to.locale, () =>
        to.locale === Locale.ar
            ? {
                  subject: 'إعادة تعيين كلمة المرور',
                  greet: to.name,
                  lines: [
                      'طلب أحدهم إعادة تعيين كلمة مرور حسابك. تنتهي صلاحية الرابط خلال 30 دقيقة. إن لم تكن أنت، تجاهل هذه الرسالة.',
                  ],
                  action: action('اختيار كلمة مرور جديدة'),
              }
            : {
                  subject: 'Reset your password',
                  greet: to.name,
                  lines: [
                      "Someone asked to reset the password for your account. The link expires in 30 minutes. If it wasn't you, ignore this email.",
                  ],
                  action: action('Choose a new password'),
              },
    );
}

export function passwordChangedEmail(to: Addressee): OutgoingEmail {
    return render(to.email, to.locale, () =>
        to.locale === Locale.ar
            ? {
                  subject: 'تم تغيير كلمة المرور',
                  greet: to.name,
                  lines: [
                      'تم تغيير كلمة مرور حسابك للتو وتسجيل الخروج من كل الجلسات الأخرى. إن لم تكن أنت، أعد تعيين كلمة المرور فورًا.',
                  ],
              }
            : {
                  subject: 'Your password was changed',
                  title: 'Password changed',
                  greet: to.name,
                  lines: [
                      "Your password was just changed and all other sessions were signed out. If this wasn't you, reset your password immediately.",
                  ],
              },
    );
}

/** "sara@example.com" → "s***@example.com": enough to recognise, not to harvest. */
export function maskEmail(email: string): string {
    const [local = '', domain = ''] = email.split('@');
    return `${local.slice(0, 1)}***@${domain}`;
}

/** The confirmation link goes to the new address, in the requester's language. */
export function emailChangeEmail(user: Pick<Addressee, 'name' | 'locale'>, newEmail: string, token: string) {
    const action = (label: string) => ({ label, url: link('/confirm-email-change', token) });
    return render(newEmail, user.locale, () =>
        user.locale === Locale.ar
            ? {
                  subject: 'تأكيد بريدك الإلكتروني الجديد',
                  greet: user.name,
                  lines: [
                      'أكّد أن هذا هو البريد الإلكتروني الجديد لحسابك. تنتهي صلاحية الرابط خلال 24 ساعة. إن لم تطلب ذلك، تجاهل هذه الرسالة.',
                  ],
                  action: action('تأكيد البريد الجديد'),
              }
            : {
                  subject: 'Confirm your new email address',
                  greet: user.name,
                  lines: [
                      'Confirm that this is the new email address for your account. The link expires in 24 hours. If you did not ask for this, ignore this email.',
                  ],
                  action: action('Confirm new email'),
              },
    );
}

/** Tells the current address that a change was requested (the change needs the new address's link). */
export function emailChangeRequestedEmail(to: Addressee, newEmail: string): OutgoingEmail {
    const masked = maskEmail(newEmail);
    const action = (label: string) => ({ label, url: link('/settings/security') });
    return render(to.email, to.locale, ({ e, b }) =>
        to.locale === Locale.ar
            ? {
                  subject: 'طلب تغيير بريدك الإلكتروني',
                  greet: to.name,
                  lines: [
                      `طُلب تغيير البريد الإلكتروني لحسابك إلى ${b(e(masked))}. لن يتم التغيير إلا بعد فتح الرابط المرسل إلى العنوان الجديد.`,
                      'إن لم تكن أنت، غيّر كلمة المرور الآن — فهذا يلغي الطلب أيضًا.',
                  ],
                  action: action('تغيير كلمة المرور'),
              }
            : {
                  subject: 'Email change requested',
                  greet: to.name,
                  lines: [
                      `Someone asked to change the email address of your account to ${b(e(masked))}. Nothing changes until the link sent to that address is opened.`,
                      "If this wasn't you, change your password now — that also cancels the request.",
                  ],
                  action: action('Change password'),
              },
    );
}

/** Sent to the requested address when it already belongs to another account (no enumeration). */
export function emailInUseEmail(to: string, locale: LocaleCode): OutgoingEmail {
    const action = (label: string) => ({ label, url: link('/forgot-password') });
    return render(to, locale, () =>
        locale === Locale.ar
            ? {
                  subject: 'هذا البريد الإلكتروني مسجّل بالفعل',
                  lines: [
                      'طلب أحدهم نقل حساب آخر إلى هذا البريد الإلكتروني، لكن لهذا البريد حساب خاص به بالفعل.',
                      'إن كنت أنت، سجّل الدخول بهذا البريد أو أعد تعيين كلمة مروره. وإلا فتجاهل هذه الرسالة.',
                  ],
                  action: action('إعادة تعيين كلمة المرور'),
              }
            : {
                  subject: 'This email address is already registered',
                  lines: [
                      'Someone asked to move another account to this email address, but it already has an account of its own.',
                      'If that was you, sign in with this address instead, or reset its password. Otherwise, ignore this email.',
                  ],
                  action: action('Reset password'),
              },
    );
}

export function emailChangedEmail(to: Addressee, newEmail: string): OutgoingEmail {
    const masked = maskEmail(newEmail);
    return render(to.email, to.locale, ({ e, b }) =>
        to.locale === Locale.ar
            ? {
                  subject: 'تم تغيير بريدك الإلكتروني',
                  greet: to.name,
                  lines: [
                      `تم تغيير البريد الإلكتروني لحسابك إلى ${b(e(masked))}. تسجيل الدخول والإشعارات تستخدم العنوان الجديد الآن.`,
                      'إن لم تكن أنت، تواصل مع الدعم فورًا.',
                  ],
              }
            : {
                  subject: 'Your email address was changed',
                  title: 'Email address changed',
                  greet: to.name,
                  lines: [
                      `The email address of your account was changed to ${b(e(masked))}. Sign-in and notifications now use the new address.`,
                      'If this was not you, contact support immediately.',
                  ],
              },
    );
}

export function accountDeletedEmail(to: Addressee): OutgoingEmail {
    return render(to.email, to.locale, () =>
        to.locale === Locale.ar
            ? {
                  subject: 'تم حذف حسابك',
                  greet: to.name,
                  lines: [
                      'تم حذف حسابك وبياناته الشخصية، وإلغاء حجوزاتك القادمة. تبقى الحجوزات السابقة في سجلات مقدّمي الخدمة دون اسمك.',
                      'شكرًا لاستخدامك خدمتنا.',
                  ],
              }
            : {
                  subject: 'Your account was deleted',
                  title: 'Account deleted',
                  greet: to.name,
                  lines: [
                      "Your account and its personal data were deleted, and your upcoming bookings were cancelled. Past bookings stay in the providers' records without your name.",
                      'Thank you for using our service.',
                  ],
              },
    );
}

export type TwoFactorNotice = 'enabled' | 'disabled' | 'reset-by-admin' | 'recovery-code-used';

/** Security notices about two-factor authentication: each change is announced to the owner. */
export function twoFactorEmail(to: Addressee, notice: TwoFactorNotice, recoveryCodesLeft?: number): OutgoingEmail {
    const action = (label: string) => ({ label, url: link('/settings/security') });
    const left = recoveryCodesLeft ?? 0;
    return render(to.email, to.locale, ({ b }) => {
        if (to.locale === Locale.ar) {
            const ar: Record<TwoFactorNotice, Message> = {
                enabled: {
                    subject: 'تم تفعيل التحقق بخطوتين',
                    greet: to.name,
                    lines: [
                        'أصبح تسجيل الدخول إلى حسابك يتطلب رمزًا من تطبيق المصادقة بعد كلمة المرور، وتم تسجيل الخروج من الأجهزة الأخرى.',
                        'احتفظ برموز الاسترداد في مكان آمن: تتيح لك الدخول إذا فقدت هاتفك. إن لم تكن أنت، أعد تعيين كلمة المرور فورًا.',
                    ],
                    action: action('إعدادات الأمان'),
                },
                disabled: {
                    subject: 'تم إيقاف التحقق بخطوتين',
                    greet: to.name,
                    lines: [
                        'تم إيقاف التحقق بخطوتين في حسابك: يكفي الآن البريد وكلمة المرور لتسجيل الدخول.',
                        'إن لم تكن أنت، أعد تعيين كلمة المرور وفعّل التحقق بخطوتين من جديد.',
                    ],
                    action: action('إعدادات الأمان'),
                },
                'reset-by-admin': {
                    subject: 'أعاد المسؤول ضبط التحقق بخطوتين',
                    greet: to.name,
                    lines: [
                        'بناءً على طلب دعم، أوقف أحد المسؤولين التحقق بخطوتين في حسابك وسجّل الخروج من كل الأجهزة.',
                        'سجّل الدخول بكلمة المرور ثم فعّل التحقق بخطوتين مرة أخرى بتطبيق المصادقة.',
                    ],
                    action: action('إعدادات الأمان'),
                },
                'recovery-code-used': {
                    subject: 'تم استخدام رمز استرداد',
                    greet: to.name,
                    lines: [
                        `تم تسجيل الدخول إلى حسابك برمز استرداد. يتبقى ${b(String(left))} من الرموز.`,
                        left <= 3 ? 'أنشئ رموزًا جديدة من إعدادات الأمان قبل أن تنفد.' : '',
                        'إن لم تكن أنت، غيّر كلمة المرور فورًا.',
                    ],
                    action: action('إعدادات الأمان'),
                },
            };
            return ar[notice];
        }
        const en: Record<TwoFactorNotice, Message> = {
            enabled: {
                subject: 'Two-factor authentication is on',
                greet: to.name,
                lines: [
                    'Signing in to your account now needs a code from your authenticator app after the password, and your other devices were signed out.',
                    "Keep your recovery codes somewhere safe: they let you in if you lose your phone. If this wasn't you, reset your password immediately.",
                ],
                action: action('Security settings'),
            },
            disabled: {
                subject: 'Two-factor authentication was turned off',
                greet: to.name,
                lines: [
                    'Two-factor authentication was turned off for your account: the email and password are now enough to sign in.',
                    "If this wasn't you, reset your password and turn two-factor authentication back on.",
                ],
                action: action('Security settings'),
            },
            'reset-by-admin': {
                subject: 'An administrator reset your two-factor authentication',
                greet: to.name,
                lines: [
                    'Following a support request, an administrator turned off two-factor authentication on your account and signed out every device.',
                    'Sign in with your password, then turn two-factor authentication on again with your authenticator app.',
                ],
                action: action('Security settings'),
            },
            'recovery-code-used': {
                subject: 'A recovery code was used',
                greet: to.name,
                lines: [
                    `Someone signed in to your account with a recovery code. ${b(String(left))} codes are left.`,
                    left <= 3 ? 'Generate new codes in your security settings before they run out.' : '',
                    "If this wasn't you, change your password immediately.",
                ],
                action: action('Security settings'),
            },
        };
        return en[notice];
    });
}

/** Sent when a Google account is linked, so the owner notices a link they did not make. */
export function googleLinkedEmail(to: Addressee): OutgoingEmail {
    const action = (label: string) => ({ label, url: link('/settings/security') });
    return render(to.email, to.locale, () =>
        to.locale === Locale.ar
            ? {
                  subject: 'تم ربط حساب Google',
                  greet: to.name,
                  lines: [
                      'أصبح بإمكانك الآن تسجيل الدخول إلى حسابك باستخدام Google.',
                      'إن لم تكن أنت، أعد تعيين كلمة المرور فورًا (يؤدي ذلك إلى إلغاء ربط Google).',
                  ],
                  action: action('إعدادات الأمان'),
              }
            : {
                  subject: 'A Google account was linked',
                  greet: to.name,
                  lines: [
                      'You can now sign in to your account with Google.',
                      "If this wasn't you, reset your password immediately (that also unlinks Google).",
                  ],
                  action: action('Security settings'),
              },
    );
}

// ---------------------------------------------------------------------------
// Booking notifications (P7-2)
// ---------------------------------------------------------------------------

export interface BookingEmailContext {
    bookingId: string;
    serviceName: string;
    /** Start of the appointment; shown in the provider's time zone, in the reader's language. */
    startAt: Date;
    timezone: string;
    customerName: string;
    providerName: string;
    /** The party deleted their account: shown as "Deleted user" in the reader's language. */
    customerDeleted?: boolean;
    providerDeleted?: boolean;
    reason?: string | null;
    notes?: string | null;
    /** The booking is PENDING (e.g. moved by the customer and waiting for the provider). */
    awaitingConfirmation?: boolean;
    /** Refunded amount with currency, e.g. "400.00 EGP". */
    refund?: string;
}

export type BookingEmailKind =
    | 'provider.new-request'
    | 'provider.new-booking'
    | 'customer.request-received'
    | 'customer.confirmed'
    | 'customer.declined'
    | 'customer.expired'
    | 'customer.cancelled-by-provider'
    | 'provider.cancelled-by-customer'
    | 'party.cancelled-by-admin'
    | 'customer.completed'
    | 'customer.reminder'
    | 'party.rescheduled'
    | 'customer.payment-expired'
    | 'customer.refunded';

interface BookingVars {
    s: string;
    service: string;
    when: string;
    whenRaw: string;
    customer: string;
    customerRaw: string;
    provider: string;
    reason: string;
    notes: string;
    refund: string | undefined;
    awaiting: boolean;
}

type BookingCatalog = Record<BookingEmailKind, (v: BookingVars, b: Fmt['b']) => { subject: string; lines: string[] }>;

const BOOKING_EN: BookingCatalog = {
    'provider.new-request': (v, b) => ({
        subject: `New booking request: ${v.service}`,
        lines: [
            `${v.customer} requested ${b(v.s)} on ${b(v.when)}.`,
            v.notes,
            'Confirm or decline it from your schedule.',
        ],
    }),
    'provider.new-booking': (v, b) => ({
        subject: `New booking: ${v.service}`,
        lines: [`${v.customer} booked ${b(v.s)} on ${b(v.when)}.`, v.notes],
    }),
    'customer.request-received': (v, b) => ({
        subject: `Booking request sent: ${v.service}`,
        lines: [
            `Your request for ${b(v.s)} with ${v.provider} on ${b(v.when)} was sent.`,
            "We'll email you as soon as it is confirmed.",
        ],
    }),
    'customer.confirmed': (v, b) => ({
        subject: `Booking confirmed: ${v.service}`,
        lines: [`Your booking for ${b(v.s)} with ${v.provider} on ${b(v.when)} is confirmed.`],
    }),
    'customer.declined': (v, b) => ({
        subject: `Booking request declined: ${v.service}`,
        lines: [
            `${v.provider} could not accept your request for ${b(v.s)} on ${b(v.when)}.`,
            v.reason,
            'You can pick another time.',
        ],
    }),
    'customer.expired': (v, b) => ({
        subject: `Booking request expired: ${v.service}`,
        lines: [`Your request for ${b(v.s)} on ${b(v.when)} was not confirmed in time.`, 'You can pick another time.'],
    }),
    'customer.cancelled-by-provider': (v, b) => ({
        subject: `Booking cancelled: ${v.service}`,
        lines: [`${v.provider} cancelled your booking for ${b(v.s)} on ${b(v.when)}.`, v.reason],
    }),
    'provider.cancelled-by-customer': (v, b) => ({
        subject: `Booking cancelled by ${v.customerRaw}`,
        lines: [`${v.customer} cancelled ${b(v.s)} on ${b(v.when)}. The time is free again.`, v.reason],
    }),
    'party.cancelled-by-admin': (v, b) => ({
        subject: `Booking cancelled: ${v.service}`,
        lines: [`The booking for ${b(v.s)} on ${b(v.when)} was cancelled by an administrator.`, v.reason],
    }),
    'customer.completed': (v) => ({
        subject: `How was ${v.service}?`,
        lines: [`Thanks for visiting ${v.provider}. Tell others how it went — leave a review.`],
    }),
    'customer.reminder': (v, b) => ({
        subject: `Reminder: ${v.service} on ${v.whenRaw}`,
        lines: [`This is a reminder of your booking for ${b(v.s)} with ${v.provider} on ${b(v.when)}.`],
    }),
    'customer.payment-expired': (v, b) => ({
        subject: `Booking released: ${v.service}`,
        lines: [
            `We did not receive the payment for ${b(v.s)} on ${b(v.when)} in time, so the slot was released.`,
            'You can book it again if it is still free.',
        ],
    }),
    'customer.refunded': (v, b) => ({
        subject: `Refund issued: ${v.service}`,
        lines: [
            `We refunded ${b(v.refund ?? 'your payment')} for ${b(v.s)} on ${b(v.when)}.`,
            v.reason,
            'Depending on your bank it can take a few days to appear.',
        ],
    }),
    'party.rescheduled': (v, b) => ({
        subject: `Booking moved: ${v.service}`,
        lines: [
            `The booking for ${b(v.s)} was moved to ${b(v.when)}.`,
            v.reason,
            v.awaiting ? 'The new time is waiting for the provider to confirm it.' : '',
        ],
    }),
};

const BOOKING_AR: BookingCatalog = {
    'provider.new-request': (v, b) => ({
        subject: `طلب حجز جديد: ${v.service}`,
        lines: [`طلب ${v.customer} خدمة ${b(v.s)} يوم ${b(v.when)}.`, v.notes, 'أكّد الطلب أو ارفضه من جدولك.'],
    }),
    'provider.new-booking': (v, b) => ({
        subject: `حجز جديد: ${v.service}`,
        lines: [`حجز ${v.customer} خدمة ${b(v.s)} يوم ${b(v.when)}.`, v.notes],
    }),
    'customer.request-received': (v, b) => ({
        subject: `تم إرسال طلب الحجز: ${v.service}`,
        lines: [`تم إرسال طلبك لحجز خدمة ${b(v.s)} مع ${v.provider} يوم ${b(v.when)}.`, 'سنراسلك فور تأكيده.'],
    }),
    'customer.confirmed': (v, b) => ({
        subject: `تم تأكيد الحجز: ${v.service}`,
        lines: [`تم تأكيد حجزك لخدمة ${b(v.s)} مع ${v.provider} يوم ${b(v.when)}.`],
    }),
    'customer.declined': (v, b) => ({
        subject: `تم رفض طلب الحجز: ${v.service}`,
        lines: [
            `لم يتمكن ${v.provider} من قبول طلبك لخدمة ${b(v.s)} يوم ${b(v.when)}.`,
            v.reason,
            'يمكنك اختيار موعد آخر.',
        ],
    }),
    'customer.expired': (v, b) => ({
        subject: `انتهت صلاحية طلب الحجز: ${v.service}`,
        lines: [`لم يتم تأكيد طلبك لخدمة ${b(v.s)} يوم ${b(v.when)} في الوقت المحدد.`, 'يمكنك اختيار موعد آخر.'],
    }),
    'customer.cancelled-by-provider': (v, b) => ({
        subject: `تم إلغاء الحجز: ${v.service}`,
        lines: [`ألغى ${v.provider} حجزك لخدمة ${b(v.s)} يوم ${b(v.when)}.`, v.reason],
    }),
    'provider.cancelled-by-customer': (v, b) => ({
        subject: `ألغى ${v.customerRaw} الحجز`,
        lines: [`ألغى ${v.customer} حجز خدمة ${b(v.s)} يوم ${b(v.when)}. أصبح الموعد متاحًا من جديد.`, v.reason],
    }),
    'party.cancelled-by-admin': (v, b) => ({
        subject: `تم إلغاء الحجز: ${v.service}`,
        lines: [`ألغت الإدارة حجز خدمة ${b(v.s)} يوم ${b(v.when)}.`, v.reason],
    }),
    'customer.completed': (v) => ({
        subject: `كيف كانت تجربتك مع ${v.service}؟`,
        lines: [`شكرًا لزيارتك ${v.provider}. أخبر الآخرين كيف كانت التجربة — اترك تقييمًا.`],
    }),
    'customer.reminder': (v, b) => ({
        subject: `تذكير: ${v.service} يوم ${v.whenRaw}`,
        lines: [`تذكير بحجزك لخدمة ${b(v.s)} مع ${v.provider} يوم ${b(v.when)}.`],
    }),
    'customer.payment-expired': (v, b) => ({
        subject: `تم تحرير الموعد: ${v.service}`,
        lines: [
            `لم نستلم الدفع لخدمة ${b(v.s)} يوم ${b(v.when)} في الوقت المحدد، لذلك تم تحرير الموعد.`,
            'يمكنك حجزه مرة أخرى إن كان لا يزال متاحًا.',
        ],
    }),
    'customer.refunded': (v, b) => ({
        subject: `تم استرداد المبلغ: ${v.service}`,
        lines: [
            `استرددنا ${b(v.refund ?? 'المبلغ المدفوع')} لخدمة ${b(v.s)} يوم ${b(v.when)}.`,
            v.reason,
            'قد يستغرق ظهوره بضعة أيام حسب البنك.',
        ],
    }),
    'party.rescheduled': (v, b) => ({
        subject: `تم تغيير موعد الحجز: ${v.service}`,
        lines: [
            `تم نقل حجز خدمة ${b(v.s)} إلى ${b(v.when)}.`,
            v.reason,
            v.awaiting ? 'الموعد الجديد في انتظار تأكيد مقدّم الخدمة.' : '',
        ],
    }),
};

const BOOKING: Record<LocaleCode, BookingCatalog> = { en: BOOKING_EN, ar: BOOKING_AR };
const VIEW_BOOKING: Record<LocaleCode, string> = { en: 'View booking', ar: 'عرض الحجز' };

/** Subject and body lines of a booking message in one language and format. */
function bookingContent(kind: BookingEmailKind, c: BookingEmailContext, locale: LocaleCode, f: Fmt) {
    const L = COMMON[locale];
    const customerRaw = c.customerDeleted ? L.deletedUser : c.customerName;
    const provider = c.providerDeleted ? L.deletedUser : c.providerName;
    const whenRaw = formatWhen(c.startAt, c.timezone, locale);
    const vars: BookingVars = {
        s: f.e(c.serviceName),
        service: c.serviceName,
        when: f.e(whenRaw),
        whenRaw,
        customer: f.e(customerRaw),
        customerRaw,
        provider: f.e(provider),
        reason: c.reason ? L.reason(f.e(c.reason)) : '',
        notes: c.notes ? L.notes(f.e(c.notes)) : '',
        refund: c.refund === undefined ? undefined : f.e(c.refund),
        awaiting: Boolean(c.awaitingConfirmation),
    };
    const { subject, lines } = BOOKING[locale][kind](vars, f.b);
    return { subject, lines: lines.filter(Boolean) };
}

export function bookingEmail(kind: BookingEmailKind, to: Addressee, c: BookingEmailContext): OutgoingEmail {
    const url = `${config.appUrl}/bookings/${encodeURIComponent(c.bookingId)}`;
    return render(to.email, to.locale, (f) => ({
        ...bookingContent(kind, c, to.locale, f),
        greet: to.name,
        action: { label: VIEW_BOOKING[to.locale], url },
    }));
}

/** The same message as a short in-app notice (plain text), in the recipient's language. */
export function bookingNotice(
    kind: BookingEmailKind,
    c: BookingEmailContext,
    locale: LocaleCode = DEFAULT_LOCALE,
): { title: string; body: string } {
    const { subject, lines } = bookingContent(kind, c, locale, TEXT);
    return { title: subject.slice(0, 200), body: lines.join(' ').slice(0, 1000) };
}

// ---------------------------------------------------------------------------
// Provider onboarding (P10-1)
// ---------------------------------------------------------------------------

type Decision = 'approved' | 'rejected';

function applicationContent(decision: Decision, reason: string | null | undefined, locale: LocaleCode, f: Fmt) {
    const L = COMMON[locale];
    const why = reason ? L.reason(f.e(reason)) : '';
    if (locale === Locale.ar) {
        return decision === 'approved'
            ? {
                  subject: 'يمكنك الآن تقديم خدماتك',
                  lines: [
                      'تمت الموافقة على طلبك لتصبح مقدّم خدمة.',
                      'الخطوة التالية: حدّد مواعيد عملك، ثم انشر خدمتك الأولى ليتمكن العملاء من الحجز لديك.',
                  ],
                  action: 'إعداد مواعيدك',
                  notice: {
                      title: 'يمكنك الآن تقديم خدماتك',
                      body: 'تمت الموافقة على طلبك. حدّد مواعيد عملك وانشر خدمتك الأولى.',
                  },
              }
            : {
                  subject: 'طلبك لتصبح مقدّم خدمة',
                  lines: [
                      'لم تتم الموافقة على طلبك لتصبح مقدّم خدمة هذه المرة.',
                      why,
                      'يمكنك التقديم مرة أخرى بتفاصيل أكثر.',
                  ],
                  action: 'التقديم مرة أخرى',
                  notice: {
                      title: 'لم تتم الموافقة على طلبك لتصبح مقدّم خدمة',
                      body: `${why ? `${why}. ` : ''}يمكنك التقديم مرة أخرى بتفاصيل أكثر.`,
                  },
              };
    }
    return decision === 'approved'
        ? {
              subject: 'You can now offer services',
              lines: [
                  'Your application to become a provider was approved.',
                  'Next: set your working hours, then publish your first service so customers can book you.',
              ],
              action: 'Set up your schedule',
              notice: {
                  title: 'You can now offer services',
                  body: 'Your provider application was approved. Set your working hours and publish your first service.',
              },
          }
        : {
              subject: 'Your provider application',
              lines: [
                  'Your application to become a provider was not approved this time.',
                  why,
                  'You can apply again with more details.',
              ],
              action: 'Apply again',
              notice: {
                  title: 'Your provider application was not approved',
                  body: `${why ? `${why}. ` : ''}You can apply again with more details.`,
              },
          };
}

export function providerApplicationEmail(to: Addressee, decision: Decision, reason?: string | null): OutgoingEmail {
    const url = `${config.appUrl}${decision === 'approved' ? '/provider/setup' : '/become-a-provider'}`;
    return render(to.email, to.locale, (f) => {
        const c = applicationContent(decision, reason, to.locale, f);
        return { subject: c.subject, greet: to.name, lines: c.lines, action: { label: c.action, url } };
    });
}

/** The in-app notice of an application decision, in the applicant's language. */
export function providerApplicationNotice(decision: Decision, reason: string | null | undefined, locale: LocaleCode) {
    return applicationContent(decision, reason, locale, TEXT).notice;
}

// ---------------------------------------------------------------------------
// Reviews, moderation and waitlists
// ---------------------------------------------------------------------------

export type EngagementKind =
    'review.replied' | 'review.hidden' | 'service.suspended' | 'report.resolved' | 'waitlist.slot-opened';

export interface EngagementContext {
    /** Path in the web client the message links to, e.g. "/services/<id>". */
    path: string;
    serviceName?: string;
    providerName?: string;
    reply?: string;
    reason?: string | null;
    /** waitlist: the provider-local day (YYYY-MM-DD) */
    date?: string;
    /** report.resolved: what came of the report */
    outcome?: 'actioned' | 'dismissed';
}

interface EngagementVars {
    s: string;
    service: string;
    provider: string;
    reply: string;
    reason: string;
    day: string;
    dayRaw: string;
    actioned: boolean;
}

type EngagementCatalog = Record<
    EngagementKind,
    (v: EngagementVars, b: Fmt['b']) => { subject: string; lines: string[]; action: string }
>;

const ENGAGEMENT_EN: EngagementCatalog = {
    'review.replied': (v, b) => ({
        subject: `${v.provider} replied to your review`,
        lines: [`${v.provider} replied to your review of ${b(v.s)}:`, b(v.reply)],
        action: 'See the reply',
    }),
    'review.hidden': (v, b) => ({
        subject: 'Your review was hidden',
        lines: [
            `Your review of ${b(v.s)} was hidden after a report because it does not follow the review guidelines.`,
            v.reason,
        ],
        action: 'Review guidelines',
    }),
    'service.suspended': (v, b) => ({
        subject: `Your service was unpublished: ${v.service}`,
        lines: [
            `${b(v.s)} was unpublished after a report and no longer takes bookings. Existing bookings are not affected.`,
            v.reason,
            'Contact support if you think this is a mistake.',
        ],
        action: 'Your services',
    }),
    'report.resolved': (v) => ({
        subject: 'Thanks for your report',
        lines: [
            v.actioned
                ? 'We reviewed the content you reported and removed it.'
                : 'We reviewed the content you reported and found it within our guidelines.',
        ],
        action: 'Open the app',
    }),
    'waitlist.slot-opened': (v, b) => ({
        subject: `A time opened up: ${v.service}`,
        lines: [
            `A time is now free for ${b(v.s)} on ${b(v.day)}.`,
            'Book it soon: everyone on the waiting list is told at the same time.',
        ],
        action: 'See free times',
    }),
};

const ENGAGEMENT_AR: EngagementCatalog = {
    'review.replied': (v, b) => ({
        subject: `ردّ ${v.provider} على تقييمك`,
        lines: [`ردّ ${v.provider} على تقييمك لخدمة ${b(v.s)}:`, b(v.reply)],
        action: 'عرض الرد',
    }),
    'review.hidden': (v, b) => ({
        subject: 'تم إخفاء تقييمك',
        lines: [`تم إخفاء تقييمك لخدمة ${b(v.s)} بعد بلاغ لأنه لا يتوافق مع إرشادات التقييم.`, v.reason],
        action: 'إرشادات التقييم',
    }),
    'service.suspended': (v, b) => ({
        subject: `تم إيقاف نشر خدمتك: ${v.service}`,
        lines: [
            `تم إيقاف نشر خدمة ${b(v.s)} بعد بلاغ ولم تعد تستقبل حجوزات. الحجوزات الحالية لا تتأثر.`,
            v.reason,
            'تواصل مع الدعم إذا كنت ترى أن هذا خطأ.',
        ],
        action: 'خدماتك',
    }),
    'report.resolved': (v) => ({
        subject: 'شكرًا على بلاغك',
        lines: [
            v.actioned
                ? 'راجعنا المحتوى الذي أبلغت عنه وتمت إزالته.'
                : 'راجعنا المحتوى الذي أبلغت عنه ووجدناه ضمن الإرشادات.',
        ],
        action: 'فتح التطبيق',
    }),
    'waitlist.slot-opened': (v, b) => ({
        subject: `توفر موعد: ${v.service}`,
        lines: [
            `أصبح هناك موعد متاح لخدمة ${b(v.s)} يوم ${b(v.day)}.`,
            'احجزه سريعًا: يتم إبلاغ كل من في قائمة الانتظار في الوقت نفسه.',
        ],
        action: 'عرض المواعيد المتاحة',
    }),
};

const ENGAGEMENT: Record<LocaleCode, EngagementCatalog> = { en: ENGAGEMENT_EN, ar: ENGAGEMENT_AR };

function engagementContent(kind: EngagementKind, c: EngagementContext, locale: LocaleCode, f: Fmt) {
    const dayRaw = c.date ? formatDate(c.date, locale) : '';
    const vars: EngagementVars = {
        s: f.e(c.serviceName ?? ''),
        service: c.serviceName ?? '',
        provider: f.e(c.providerName ?? ''),
        reply: f.e(c.reply ?? ''),
        reason: c.reason ? COMMON[locale].reason(f.e(c.reason)) : '',
        day: f.e(dayRaw),
        dayRaw,
        actioned: c.outcome === 'actioned',
    };
    const out = ENGAGEMENT[locale][kind](vars, f.b);
    return { ...out, lines: out.lines.filter(Boolean) };
}

export function engagementEmail(kind: EngagementKind, to: Addressee, c: EngagementContext): OutgoingEmail {
    return render(to.email, to.locale, (f) => {
        const { subject, lines, action } = engagementContent(kind, c, to.locale, f);
        return { subject, greet: to.name, lines, action: { label: action, url: `${config.appUrl}${c.path}` } };
    });
}

/** The in-app version of the same message (plain text). */
export function engagementNotice(kind: EngagementKind, c: EngagementContext, locale: LocaleCode = DEFAULT_LOCALE) {
    const { subject, lines } = engagementContent(kind, c, locale, TEXT);
    return { title: subject.slice(0, 200), body: lines.join(' ').slice(0, 1000) };
}

// ---------------------------------------------------------------------------
// Text messages
// ---------------------------------------------------------------------------

/** The SMS with a phone confirmation code (short: one SMS segment in English). */
export function phoneCodeText(code: string, minutes: number, locale: LocaleCode): string {
    return locale === Locale.ar
        ? `رمز التأكيد: ${code}. صالح لمدة ${minutes} دقائق. لا تشاركه مع أحد.`
        : `Your confirmation code is ${code}. It expires in ${minutes} minutes. Never share it.`;
}
