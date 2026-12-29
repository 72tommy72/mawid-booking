import type { Role } from '../generated/prisma/enums';

declare global {
    namespace Express {
        interface AuthUser {
            id: string;
            role: Role;
            /** Refresh-token family of the signed-in session (access-token claim `sid`). */
            sessionId?: string;
        }
        interface Request {
            /** Correlation id: taken from X-Request-Id or generated. */
            id: string;
            /** Set by the authenticate middleware. Only `{ id, role, sessionId }` — never the full row. */
            user?: AuthUser;
        }
    }
}

export {};
