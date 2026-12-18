import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EmailMessage, EmailSendResult, EmailService } from './email.interface.js';

/** Sends transactional email through Resend's HTTPS API. */
@Injectable()
export class ResendEmailService implements EmailService {
  private readonly logger = new Logger(ResendEmailService.name);
  private readonly apiKey?: string;
  private readonly from?: string;

  constructor(configService: ConfigService) {
    this.apiKey = configService.get<string>('RESEND_API_KEY');
    this.from = configService.get<string>('MAIL_FROM');
    if (!this.configured) {
      const missing = [
        !this.apiKey ? 'RESEND_API_KEY' : null,
        !this.from ? 'MAIL_FROM' : null,
      ].filter(Boolean);
      this.logger.warn(`Resend email is not configured. Missing ${missing.join(', ')}.`);
    }
  }

  get configured(): boolean {
    return Boolean(this.apiKey && this.from);
  }

  async send(message: EmailMessage): Promise<EmailSendResult> {
    if (!this.apiKey || !this.from) {
      this.logger.warn('Resend email skipped because configuration is incomplete.');
      return { status: 'skipped', reason: 'Resend is not configured' };
    }

    this.logger.log('Submitting email to Resend.');
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: this.from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          html: message.html,
        }),
      });
      const result = await response.json().catch(() => null) as {
        id?: string;
        message?: string;
      } | null;
      if (!response.ok) {
        const detail = result?.message?.replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, '[redacted-email]').slice(0, 500);
        throw new Error(`Resend returned HTTP ${response.status}${detail ? `: ${detail}` : ''}`);
      }
      if (!result?.id) throw new Error('Resend returned no email ID');
      this.logger.log('Resend accepted the email.');
      return { status: 'sent', providerMessageId: result.id };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown request error';
      this.logger.error(`Resend email request failed: ${message.replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, '[redacted-email]').slice(0, 500)}`);
      throw error;
    }
  }
}
