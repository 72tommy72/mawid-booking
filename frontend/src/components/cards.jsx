/** The report sheet, opened from reviews and service pages. */
import { t } from '../lib/i18n.js';
import { api } from '../api/client.js';
import { formDialog, toast } from './overlays.jsx';

const REPORT_REASONS = ['SPAM', 'OFFENSIVE', 'FAKE', 'INAPPROPRIATE_IMAGE', 'MISLEADING', 'OTHER'];
/** Screen: report_review. `about` is the reported review, quoted at the top of the sheet. */
export async function reportDialog(targetType, targetId, about) {
    const sent = await formDialog({
        title: targetType === 'REVIEW' ? t('Report this review') : t('Report this service'),
        icon: 'flag',
        confirm: t('Send report'),
        cancel: t('Cancel'),
        children: (
            <>
                {about && (
                    <blockquote className="rounded-xl bg-surface-container-low p-space-sm font-body-sm text-body-sm">
                        <span className="block text-on-surface-variant">{t("Reporting {name}'s review", { name: about.author })}</span>
                        {about.text && (
                            <span className="line-clamp-2 italic" dir="auto">
                                “{about.text}”
                            </span>
                        )}
                    </blockquote>
                )}
                <fieldset className="flex flex-col gap-1.5">
                    <legend className="pb-1.5 font-label-md text-label-md font-semibold">{t('Why are you reporting it?')}</legend>
                    {REPORT_REASONS.filter((r) => targetType !== 'REVIEW' || r !== 'INAPPROPRIATE_IMAGE').map((reason, i) => (
                        <label key={reason} className="flex cursor-pointer items-center gap-space-sm rounded-xl bg-surface-container-low px-space-md py-2.5 font-label-md text-label-md has-checked:bg-primary-fixed">
                            <input type="radio" name="reason" value={reason} defaultChecked={i === 0} className="h-4 w-4 accent-primary" />
                            {t(`reason.${reason}`)}
                        </label>
                    ))}
                </fieldset>
            </>
        ),
        fields: [{ name: 'details', label: t('Details (optional)'), type: 'textarea', maxLength: 500 }],
        submit: (v) => api.post('/reports', { targetType, targetId, reason: v.reason, details: v.details || undefined }),
    });
    if (sent) toast(t('Thank you. We will review it.'));
}
