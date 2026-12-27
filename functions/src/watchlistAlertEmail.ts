/**
 * ============================================================
 * FILE: functions/src/watchlistAlertEmail.ts
 * PURPOSE:
 *   Outbound email delivery service for deduplicated watchlist match alerts.
 *   Reuses the workspace's RESEND_API_KEY + Firestore `/mail/{outboxId}`
 *   fallback queue pattern and includes direct links to `/app/watchlists`
 *   and `/app/profile` (opt-out).
 *
 * RESPONSIBILITIES:
 *   - Build HTML-escaped and plain-text watchlist match alert emails
 *   - Dispatch via Resend API when `RESEND_API_KEY` is configured
 *   - Fall back to Firestore `/mail/{outboxId}` queue (`firestore_mail_queue`)
 *     when `RESEND_API_KEY` is unset or Resend delivery fails
 *   - Include opt-out link to `/app/profile` and management link to `/app/watchlists`
 *
 * ARCHITECTURE ROLE:
 *   Email delivery helper invoked by `functions/src/watchlistAlerts.ts` after
 *   deduplicated `match_logs` documents are committed.
 *
 * KEY ELEMENTS:
 *   - WatchlistAlertEmailPayload
 *   - WatchlistAlertEmailDispatchResult
 *   - WatchlistAlertEmailService
 *   - buildWatchlistAlertOutboxId
 *
 * DEPENDENCIES:
 *   - Global fetch (Node 22+ / Node 24)
 *
 * DATA FLOW:
 *   Input:
 *     Matched erfNumber, allotmentArea, watchlistId, optional watchlistName,
 *     recipient email, matchedAt timestamp
 *   Output:
 *     Delivery result ({ dispatched, channel, outboxId }) via Resend or
 *     Firestore `/mail/{outboxId}` queue
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to deliver deduplicated watchlist match alert emails
 *     when both the watchlist and `user_profiles/{uid}.notificationPreferences.emailAlerts`
 *     are enabled.
 * ============================================================
 */

export interface WatchlistAlertEmailPayload {
  watchlistId: string;
  watchlistName?: string;
  ownerUid: string;
  toEmail: string;
  erfNumber: string;
  allotmentArea: string;
  matchedAt: string;
  tenantId?: string;
}

export interface WatchlistAlertEmailDispatchResult {
  dispatched: boolean;
  channel: 'resend' | 'firestore_mail_queue';
  outboxId: string;
}

export interface WatchlistAlertEmailDeps {
  enqueueMail?: (outboxId: string, doc: Record<string, unknown>) => Promise<void>;
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  logger?: Pick<Console, 'warn' | 'error'>;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeIdSegment(value: string): string {
  return value.trim().replace(/[^a-zA-Z0-9_-]+/g, '_');
}

export function buildWatchlistAlertOutboxId(watchlistId: string, erfNumber: string): string {
  return `watchlist_${sanitizeIdSegment(watchlistId)}_${sanitizeIdSegment(erfNumber)}`;
}

export class WatchlistAlertEmailService {
  private readonly enqueueMail: WatchlistAlertEmailDeps['enqueueMail'];
  private readonly env: Record<string, string | undefined>;
  private readonly fetchImpl: typeof fetch;
  private readonly logger: Pick<Console, 'warn' | 'error'>;

  constructor(deps: WatchlistAlertEmailDeps = {}) {
    this.enqueueMail = deps.enqueueMail;
    this.env = deps.env ?? process.env;
    this.fetchImpl = deps.fetchImpl ?? fetch;
    this.logger = deps.logger ?? console;
  }

  public buildEmailMessage(payload: WatchlistAlertEmailPayload): {
    subject: string;
    text: string;
    html: string;
  } {
    const appBaseUrl = (
      this.env.APP_BASE_URL ||
      this.env.PUBLIC_APP_URL ||
      'https://capewise.co.za'
    ).replace(/\/+$/, '');
    const watchlistsUrl = `${appBaseUrl}/app/watchlists`;
    const profileUrl = `${appBaseUrl}/app/profile`;

    const safeArea = payload.allotmentArea || 'Unknown area';
    const safeListName = payload.watchlistName?.trim() || 'your watchlist';
    const subject = `CapeWise Watchlist Match: Erf ${payload.erfNumber} (${safeArea})`;

    const text = [
      'Hello,',
      '',
      `A property matching "${safeListName}" was found on CapeWise:`,
      `- Erf: ${payload.erfNumber}`,
      `- Allotment Area: ${safeArea}`,
      `- Matched At: ${payload.matchedAt}`,
      '',
      `View your matches and manage per-watchlist rules:`,
      watchlistsUrl,
      '',
      `To pause or disable watchlist email alerts, update your Email Alerts setting in your profile:`,
      profileUrl,
    ].join('\n');

    const escapedListName = escapeHtml(safeListName);
    const escapedErf = escapeHtml(payload.erfNumber);
    const escapedArea = escapeHtml(safeArea);
    const escapedMatchedAt = escapeHtml(payload.matchedAt);
    const escapedWatchlistsUrl = escapeHtml(watchlistsUrl);
    const escapedProfileUrl = escapeHtml(profileUrl);

    const html = [
      '<p>Hello,</p>',
      `<p>A property matching <strong>${escapedListName}</strong> was found on CapeWise:</p>`,
      '<ul>',
      `<li><strong>Erf:</strong> ${escapedErf}</li>`,
      `<li><strong>Allotment Area:</strong> ${escapedArea}</li>`,
      `<li><strong>Matched At:</strong> ${escapedMatchedAt}</li>`,
      '</ul>',
      `<p><a href="${escapedWatchlistsUrl}">View watchlist matches and alert rules</a></p>`,
      `<p style="font-size:12px;color:#64748b;">Don't want these emails? <a href="${escapedProfileUrl}">Disable Email Alerts in your Profile settings</a>.</p>`,
    ].join('');

    return { subject, text, html };
  }

  public async sendMatchAlert(
    payload: WatchlistAlertEmailPayload
  ): Promise<WatchlistAlertEmailDispatchResult> {
    const message = this.buildEmailMessage(payload);
    const fromEmail =
      this.env.WATCHLIST_ALERT_EMAIL_FROM ||
      this.env.INVITE_EMAIL_FROM ||
      'no-reply@capewise.co.za';
    const outboxId = buildWatchlistAlertOutboxId(payload.watchlistId, payload.erfNumber);
    const resendApiKey = this.env.RESEND_API_KEY;

    if (resendApiKey) {
      try {
        const response = await this.fetchImpl('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: fromEmail,
            to: [payload.toEmail],
            subject: message.subject,
            text: message.text,
            html: message.html,
          }),
        });
        if (response.ok) {
          return {
            dispatched: true,
            channel: 'resend',
            outboxId,
          };
        }
        const errText = await response.text().catch(() => '');
        this.logger.error(
          `[watchlistAlerts] Resend alert email failed (${response.status}) for watchlist=${payload.watchlistId} erf=${payload.erfNumber}: ${errText}`
        );
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        this.logger.error(
          `[watchlistAlerts] Resend alert email threw for watchlist=${payload.watchlistId} erf=${payload.erfNumber}: ${msg}`
        );
      }
    }

    if (this.enqueueMail) {
      await this.enqueueMail(outboxId, {
        to: [payload.toEmail],
        from: fromEmail,
        message,
        metadata: {
          type: 'watchlist_match_alert',
          watchlistId: payload.watchlistId,
          ownerUid: payload.ownerUid,
          erfNumber: payload.erfNumber,
          allotmentArea: payload.allotmentArea,
          ...(payload.tenantId ? { tenantId: payload.tenantId } : {}),
          channel: 'firestore_mail_queue',
        },
        createdAt: new Date().toISOString(),
      });
      return {
        dispatched: true,
        channel: 'firestore_mail_queue',
        outboxId,
      };
    }

    return {
      dispatched: false,
      channel: 'firestore_mail_queue',
      outboxId,
    };
  }
}
