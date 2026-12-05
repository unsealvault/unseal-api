// src/mail/mail.service.ts
import { Injectable, Logger } from '@nestjs/common';
import { Resend } from 'resend';
import config from 'src/config';

// ইউজারের ইনপুট ইমেইল HTML-এ বসানোর আগে escape করতেই হবে (HTML injection ঠেকাতে)
const escapeHtml = (s: string = '') =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');


// outbox worker এই ফলাফল দেখে সিদ্ধান্ত নেয়: retry / নতুন key / চূড়ান্ত failed
export type MailSendResult =
  | { ok: true }
  | {
      ok: false;
      permanent: boolean; // true হলে আর retry নয় (ভুল ঠিকানা ইত্যাদি)
      unknownOutcome: boolean; // true হলে মেইল গিয়ে থাকতে পারে → পরের বার একই idempotency key
      message: string;
    };

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private resend: Resend;

  constructor() {
    this.resend = new Resend(config.resend_api_key);
  }

  async sendUnsealNotification(
    recipientEmail: string,
    letterId: string,
    createdAt: Date,
    idempotencyKey: string,
  ): Promise<MailSendResult> {
    const unsealUrl = `${config.frontend_url}/unseal/${letterId}`; // ✅ fallback এখন src/config-এ

    try {
      // Resend SDK API-র ব্যর্থতায় throw করে না; { data, error } ফেরত দেয়
      const { error } = await this.resend.emails.send(
        {
        from: config.mail_from, // ✅ "from" এখন এক জায়গায় (src/config)। কাস্টম ডোমেইন ভেরিফাই না করা পর্যন্ত default টেস্ট অ্যাড্রেস কাজ করে
        to: recipientEmail,
        subject: 'A memory from your past has unlocked 📜',
        html: `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 32px 24px; background-color: #0b0c0e; color: #ededed; border-radius: 12px; border: 1px solid #222;">
            <div style="text-align: center; margin-bottom: 24px;">
              <span style="font-size: 11px; letter-spacing: 0.2em; text-transform: uppercase; color: #991b1b; font-weight: 600;">Unseal Protocol</span>
              <h1 style="font-size: 22px; font-weight: 500; margin-top: 8px; color: #ffffff;">The Time Lock Has Expired</h1>
              <p style="font-size: 13px; color: #888; margin-top: 4px;">Sealed on ${new Date(createdAt).toLocaleDateString()}</p>
            </div>

            <div style="background-color: #141619; border: 1px solid #26292e; border-radius: 8px; padding: 20px; text-align: center; margin-bottom: 24px;">
              <p style="font-size: 14px; color: #ccc; line-height: 1.6; margin: 0 0 16px 0;">
                A time capsule designated for this address is now ready to be opened. Log in with this email address to read it. Letters are stored encrypted (AES-256-GCM) until their delivery date.
              </p>
              <a href="${unsealUrl}" style="display: inline-block; background-color: #991b1b; color: #ffffff; text-decoration: none; font-size: 13px; font-weight: 500; padding: 10px 24px; border-radius: 6px; letter-spacing: 0.05em; text-transform: uppercase;">
                Unseal Capsule
              </a>
            </div>

            <p style="font-size: 11px; text-align: center; color: #555; margin: 0;">
              Encrypted at rest · AES-256-GCM
            </p>
          </div>
        `,
        },
        { idempotencyKey }, // একই key দিয়ে আবার পাঠালে Resend duplicate মেইল পাঠায় না
      );

      if (!error) {
        this.logger.log(`Dispatch notification sent successfully to ${recipientEmail}`);
        return { ok: true };
      }

      const status = (error as { statusCode?: number | null }).statusCode ?? null;
      // 4xx (408/409/429 বাদে) = অনুরোধই ভুল (ভুল ঠিকানা ইত্যাদি), retry করে লাভ নেই
      const permanent =
        status !== null && status >= 400 && status < 500 && ![408, 409, 429].includes(status);
      // নেটওয়ার্ক ত্রুটি, 5xx, timeout, বা 409 (একই key এখনো চলছে): মেইল গিয়ে থাকতে পারে
      const unknownOutcome =
        status === null || status >= 500 || status === 408 || status === 409;

      this.logger.warn(`Resend rejected unseal email to ${recipientEmail}: ${error.message}`);
      return { ok: false, permanent, unknownOutcome, message: error.message };
    } catch (error) {
      // fetch নিজেই ব্যর্থ — ফল অনিশ্চিত
      this.logger.error(`Failed to send unseal email to ${recipientEmail}`, error);
      return {
        ok: false,
        permanent: false,
        unknownOutcome: true,
        message: error instanceof Error ? error.message : 'unexpected error',
      };
    }
  }

  // ==================================================
  // EMAIL VERIFICATION
  // ==================================================
  async sendVerificationEmail(
    to: string,
    name: string,
    verifyUrl: string,
  ): Promise<boolean> {
    const from = config.mail_from;
    const safeName = escapeHtml(name || 'there');

    try {
      // Resend v6 API error-এ throw করে না, { data, error } ফেরত দেয় — তাই error চেক করা জরুরি
      const { error } = await this.resend.emails.send({
        from,
        to,
        subject: 'Verify your Unseal account',
        text: `Hi ${name || 'there'},\n\nConfirm your email to activate your Unseal account:\n${verifyUrl}\n\nThis link expires in 24 hours. If you didn't create an account, you can ignore this email.`,
        html: `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 32px 24px; background-color: #0b0c0e; color: #ededed; border-radius: 12px; border: 1px solid #222;">
            <div style="text-align: center; margin-bottom: 24px;">
              <span style="font-size: 11px; letter-spacing: 0.2em; text-transform: uppercase; color: #991b1b; font-weight: 600;">Unseal Protocol</span>
              <h1 style="font-size: 22px; font-weight: 500; margin-top: 8px; color: #ffffff;">Verify your email</h1>
            </div>

            <div style="background-color: #141619; border: 1px solid #26292e; border-radius: 8px; padding: 20px; text-align: center; margin-bottom: 24px;">
              <p style="font-size: 14px; color: #ccc; line-height: 1.6; margin: 0 0 16px 0;">
                Hi ${safeName}, confirm your email address to activate your account.
              </p>
              <a href="${verifyUrl}" style="display: inline-block; background-color: #991b1b; color: #ffffff; text-decoration: none; font-size: 13px; font-weight: 500; padding: 10px 24px; border-radius: 6px; letter-spacing: 0.05em; text-transform: uppercase;">
                Verify Email
              </a>
              <p style="font-size: 12px; color: #888; line-height: 1.6; margin: 16px 0 0 0;">
                This link expires in 24 hours and can be used only once.
              </p>
            </div>

            <p style="font-size: 11px; text-align: center; color: #555; margin: 0;">
              Didn't create an Unseal account? You can safely ignore this email.
            </p>
          </div>
        `,
      });

      if (error) {
        this.logger.error(`Resend rejected verification email: ${error.message}`);
        return false;
      }
      return true;
    } catch (error) {
      this.logger.error('Failed to send verification email', error);
      return false;
    }
  }

  // ==================================================
  // PASSWORD RESET
  // ==================================================
  async sendPasswordResetEmail(
    to: string,
    name: string,
    resetUrl: string,
  ): Promise<boolean> {
    const from = config.mail_from;
    const safeName = escapeHtml(name || 'there');

    try {
      const { error } = await this.resend.emails.send({
        from,
        to,
        subject: 'Reset your Unseal password',
        text: `Hi ${name || 'there'},\n\nWe received a request to reset your Unseal password. Use this link to choose a new one:\n${resetUrl}\n\nThis link expires in 1 hour and can be used only once. If you didn't ask for this, you can ignore this email — your password won't change.`,
        html: `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 32px 24px; background-color: #0b0c0e; color: #ededed; border-radius: 12px; border: 1px solid #222;">
            <div style="text-align: center; margin-bottom: 24px;">
              <span style="font-size: 11px; letter-spacing: 0.2em; text-transform: uppercase; color: #991b1b; font-weight: 600;">Unseal Protocol</span>
              <h1 style="font-size: 22px; font-weight: 500; margin-top: 8px; color: #ffffff;">Reset your password</h1>
            </div>

            <div style="background-color: #141619; border: 1px solid #26292e; border-radius: 8px; padding: 20px; text-align: center; margin-bottom: 24px;">
              <p style="font-size: 14px; color: #ccc; line-height: 1.6; margin: 0 0 16px 0;">
                Hi ${safeName}, we received a request to reset your password. Click the button below to choose a new one.
              </p>
              <a href="${resetUrl}" style="display: inline-block; background-color: #991b1b; color: #ffffff; text-decoration: none; font-size: 13px; font-weight: 500; padding: 10px 24px; border-radius: 6px; letter-spacing: 0.05em; text-transform: uppercase;">
                Reset Password
              </a>
              <p style="font-size: 12px; color: #888; line-height: 1.6; margin: 16px 0 0 0;">
                This link expires in 1 hour and can be used only once.
              </p>
            </div>

            <p style="font-size: 11px; text-align: center; color: #555; margin: 0;">
              Didn't ask for this? You can safely ignore this email — your password won't change.
            </p>
          </div>
        `,
      });

      if (error) {
        this.logger.error(`Resend rejected password reset email: ${error.message}`);
        return false;
      }
      return true;
    } catch (error) {
      this.logger.error('Failed to send password reset email', error);
      return false;
    }
  }

  // ==================================================
  // CONTACT FORM EMAILS
  // ==================================================

  /** Support inbox-এ নতুন মেসেজের নোটিফিকেশন (Reply-To = ইউজারের ইমেইল) */
  async sendContactNotification(data: {
    ticketId: string;
    name: string;
    email: string;
    topic: string;
    orderId?: string;
    message: string;
    createdAt: Date;
  }): Promise<boolean> {
    const to = config.support_email;
    const from = config.mail_from; // ✅ আগে এখানে আলাদা env (MAIL_FROM) পড়া হতো — এখন একই mail_from

    try {
      await this.resend.emails.send({
        from,
        to,
        replyTo: data.email,
        subject: `[${data.ticketId}] ${data.topic} — ${data.name}`,
        html: `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 28px 24px; background-color: #0b0c0e; color: #ededed; border-radius: 12px; border: 1px solid #222;">
            <span style="font-size: 11px; letter-spacing: 0.2em; text-transform: uppercase; color: #991b1b; font-weight: 600;">New Dispatch · ${escapeHtml(data.ticketId)}</span>
            <h1 style="font-size: 20px; font-weight: 500; margin: 8px 0 20px; color: #fff;">${escapeHtml(data.topic)}</h1>

            <table style="width: 100%; font-size: 13px; color: #ccc; border-collapse: collapse; margin-bottom: 20px;">
              <tr><td style="padding: 6px 0; color: #888; width: 90px;">Name</td><td>${escapeHtml(data.name)}</td></tr>
              <tr><td style="padding: 6px 0; color: #888;">Email</td><td>${escapeHtml(data.email)}</td></tr>
              <tr><td style="padding: 6px 0; color: #888;">Order ID</td><td>${escapeHtml(data.orderId || '—')}</td></tr>
              <tr><td style="padding: 6px 0; color: #888;">Received</td><td>${new Date(data.createdAt).toUTCString()}</td></tr>
            </table>

            <div style="background-color: #141619; border: 1px solid #26292e; border-radius: 8px; padding: 16px; font-size: 14px; line-height: 1.6; color: #ddd; white-space: pre-wrap;">${escapeHtml(data.message)}</div>

            <p style="font-size: 11px; color: #555; margin: 20px 0 0;">Just hit Reply — it goes straight to ${escapeHtml(data.email)}.</p>
          </div>
        `,
      });
      this.logger.log(`Contact notification sent for ${data.ticketId}`);
      return true;
    } catch (error) {
      this.logger.error(`Failed to send contact notification ${data.ticketId}`, error);
      return false;
    }
  }

  /** মেসেজ পাঠানো ইউজারকে অটো-রিপ্লাই (confirmation) */
  async sendContactAutoReply(data: {
    ticketId: string;
    name: string;
    email: string;
    topic: string;
  }): Promise<boolean> {
    const from = config.mail_from; // ✅ আগে এখানে আলাদা env (MAIL_FROM) পড়া হতো — এখন একই mail_from

    try {
      await this.resend.emails.send({
        from,
        to: data.email,
        subject: `We got your message · ${data.ticketId}`,
        html: `
          <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 32px 24px; background-color: #0b0c0e; color: #ededed; border-radius: 12px; border: 1px solid #222;">
            <div style="text-align: center; margin-bottom: 24px;">
              <span style="font-size: 11px; letter-spacing: 0.2em; text-transform: uppercase; color: #991b1b; font-weight: 600;">Unseal Protocol</span>
              <h1 style="font-size: 22px; font-weight: 500; margin-top: 8px; color: #fff;">Dispatch Logged</h1>
            </div>

            <div style="background-color: #141619; border: 1px solid #26292e; border-radius: 8px; padding: 20px; margin-bottom: 20px;">
              <p style="font-size: 14px; color: #ccc; line-height: 1.6; margin: 0 0 12px;">Hi ${escapeHtml(data.name)},</p>
              <p style="font-size: 14px; color: #ccc; line-height: 1.6; margin: 0 0 12px;">
                Thanks for reaching out about <strong style="color:#fff;">${escapeHtml(data.topic)}</strong>.
                Our team will reply within 24–48 hours (1–2 business days).
              </p>
              <p style="font-size: 13px; color: #888; margin: 0;">Reference: <span style="font-family: monospace; color: #ddd;">${escapeHtml(data.ticketId)}</span></p>
            </div>

            <p style="font-size: 11px; text-align: center; color: #555; margin: 0;">
              Never share your account password with anyone — including us.
            </p>
          </div>
        `,
      });
      return true;
    } catch (error) {
      this.logger.error(`Failed to send contact auto-reply to ${data.email}`, error);
      return false;
    }
  }
}
