import { createHash, randomBytes, randomInt } from 'node:crypto';
import express from 'express';
import bcrypt from 'bcrypt';
import nodemailer from 'nodemailer';
import { generateRegistrationOptions, verifyRegistrationResponse } from '@simplewebauthn/server';
import { isoUint8Array } from '@simplewebauthn/server/helpers';
import { buildSmtpTransportConfig } from './feedback-helpers.js';

const genericMessage = 'If an account exists for that email, a recovery code will be sent.';
const invalidCode = 'Invalid or expired recovery code.';
const tokenHash = token => createHash('sha256').update(token).digest('hex');

export function createRecoveryRouter({
    pool, rpId, origin, createTransport = nodemailer.createTransport,
    generateRegistration = generateRegistrationOptions, verifyRegistration = verifyRegistrationResponse,
}) {
    const router = express.Router();
    const attemptsByIp = new Map();

    function rateLimit(req, res, next) {
        const now = Date.now();
        for (const [ip, entry] of attemptsByIp) {
            if (entry.expires <= now) attemptsByIp.delete(ip);
        }
        const entry = attemptsByIp.get(req.ip) || { count: 0, expires: now + 15 * 60 * 1000 };
        entry.count += 1;
        attemptsByIp.set(req.ip, entry);
        if (entry.count > 30) return res.status(429).json({ message: 'Too many requests. Please try again later.' });
        next();
    }

    router.post('/api/auth/forgot-password', rateLimit, async (req, res) => {
        const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
        if (!email || email.length > 255) return res.status(400).json({ message: 'Enter a valid email address.' });
        try {
            const users = await pool.query('SELECT id, email FROM users WHERE LOWER(email) = $1', [email]);
            if (users.rows.length) {
                const code = randomInt(100000, 1000000).toString();
                const hash = await bcrypt.hash(code, 10);
                const saved = await pool.query(
                    `INSERT INTO otp_storage (email, otp_hash, expires_at, attempts, blocked_until, issued_at, recovery_hash, recovery_expires_at, recovery_user_id, recovery_challenge)
                     VALUES ($1, $2, CURRENT_TIMESTAMP + INTERVAL '10 minutes', 0, NULL, CURRENT_TIMESTAMP, NULL, NULL, NULL, NULL)
                     ON CONFLICT (email) DO UPDATE SET otp_hash = EXCLUDED.otp_hash, expires_at = EXCLUDED.expires_at,
                       attempts = 0, blocked_until = NULL, issued_at = CURRENT_TIMESTAMP,
                       recovery_hash = NULL, recovery_expires_at = NULL, recovery_user_id = NULL, recovery_challenge = NULL
                     WHERE (otp_storage.issued_at IS NULL OR otp_storage.issued_at < CURRENT_TIMESTAMP - INTERVAL '1 minute')
                       AND (otp_storage.blocked_until IS NULL OR otp_storage.blocked_until < CURRENT_TIMESTAMP)
                     RETURNING email`,
                    [email, hash]
                );
                if (saved.rows.length) {
                    const settings = await pool.query("SELECT key, value FROM settings WHERE key IN ('smtp_host', 'smtp_port', 'smtp_from', 'smtp_user', 'smtp_pass')");
                    const config = buildSmtpTransportConfig(Object.fromEntries(settings.rows.map(row => [row.key, row.value])));
                    await createTransport(config.transportOptions).sendMail({
                        from: config.from, to: users.rows[0].email,
                        subject: 'Cardiac Crusade account recovery code',
                        text: `Your account recovery code is ${code}. It expires in 10 minutes.\n\nIf you did not request this code, you can ignore this message.`,
                    });
                }
            }
        } catch (err) {
            console.error('Unable to send recovery email:', err);
        }
        res.json({ success: true, message: genericMessage });
    });

    router.post('/api/auth/verify-otp', rateLimit, async (req, res) => {
        const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
        const otp = typeof req.body.otp === 'string' ? req.body.otp : '';
        if (!email || !/^\d{6}$/.test(otp)) return res.status(400).json({ message: invalidCode });
        let client;
        try {
            client = await pool.connect();
            await client.query('BEGIN');
            const result = await client.query(
                `SELECT o.*, u.id AS user_id FROM otp_storage o JOIN users u ON LOWER(u.email) = o.email
                 WHERE o.email = $1 AND o.expires_at > CURRENT_TIMESTAMP
                   AND (o.blocked_until IS NULL OR o.blocked_until <= CURRENT_TIMESTAMP)
                 FOR UPDATE OF o`, [email]
            );
            const row = result.rows[0];
            if (!row || !row.otp_hash) {
                await client.query('ROLLBACK');
                return res.status(400).json({ message: invalidCode });
            }
            if (!await bcrypt.compare(otp, row.otp_hash)) {
                await client.query(
                    `UPDATE otp_storage SET attempts = attempts + 1,
                     blocked_until = CASE WHEN attempts + 1 >= 3 THEN CURRENT_TIMESTAMP + INTERVAL '5 minutes' ELSE blocked_until END
                     WHERE email = $1`, [email]
                );
                await client.query('COMMIT');
                return res.status(400).json({ message: invalidCode });
            }
            const token = randomBytes(32).toString('base64url');
            await client.query(
                `UPDATE otp_storage SET otp_hash = NULL, recovery_hash = $2,
                 recovery_expires_at = CURRENT_TIMESTAMP + INTERVAL '15 minutes', recovery_user_id = $3,
                 recovery_challenge = NULL WHERE email = $1`,
                [email, tokenHash(token), row.user_id]
            );
            await client.query('COMMIT');
            res.json({ success: true, resetToken: token });
        } catch (err) {
            if (client) await client.query('ROLLBACK');
            console.error('Error verifying recovery code:', err);
            res.status(500).json({ message: 'Unable to verify recovery code' });
        } finally {
            client?.release();
        }
    });

    async function lockRecovery(client, token) {
        if (typeof token !== 'string' || token.length < 32 || token.length > 256) return null;
        const result = await client.query(
            `SELECT o.email, o.recovery_challenge, u.id, u.fido2_credentials
             FROM otp_storage o JOIN users u ON u.id = o.recovery_user_id AND LOWER(u.email) = o.email
             WHERE o.recovery_hash = $1 AND o.recovery_expires_at > CURRENT_TIMESTAMP FOR UPDATE OF o, u`,
            [tokenHash(token)]
        );
        return result.rows[0] || null;
    }

    router.post('/api/auth/reset-password', rateLimit, async (req, res) => {
        const { token, newPassword } = req.body;
        if (typeof newPassword !== 'string' || newPassword.length < 8) {
            return res.status(400).json({ message: 'Password must be at least 8 characters long' });
        }
        let client;
        try {
            const hash = await bcrypt.hash(newPassword, 10);
            client = await pool.connect();
            await client.query('BEGIN');
            const user = await lockRecovery(client, token);
            if (!user) {
                await client.query('ROLLBACK');
                return res.status(401).json({ message: 'Recovery session expired. Please request a new code.' });
            }
            await client.query('UPDATE users SET password_hash = $2 WHERE id = $1', [user.id, hash]);
            await client.query('DELETE FROM otp_storage WHERE email = $1', [user.email]);
            await client.query('COMMIT');
            res.json({ success: true, message: 'Password saved. You can now sign in.' });
        } catch (err) {
            if (client) await client.query('ROLLBACK');
            console.error('Error resetting password:', err);
            res.status(500).json({ message: 'Unable to save password' });
        } finally {
            client?.release();
        }
    });

    router.post('/api/auth/recovery-passkey-options', rateLimit, async (req, res) => {
        let client;
        try {
            client = await pool.connect();
            await client.query('BEGIN');
            const user = await lockRecovery(client, req.body.token);
            if (!user) {
                await client.query('ROLLBACK');
                return res.status(401).json({ message: 'Recovery session expired. Please request a new code.' });
            }
            const options = await generateRegistration({
                rpName: 'Cardiac Crusade', rpID: rpId,
                userID: isoUint8Array.fromUTF8String(user.id.toString()), userName: user.email,
                attestationType: 'none',
                excludeCredentials: (user.fido2_credentials || []).map(c => ({ id: c.credentialID, transports: c.transports || [] })),
                authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
            });
            await client.query('UPDATE otp_storage SET recovery_challenge = $2 WHERE email = $1', [user.email, options.challenge]);
            await client.query('COMMIT');
            res.json(options);
        } catch (err) {
            if (client) await client.query('ROLLBACK');
            console.error('Error creating recovery passkey options:', err);
            res.status(500).json({ message: 'Unable to start passkey setup' });
        } finally {
            client?.release();
        }
    });

    router.post('/api/auth/recovery-passkey-verify', rateLimit, async (req, res) => {
        let client;
        try {
            client = await pool.connect();
            await client.query('BEGIN');
            const user = await lockRecovery(client, req.body.token);
            if (!user?.recovery_challenge) {
                await client.query('ROLLBACK');
                return res.status(401).json({ message: 'Recovery session expired. Please request a new code.' });
            }
            let verification;
            try {
                verification = await verifyRegistration({
                    response: req.body.body, expectedChallenge: user.recovery_challenge,
                    expectedOrigin: origin, expectedRPID: rpId, requireUserVerification: true,
                });
            } catch (err) {
                await client.query('ROLLBACK');
                console.error('Recovery passkey verification failed:', err);
                return res.status(400).json({ message: 'Passkey registration failed' });
            }
            const registered = verification.registrationInfo?.credential;
            if (!verification.verified || !registered?.id || !registered.publicKey) {
                await client.query('ROLLBACK');
                return res.status(400).json({ message: 'Passkey registration failed' });
            }
            const credential = {
                credentialID: registered.id, credentialPublicKey: Buffer.from(registered.publicKey).toString('base64'),
                counter: registered.counter, transports: req.body.body.response.transports || registered.transports || [],
                createdAt: new Date().toISOString(), deviceName: 'Recovery device',
            };
            const updated = await client.query(
                `UPDATE users SET fido2_credentials = COALESCE(fido2_credentials, '[]'::jsonb) || jsonb_build_array($2::jsonb)
                 WHERE id = $1 AND NOT COALESCE(fido2_credentials, '[]'::jsonb) @>
                   jsonb_build_array(jsonb_build_object('credentialID', $3::text))
                 RETURNING id`,
                [user.id, JSON.stringify(credential), credential.credentialID]
            );
            if (!updated.rows.length) {
                await client.query('ROLLBACK');
                return res.status(409).json({ message: 'Passkey is already registered' });
            }
            await client.query('DELETE FROM otp_storage WHERE email = $1', [user.email]);
            await client.query('COMMIT');
            res.json({ success: true });
        } catch (err) {
            if (client) await client.query('ROLLBACK');
            console.error('Error registering recovery passkey:', err);
            res.status(500).json({ message: 'Unable to register recovery passkey' });
        } finally {
            client?.release();
        }
    });
    return router;
}
