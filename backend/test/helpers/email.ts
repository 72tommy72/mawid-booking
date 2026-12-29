import { sentEmails } from '../../src/email/mailer';

export function clearEmails() {
    sentEmails.length = 0;
}

/** Extracts the `token` query parameter from the last email sent to `to`. */
export function lastTokenSentTo(to: string): string {
    const email = [...sentEmails].reverse().find((e) => e.to === to);
    if (!email) throw new Error(`No email sent to ${to}`);
    const match = /token=([A-Za-z0-9_-]+)/.exec(email.text);
    if (!match) throw new Error(`No token in email "${email.subject}"`);
    return decodeURIComponent(match[1]);
}

export { sentEmails };
