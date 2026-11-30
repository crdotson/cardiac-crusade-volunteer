import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcrypt';
import { normalizeAndValidateEmail, normalizeAndValidateName } from '../account-helpers.js';
import { createAccountRouter } from '../account-routes.js';

describe('Account Helpers', () => {
    test('normalizeAndValidateEmail rejects missing or invalid emails', () => {
        assert.throws(() => normalizeAndValidateEmail(''), /Email is required/);
        assert.throws(() => normalizeAndValidateEmail('   '), /Email is required/);
        assert.throws(() => normalizeAndValidateEmail(null), /Email is required/);
        assert.throws(() => normalizeAndValidateEmail('not-an-email'), /Invalid email address/);
    });

    test('normalizeAndValidateEmail trims and lowercases valid emails', () => {
        assert.equal(normalizeAndValidateEmail('  User@Example.COM '), 'user@example.com');
    });

    test('normalizeAndValidateName rejects missing or empty names', () => {
        assert.throws(() => normalizeAndValidateName(''), /Full name is required/);
        assert.throws(() => normalizeAndValidateName('   '), /Full name is required/);
        assert.throws(() => normalizeAndValidateName(null), /Full name is required/);
    });

    test('normalizeAndValidateName trims names', () => {
        assert.equal(normalizeAndValidateName('  John Doe  '), 'John Doe');
        assert.equal(normalizeAndValidateName('Jane Smith'), 'Jane Smith');
    });
});

describe('account change-email endpoint', () => {
    const secret = 'test-secret';
    let users = [];
    let otpRows = [];
    let server;
    let base;
    let activeUserId = 1;

    const pool = {
        async query(sql, params = []) {
            if (sql.startsWith('SELECT id, email, password_hash, role FROM users WHERE id = $1')) {
                const user = users.find(u => u.id === params[0]);
                return { rows: user ? [user] : [] };
            }
            if (sql.startsWith('SELECT id FROM users WHERE LOWER(email) = $1 AND id != $2')) {
                const found = users.filter(u => u.email.toLowerCase() === params[0] && u.id !== params[1]);
                return { rows: found };
            }
            if (sql.startsWith('UPDATE users SET email = $1 WHERE id = $2')) {
                const user = users.find(u => u.id === params[1]);
                if (!user) return { rows: [] };
                user.email = params[0];
                return { rows: [{ id: user.id, email: user.email, role: user.role }] };
            }
            if (sql.startsWith('DELETE FROM otp_storage WHERE LOWER(email) = LOWER($1)')) {
                otpRows = otpRows.filter(row => row.email.toLowerCase() !== params[0].toLowerCase());
                return { rows: [] };
            }
            throw new Error(`Unexpected query: ${sql}`);
        },
    };

    before(async () => {
        const passwordHash = await bcrypt.hash('CorrectPass123!', 10);
        users = [
            { id: 1, email: 'old@example.com', password_hash: passwordHash, role: 'Volunteer' },
            { id: 2, email: 'taken@example.com', password_hash: passwordHash, role: 'Volunteer' },
            { id: 3, email: 'passkey@example.com', password_hash: null, role: 'Volunteer' },
        ];
        otpRows = [
            { email: 'old@example.com', otp_hash: 'hash' },
        ];

        const app = express();
        app.use(express.json());
        const authenticateToken = (req, _res, next) => {
            const user = users.find(u => u.id === activeUserId);
            req.user = { id: user.id, email: user.email, role: user.role };
            next();
        };
        app.use(createAccountRouter({ pool, jwtSecret: secret, authenticateToken }));
        server = await new Promise(resolve => {
            const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
        });
        base = `http://127.0.0.1:${server.address().port}`;
    });

    after(() => server.close());

    test('rejects invalid email address', async () => {
        activeUserId = 1;
        const res = await fetch(`${base}/api/settings/change-email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ newEmail: 'invalid', currentPassword: 'CorrectPass123!' }),
        });
        assert.equal(res.status, 400);
        const body = await res.json();
        assert.match(body.message, /Invalid email address/);
    });

    test('rejects incorrect current password for password-based account', async () => {
        activeUserId = 1;
        const res = await fetch(`${base}/api/settings/change-email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ newEmail: 'new@example.com', currentPassword: 'WrongPassword' }),
        });
        assert.equal(res.status, 401);
        const body = await res.json();
        assert.match(body.message, /Incorrect current password/);
    });

    test('rejects email already belonging to another user', async () => {
        activeUserId = 1;
        const res = await fetch(`${base}/api/settings/change-email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ newEmail: 'TAKEN@example.com', currentPassword: 'CorrectPass123!' }),
        });
        assert.equal(res.status, 400);
        const body = await res.json();
        assert.match(body.message, /already exists/);
    });

    test('updates email, clears old OTPs, and refreshes JWT cookie', async () => {
        activeUserId = 1;
        const res = await fetch(`${base}/api/settings/change-email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ newEmail: '  NewEmail@Example.COM ', currentPassword: 'CorrectPass123!' }),
        });
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.success, true);
        assert.equal(body.user.email, 'newemail@example.com');
        assert.equal(body.user.hasPassword, true);
        assert.equal(users[0].email, 'newemail@example.com');
        assert.equal(otpRows.length, 0);

        const setCookie = res.headers.get('set-cookie');
        assert.ok(setCookie && setCookie.includes('token='));
        const tokenMatch = setCookie.match(/token=([^;]+)/);
        const decoded = jwt.verify(tokenMatch[1], secret);
        assert.equal(decoded.email, 'newemail@example.com');
        assert.equal(decoded.id, 1);
    });

    test('allows passkey-only user without password to update email', async () => {
        activeUserId = 3;
        const res = await fetch(`${base}/api/settings/change-email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ newEmail: 'passkey-new@example.com' }),
        });
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.success, true);
        assert.equal(body.user.email, 'passkey-new@example.com');
        assert.equal(body.user.hasPassword, false);
    });
});

describe('account change-name endpoint', () => {
    const secret = 'test-secret';
    let users = [];
    let server;
    let base;
    let activeUserId = 1;

    const pool = {
        async query(sql, params = []) {
            if (sql.startsWith('SELECT id, name, password_hash, role FROM users WHERE id = $1')) {
                const user = users.find(u => u.id === params[0]);
                return { rows: user ? [user] : [] };
            }
            if (sql.startsWith('UPDATE users SET name = $1 WHERE id = $2')) {
                const user = users.find(u => u.id === params[1]);
                if (!user) return { rows: [] };
                user.name = params[0];
                return { rows: [{ id: user.id, name: user.name, role: user.role }] };
            }
            throw new Error(`Unexpected query: ${sql}`);
        },
    };

    before(async () => {
        const passwordHash = await bcrypt.hash('CorrectPass123!', 10);
        users = [
            { id: 1, name: 'John Doe', password_hash: passwordHash, role: 'Volunteer' },
            { id: 2, name: null, password_hash: passwordHash, role: 'Volunteer' },
            { id: 3, name: 'Alice Smith', password_hash: null, role: 'Volunteer' },
        ];

        const app = express();
        app.use(express.json());
        const authenticateToken = (req, _res, next) => {
            const user = users.find(u => u.id === activeUserId);
            req.user = { id: user.id, role: user.role };
            next();
        };
        app.use(createAccountRouter({ pool, jwtSecret: secret, authenticateToken }));
        server = await new Promise(resolve => {
            const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
        });

        base = `http://127.0.0.1:${server.address().port}`;
    });

    after(() => server.close());

    test('rejects empty name', async () => {
        activeUserId = 1;
        const res = await fetch(`${base}/api/settings/change-name`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ newName: '', currentPassword: 'CorrectPass123!' }),
        });
        assert.equal(res.status, 400);
        const body = await res.json();
        assert.match(body.message, /Full name is required/);
    });

    test('rejects whitespace-only name', async () => {
        activeUserId = 1;
        const res = await fetch(`${base}/api/settings/change-name`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ newName: '   ', currentPassword: 'CorrectPass123!' }),
        });
        assert.equal(res.status, 400);
        const body = await res.json();
        assert.match(body.message, /Full name is required/);
    });

    test('rejects incorrect current password for password-based account', async () => {
        activeUserId = 1;
        const res = await fetch(`${base}/api/settings/change-name`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ newName: 'Jane Doe', currentPassword: 'WrongPassword' }),
        });
        assert.equal(res.status, 401);
        const body = await res.json();
        assert.match(body.message, /Incorrect current password/);
    });

    test('rejects if new name is same as current name', async () => {
        activeUserId = 1;
        const res = await fetch(`${base}/api/settings/change-name`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ newName: 'John Doe', currentPassword: 'CorrectPass123!' }),
        });
        assert.equal(res.status, 400);
        const body = await res.json();
        assert.match(body.message, /must be different from your current name/);
    });

    test('successfully updates name and returns updated user', async () => {
        activeUserId = 1;
        const res = await fetch(`${base}/api/settings/change-name`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ newName: '  Jane Smith  ', currentPassword: 'CorrectPass123!' }),
        });
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.success, true);
        assert.equal(body.user.name, 'Jane Smith');
        assert.equal(body.user.hasPassword, true);
        assert.equal(users[0].name, 'Jane Smith');
    });

    test('successfully updates null name', async () => {
        activeUserId = 2;
        const res = await fetch(`${base}/api/settings/change-name`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ newName: 'Bob Brown', currentPassword: 'CorrectPass123!' }),
        });
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.success, true);
        assert.equal(body.user.name, 'Bob Brown');
    });

    test('allows passkey-only user without password to update name', async () => {
        activeUserId = 3;
        const res = await fetch(`${base}/api/settings/change-name`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ newName: 'Alice Johnson' }),
        });
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.success, true);
        assert.equal(body.user.name, 'Alice Johnson');
        assert.equal(body.user.hasPassword, false);
    });
});

describe('combined account update', () => {
    let server;
    let base;
    let user;
    let otpRows;
    let released;
    const secret = 'test-secret';
    const pool = {
        async connect() {
            let snapshot;
            return {
                async query(sql, params = []) {
                    if (sql === 'BEGIN') {
                        snapshot = { user: { ...user }, otpRows: [...otpRows] };
                    } else if (sql === 'ROLLBACK') {
                        user = snapshot.user;
                        otpRows = snapshot.otpRows;
                    } else if (sql === 'COMMIT') {
                        return { rows: [] };
                    } else if (sql.startsWith('SELECT id, email, password_hash, role FROM users')) {
                        return { rows: params[0] === user.id ? [user] : [] };
                    } else if (sql.startsWith('SELECT id, name, password_hash, role FROM users')) {
                        return { rows: params[0] === user.id ? [user] : [] };
                    } else if (sql.startsWith('SELECT id FROM users WHERE LOWER(email)')) {
                        return { rows: params[0] === 'taken@example.com' ? [{ id: 2 }] : [] };
                    } else if (sql.startsWith('UPDATE users SET email = $1 WHERE id = $2')) {
                        assert.equal(params[1], user.id);
                        user.email = params[0];
                        return { rows: [{ ...user }] };
                    } else if (sql.startsWith('UPDATE users SET name = $1 WHERE id = $2')) {
                        assert.equal(params[1], user.id);
                        user.name = params[0];
                        return { rows: [{ ...user }] };
                    } else if (sql.startsWith('DELETE FROM otp_storage')) {
                        otpRows = otpRows.filter(email => email !== params[0]);
                    } else {
                        throw new Error(`Unexpected query: ${sql}`);
                    }
                    return { rows: [] };
                },
                release() { released = true; },
            };
        },
    };

    before(async () => {
        const passwordHash = await bcrypt.hash('correct-password', 10);
        user = { id: 1, email: 'old@example.com', name: 'Jane Doe', role: 'Volunteer', password_hash: passwordHash };
        otpRows = ['old@example.com'];
        const app = express();
        app.use(express.json());
        app.use(createAccountRouter({
            pool, jwtSecret: secret,
            authenticateToken: (req, _res, next) => { req.user = { id: 1 }; next(); },
        }));
        server = await new Promise(resolve => {
            const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
        });
        base = `http://127.0.0.1:${server.address().port}`;
    });
    after(() => server.close());

    const submit = (body) => fetch(`${base}/api/settings/change-profile`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });

    test('rolls back email and OTP changes if the name update fails', async () => {
        released = false;
        const res = await submit({ newEmail: 'new@example.com', newName: '  ', currentPassword: 'correct-password' });
        assert.equal(res.status, 400);
        assert.equal(user.email, 'old@example.com');
        assert.equal(user.name, 'Jane Doe');
        assert.deepEqual(otpRows, ['old@example.com']);
        assert.equal(released, true);
    });

    test('rejects a wrong password and duplicate email without changing either field', async () => {
        assert.equal((await submit({ newEmail: 'new@example.com', newName: 'New Name', currentPassword: 'wrong' })).status, 401);
        assert.equal((await submit({ newEmail: 'taken@example.com', newName: 'New Name', currentPassword: 'correct-password' })).status, 400);
        assert.equal(user.email, 'old@example.com');
        assert.equal(user.name, 'Jane Doe');
    });

    test('updates both fields using parameterized queries and refreshes the email session', async () => {
        const name = "O'Brien'); DROP TABLE users; --";
        const res = await submit({ newEmail: 'New@Example.com', newName: name, currentPassword: 'correct-password' });
        assert.equal(res.status, 200);
        assert.equal(user.email, 'new@example.com');
        assert.equal(user.name, name);
        assert.deepEqual(otpRows, []);
        const token = res.headers.get('set-cookie').match(/token=([^;]+)/)[1];
        assert.equal(jwt.verify(token, secret).email, 'new@example.com');
    });
});
