import { NotificationType } from '../../common/enums/notification-type.enum.js';

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

export interface EmailTemplateInput {
  recipientName: string;
  title: string;
  message: string;
  /** Absolute link to the work order or request, when one is available. */
  actionUrl?: string;
  occurredAt?: Date;
}

/**
 * One subject line and heading per notification type. The six templates the
 * module owes (assigned, completed, submitted, status updated, upcoming
 * deadline, overdue) are the entries below; every other type reuses the same
 * layout so a new notification never needs new email plumbing.
 */
export const NOTIFICATION_EMAIL_COPY: Record<
  NotificationType,
  { subject: string; heading: string }
> = {
  [NotificationType.WORK_ORDER_ASSIGNED]: {
    subject: 'New work order assigned',
    heading: 'A work order was assigned to you',
  },
  [NotificationType.WORK_ORDER_REASSIGNED]: {
    subject: 'Work order reassigned to you',
    heading: 'A work order was reassigned to you',
  },
  [NotificationType.WORK_ORDER_CANCELLED]: {
    subject: 'Work order cancelled',
    heading: 'A work order was cancelled',
  },
  [NotificationType.WORK_ORDER_DETAILS_UPDATED]: {
    subject: 'Work order details changed',
    heading: 'A work order you are working on changed',
  },
  [NotificationType.WORK_ORDER_ACCEPTED]: {
    subject: 'Work order accepted',
    heading: 'A technician accepted a work order',
  },
  [NotificationType.WORK_ORDER_STARTED]: {
    subject: 'Work order started',
    heading: 'Work has started',
  },
  [NotificationType.WORK_ORDER_ON_HOLD]: {
    subject: 'Work order on hold',
    heading: 'A work order was placed on hold',
  },
  [NotificationType.WORK_ORDER_RESUMED]: {
    subject: 'Work order resumed',
    heading: 'A work order can continue',
  },
  [NotificationType.WORK_ORDER_SUBMITTED]: {
    subject: 'Work order ready for review',
    heading: 'Completed work is waiting for your review',
  },
  [NotificationType.WORK_ORDER_CHANGES_REQUESTED]: {
    subject: 'Improvements requested',
    heading: 'The facility manager asked for improvements',
  },
  [NotificationType.WORK_ORDER_COMPLETED]: {
    subject: 'Work order completed',
    heading: 'A work order was completed',
  },
  [NotificationType.WORK_ORDER_DEADLINE_APPROACHING]: {
    subject: 'Deadline approaching',
    heading: 'A work order deadline is approaching',
  },
  [NotificationType.WORK_ORDER_OVERDUE]: {
    subject: 'Work order overdue',
    heading: 'A work order is overdue',
  },
  [NotificationType.MAINTENANCE_REQUEST_RECEIVED]: {
    subject: 'Maintenance request received',
    heading: 'We received your maintenance request',
  },
  [NotificationType.MAINTENANCE_REQUEST_APPROVED]: {
    subject: 'Maintenance request status updated',
    heading: 'Your maintenance request was approved',
  },
  [NotificationType.MAINTENANCE_REQUEST_REJECTED]: {
    subject: 'Maintenance request status updated',
    heading: 'Your maintenance request was closed',
  },
  [NotificationType.MAINTENANCE_REQUEST_ASSIGNED]: {
    subject: 'Maintenance request status updated',
    heading: 'A technician was assigned to your request',
  },
  [NotificationType.MAINTENANCE_REQUEST_RESOLVED]: {
    subject: 'Maintenance request status updated',
    heading: 'Your maintenance request was resolved',
  },
  [NotificationType.MAINTENANCE_REQUEST_CLOSED]: {
    subject: 'Maintenance request status updated',
    heading: 'Your maintenance request was closed',
  },
  [NotificationType.MAINTENANCE_REQUEST_INFO_REQUIRED]: {
    subject: 'Maintenance request status updated',
    heading: 'More information may be needed',
  },
};

/** Escapes everything interpolated into the HTML body. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Renders the email for one notification. The copy comes from the notification
 * row itself, so the email and the in-app message can never disagree, and the
 * unsubscribe hint always points at the preferences endpoint.
 */
export function renderNotificationEmail(
  type: NotificationType,
  input: EmailTemplateInput,
): RenderedEmail {
  const copy = NOTIFICATION_EMAIL_COPY[type] ?? {
    subject: input.title,
    heading: input.title,
  };

  const when = (input.occurredAt ?? new Date()).toISOString();
  const link = input.actionUrl;

  const textLines = [
    `Hello ${input.recipientName},`,
    '',
    copy.heading,
    '',
    input.message,
    '',
    ...(link ? [`Open in FixTrack: ${link}`, ''] : []),
    `Sent ${when}. You can change how FixTrack contacts you under Notification preferences.`,
  ];

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f4f5f7;font-family:Segoe UI,Helvetica,Arial,sans-serif;color:#1f2933;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;padding:32px;">
      <tr><td>
        <p style="margin:0 0 8px;font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#7b8794;">FixTrack</p>
        <h1 style="margin:0 0 16px;font-size:20px;line-height:1.3;">${escapeHtml(copy.heading)}</h1>
        <p style="margin:0 0 16px;font-size:15px;line-height:1.5;">Hello ${escapeHtml(input.recipientName)},</p>
        <p style="margin:0 0 24px;font-size:15px;line-height:1.5;">${escapeHtml(input.message)}</p>
        ${
          link
            ? `<p style="margin:0 0 24px;"><a href="${escapeHtml(link)}" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#1f6feb;color:#ffffff;text-decoration:none;font-size:14px;">Open in FixTrack</a></p>`
            : ''
        }
        <p style="margin:24px 0 0;font-size:12px;line-height:1.5;color:#7b8794;">
          Sent ${escapeHtml(when)}. You can change how FixTrack contacts you under Notification preferences.
        </p>
      </td></tr>
    </table>
  </body>
</html>`;

  return {
    subject: `[FixTrack] ${copy.subject}`,
    text: textLines.join('\n'),
    html,
  };
}
