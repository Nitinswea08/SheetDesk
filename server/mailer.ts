import crypto from 'node:crypto';
import nodemailer from 'nodemailer';

export interface PasswordResetEmailParams {
  toEmail: string;
  userName: string;
  temporaryPassword: string;
  adminEmail: string;
  adminNote?: string | null;
  appUrl?: string;
}

export interface PasswordResetEmailResult {
  sent: boolean;
  provider: 'smtp' | 'manual';
  message: string;
  subject: string;
  bodyText: string;
  bodyHtml: string;
  mailtoUrl: string;
}

export function escapeHtml(input: string): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeHttpUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

function extractEmailAddress(fromHeader: string): string {
  const match = fromHeader.match(/<([^>]+)>/);
  const raw = (match?.[1] || fromHeader).trim();
  return raw.includes('@') ? raw : 'no-reply@sheetdesk.local';
}

export function buildPasswordResetEmailContent(params: PasswordResetEmailParams): {
  subject: string;
  bodyText: string;
  bodyHtml: string;
  mailtoUrl: string;
} {
  const appLink = sanitizeHttpUrl(params.appUrl || process.env.APP_URL || '');
  const safeName = (params.userName || 'User').trim() || 'User';
  const subject = 'SheetDesk: Your temporary sign-in password is ready';

  const lines = [
    `Hello ${safeName},`,
    '',
    'Your SheetDesk workspace administrator processed your password reset request and generated a one-time temporary password for your account.',
    '',
    `Account Email: ${params.toEmail}`,
    `Temporary Password: ${params.temporaryPassword}`,
    ...(params.adminNote ? ['', `Administrator Note: ${params.adminNote}`] : []),
    '',
    'How to finish signing in:',
    '1. Open SheetDesk and sign in using your email and the temporary password above.',
    '2. Immediately after signing in, a Set Password popup will ask you to choose your own personal password.',
    ...(appLink ? ['', `Sign in to SheetDesk: ${appLink}`] : []),
    '',
    `Processed by workspace admin: ${params.adminEmail}`,
    'You received this transactional security message because a password reset was issued for your SheetDesk account.',
  ];
  const bodyText = lines.join('\n');

  const htmlName = escapeHtml(safeName);
  const htmlEmail = escapeHtml(params.toEmail);
  const htmlTempPw = escapeHtml(params.temporaryPassword);
  const htmlAdminEmail = escapeHtml(params.adminEmail);
  const htmlNote = params.adminNote ? escapeHtml(params.adminNote) : '';
  const htmlAppLink = appLink ? escapeHtml(appLink) : '';

  const bodyHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#e6ebf0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">
    Use your one-time temporary password to sign in and set a new personal password in SheetDesk.
  </div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#e6ebf0;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background-color:#ffffff;border:1px solid #cbd5e1;border-radius:14px;overflow:hidden;">
          <tr>
            <td style="background-color:#0f766e;padding:20px 24px;color:#ffffff;">
              <div style="font-size:18px;font-weight:700;letter-spacing:-0.01em;margin:0;">SheetDesk Workspace Security</div>
              <div style="font-size:13px;color:#ccfbf1;margin-top:4px;">Password Reset Confirmation</div>
            </td>
          </tr>
          <tr>
            <td style="padding:24px;">
              <p style="margin:0 0 14px;font-size:15px;line-height:1.5;color:#0f172a;">
                Hello <strong>${htmlName}</strong>,
              </p>
              <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#334155;">
                Your workspace administrator updated your account password. Use the one-time temporary password below to sign in, then set your own personal password in the popup prompt.
              </p>

              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f4f6f9;border:1px solid #cbd5e1;border-radius:10px;margin-bottom:18px;">
                <tr>
                  <td style="padding:16px;">
                    <div style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;color:#475569;margin-bottom:4px;">
                      Account Email
                    </div>
                    <div style="font-size:14px;font-weight:600;color:#0f172a;margin-bottom:14px;word-break:break-all;">
                      ${htmlEmail}
                    </div>
                    <div style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.06em;color:#475569;margin-bottom:6px;">
                      Temporary Sign-In Password
                    </div>
                    <div style="background-color:#ffffff;border:1px solid #cbd5e1;border-radius:8px;padding:10px 14px;font-family:'SFMono-Regular',Consolas,'Liberation Mono',Menlo,monospace;font-size:16px;font-weight:700;letter-spacing:0.04em;color:#0f172a;word-break:break-all;">
                      ${htmlTempPw}
                    </div>
                  </td>
                </tr>
              </table>

              ${
                htmlNote
                  ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#fffbeb;border:1px solid #fcd34d;border-radius:10px;margin-bottom:18px;">
                <tr>
                  <td style="padding:12px 14px;font-size:13px;line-height:1.5;color:#78350f;">
                    <strong>Note from Admin:</strong> ${htmlNote}
                  </td>
                </tr>
              </table>`
                  : ''
              }

              <div style="font-size:13px;line-height:1.6;color:#334155;margin-bottom:20px;">
                <strong style="color:#0f172a;">Next steps:</strong>
                <ol style="margin:6px 0 0;padding-left:18px;">
                  <li style="margin-bottom:4px;">Open SheetDesk and sign in with your email and temporary password.</li>
                  <li>Choose and confirm your personal password in the Set Password popup.</li>
                </ol>
              </div>

              ${
                htmlAppLink
                  ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin-bottom:18px;">
                <tr>
                  <td align="center" style="background-color:#0f766e;border-radius:8px;">
                    <a href="${htmlAppLink}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:11px 20px;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;">
                      Sign In to SheetDesk
                    </a>
                  </td>
                </tr>
              </table>`
                  : ''
              }

              <hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0 14px;" />
              <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">
                Processed by administrator: <strong style="color:#334155;">${htmlAdminEmail}</strong>.<br />
                This transactional security notice was sent only because a password update was completed for your SheetDesk account.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const mailtoUrl = `mailto:${encodeURIComponent(params.toEmail)}?subject=${encodeURIComponent(
    subject
  )}&body=${encodeURIComponent(bodyText)}`;

  return { subject, bodyText, bodyHtml, mailtoUrl };
}

export async function sendPasswordResetEmail(
  params: PasswordResetEmailParams
): Promise<PasswordResetEmailResult> {
  const { subject, bodyText, bodyHtml, mailtoUrl } = buildPasswordResetEmailContent(params);

  const host = (process.env.SMTP_HOST || '').trim();
  const user = (process.env.SMTP_USER || '').trim();
  const pass = (process.env.SMTP_PASS || '').trim();
  const port = Number(process.env.SMTP_PORT || 587);
  const rawFrom = (process.env.SMTP_FROM || user || 'no-reply@sheetdesk.local').trim();
  const fromEmail = extractEmailAddress(rawFrom);
  const formattedFrom = rawFrom.includes('<') ? rawFrom : `SheetDesk Security <${fromEmail}>`;
  const replyTo = (process.env.SMTP_REPLY_TO || params.adminEmail || fromEmail).trim();
  const domainPart = fromEmail.split('@')[1] || 'sheetdesk.local';
  const refId = `sd-pwreset-${crypto.randomBytes(8).toString('hex')}`;

  if (!host || !user || !pass) {
    return {
      sent: false,
      provider: 'manual',
      message:
        'Password saved to the database immediately. SMTP credentials are not configured in Settings -> Secrets, so use "Send via Email App" or copy the temporary password.',
      subject,
      bodyText,
      bodyHtml,
      mailtoUrl,
    };
  }

  try {
    const transporter = nodemailer.createTransport({
      host,
      port: Number.isFinite(port) && port > 0 ? port : 587,
      secure: port === 465,
      auth: { user, pass },
    });

    await transporter.sendMail({
      from: formattedFrom,
      replyTo,
      to: params.toEmail,
      subject,
      text: bodyText,
      html: bodyHtml,
      messageId: `<${refId}@${domainPart}>`,
      headers: {
        'Auto-Submitted': 'auto-generated',
        'X-Auto-Response-Suppress': 'OOF, AutoReply',
        'X-Entity-Ref-ID': refId,
      },
    });

    return {
      sent: true,
      provider: 'smtp',
      message: `Password saved to database and branded security email delivered to ${params.toEmail}.`,
      subject,
      bodyText,
      bodyHtml,
      mailtoUrl,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'SMTP delivery failed';
    console.warn('SMTP email dispatch failed:', errMsg);
    return {
      sent: false,
      provider: 'manual',
      message: `Password saved to database immediately, but automatic SMTP delivery failed (${errMsg}). Use "Send via Email App" or copy the temporary password.`,
      subject,
      bodyText,
      bodyHtml,
      mailtoUrl,
    };
  }
}
