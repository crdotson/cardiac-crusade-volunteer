import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import pg from 'pg';
import { createSecurityRouter } from '../security-routes.js';
import { createRecoveryRouter } from '../recovery-routes.js';

describe('security PostgreSQL integration', { skip: !process.env.TEST_POSTGRES_URL }, () => {
    const pool = new pg.Pool({ connectionString: process.env.TEST_POSTGRES_URL });
    const sent = [];
    let server;
    let base;
    let userId;

    before(async () => {
        await pool.query(`
            CREATE TABLE users (
                id SERIAL PRIMARY KEY, email TEXT NOT NULL, password_hash TEXT,
                fido2_credentials JSONB DEFAULT '[]'
            );
            CREATE TABLE otp_storage (
                email VARCHAR(255) PRIMARY KEY, otp_hash VARCHAR(255), expires_at TIMESTAMP,
                attempts INTEGER DEFAULT 0, blocked_until TIMESTAMP, issued_at TIMESTAMPTZ,
                recovery_hash VARCHAR(64), recovery_expires_at TIMESTAMPTZ,
                recovery_user_id INTEGER, recovery_challenge TEXT
            );
            CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
            INSERT INTO settings VALUES ('smtp_from', 'configured@example.org');
        `);
        const inserted = await pool.query("INSERT INTO users (email, password_hash) VALUES ('volunteer@example.org', 'present') RETURNING id");
        userId = inserted.rows[0].id;
        const app = express();
        app.use(express.json());
        app.use(createSecurityRouter({
            pool, rpId: 'example.org', origin: 'https://example.org',
            authenticateToken: (req, res, next) => {
                if (!req.headers['x-user']) return res.sendStatus(401);
                req.user = { id: Number(req.headers['x-user']) };
                next();
            },
            generateRegistration: async () => ({ challenge: 'register-challenge' }),
            verifyRegistration: async () => ({ verified: true, registrationInfo: {
                credential: { id: 'registered', publicKey: Buffer.from('public'), counter: 0 },
            } }),
            generateAuthentication: async () => ({ challenge: 'challenge' }),
            verifyAuthentication: async () => ({ verified: true, authenticationInfo: { newCounter: 1 } }),
        }));
        app.use(createRecoveryRouter({
            pool, rpId: 'example.org', origin: 'https://example.org',
            createTransport: () => ({ sendMail: async mail => sent.push(mail) }),
            generateRegistration: async () => ({ challenge: 'challenge' }),
            verifyRegistration: async () => ({ verified: true, registrationInfo: {
                credential: { id: 'recovered', publicKey: Buffer.from('public'), counter: 0 },
            } }),
        }));
        server = await new Promise(resolve => {
            const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
        });
        base = `http://127.0.0.1:${server.address().port}`;
    });

    after(async () => {
        if (server) await new Promise(resolve => server.close(resolve));
        await pool.end();
    });

    async function request(path, { method = 'POST', body = {}, authenticated = true } = {}) {
        const response = await fetch(`${base}${path}`, {
            method, headers: { 'Content-Type': 'application/json', ...(authenticated ? { 'x-user': String(userId) } : {}) },
            ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
        });
        const text = await response.text();
        return { status: response.status, body: text.startsWith('{') ? JSON.parse(text) : text };
    }

    test('registration and password changes operate on the authenticated account', async () => {
        assert.equal((await request('/api/auth/fido2/register-options', { authenticated: false })).status, 401);
        assert.equal((await request('/api/auth/fido2/register-options', { body: { email: 'other@example.org' } })).status, 200);
        assert.equal((await request('/api/auth/fido2/register-verify', { body: { email: 'other@example.org', body: { response: {} } } })).status, 200);
        assert.equal((await request('/api/auth/fido2/register-verify', { body: { body: { response: {} } } })).status, 400);
        let user = (await pool.query('SELECT fido2_credentials FROM users WHERE id = $1', [userId])).rows[0];
        assert.equal(user.fido2_credentials[0].credentialID, 'registered');
        await pool.query('UPDATE users SET password_hash = NULL WHERE id = $1', [userId]);
        assert.equal((await request('/api/settings/change-password', { body: { newPassword: 'new-password' } })).status, 200);
        assert.equal((await request('/api/settings/change-password', { body: { currentPassword: 'wrong', newPassword: 'other-password' } })).status, 401);
        user = (await pool.query('SELECT password_hash FROM users WHERE id = $1', [userId])).rows[0];
        assert.ok(user.password_hash);
    });

    test('concurrent deletion cannot remove both remaining passkeys', async () => {
        const credentials = ['first', 'second'].map(id => ({
            credentialID: id, credentialPublicKey: Buffer.from('public').toString('base64'), counter: 0,
        }));
        await pool.query('UPDATE users SET password_hash = NULL, fido2_credentials = $1 WHERE id = $2', [JSON.stringify(credentials), userId]);
        const results = await Promise.all(credentials.map(c => request(`/api/auth/fido2/credentials/${c.credentialID}`, { method: 'DELETE' })));
        assert.deepEqual(results.map(r => r.status).sort(), [200, 400]);
        const result = await pool.query('SELECT fido2_credentials FROM users WHERE id = $1', [userId]);
        assert.equal(result.rows[0].fido2_credentials.length, 1);
    });

    test('simultaneous password and passkey removal preserves at least one sign-in method', async () => {
        await pool.query("UPDATE users SET password_hash = 'present' WHERE id = $1", [userId]);
        const existing = (await pool.query('SELECT fido2_credentials FROM users WHERE id = $1', [userId])).rows[0].fido2_credentials[0];
        assert.equal((await request('/api/auth/fido2/remove-password-options')).status, 200);
        const results = await Promise.all([
            request('/api/settings/remove-password', { body: { webauthnResponse: { id: existing.credentialID } } }),
            request(`/api/auth/fido2/credentials/${existing.credentialID}`, { method: 'DELETE' }),
        ]);
        assert.equal(results.filter(r => r.status === 200).length, 1);
        const user = (await pool.query('SELECT password_hash, fido2_credentials FROM users WHERE id = $1', [userId])).rows[0];
        assert.ok(user.password_hash || user.fido2_credentials.length);
    });

    test('recovery sends email and consumes a token only once while preserving old passkeys', async () => {
        const old = [{ credentialID: 'old', credentialPublicKey: 'key', counter: 0 }];
        await pool.query('UPDATE users SET password_hash = NULL, fido2_credentials = $1 WHERE id = $2', [JSON.stringify(old), userId]);
        assert.equal((await request('/api/auth/forgot-password', { body: { email: 'VOLUNTEER@example.org' }, authenticated: false })).status, 200);
        assert.equal(sent[0].to, 'volunteer@example.org');
        assert.equal(sent[0].from, 'configured@example.org');
        const code = sent[0].text.match(/\b\d{6}\b/)[0];
        const verified = await request('/api/auth/verify-otp', { body: { email: 'volunteer@example.org', otp: code }, authenticated: false });
        assert.equal(verified.status, 200);
        const token = verified.body.resetToken;
        assert.equal((await request('/api/auth/recovery-passkey-options', { body: { token }, authenticated: false })).status, 200);
        assert.equal((await request('/api/auth/recovery-passkey-verify', { body: { token, body: { response: {} } }, authenticated: false })).status, 200);
        assert.equal((await request('/api/auth/reset-password', { body: { token, newPassword: 'new-password' }, authenticated: false })).status, 401);
        const user = (await pool.query('SELECT password_hash, fido2_credentials FROM users WHERE id = $1', [userId])).rows[0];
        assert.equal(user.password_hash, null);
        assert.deepEqual(user.fido2_credentials.map(c => c.credentialID), ['old', 'recovered']);
    });

    test('recovery can set a password without knowing the current password', async () => {
        assert.equal((await request('/api/auth/forgot-password', { body: { email: 'volunteer@example.org' }, authenticated: false })).status, 200);
        const code = sent.at(-1).text.match(/\b\d{6}\b/)[0];
        const verified = await request('/api/auth/verify-otp', { body: { email: 'volunteer@example.org', otp: code }, authenticated: false });
        const token = verified.body.resetToken;
        assert.equal((await request('/api/auth/reset-password', { body: { token, newPassword: 'new-password' }, authenticated: false })).status, 200);
        assert.equal((await request('/api/auth/reset-password', { body: { token, newPassword: 'new-password' }, authenticated: false })).status, 401);
        const user = (await pool.query('SELECT password_hash, fido2_credentials FROM users WHERE id = $1', [userId])).rows[0];
        assert.ok(user.password_hash);
        assert.deepEqual(user.fido2_credentials.map(c => c.credentialID), ['old', 'recovered']);
    });

    test('blocks repeated incorrect codes and rejects expired codes', async () => {
        await request('/api/auth/forgot-password', { body: { email: 'volunteer@example.org' }, authenticated: false });
        const code = sent.at(-1).text.match(/\b\d{6}\b/)[0];
        const wrong = code === '100000' ? '100001' : '100000';
        for (let i = 0; i < 3; i++) {
            assert.equal((await request('/api/auth/verify-otp', { body: { email: 'volunteer@example.org', otp: wrong }, authenticated: false })).status, 400);
        }
        assert.equal((await request('/api/auth/verify-otp', { body: { email: 'volunteer@example.org', otp: code }, authenticated: false })).status, 400);
        await pool.query("UPDATE otp_storage SET blocked_until = NULL, expires_at = CURRENT_TIMESTAMP - INTERVAL '1 second'");
        assert.equal((await request('/api/auth/verify-otp', { body: { email: 'volunteer@example.org', otp: code }, authenticated: false })).status, 400);
    });

    test('a recovery token cannot be used after the account email changes', async () => {
        await pool.query('DELETE FROM otp_storage');
        await request('/api/auth/forgot-password', { body: { email: 'volunteer@example.org' }, authenticated: false });
        const code = sent.at(-1).text.match(/\b\d{6}\b/)[0];
        const verified = await request('/api/auth/verify-otp', { body: { email: 'volunteer@example.org', otp: code }, authenticated: false });
        await pool.query("UPDATE users SET email = 'changed@example.org' WHERE id = $1", [userId]);
        assert.equal((await request('/api/auth/reset-password', { body: { token: verified.body.resetToken, newPassword: 'new-password' }, authenticated: false })).status, 401);
    });
});
