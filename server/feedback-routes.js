import express from 'express';
import { sendFeedbackNotification, validateFeedbackMessage } from './feedback-helpers.js';

const isAdmin = (user) => user.role === 'Application Administrator';
const publicFields = "f.id, f.user_id, CASE WHEN f.user_is_admin THEN 'Cardiac Crusade Admin' ELSE f.user_name END AS user_name, f.user_is_admin, f.message, f.status, f.created_at";
const adminFields = ', f.admin_unread, f.email_sent, f.email_error';
const replyLimit = 20;

function failure(res, err, path) {
  if (err.status) return res.status(err.status).json({ message: err.message });
  console.error('Error in route:', path, err);
  return res.status(500).json({ message: 'Unable to process feedback.' });
}

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

async function transaction(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function lockedFeedback(client, id, user) {
  const result = await client.query('SELECT id, user_id, status FROM feedback WHERE id = $1 FOR UPDATE', [id]);
  const entry = result.rows[0];
  if (!entry || (!isAdmin(user) && entry.user_id !== user.id)) {
    throw httpError(404, 'Feedback entry not found');
  }
  return entry;
}

async function addReply(client, entry, user, message) {
  if (entry.status === 'User Withdrawn') throw httpError(409, 'Withdrawn feedback is read-only.');
  const count = await client.query(
    "SELECT COUNT(*)::int AS count FROM feedback_replies WHERE author_id = $1 AND created_at > CURRENT_TIMESTAMP - INTERVAL '10 minutes'",
    [user.id]
  );
  if (count.rows[0].count >= replyLimit) throw httpError(429, 'Reply limit reached. Please try again later.');
  await client.query(
    `INSERT INTO feedback_replies (feedback_id, author_id, author_name, is_admin, message)
     SELECT $1, id, name, $2, $3 FROM users WHERE id = $4`,
    [entry.id, isAdmin(user), message, user.id]
  );
  if (!isAdmin(user)) await client.query('UPDATE feedback SET admin_unread = TRUE WHERE id = $1', [entry.id]);
}

async function lockReplyAuthor(client, user) {
  const result = await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [user.id]);
  if (!result.rows.length) throw httpError(401, 'User account not found');
}

export function createFeedbackRouter({ pool, authenticateToken, authorizeRoles, createTransport }) {
  const router = express.Router();

  router.param('id', (req, res, next, id) => {
    if (!/^[1-9]\d*$/.test(id) || Number(id) > 2147483647) return res.status(400).json({ message: 'Invalid feedback ID.' });
    next();
  });

  router.get('/api/feedback', authenticateToken, async (req, res) => {
    try {
      const admin = isAdmin(req.user);
      const result = await pool.query(
        `SELECT ${publicFields}${admin ? adminFields : ''},
          (SELECT COUNT(*)::int FROM feedback_replies r WHERE r.feedback_id = f.id) AS reply_count
         FROM feedback f ${admin ? '' : "WHERE f.user_id = $1 AND f.status <> 'User Withdrawn'"}
         ORDER BY f.created_at DESC, f.id DESC`,
        admin ? [] : [req.user.id]
      );
      res.json(result.rows);
    } catch (err) { failure(res, err, req.path); }
  });

  router.post('/api/feedback', authenticateToken, async (req, res) => {
    try {
      const message = validateFeedbackMessage(req.body?.message);
      const userRes = await pool.query('SELECT id, email, name, role FROM users WHERE id = $1', [req.user.id]);
      const user = userRes.rows[0];
      if (!user) throw httpError(401, 'User account not found');
      const insertRes = await pool.query(
        'INSERT INTO feedback (user_id, user_email, user_name, user_is_admin, message) VALUES ($1, $2, $3, $4, $5) RETURNING *',
        [user.id, user.email, user.name, isAdmin(user), message]
      );
      const created = insertRes.rows[0];
      const { emailSent, emailError } = await sendFeedbackNotification({
        pool, feedback: created, submitterRole: user.role, createTransport,
      });
      await pool.query('UPDATE feedback SET email_sent = $1, email_error = $2 WHERE id = $3', [emailSent, emailError, created.id]);
      res.status(201).json({ success: true, email_sent: emailSent });
    } catch (err) { failure(res, err, req.path); }
  });

  router.get('/api/feedback/unread-count', authenticateToken, authorizeRoles('Application Administrator'), async (req, res) => {
    try {
      const result = await pool.query('SELECT COUNT(*)::int AS count FROM feedback WHERE admin_unread = TRUE');
      res.json({ count: result.rows[0].count });
    } catch (err) { failure(res, err, req.path); }
  });

  router.get('/api/feedback/:id', authenticateToken, async (req, res) => {
    try {
      const replies = await transaction(pool, async (client) => {
        const entry = await lockedFeedback(client, req.params.id, req.user);
        if (!isAdmin(req.user) && entry.status === 'User Withdrawn') throw httpError(404, 'Feedback entry not found');
        const result = await client.query(
          `SELECT id, CASE WHEN is_admin THEN 'Cardiac Crusade Admin' ELSE author_name END AS author_name,
             is_admin, message, created_at FROM feedback_replies WHERE feedback_id = $1 ORDER BY id`,
          [entry.id]
        );
        if (isAdmin(req.user)) await client.query('UPDATE feedback SET admin_unread = FALSE WHERE id = $1', [entry.id]);
        return result.rows;
      });
      res.json({ replies });
    } catch (err) { failure(res, err, req.path); }
  });

  router.post('/api/feedback/:id/replies', authenticateToken, async (req, res) => {
    try {
      const message = validateFeedbackMessage(req.body?.message);
      await transaction(pool, async (client) => {
        // Serialize rate-limit checks across all feedback threads for this user.
        await lockReplyAuthor(client, req.user);
        const entry = await lockedFeedback(client, req.params.id, req.user);
        await addReply(client, entry, req.user, message);
      });
      res.status(201).json({ success: true });
    } catch (err) { failure(res, err, req.path); }
  });

  router.post('/api/feedback/:id/withdraw', authenticateToken, async (req, res) => {
    try {
      await transaction(pool, async (client) => {
        const entry = await lockedFeedback(client, req.params.id, req.user);
        if (entry.user_id !== req.user.id) throw httpError(403, 'Only the submitter can withdraw feedback.');
        if (entry.status === 'User Withdrawn') throw httpError(409, 'Feedback is already withdrawn.');
        await client.query("UPDATE feedback SET status = 'User Withdrawn', admin_unread = TRUE WHERE id = $1", [entry.id]);
      });
      res.json({ success: true });
    } catch (err) { failure(res, err, req.path); }
  });

  router.patch('/api/feedback/:id/read', authenticateToken, authorizeRoles('Application Administrator'), async (req, res) => {
    if (typeof req.body?.unread !== 'boolean') return res.status(400).json({ message: 'Unread must be a boolean.' });
    try {
      const result = await pool.query('UPDATE feedback SET admin_unread = $1 WHERE id = $2 RETURNING id', [req.body.unread, req.params.id]);
      if (!result.rows.length) return res.status(404).json({ message: 'Feedback entry not found' });
      res.json({ success: true });
    } catch (err) { failure(res, err, req.path); }
  });

  router.patch('/api/feedback/:id', authenticateToken, authorizeRoles('Application Administrator'), async (req, res) => {
    const { status, message } = req.body || {};
    if (!['User Submitted', 'Admin Approved', 'Admin Rejected'].includes(status)) {
      return res.status(400).json({ message: 'Invalid feedback status.' });
    }
    try {
      if (message !== undefined && typeof message !== 'string') throw httpError(400, 'Message must be text.');
      const reply = message?.trim() ? validateFeedbackMessage(message) : null;
      await transaction(pool, async (client) => {
        if (reply) await lockReplyAuthor(client, req.user);
        const entry = await lockedFeedback(client, req.params.id, req.user);
        if (entry.status === 'User Withdrawn') throw httpError(409, 'Withdrawn feedback is read-only.');
        if (status === 'User Submitted') {
          if (!['Admin Approved', 'Admin Rejected'].includes(entry.status)) {
            throw httpError(409, 'Only approved or rejected feedback can be reopened.');
          }
        } else if (entry.status !== 'User Submitted') {
          throw httpError(409, 'Reopen feedback before making another decision.');
        }
        if (reply) await addReply(client, entry, req.user, reply);
        await client.query('UPDATE feedback SET status = $1 WHERE id = $2', [status, entry.id]);
      });
      res.json({ success: true });
    } catch (err) { failure(res, err, req.path); }
  });

  return router;
}
