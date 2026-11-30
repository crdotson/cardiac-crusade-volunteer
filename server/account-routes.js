import express from 'express';
import jwt from 'jsonwebtoken';
import { updateUserEmail, updateUserName } from './account-helpers.js';

export function createAccountRouter({ pool, jwtSecret, authenticateToken }) {
    const router = express.Router();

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

    return router;
}
