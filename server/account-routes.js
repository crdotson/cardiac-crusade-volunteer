import express from 'express';
import jwt from 'jsonwebtoken';
import { updateUserEmail, updateUserName } from './account-helpers.js';
import { sendAccountChangeNotification } from './account-notification-helpers.js';
import { generateAuthenticationOptions, verifyAuthenticationResponse } from '@simplewebauthn/server';

export function createAccountRouter({ pool, jwtSecret, authenticateToken, currentChallenges = new Map(), rpId, origin }) {
    const router = express.Router();

    const notifyAccountChange = (args) => {
        sendAccountChangeNotification({ pool, ...args }).catch(err => {
            console.error('Failed to send account change notifications:', err);
        });
    };

    router.post('/api/settings/change-email', authenticateToken, async (req, res) => {
        const { newEmail, currentPassword } = req.body;
        try {
            const { user } = await updateUserEmail({
                pool,
                userId: req.user.id,
                newEmail,
                currentPassword,
                requirePassword: true,
            });

            const token = jwt.sign(
                { id: user.id, email: user.email, role: user.role },
                jwtSecret,
                { expiresIn: '24h' }
            );
            res.cookie('token', token, {
                httpOnly: true,
                secure: process.env.NODE_ENV === 'production',
            });

            notifyAccountChange({
                user,
                changeType: 'email',
                oldEmail: req.user.email,
                newEmail: user.email,
                newName: user.name,
            });

            res.json({ success: true, user });
        } catch (err) {
            if (err.status) {
                return res.status(err.status).json({ message: err.message });
            }
            if (err.code === '23505') {
                return res.status(400).json({ message: 'An account with this email already exists' });
            }
            console.error('Error in route:', req.path, err);
            res.status(500).json({ error: err.message });
        }
    });

    router.post('/api/settings/change-name', authenticateToken, async (req, res) => {
        const { newName, currentPassword } = req.body;
        try {
            const { user } = await updateUserName({
                pool,
                userId: req.user.id,
                newName,
                currentPassword,
                requirePassword: true,
            });

            notifyAccountChange({
                user,
                changeType: 'name',
                oldEmail: req.user.email,
                newName: user.name,
            });

            res.json({ success: true, user });
        } catch (err) {
            if (err.status) {
                return res.status(err.status).json({ message: err.message });
            }
            console.error('Error in route:', req.path, err);
            res.status(500).json({ error: err.message });
        }
    });

    router.post('/api/settings/change-profile', authenticateToken, async (req, res) => {
        const { newEmail, newName, currentPassword } = req.body;
        let client;
        try {
            client = await pool.connect();
            await client.query('BEGIN');
            const { user: emailUser } = await updateUserEmail({
                pool: client, userId: req.user.id, newEmail, currentPassword,
            });
            const { user: nameUser } = await updateUserName({
                pool: client, userId: req.user.id, newName, requirePassword: false,
            });
            await client.query('COMMIT');

            const user = { ...emailUser, name: nameUser.name };
            const token = jwt.sign(
                { id: user.id, email: user.email, role: user.role },
                jwtSecret,
                { expiresIn: '24h' }
            );
            res.cookie('token', token, {
                httpOnly: true,
                secure: process.env.NODE_ENV === 'production',
            });
            notifyAccountChange({
                user,
                changeType: 'both',
                oldEmail: req.user.email,
                newEmail: user.email,
                newName: user.name,
            });

            res.json({ success: true, user });
        } catch (err) {
            if (client) {
                try {
                    await client.query('ROLLBACK');
                } catch (rollbackErr) {
                    console.error('Error rolling back profile update:', rollbackErr);
                }
            }
            if (err.status) {
                return res.status(err.status).json({ message: err.message });
            }
            if (err.code === '23505') {
                return res.status(400).json({ message: 'An account with this email already exists' });
            }
            console.error('Error in route:', req.path, err);
            res.status(500).json({ error: err.message });
        } finally {
            if (client) client.release();
        }
    });

    // Passkey challenge for account settings verification
    router.post('/api/auth/fido2/settings-challenge', authenticateToken, async (req, res) => {
        try {
            const userRes = await pool.query(
                `SELECT fido2_credentials FROM users WHERE id = $1`,
                [req.user.id]
            );

            if (userRes.rows.length === 0) {
                return res.status(404).json({ message: 'User not found' });
            }

            const credentials = userRes.rows[0].fido2_credentials || [];

            if (credentials.length === 0) {
                return res.status(400).json({ message: 'No passkeys registered' });
            }

            const options = await generateAuthenticationOptions({
                rpID: rpId,
                allowCredentials: credentials.map((cred) => ({
                    id: cred.credentialID,
                    transports: cred.transports || undefined,
                })),
                userVerification: 'preferred',
            });

            const challengeKey = `settings-${req.user.id}`;
            currentChallenges.set(challengeKey, options.challenge);

            setTimeout(() => {
                if (currentChallenges.get(challengeKey) === options.challenge) {
                    currentChallenges.delete(challengeKey);
                }
            }, 5 * 60 * 1000).unref();

            res.json(options);
        } catch (err) {
            console.error('Error in settings challenge:', err);
            res.status(500).json({ error: 'Failed to generate challenge' });
        }
    });

    // Verify passkey and apply account changes
    router.post('/api/settings/verify-and-change', authenticateToken, async (req, res) => {
        const { action, newName, newEmail, webauthnResponse } = req.body;

        try {
            // Validate request
            if (!action || !['name', 'email', 'both'].includes(action)) {
                return res.status(400).json({ message: 'Invalid action' });
            }

            // Get user's current data
            const userRes = await pool.query(
                `SELECT id, email, name, password_hash, fido2_credentials FROM users WHERE id = $1`,
                [req.user.id]
            );

            if (userRes.rows.length === 0) {
                return res.status(404).json({ message: 'User not found' });
            }

            const user = userRes.rows[0];
            const previousEmail = user.email;
            const previousName = user.name;

            // Passkey users (password_hash = NULL) must verify via passkey
            if (!user.password_hash) {
                if (!webauthnResponse) {
                    return res.status(401).json({
                        message: 'Passkey verification required for this account',
                    });
                }

                // Verify the passkey response
                const challengeKey = `settings-${req.user.id}`;
                const storedChallenge = currentChallenges.get(challengeKey);

                if (!storedChallenge) {
                    return res.status(400).json({
                        message: 'No valid challenge found. Please request a new one.',
                    });
                }

                // Find matching credential
                const credentials = user.fido2_credentials || [];
                const matchingCred = credentials.find(c => c.credentialID === webauthnResponse.id);

                if (!matchingCred) {
                    return res.status(400).json({ message: 'Passkey not found' });
                }

                // Verify authentication response
                try {
                    const verification = await verifyAuthenticationResponse({
                        response: webauthnResponse,
                        expectedChallenge: storedChallenge,
                        expectedOrigin: origin,
                        expectedRPID: rpId,
                        credential: {
                            id: matchingCred.credentialID,
                            publicKey: Buffer.from(matchingCred.credentialPublicKey, 'base64'),
                            counter: matchingCred.counter || 0,
                            transports: matchingCred.transports || [],
                        },
                    });

                    if (!verification.verified) {
                        return res.status(401).json({ message: 'Passkey verification failed' });
                    }

                    // Update credential sign count
                    const updated = await pool.query(
                        `UPDATE users SET fido2_credentials = (
                            SELECT jsonb_agg(CASE WHEN credential->>'credentialID' = $2
                                THEN jsonb_set(credential, '{counter}', to_jsonb($3::bigint)) ELSE credential END)
                            FROM jsonb_array_elements(fido2_credentials) credential
                         ) WHERE id = $1
                           AND fido2_credentials @> jsonb_build_array(jsonb_build_object('credentialID', $2::text))
                         RETURNING id`,
                        [req.user.id, webauthnResponse.id, verification.authenticationInfo.newCounter]
                    );
                    if (!updated.rows.length) {
                        return res.status(409).json({ message: 'Passkey no longer available' });
                    }

                    // Clear challenge
                    currentChallenges.delete(challengeKey);
                } catch (verifyErr) {
                    console.error('Passkey verification error:', verifyErr);
                    return res.status(401).json({ message: 'Passkey verification failed' });
                }
            }

            // Apply changes in a transaction
            let client;
            try {
                client = await pool.connect();
                await client.query('BEGIN');

                let updatedUser = { ...user };

                // Update name if requested
                if (action === 'name' || action === 'both') {
                    if (!newName) {
                        throw new Error('New name is required');
                    }
                    const nameUpdate = await updateUserName({
                        pool: client,
                        userId: req.user.id,
                        newName,
                        requirePassword: false,
                        skipPasswordCheck: true, // Skip since already verified via passkey
                    });
                    updatedUser = { ...updatedUser, name: nameUpdate.user.name };
                }

                // Update email if requested
                if (action === 'email' || action === 'both') {
                    if (!newEmail) {
                        throw new Error('New email is required');
                    }
                    const emailUpdate = await updateUserEmail({
                        pool: client,
                        userId: req.user.id,
                        newEmail,
                        requirePassword: false,
                        skipPasswordCheck: true, // Skip since already verified via passkey
                    });
                    updatedUser = { ...updatedUser, email: emailUpdate.user.email };
                }

                await client.query('COMMIT');

                // Issue new JWT with updated email (if changed)
                const token = jwt.sign(
                    { id: updatedUser.id, email: updatedUser.email, role: updatedUser.role },
                    jwtSecret,
                    { expiresIn: '24h' }
                );
                res.cookie('token', token, {
                    httpOnly: true,
                    secure: process.env.NODE_ENV === 'production',
                });

                // Send notifications asynchronously (don't block response)
                sendAccountChangeNotification({
                    pool,
                    user: updatedUser,
                    changeType: action,
                    oldEmail: previousEmail,
                    newEmail: updatedUser.email,
                    newName: updatedUser.name,
                }).catch(err => {
                    console.error('Failed to send account change notifications:', err);
                });

                res.json({ success: true, user: updatedUser });
            } catch (err) {
                if (client) {
                    try {
                        await client.query('ROLLBACK');
                    } catch (rollbackErr) {
                        console.error('Error rolling back profile update:', rollbackErr);
                    }
                }

                if (err.status) {
                    return res.status(err.status).json({ message: err.message });
                }
                if (err.code === '23505') {
                    return res.status(400).json({ message: 'An account with this email already exists' });
                }

                console.error('Error in verify-and-change route:', err);
                res.status(500).json({ error: err.message });
            } finally {
                if (client) client.release();
            }
        } catch (err) {
            console.error('Error in settings/verify-and-change:', err);
            res.status(500).json({ error: 'Failed to process account changes' });
        }
    });

    return router;
}
