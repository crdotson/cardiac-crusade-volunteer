import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {
  buildSmtpTransportConfig,
  DEFAULT_SMTP_FROM,
  DEFAULT_SMTP_HOST,
  DEFAULT_SMTP_PORT,
  validateFeedbackMessage,
} from '../feedback-helpers.js';
import { createFeedbackRouter } from '../feedback-routes.js';

describe('Feedback Helpers', () => {
  test('validateFeedbackMessage rejects missing or blank messages', () => {
    assert.throws(() => validateFeedbackMessage(''), /Feedback message is required/);
    assert.throws(() => validateFeedbackMessage('   \n  '), /Feedback message is required/);
    assert.throws(() => validateFeedbackMessage(null), /Feedback message is required/);
  });

  test('validateFeedbackMessage trims valid messages', () => {
    assert.equal(validateFeedbackMessage('  Great app!  '), 'Great app!');
    assert.throws(() => validateFeedbackMessage('x'.repeat(10001)), /10,000/);
  });

  test('buildSmtpTransportConfig defaults to 192.168.205.12:25 without auth', () => {
    const { transportOptions, from } = buildSmtpTransportConfig({});
    assert.equal(transportOptions.host, DEFAULT_SMTP_HOST);
    assert.equal(transportOptions.port, DEFAULT_SMTP_PORT);
    assert.equal(transportOptions.secure, false);
    assert.equal(transportOptions.auth, undefined);
    assert.equal(from, DEFAULT_SMTP_FROM);
  });

  test('buildSmtpTransportConfig applies custom host, port 465 secure, and auth', () => {
    const { transportOptions, from } = buildSmtpTransportConfig({
      smtp_host: 'smtp.example.org',
      smtp_port: '465',
      smtp_from: 'alerts@example.org',
      smtp_user: 'mailer',
      smtp_pass: 'secret',
    });
    assert.equal(transportOptions.host, 'smtp.example.org');
    assert.equal(transportOptions.port, 465);
    assert.equal(transportOptions.secure, true);
    assert.deepEqual(transportOptions.auth, { user: 'mailer', pass: 'secret' });
    assert.equal(from, 'alerts@example.org');
  });
});

describe('Feedback Routes', () => {
  let users = [];
  let settings = [];
  let feedbackRows = [];
  let replies = [];
  let sentMails = [];
  let transportConfigs = [];
  let shouldFailMail = false;
  let activeUserId = 1;
  let server;
  let base;

  const pool = {
    async connect() {
      return { query: pool.query, release() {} };
    },
    async query(sql, params = []) {
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [] };
      if (sql.startsWith('SELECT id FROM users WHERE id = $1 FOR UPDATE')) return { rows: users.filter(u => u.id === params[0]) };
      if (sql.startsWith('SELECT id, email, name, role FROM users WHERE id = $1')) {
        const user = users.find((u) => u.id === params[0]);
        return { rows: user ? [user] : [] };
      }
      if (sql.startsWith("SELECT email FROM users WHERE role = 'Application Administrator'")) {
        return {
          rows: users
            .filter((u) => u.role === 'Application Administrator' && u.email)
            .map((u) => ({ email: u.email })),
        };
      }
      if (sql.startsWith('SELECT key, value FROM settings WHERE key IN')) {
        return { rows: settings };
      }
      if (sql === 'SELECT COUNT(*)::int AS count FROM feedback WHERE admin_unread = TRUE') {
        return { rows: [{ count: feedbackRows.filter(f => f.admin_unread).length }] };
      }
      if (sql.startsWith('INSERT INTO feedback (')) {
        const row = {
          id: feedbackRows.length + 1,
          user_id: params[0],
          user_email: params[1],
          user_name: params[2],
          user_is_admin: params[3],
          message: params[4],
          status: 'User Submitted',
          admin_unread: true,
          email_sent: false,
          email_error: null,
          created_at: new Date().toISOString(),
        };
        feedbackRows.push(row);
        return { rows: [row] };
      }
      if (sql.startsWith('UPDATE feedback SET email_sent = $1, email_error = $2 WHERE id = $3')) {
        const row = feedbackRows.find((f) => f.id === params[2]);
        if (!row) return { rows: [] };
        row.email_sent = params[0];
        row.email_error = params[1];
        return { rows: [row] };
      }
      if (sql.startsWith('SELECT f.id, f.user_id')) {
        const admin = params.length === 0;
        return { rows: feedbackRows.filter(f => admin || (f.user_id === params[0] && f.status !== 'User Withdrawn')).reverse().map(f => ({
          id: f.id, user_id: f.user_id, user_name: f.user_is_admin ? 'Cardiac Crusade Admin' : f.user_name,
          user_is_admin: f.user_is_admin, message: f.message, status: f.status, created_at: f.created_at,
          reply_count: replies.filter(r => r.feedback_id === f.id).length,
          ...(admin ? { admin_unread: f.admin_unread, email_sent: f.email_sent, email_error: f.email_error } : {}),
        })) };
      }
      if (sql.startsWith('SELECT id, user_id, status FROM feedback')) return { rows: feedbackRows.filter(f => f.id === Number(params[0])) };
      if (sql.startsWith('SELECT id, CASE WHEN is_admin')) return { rows: replies.filter(r => r.feedback_id === params[0]).map(r => ({
        id: r.id, author_name: r.is_admin ? 'Cardiac Crusade Admin' : r.author_name,
        is_admin: r.is_admin, message: r.message, created_at: r.created_at,
      })) };
      if (sql.startsWith('SELECT COUNT(*)::int AS count FROM feedback_replies')) return { rows: [{ count: replies.filter(r => r.author_id === params[0]).length }] };
      if (sql.startsWith('INSERT INTO feedback_replies')) {
        const user = users.find(u => u.id === params[3]);
        replies.push({ id: replies.length + 1, feedback_id: params[0], author_id: user.id, author_name: user.name, is_admin: params[1], message: params[2], created_at: new Date().toISOString() });
        return { rows: [] };
      }
      if (sql.startsWith('UPDATE feedback SET admin_unread = FALSE')) {
        feedbackRows.find(f => f.id === params[0]).admin_unread = false;
        return { rows: [] };
      }
      if (sql.startsWith('UPDATE feedback SET admin_unread = TRUE')) {
        feedbackRows.find(f => f.id === params[0]).admin_unread = true;
        return { rows: [] };
      }
      if (sql.startsWith('UPDATE feedback SET admin_unread = $1')) {
        const row = feedbackRows.find(f => f.id === Number(params[1]));
        if (row) row.admin_unread = params[0];
        return { rows: row ? [{ id: row.id }] : [] };
      }
      if (sql.startsWith("UPDATE feedback SET status = 'User Withdrawn'")) {
        const row = feedbackRows.find(f => f.id === params[0]);
        row.status = 'User Withdrawn';
        row.admin_unread = true;
        return { rows: [] };
      }
      if (sql.startsWith('UPDATE feedback SET status = $1 WHERE id = $2')) {
        const row = feedbackRows.find((f) => f.id === Number(params[1]));
        if (!row) return { rows: [] };
        row.status = params[0];
        return { rows: [row] };
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
  };

  before(async () => {
    users = [
      { id: 1, email: 'volunteer@example.com', name: 'Jane Volunteer', role: 'Volunteer' },
      { id: 2, email: 'other@example.com', name: 'Bob Volunteer', role: 'Volunteer' },
      { id: 3, email: 'admin@example.com', name: 'Admin User', role: 'Application Administrator' },
    ];
    settings = [
      { key: 'smtp_host', value: '192.168.205.12' },
      { key: 'smtp_port', value: '25' },
      { key: 'smtp_from', value: 'noreply@cardiaccrusade.org' },
      { key: 'smtp_user', value: '' },
      { key: 'smtp_pass', value: '' },
    ];

    const app = express();
    app.use(express.json());
    const authenticateToken = (req, _res, next) => {
      const user = users.find((u) => u.id === activeUserId);
      req.user = { id: user.id, email: user.email, role: user.role };
      next();
    };
    const authorizeRoles = (...roles) => (req, res, next) => {
      if (!roles.includes(req.user.role)) {
        return res.status(403).json({ message: 'Access denied' });
      }
      next();
    };
    const createTransport = (opts) => {
      transportConfigs.push(opts);
      return {
        async sendMail(mail) {
          if (shouldFailMail) {
            throw new Error('ECONNREFUSED 192.168.205.12:25');
          }
          sentMails.push(mail);
        },
      };
    };

    app.use(createFeedbackRouter({ pool, authenticateToken, authorizeRoles, createTransport }));
    server = await new Promise((resolve) => {
      const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
    });
    base = `http://127.0.0.1:${server.address().port}`;
  });

  after(() => server.close());

  test('rejects empty feedback submission', async () => {
    activeUserId = 1;
    const res = await fetch(`${base}/api/feedback`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: '   ' }),
    });
    assert.equal(res.status, 400);
  });

  test('saves feedback and emails Application Administrator using configured SMTP server', async () => {
    activeUserId = 1;
    shouldFailMail = false;
    sentMails = [];
    transportConfigs = [];

    const res = await fetch(`${base}/api/feedback`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'Map zoom resets when claiming squares.' }),
    });
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.email_sent, true);
    assert.equal(transportConfigs[0].host, '192.168.205.12');
    assert.equal(transportConfigs[0].port, 25);
    assert.equal(sentMails.length, 1);
    assert.equal(sentMails[0].to, 'admin@example.com');
    assert.match(sentMails[0].text, /Map zoom resets when claiming squares\./);
  });

  test('still logs feedback when SMTP delivery fails', async () => {
    activeUserId = 2;
    shouldFailMail = true;

    const res = await fetch(`${base}/api/feedback`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'Offline relay test feedback' }),
    });
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.equal(body.success, true);
    assert.equal(body.email_sent, false);
    assert.match(feedbackRows[1].email_error, /ECONNREFUSED/);
  });

  test('GET /api/feedback returns only own feedback for non-admin and all feedback for admin', async () => {
    activeUserId = 1;
    const volRes = await fetch(`${base}/api/feedback`);
    assert.equal(volRes.status, 200);
    const volList = await volRes.json();
    assert.equal(volList.length, 1);
    assert.equal(volList[0].user_id, 1);
    assert.equal(volList[0].user_email, undefined);
    assert.equal(volList[0].admin_unread, undefined);

    activeUserId = 3;
    const adminRes = await fetch(`${base}/api/feedback`);
    assert.equal(adminRes.status, 200);
    const adminList = await adminRes.json();
    assert.equal(adminList.length, 2);
  });

  test('threads enforce ownership, preserve privacy and track read status', async () => {
    activeUserId = 2;
    assert.equal((await fetch(`${base}/api/feedback/1`)).status, 404);
    assert.equal((await fetch(`${base}/api/feedback/1/replies`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: 'Not mine' }),
    })).status, 404);
    activeUserId = 3;
    assert.equal((await fetch(`${base}/api/feedback/1`)).status, 200);
    assert.equal(feedbackRows[0].admin_unread, false);
    assert.equal((await fetch(`${base}/api/feedback/1/read`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ unread: true }),
    })).status, 200);
    assert.equal(feedbackRows[0].admin_unread, true);
    assert.equal((await fetch(`${base}/api/feedback/1/replies`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: 'Please elaborate' }),
    })).status, 201);
    activeUserId = 1;
    const thread = await (await fetch(`${base}/api/feedback/1`)).json();
    assert.equal(thread.replies[0].author_name, 'Cardiac Crusade Admin');
    assert.equal(thread.replies[0].author_id, undefined);
    assert.equal((await fetch(`${base}/api/feedback/1/read`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ unread: true }),
    })).status, 403);
    feedbackRows[0].admin_unread = false;
    assert.equal((await fetch(`${base}/api/feedback/1/replies`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: 'More details' }),
    })).status, 201);
    assert.equal(feedbackRows[0].admin_unread, true);
  });

  test('admin decisions may include a reply and are restricted to admins', async () => {
    activeUserId = 1;
    const forbiddenRes = await fetch(`${base}/api/feedback/1`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'Admin Approved' }),
    });
    assert.equal(forbiddenRes.status, 403);

    activeUserId = 3;
    const okRes = await fetch(`${base}/api/feedback/1`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'Admin Approved', message: 'Thank you' }),
    });
    assert.equal(okRes.status, 200);
    assert.equal(feedbackRows[0].status, 'Admin Approved');
    assert.equal(replies.at(-1).message, 'Thank you');
  });

  test('decisions must be reopened before another decision, with an optional thread message', async () => {
    const changeStatus = (status, message) => fetch(`${base}/api/feedback/1`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ status, message }),
    });
    activeUserId = 1;
    assert.equal((await changeStatus('User Submitted')).status, 403);
    activeUserId = 3;
    const originalReplyCount = replies.length;
    assert.equal((await changeStatus('Admin Rejected', 'Should not be saved')).status, 409);
    assert.equal(feedbackRows[0].status, 'Admin Approved');
    assert.equal(replies.length, originalReplyCount);
    assert.equal((await changeStatus('User Submitted', 'More discussion needed')).status, 200);
    assert.equal(feedbackRows[0].status, 'User Submitted');
    assert.equal(replies.at(-1).message, 'More discussion needed');
    assert.equal(replies.at(-1).is_admin, true);
    assert.equal((await changeStatus('User Submitted')).status, 409);
    assert.equal((await changeStatus('Admin Rejected')).status, 200);
    assert.equal(feedbackRows[0].status, 'Admin Rejected');
    assert.equal((await changeStatus('Admin Approved')).status, 409);
    const replyCount = replies.length;
    assert.equal((await changeStatus('User Submitted')).status, 200);
    assert.equal(replies.length, replyCount);
    assert.equal((await changeStatus('Admin Approved')).status, 200);
  });

  test('a rate-limited reopen message does not change the decision', async () => {
    activeUserId = 3;
    const savedReplies = [...replies];
    replies.push(...Array.from({ length: 20 }, (_, i) => ({ id: 100 + i, feedback_id: 1, author_id: 3 })));
    try {
      const res = await fetch(`${base}/api/feedback/1`, {
        method: 'PATCH', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'User Submitted', message: 'Please reconsider' }),
      });
      assert.equal(res.status, 429);
      assert.equal(feedbackRows[0].status, 'Admin Approved');
    } finally {
      replies = savedReplies;
    }
  });

  test('withdrawal hides feedback from its owner but retains it for admins as read-only', async () => {
    activeUserId = 2;
    assert.equal((await fetch(`${base}/api/feedback/1/withdraw`, { method: 'POST' })).status, 404);
    activeUserId = 1;
    assert.equal((await fetch(`${base}/api/feedback/1/withdraw`, { method: 'POST' })).status, 200);
    assert.equal((await (await fetch(`${base}/api/feedback`)).json()).length, 0);
    assert.equal((await fetch(`${base}/api/feedback/1`)).status, 404);
    activeUserId = 3;
    const entries = await (await fetch(`${base}/api/feedback`)).json();
    assert.equal(entries.find(e => e.id === 1).status, 'User Withdrawn');
    assert.equal((await fetch(`${base}/api/feedback/1`)).status, 200);
    assert.equal((await fetch(`${base}/api/feedback/1/replies`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: 'No' }),
    })).status, 409);
    assert.equal((await fetch(`${base}/api/feedback/1`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'Admin Rejected' }),
    })).status, 409);
    assert.equal((await fetch(`${base}/api/feedback/1`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ status: 'User Submitted', message: 'Reopen' }),
    })).status, 409);
  });

  test('unread count is admin-only and includes hidden withdrawn feedback', async () => {
    activeUserId = 1;
    assert.equal((await fetch(`${base}/api/feedback/unread-count`)).status, 403);
    activeUserId = 3;
    await fetch(`${base}/api/feedback/1/read`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ unread: true }),
    });
    const res = await fetch(`${base}/api/feedback/unread-count`);
    assert.equal(res.status, 200);
    assert.equal((await res.json()).count, feedbackRows.filter(row => row.admin_unread).length);
    assert.equal(feedbackRows[0].status, 'User Withdrawn');
    assert.equal(feedbackRows[0].admin_unread, true);
  });

  test('limits replies across threads', async () => {
    activeUserId = 2;
    for (let i = 0; i < 20; i++) {
      const res = await fetch(`${base}/api/feedback/2/replies`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: `Reply ${i}` }),
      });
      assert.equal(res.status, 201);
    }
    const limited = await fetch(`${base}/api/feedback/2/replies`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: 'Too many' }),
    });
    assert.equal(limited.status, 429);
  });
});
