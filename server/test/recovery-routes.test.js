import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import bcrypt from 'bcrypt';
import { createRecoveryRouter } from '../recovery-routes.js';

describe('account recovery', () => {
    let server;
    let base;
    let otp;
    const sent = [];
    const user = { id: 1, email: 'Volunteer@Example.org', password_hash: null, fido2_credentials: [
        { credentialID: 'old', credentialPublicKey: 'key', counter: 0 },
    ] };
    const pool = {
        async query(sql, params = []) {
            if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [] };
            if (sql.startsWith('SELECT id, email FROM users')) {
                return { rows: user.email.toLowerCase() === params[0] ? [user] : [] };
            }
            if (sql.includes('INSERT INTO otp_storage')) {
                if (otp) return { rows: [] };
                otp = { email: params[0], otp_hash: params[1], expires_at: new Date(Date.now() + 600000), attempts: 0 };
                return { rows: [otp] };
            }
            if (sql.startsWith('SELECT key, value FROM settings')) {
                return { rows: [{ key: 'smtp_from', value: 'configured@example.org' }] };
            }
            if (sql.includes('SELECT o.*, u.id AS user_id')) {
                return { rows: otp && otp.email === params[0] && otp.email === user.email.toLowerCase() ? [{ ...otp, user_id: user.id }] : [] };
            }
            if (sql.includes('SET attempts = attempts + 1')) {
                otp.attempts++;
                if (otp.attempts >= 3) otp.blocked_until = new Date(Date.now() + 300000);
                return { rows: [] };
            }
            if (sql.includes('SET otp_hash = NULL')) {
                Object.assign(otp, { otp_hash: null, recovery_hash: params[1], recovery_user_id: params[2], recovery_expires_at: new Date(Date.now() + 900000), recovery_challenge: null });
                return { rows: [] };
            }
            if (sql.includes('SELECT o.email, o.recovery_challenge')) {
                const valid = otp && otp.recovery_hash === params[0] && otp.recovery_expires_at > new Date() && otp.email === user.email.toLowerCase();
                return { rows: valid ? [{ email: otp.email, recovery_challenge: otp.recovery_challenge, id: user.id, fido2_credentials: user.fido2_credentials }] : [] };
            }
            if (sql.startsWith('UPDATE users SET password_hash')) {
                user.password_hash = params[1];
                return { rows: [] };
            }
            if (sql.startsWith('UPDATE otp_storage SET recovery_challenge')) {
                otp.recovery_challenge = params[1];
                return { rows: [] };
            }
            if (sql.startsWith('UPDATE users SET fido2_credentials')) {
                user.fido2_credentials.push(JSON.parse(params[1]));
                return { rows: [user] };
            }
            if (sql.startsWith('DELETE FROM otp_storage')) {
                otp = undefined;
                return { rows: [] };
            }
            throw new Error(`Unexpected SQL: ${sql}`);
        },
        async connect() { return { query: this.query.bind(this), release() {} }; },
    };

    before(async () => {
        const app = express();
        app.use(express.json());
        app.use(createRecoveryRouter({
            pool, rpId: 'example.org', origin: 'https://example.org',
            createTransport: () => ({ sendMail: async mail => sent.push(mail) }),
            generateRegistration: async () => ({ challenge: 'recovery-challenge' }),
            verifyRegistration: async options => {
                assert.equal(options.expectedChallenge, 'recovery-challenge');
                return { verified: true, registrationInfo: { credential: { id: 'new', publicKey: Buffer.from('public'), counter: 0 } } };
            },
        }));
        server = await new Promise(resolve => {
            const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
        });
        base = `http://127.0.0.1:${server.address().port}`;
    });
    after(() => new Promise(resolve => server.close(resolve)));

    async function post(path, body) {
        const response = await fetch(`${base}${path}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });
        return { status: response.status, body: await response.json() };
    }

    test('sends an OTP to the account email and gives the same response for unknown addresses', async () => {
        const missing = await post('/api/auth/forgot-password', { email: 'missing@example.org' });
        const known = await post('/api/auth/forgot-password', { email: ' volunteer@example.org ' });
        assert.deepEqual(known.body, missing.body);
        assert.equal(sent.length, 1);
        assert.equal(sent[0].to, user.email);
        assert.equal(sent[0].from, 'configured@example.org');
        assert.match(sent[0].text, /\b\d{6}\b/);
        await post('/api/auth/forgot-password', { email: user.email });
        assert.equal(sent.length, 1);
    });

    test('requires a valid code and consumes the recovery token when setting a password', async () => {
        const code = sent[0].text.match(/\b\d{6}\b/)[0];
        const wrong = code === '100000' ? '100001' : '100000';
        assert.equal((await post('/api/auth/verify-otp', { email: user.email, otp: wrong })).status, 400);
        const verified = await post('/api/auth/verify-otp', { email: user.email.toUpperCase(), otp: code });
        assert.equal(verified.status, 200);
        assert.equal((await post('/api/auth/verify-otp', { email: user.email, otp: code })).status, 400);
        assert.equal((await post('/api/auth/reset-password', { token: verified.body.resetToken, newPassword: 'new-password' })).status, 200);
        assert.equal(await bcrypt.compare('new-password', user.password_hash), true);
        assert.equal((await post('/api/auth/reset-password', { token: verified.body.resetToken, newPassword: 'other-password' })).status, 401);
    });

    test('adds a recovery passkey without deleting the old passkey or forcing a password', async () => {
        user.password_hash = null;
        await post('/api/auth/forgot-password', { email: user.email });
        const code = sent.at(-1).text.match(/\b\d{6}\b/)[0];
        const verified = await post('/api/auth/verify-otp', { email: user.email, otp: code });
        const token = verified.body.resetToken;
        assert.equal((await post('/api/auth/recovery-passkey-options', { token })).status, 200);
        assert.equal((await post('/api/auth/recovery-passkey-verify', { token, body: { response: {} } })).status, 200);
        assert.deepEqual(user.fido2_credentials.map(c => c.credentialID), ['old', 'new']);
        assert.equal(user.password_hash, null);
        assert.equal((await post('/api/auth/recovery-passkey-options', { token })).status, 401);
    });
});
