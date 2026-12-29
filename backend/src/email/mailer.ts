import nodemailer, { type Transporter } from 'nodemailer';
import { config } from '../config/env';
import { logger } from '../core/logger';

export interface OutgoingEmail {
    to: string;
    subject: string;
    html: string;
    text: string;
}

/** Messages captured by the `memory` transport (used by tests). */
export const sentEmails: OutgoingEmail[] = [];

// One transporter for the whole process, built from validated config.
const transporter: Transporter | null =
    config.email.transport === 'smtp'
        ? nodemailer.createTransport({
              host: config.email.smtp.host,
              port: config.email.smtp.port,
              secure: config.email.smtp.secure,
              auth: config.email.smtp.user ? { user: config.email.smtp.user, pass: config.email.smtp.pass } : undefined,
          })
        : null;

export async function sendEmail(email: OutgoingEmail): Promise<void> {
    if (config.email.transport === 'memory') {
        sentEmails.push(email);
        return;
    }
    if (!transporter) {
        // the log transport exists so developers can follow links without an SMTP server;
        // outside production the text body (with its one-time link) is printed as well
        logger.info(
            { to: email.to, subject: email.subject, ...(config.isProduction ? {} : { text: email.text }) },
            'email (log transport)',
        );
        return;
    }
    await transporter.sendMail({ from: config.email.from, ...email });
}

/** Sends without failing the caller: email is a side effect, the state change already happened. */
export async function deliver(email: OutgoingEmail): Promise<void> {
    try {
        await sendEmail(email);
    } catch (err) {
        logger.error({ err, to: email.to, subject: email.subject }, 'email delivery failed');
    }
}
