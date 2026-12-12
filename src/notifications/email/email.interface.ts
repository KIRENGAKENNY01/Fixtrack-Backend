/** Injection token for the email transport. */
export const EMAIL_SERVICE = Symbol('EmailService');

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/**
 * `skipped` means the message was never attempted and never will be (no SMTP
 * host configured, channel not implemented). A delivery that is skipped is
 * marked SKIPPED and is not retried, unlike a transport failure.
 */
export type EmailSendResult =
  | { status: 'sent'; providerMessageId?: string }
  | { status: 'skipped'; reason: string };

export interface EmailService {
  /** True when a transport is configured, so callers can avoid pointless work. */
  readonly configured: boolean;
  send(message: EmailMessage): Promise<EmailSendResult>;
}
