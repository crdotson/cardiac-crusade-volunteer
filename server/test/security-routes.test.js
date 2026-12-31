import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import bcrypt from 'bcrypt';
import { createSecurityRouter } from '../security-routes.js';

describe('account security endpoints', () => {
    let server;
    let base;
    const users = new Map([
        [1, { id: 1, email: 'one@example.org', password_hash: null, fido2_credentials: [
            { credentialID: 'first', credentialPublicKey: Buffer.from('public').toString('base64'), counter: 0 },
        ] }],
        [2, { id: 2, email: 'two@example.org', password_hash: null, fido2_credentials: [] }],
    ]);
    const pool = {
        async query(sql, params) {
            const user = users.get(params[0]);
            if (!user) return { rows: [] };
            if (sql.startsWith('SELECT')) return { rows: [user] };
            if (sql.includes('jsonb_build_array($2::jsonb)')) {
                user.fido2_credentials.push(JSON.parse(params[1]));
                return { rows: [user] };
            }
            if (sql.includes('WHERE credential->>')) {
                const remaining = user.fido2_credentials.filter(c => c.credentialID !== params[1]);
                if (remaining.length === user.fido2_credentials.length || (!user.password_hash && !remaining.length)) return { rows: [] };
                user.fido2_credentials = remaining;
                return { rows: [user] };
            }
            if (sql.includes('password_hash IS NOT DISTINCT FROM')) {
                if (user.password_hash !== params[2]) return { rows: [] };
                user.password_hash = params[1];
                return { rows: [user] };
            }
            if (sql.includes('password_hash = NULL')) {
                if (!user.password_hash || !user.fido2_credentials.some(c => c.credentialID === params[1])) return { rows: [] };
                user.password_hash = null;
                return { rows: [user] };
            }
            throw new Error(`Unexpected SQL: ${sql}`);
        },
    };

    before(async () => {
        const app = express();
        app.use(express.json());
        app.use(createSecurityRouter({
            pool, rpId: 'example.org', origin: 'https://example.org',
            authenticateToken: (req, res, next) => {
                if (!req.headers['x-user']) return res.sendStatus(401);
                req.user = { id: Number(req.headers['x-user']) };
                next();
            },
            generateRegistration: async opts => ({ challenge: `register-${opts.userName}` }),
            verifyRegistration: async opts => {
                assert.equal(opts.expectedChallenge, 'register-one@example.org');
                return { verified: true, registrationInfo: { credential: { id: 'second', publicKey: Buffer.from('public'), counter: 0 } } };
            },
            generateAuthentication: async () => ({ challenge: 'remove-challenge' }),
            verifyAuthentication: async opts => ({
                verified: opts.response.valid === true && opts.requireUserVerification,
                authenticationInfo: { newCounter: 1 },
            }),
        }));
        server = await new Promise(resolve => {
            const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
        });
        base = `http://127.0.0.1:${server.address().port}`;
    });
    after(() => new Promise(resolve => server.close(resolve)));

    async function request(path, { method = 'POST', user = 1, body = {} } = {}) {
        const response = await fetch(`${base}${path}`, {
            method, headers: { 'Content-Type': 'application/json', ...(user ? { 'x-user': String(user) } : {}) },
            ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
        });
        return { status: response.status, body: await response.json().catch(() => ({})) };
    }

    test('requires a session and binds registration to that user, not the supplied email', async () => {
        assert.equal((await request('/api/auth/fido2/register-options', { user: null, body: { email: 'one@example.org' } })).status, 401);
        assert.equal((await request('/api/auth/fido2/register-verify', { user: null })).status, 401);
        const options = await request('/api/auth/fido2/register-options', { body: { email: 'two@example.org' } });
        assert.equal(options.body.challenge, 'register-one@example.org');
        const payload = { email: 'two@example.org', body: { response: {} } };
        assert.equal((await request('/api/auth/fido2/register-verify', { body: payload })).status, 200);
        assert.equal(users.get(1).fido2_credentials.length, 2);
        assert.equal(users.get(2).fido2_credentials.length, 0);
        assert.equal((await request('/api/auth/fido2/register-verify', { body: payload })).status, 400);
    });

    test('rejects deleting the last passkey until a password is added', async () => {
        assert.equal((await request('/api/auth/fido2/credentials/second', { method: 'DELETE' })).status, 200);
        assert.equal((await request('/api/auth/fido2/credentials/first', { method: 'DELETE' })).status, 400);
        assert.equal((await request('/api/settings/change-password', { body: { newPassword: 'new-password' } })).status, 200);
        assert.equal(await bcrypt.compare('new-password', users.get(1).password_hash), true);
        assert.equal((await request('/api/auth/fido2/credentials/first', { method: 'DELETE' })).status, 200);
        assert.equal((await request('/api/auth/fido2/remove-password-options')).status, 400);
    });

    test('requires a verified working passkey to remove a password', async () => {
        users.get(1).fido2_credentials = [{ credentialID: 'first', credentialPublicKey: Buffer.from('public').toString('base64'), counter: 0 }];
        assert.equal((await request('/api/settings/remove-password', { body: { webauthnResponse: { id: 'first', valid: true } } })).status, 400);
        assert.equal((await request('/api/auth/fido2/remove-password-options')).status, 200);
        assert.equal((await request('/api/settings/remove-password', { body: { webauthnResponse: { id: 'first', valid: false } } })).status, 401);
        assert.ok(users.get(1).password_hash);
        assert.equal((await request('/api/auth/fido2/remove-password-options')).status, 200);
        assert.equal((await request('/api/settings/remove-password', { body: { webauthnResponse: { id: 'first', valid: true } } })).status, 200);
        assert.equal(users.get(1).password_hash, null);
        assert.equal((await request('/api/auth/fido2/credentials/first', { method: 'DELETE' })).status, 400);
    });
});
