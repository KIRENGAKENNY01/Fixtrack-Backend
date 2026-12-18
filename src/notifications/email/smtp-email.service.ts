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
        connectionTimeout:
          configService.get<number>('SMTP_CONNECTION_TIMEOUT_MS') ?? 8000,
        greetingTimeout:
          configService.get<number>('SMTP_GREETING_TIMEOUT_MS') ?? 8000,
        socketTimeout:
          configService.get<number>('SMTP_SOCKET_TIMEOUT_MS') ?? 10000,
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
    const domain = recipientDomain(message.to) ?? 'unknown';
    this.logger.log(`SMTP send requested for recipient domain ${domain}.`);

    if (!this.transporter) {
      this.logger.warn(
        'SMTP send skipped: no transporter is initialized. Check SMTP_HOST and restart the service after configuring it.',
      );
      return { status: 'skipped', reason: 'SMTP is not configured' };
    }

    const port = this.configService.get<number>('SMTP_PORT') ?? 587;
    const secure = this.configService.get<boolean>('SMTP_SECURE') ?? false;
    const connectionTimeout =
      this.configService.get<number>('SMTP_CONNECTION_TIMEOUT_MS') ?? 8000;
    const greetingTimeout =
      this.configService.get<number>('SMTP_GREETING_TIMEOUT_MS') ?? 8000;
    const socketTimeout =
      this.configService.get<number>('SMTP_SOCKET_TIMEOUT_MS') ?? 10000;
    let stage = 'prepare';
    try {
      this.logger.log(
        `SMTP transport is configured: host=${this.host}, port=${port}, secure=${secure}, connectionTimeoutMs=${connectionTimeout}, greetingTimeoutMs=${greetingTimeout}, socketTimeoutMs=${socketTimeout}, recipientDomain=${domain}.`,
      );
      stage = 'sendMail';
      this.logger.debug(
        `Submitting message to SMTP transport for recipient domain ${domain}.`,
      );
      const info = await this.transporter.sendMail({
        from: this.from,
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
      });

      this.logger.log(
        `SMTP transport accepted the message for recipient domain ${domain} via ${this.host}:${port} (secure=${secure}).`,
      );
      return { status: 'sent', providerMessageId: info.messageId };
    } catch (error) {
      this.logger.error('SMTP sendMail failed.');
      const smtpError = (typeof error === 'object' && error !== null ? error : {}) as {
        code?: unknown;
        command?: unknown;
        responseCode?: unknown;
        response?: unknown;
        errno?: unknown;
        syscall?: unknown;
        message?: unknown;
      };
      this.logger.error(
        `SMTP server response: code=${stringValue(String(smtpError.responseCode ?? 'unavailable'))}, command=${redactAddresses(stringValue(smtpError.command)) ?? 'unavailable'}, response=${redactAddresses(stringValue(smtpError.response)) ?? 'unavailable'}`,
      );
      const safeError = new Error(
        redactAddresses(
          stringValue(
            smtpError.message ??
              (error instanceof Error ? error.message : String(error)),
          ),
        ) ?? 'SMTP send failed',
      );
      safeError.name = error instanceof Error ? error.name : 'SmtpSendError';
      Object.assign(safeError, {
        smtpHost: this.host,
        smtpPort: port,
        smtpSecure: secure,
        smtpConnectionTimeoutMs: connectionTimeout,
        smtpGreetingTimeoutMs: greetingTimeout,
        smtpSocketTimeoutMs: socketTimeout,
        recipientDomain: domain,
        smtpStage: stage,
        smtpCode: stringValue(smtpError.code),
        smtpCommand: stringValue(smtpError.command),
        smtpResponseCode: smtpError.responseCode,
        smtpResponse: redactAddresses(stringValue(smtpError.response)),
        errno: stringValue(smtpError.errno),
        syscall: stringValue(smtpError.syscall),
      });
      // ConsoleLogger serializes Error objects into its standard JSON `error`
      // field, including safe SMTP properties attached above.
      this.logger.error(safeError);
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
