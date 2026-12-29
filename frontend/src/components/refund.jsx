/** Screen: refund_part_of_a_booking_modal (the figures above the form). */
export const refundBreakdown = (rows, limit) => (
    <div className="flex flex-col gap-space-sm rounded-xl bg-surface-container-low p-space-md">
        <dl className="grid grid-cols-3 gap-space-sm rounded-lg bg-surface-container-lowest p-space-sm">
            {rows.map(([label, value]) => (
                <div key={label}>
                    <dt className="font-body-sm text-body-sm text-on-surface-variant">{label}</dt>
                    <dd className="font-label-md text-label-md font-bold">{value}</dd>
                </div>
            ))}
        </dl>
        <p className="rounded-lg bg-tertiary-fixed/40 p-space-sm font-title-md text-title-md text-tertiary">{limit}</p>
    </div>
);
