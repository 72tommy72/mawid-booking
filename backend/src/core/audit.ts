import type { Prisma } from '../generated/prisma/client';
import type { Tx } from './types';

export type AuditAction =
    | 'user.role_changed'
    | 'user.deactivated'
    | 'user.reactivated'
    | 'user.email_changed'
    | 'user.deleted'
    | 'user.two_factor_reset'
    | 'provider_application.approved'
    | 'provider_application.rejected'
    | 'booking.cancelled_by_admin'
    | 'payment.refunded_by_admin'
    | 'refund.settled'
    | 'report.resolved'
    | 'service.suspended'
    | 'review.hidden';

/**
 * Appends an audit entry. Always pass the transaction of the change being audited, so the entry
 * exists if and only if the change committed. Entries are never updated or deleted by the app.
 */
export async function audit(
    tx: Tx,
    entry: {
        actorId: string | null;
        action: AuditAction;
        targetType: 'User' | 'ProviderApplication' | 'Booking' | 'Report' | 'Review' | 'Service';
        targetId: string;
        details?: Prisma.InputJsonObject;
    },
): Promise<void> {
    await tx.auditLog.create({ data: entry });
}
