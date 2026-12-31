import nodemailer from 'nodemailer';
import { buildSmtpTransportConfig } from './feedback-helpers.js';

/**
 * Send account change notifications (name and/or email changes)
 * Gracefully handles SMTP failures without blocking account changes
 */
export async function sendAccountChangeNotification({
  pool,
  user,
  changeType,  // 'name', 'email', or 'both'
  oldEmail,
  newEmail,
  newName,
  createTransport = nodemailer.createTransport,
}) {
  try {
    // Load SMTP settings from database
    const settingsRes = await pool.query(
      "SELECT key, value FROM settings WHERE key IN ('smtp_host', 'smtp_port', 'smtp_from', 'smtp_user', 'smtp_pass')"
    );
    const settingsMap = {};
    for (const row of settingsRes.rows) {
      settingsMap[row.key] = row.value;
    }

    const { transportOptions, from } = buildSmtpTransportConfig(settingsMap);
    const transporter = createTransport(transportOptions);

    // Name change: Notify via old email
    if (changeType === 'name' || changeType === 'both') {
      await transporter.sendMail({
        from,
        to: oldEmail,
        subject: 'Your Cardiac Crusade Account Name Updated',
        text: [
          'Hello,',
          '',
          `Your Cardiac Crusade account name has been updated to: ${newName}`,
          '',
          'If you did not make this change, please contact our support team.',
          '',
          'Best regards,',
          'Cardiac Crusade',
        ].join('\n'),
      });
    }

    // Email change notifications
    if (changeType === 'email' || changeType === 'both') {
      // Notify old email: email was changed
      await transporter.sendMail({
        from,
        to: oldEmail,
        subject: 'Your Cardiac Crusade Account Email Updated',
        text: [
          'Hello,',
          '',
          `Your Cardiac Crusade account email has been changed to: ${newEmail}`,
          '',
          'If you did not authorize this change, please contact our support team immediately.',
          '',
          'Best regards,',
          'Cardiac Crusade',
        ].join('\n'),
      });

      // Notify new email: this email was added to account
      await transporter.sendMail({
        from,
        to: newEmail,
        subject: 'Email Address Added to Your Cardiac Crusade Account',
        text: [
          'Hello,',
          '',
          'This email address has been added to a Cardiac Crusade volunteer account.',
          '',
          'If you did not authorize this action or were not expecting this email, please contact our support team.',
          '',
          'Best regards,',
          'Cardiac Crusade',
        ].join('\n'),
      });
    }

    return { notificationsSent: true, error: null };
  } catch (err) {
    console.error('Error sending account change notifications:', err);
    return {
      notificationsSent: false,
      error: err?.message || 'Failed to send account change notifications',
    };
  }
}
