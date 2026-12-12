import { NotificationType } from '../../common/enums/notification-type.enum.js';
import {
  escapeHtml,
  NOTIFICATION_EMAIL_COPY,
  renderNotificationEmail,
} from './email-templates.js';

const input = {
  recipientName: 'Thabo',
  title: 'Work order completed',
  message: 'The mixer tap was replaced.',
  actionUrl: 'https://fixtrack.test/work-orders/abc',
  occurredAt: new Date('2026-11-28T10:00:00.000Z'),
};

describe('email templates', () => {
  it('has copy for every notification type', () => {
    for (const type of Object.values(NotificationType)) {
      expect(NOTIFICATION_EMAIL_COPY[type]?.subject).toBeTruthy();
      expect(NOTIFICATION_EMAIL_COPY[type]?.heading).toBeTruthy();
    }
  });

  it('renders the six reusable templates with their own subject', () => {
    const templateTypes: NotificationType[] = [
      NotificationType.WORK_ORDER_ASSIGNED,
      NotificationType.WORK_ORDER_COMPLETED,
      NotificationType.MAINTENANCE_REQUEST_RECEIVED,
      NotificationType.MAINTENANCE_REQUEST_APPROVED,
      NotificationType.WORK_ORDER_DEADLINE_APPROACHING,
      NotificationType.WORK_ORDER_OVERDUE,
    ];

    const subjects = templateTypes.map(
      (type) => renderNotificationEmail(type, input).subject,
    );

    expect(subjects).toEqual([
      '[FixTrack] New work order assigned',
      '[FixTrack] Work order completed',
      '[FixTrack] Maintenance request received',
      '[FixTrack] Maintenance request status updated',
      '[FixTrack] Deadline approaching',
      '[FixTrack] Work order overdue',
    ]);
  });

  it('escapes interpolated content in the HTML body', () => {
    const rendered = renderNotificationEmail(NotificationType.WORK_ORDER_OVERDUE, {
      ...input,
      recipientName: '<script>alert(1)</script>',
      message: 'Job <b>#12</b> & "friends"',
    });

    expect(rendered.html).not.toContain('<script>');
    expect(rendered.html).toContain('&lt;script&gt;');
    expect(rendered.html).toContain('&amp; &quot;friends&quot;');
    // The plain-text alternative keeps the original characters.
    expect(rendered.text).toContain('Job <b>#12</b> & "friends"');
  });

  it('includes the link and an unsubscribe hint in both parts', () => {
    const rendered = renderNotificationEmail(
      NotificationType.WORK_ORDER_ASSIGNED,
      input,
    );

    expect(rendered.html).toContain(input.actionUrl);
    expect(rendered.text).toContain(input.actionUrl);
    expect(rendered.text).toContain('Notification preferences');
  });

  it('leaves the button out when there is no link', () => {
    const rendered = renderNotificationEmail(NotificationType.WORK_ORDER_OVERDUE, {
      ...input,
      actionUrl: undefined,
    });

    expect(rendered.html).not.toContain('Open in FixTrack</a>');
  });
});

describe('escapeHtml', () => {
  it('escapes the characters that matter in markup', () => {
    expect(escapeHtml(`<>&"'`)).toBe('&lt;&gt;&amp;&quot;&#39;');
  });
});
