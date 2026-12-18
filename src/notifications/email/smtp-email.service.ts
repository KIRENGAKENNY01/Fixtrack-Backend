import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, type Transporter } from 'nodemailer';
import type {
  EmailMessage,
  EmailSendResult,
  EmailService,
} from './email.interface.js';

/**
 * SMTP transport. Credentials come from the environment only and are never
 * included in logs. Without `SMTP_HOST` the service reports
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

    const port = this.configService.get<number>('SMTP_PORT') ?? 587;
    const secure = this.configService.get<boolean>('SMTP_SECURE') ?? false;
    try {
      const info = await this.transporter.sendMail({
        from: this.from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
      });

      this.logger.log(
        JSON.stringify({
          event: 'smtp_send_succeeded',
          host: this.host,
          port,
          secure,
          recipientDomain: recipientDomain(message.to),
        }),
      );
      return { status: 'sent', providerMessageId: info.messageId };
    } catch (error) {
      const smtpError = error as {
        code?: unknown;
        command?: unknown;
        responseCode?: unknown;
        response?: unknown;
        errno?: unknown;
        syscall?: unknown;
        message?: unknown;
      };
      const details = {
        event: 'smtp_send_failed',
        host: this.host,
        port,
        secure,
        recipientDomain: recipientDomain(message.to),
        error: {
          name: error instanceof Error ? error.name : typeof error,
          message: redactAddresses(
            stringValue(
              smtpError.message ??
                (error instanceof Error ? error.message : String(error)),
            ),
          ),
          code: stringValue(smtpError.code),
          command: stringValue(smtpError.command),
          responseCode: smtpError.responseCode,
          response: redactAddresses(stringValue(smtpError.response)),
          errno: stringValue(smtpError.errno),
          syscall: stringValue(smtpError.syscall),
        },
      };
      this.logger.error(JSON.stringify(details));
      throw error;
    }
  }
}

function stringValue(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  return value.slice(0, 1000);
}

function recipientDomain(address: string): string | undefined {
  const domain = address.trim().toLowerCase().split('@').at(-1);
  return domain && domain !== address.trim().toLowerCase() ? domain : undefined;
}

function redactAddresses(value?: string): string | undefined {
  return value?.replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, '[redacted-email]');
}
