import express from 'express';
import bcrypt from 'bcrypt';
import {
    generateAuthenticationOptions,
    generateRegistrationOptions,
    verifyAuthenticationResponse,
    verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { isoUint8Array } from '@simplewebauthn/server/helpers';

export function createSecurityRouter({
    pool, authenticateToken, rpId, origin,
    generateRegistration = generateRegistrationOptions,
    verifyRegistration = verifyRegistrationResponse,
    generateAuthentication = generateAuthenticationOptions,
    verifyAuthentication = verifyAuthenticationResponse,
}) {
    const router = express.Router();
    const challenges = new Map();

    function storeChallenge(key, challenge) {
        const entry = { challenge, expiresAt: Date.now() + 5 * 60 * 1000 };
        challenges.set(key, entry);
        setTimeout(() => {
            if (challenges.get(key) === entry) challenges.delete(key);
        }, 5 * 60 * 1000).unref();
    }

    function consumeChallenge(key) {
        const entry = challenges.get(key);
        challenges.delete(key);
        return entry && entry.expiresAt > Date.now() ? entry.challenge : null;
    }

    router.post('/api/auth/fido2/register-options', authenticateToken, async (req, res) => {
        try {
            const result = await pool.query('SELECT id, email, fido2_credentials FROM users WHERE id = $1', [req.user.id]);
            if (!result.rows.length) return res.sendStatus(401);
            const user = result.rows[0];
            const options = await generateRegistration({
                rpName: 'Cardiac Crusade',
                rpID: rpId,
                userID: isoUint8Array.fromUTF8String(user.id.toString()),
                userName: user.email,
                attestationType: 'none',
                excludeCredentials: (user.fido2_credentials || []).map(c => ({ id: c.credentialID, transports: c.transports || [] })),
                authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
            });
            storeChallenge(`register-${user.id}`, options.challenge);
            res.json(options);
        } catch (err) {
            console.error('Error creating passkey registration options:', err);
            res.status(500).json({ message: 'Unable to start passkey registration' });
        }
    });

    router.post('/api/auth/fido2/register-verify', authenticateToken, async (req, res) => {
        const key = `register-${req.user.id}`;
        const expectedChallenge = consumeChallenge(key);
        if (!expectedChallenge) return res.status(400).json({ message: 'Passkey registration expired. Please try again.' });
        try {
            let verification;
            try {
                verification = await verifyRegistration({
                    response: req.body.body, expectedChallenge, expectedOrigin: origin, expectedRPID: rpId,
                });
            } catch (err) {
                console.error('Passkey registration verification failed:', err);
                return res.status(400).json({ verified: false, message: 'Passkey registration failed' });
            }
            const registered = verification.registrationInfo?.credential;
            if (!verification.verified || !registered?.id || !registered.publicKey) {
                return res.status(400).json({ verified: false, message: 'Passkey registration failed' });
            }
            const credential = {
                credentialID: registered.id,
                credentialPublicKey: Buffer.from(registered.publicKey).toString('base64'),
                counter: registered.counter,
                transports: req.body.body.response.transports || registered.transports || [],
                createdAt: new Date().toISOString(),
                deviceName: typeof req.body.deviceName === 'string' ? req.body.deviceName.trim().slice(0, 100) || 'Unknown Device' : 'Unknown Device',
            };
            const result = await pool.query(
                `UPDATE users SET fido2_credentials = COALESCE(fido2_credentials, '[]'::jsonb) || jsonb_build_array($2::jsonb)
                 WHERE id = $1 AND NOT COALESCE(fido2_credentials, '[]'::jsonb) @>
                   jsonb_build_array(jsonb_build_object('credentialID', $3::text))
                 RETURNING id`,
                [req.user.id, JSON.stringify(credential), credential.credentialID]
            );
            if (!result.rows.length) return res.status(409).json({ message: 'Passkey already registered or account unavailable' });
            res.json({ verified: true });
        } catch (err) {
            console.error('Passkey registration failed:', err);
            res.status(500).json({ verified: false, message: 'Unable to register passkey' });
        }
    });

    router.delete('/api/auth/fido2/credentials/:id', authenticateToken, async (req, res) => {
        try {
            const result = await pool.query(
                `UPDATE users SET fido2_credentials = (
                   SELECT COALESCE(jsonb_agg(credential), '[]'::jsonb)
                   FROM jsonb_array_elements(COALESCE(fido2_credentials, '[]'::jsonb)) credential
                   WHERE credential->>'credentialID' <> $2
                 )
                 WHERE id = $1
                   AND COALESCE(fido2_credentials, '[]'::jsonb) @> jsonb_build_array(jsonb_build_object('credentialID', $2::text))
                   AND (password_hash IS NOT NULL OR EXISTS (
                     SELECT 1 FROM jsonb_array_elements(fido2_credentials) remaining
                     WHERE remaining->>'credentialID' <> $2
                   ))
                 RETURNING id`,
                [req.user.id, req.params.id]
            );
            if (!result.rows.length) {
                return res.status(400).json({ message: 'Cannot delete this passkey. Add a password or another passkey first.' });
            }
            res.json({ success: true });
        } catch (err) {
            console.error('Error deleting passkey:', err);
            res.status(500).json({ message: 'Failed to delete passkey' });
        }
    });

    router.post('/api/settings/change-password', authenticateToken, async (req, res) => {
        const { currentPassword, newPassword } = req.body;
        if (typeof newPassword !== 'string' || newPassword.length < 8) {
            return res.status(400).json({ message: 'Password must be at least 8 characters long' });
        }
        try {
            const result = await pool.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
            if (!result.rows.length) return res.sendStatus(401);
            const oldHash = result.rows[0].password_hash;
            if (oldHash && (typeof currentPassword !== 'string' || !await bcrypt.compare(currentPassword, oldHash))) {
                return res.status(401).json({ message: 'Incorrect current password' });
            }
            const hash = await bcrypt.hash(newPassword, 10);
            const updated = await pool.query(
                'UPDATE users SET password_hash = $2 WHERE id = $1 AND password_hash IS NOT DISTINCT FROM $3 RETURNING id',
                [req.user.id, hash, oldHash]
            );
            if (!updated.rows.length) return res.status(409).json({ message: 'Your password changed. Please try again.' });
            res.json({ success: true });
        } catch (err) {
            console.error('Error changing password:', err);
            res.status(500).json({ message: 'Failed to update password' });
        }
    });

    router.post('/api/auth/fido2/remove-password-options', authenticateToken, async (req, res) => {
        try {
            const result = await pool.query('SELECT password_hash, fido2_credentials FROM users WHERE id = $1', [req.user.id]);
            const user = result.rows[0];
            if (!user?.password_hash || !user.fido2_credentials?.length) {
                return res.status(400).json({ message: 'A password and a registered passkey are required' });
            }
            const options = await generateAuthentication({
                rpID: rpId,
                allowCredentials: user.fido2_credentials.map(c => ({ id: c.credentialID, transports: c.transports || [] })),
                userVerification: 'required',
            });
            storeChallenge(`remove-password-${req.user.id}`, options.challenge);
            res.json(options);
        } catch (err) {
            console.error('Error creating passkey verification options:', err);
            res.status(500).json({ message: 'Unable to verify passkey' });
        }
    });

    router.post('/api/settings/remove-password', authenticateToken, async (req, res) => {
        const key = `remove-password-${req.user.id}`;
        const expectedChallenge = consumeChallenge(key);
        if (!expectedChallenge) return res.status(400).json({ message: 'Passkey verification expired. Please try again.' });
        try {
            const result = await pool.query('SELECT fido2_credentials FROM users WHERE id = $1', [req.user.id]);
            const credential = result.rows[0]?.fido2_credentials?.find(c => c.credentialID === req.body.webauthnResponse?.id);
            if (!credential) return res.status(400).json({ message: 'Passkey not found' });
            let verification;
            try {
                verification = await verifyAuthentication({
                    response: req.body.webauthnResponse, expectedChallenge, expectedOrigin: origin, expectedRPID: rpId,
                    requireUserVerification: true,
                    credential: {
                        id: credential.credentialID, publicKey: Buffer.from(credential.credentialPublicKey, 'base64'),
                        counter: credential.counter || 0, transports: credential.transports || [],
                    },
                });
            } catch (err) {
                console.error('Passkey verification failed:', err);
                return res.status(401).json({ message: 'Passkey verification failed' });
            }
            if (!verification.verified) return res.status(401).json({ message: 'Passkey verification failed' });
            const updated = await pool.query(
                `UPDATE users SET password_hash = NULL, fido2_credentials = (
                   SELECT jsonb_agg(CASE WHEN credential->>'credentialID' = $2
                     THEN jsonb_set(credential, '{counter}', to_jsonb($3::bigint)) ELSE credential END)
                   FROM jsonb_array_elements(fido2_credentials) credential
                 )
                 WHERE id = $1 AND password_hash IS NOT NULL
                   AND fido2_credentials @> jsonb_build_array(jsonb_build_object('credentialID', $2::text))
                 RETURNING id`,
                [req.user.id, credential.credentialID, verification.authenticationInfo.newCounter]
            );
            if (!updated.rows.length) return res.status(409).json({ message: 'Account security changed. Please try again.' });
            res.json({ success: true });
        } catch (err) {
            console.error('Error removing password:', err);
            res.status(500).json({ message: 'Could not verify passkey or remove password' });
        }
    });

    return router;
}
