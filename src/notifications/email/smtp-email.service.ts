import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, type Transporter } from 'nodemailer';
import type {
  EmailMessage,
  EmailSendResult,
  EmailService,
} from './email.interface.js';

/**
 * SMTP transport. Credentials come from the environment only; nothing is
 * hardcoded and nothing is logged. Without `SMTP_HOST` the service reports
 * itself as unconfigured, and deliveries are marked SKIPPED instead of being
 * retried forever against a transport that does not exist.
 */
@Injectable()
export class SmtpEmailService implements EmailService {
  private readonly logger = new Logger(SmtpEmailService.name);
  private readonly from: string;
  private readonly host?: string;
  private transporter?: Transporter;

  constructor(private readonly configService: ConfigService) {
    this.host = configService.get<string>('SMTP_HOST');
    this.from =
      configService.get<string>('MAIL_FROM') ?? 'FixTrack <no-reply@fixtrack.local>';

    if (this.configured) {
      this.transporter = createTransport({
        host: this.host,
        port: configService.get<number>('SMTP_PORT') ?? 587,
        secure: configService.get<boolean>('SMTP_SECURE') ?? false,
        auth: configService.get<string>('SMTP_USER')
          ? {
              user: configService.get<string>('SMTP_USER'),
              pass: configService.get<string>('SMTP_PASSWORD'),
            }
          : undefined,
      });
    } else {
      this.logger.warn(
        'SMTP_HOST is not set: email notifications will be recorded as SKIPPED instead of sent.',
      );
    }
  }

  get configured(): boolean {
    return Boolean(this.host);
  }

  async send(message: EmailMessage): Promise<EmailSendResult> {
    if (!this.transporter) {
      return { status: 'skipped', reason: 'SMTP is not configured' };
    }

    const info = await this.transporter.sendMail({
      from: this.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });

    return { status: 'sent', providerMessageId: info.messageId };
  }
}
