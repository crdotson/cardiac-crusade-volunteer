import express from 'express';
import pg from 'pg';
const { Pool } = pg;
import bcrypt from 'bcrypt';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import jwt from 'jsonwebtoken';
import cookieParser from 'cookie-parser';
import nodemailer from 'nodemailer';
import {
    generateRegistrationOptions,
    verifyRegistrationResponse,
    generateAuthenticationOptions,
    verifyAuthenticationResponse,
} from '@simplewebauthn/server';
import { isoUint8Array } from '@simplewebauthn/server/helpers';
import 'dotenv/config';
import { createSignupRouter } from './signup-routes.js';
import { createAccountRouter } from './account-routes.js';
import { createFeedbackRouter } from './feedback-routes.js';
import { normalizeAndValidateEmail } from './account-helpers.js';
import { validateImageUpload } from './media-helpers.js';

const __dirname = import.meta.dirname;

const app = express();
app.set('trust proxy', 1); // Trust the reverse proxy
app.use(cors({
    origin: ['https://www.dotson97.org', 'https://test-cardiaccrusade.dotson97.org', 'http://localhost:1443'],
    credentials: true,
}));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(cookieParser());

const BASE_PATH = process.env.BASE_PATH || '/cardiac-crusade';
const mainRouter = express.Router();

// Global request logger (within router)
mainRouter.use((req, res, next) => {
    console.log(`${new Date().toISOString()} - ${req.method} ${req.path}`);
    next();
});

const pool = new Pool({
  user: process.env.POSTGRES_USER || 'postgres',
  host: process.env.POSTGRES_HOST || 'db',
  database: process.env.POSTGRES_DB || 'cardiac_crusade',
  password: process.env.POSTGRES_PASSWORD || 'postgres',
  port: 5432,
});

const JWT_SECRET = process.env.JWT_SECRET || 'super-secret-key';
const RP_ID = process.env.RP_ID || 'www.dotson97.org';
const ORIGIN = process.env.ORIGIN || `https://${RP_ID}`;

async function initDB() {
  let retries = 5;
  while (retries > 0) {
    try {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS users (
          id SERIAL PRIMARY KEY,
          email VARCHAR(255) UNIQUE NOT NULL,
          name VARCHAR(255),
          password_hash VARCHAR(255),
          role VARCHAR(50) NOT NULL,
          roll_up_to_id INTEGER REFERENCES users(id),
          fido2_credentials JSONB DEFAULT '[]',
          social_ids JSONB DEFAULT '{}',
          last_login TIMESTAMP WITH TIME ZONE,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
      `);

      // Ensure 'name', 'last_login', and 'created_at' columns exist if table was already created
      await pool.query(`
        DO \$\$ 
        BEGIN 
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='name') THEN
            ALTER TABLE users ADD COLUMN name VARCHAR(255);
          END IF;
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='last_login') THEN
            ALTER TABLE users ADD COLUMN last_login TIMESTAMP WITH TIME ZONE;
          END IF;
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='users' AND column_name='created_at') THEN
            ALTER TABLE users ADD COLUMN created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP;
          END IF;
        END \$\$;
      `);

      await pool.query(`
        CREATE TABLE IF NOT EXISTS otp_storage (
          email VARCHAR(255) PRIMARY KEY,
          otp_hash VARCHAR(255),
          expires_at TIMESTAMP,
          attempts INTEGER DEFAULT 0,
          blocked_until TIMESTAMP
        );
      `);

      await pool.query(`
        CREATE TABLE IF NOT EXISTS settings (
          key VARCHAR(255) PRIMARY KEY,
          value TEXT
        );
      `);

      await pool.query(`
        CREATE TABLE IF NOT EXISTS locations (
          id SERIAL PRIMARY KEY,
          name VARCHAR(255) NOT NULL,
          address TEXT NOT NULL,
          lat DOUBLE PRECISION NOT NULL,
          lng DOUBLE PRECISION NOT NULL,
          phone VARCHAR(50),
          status VARCHAR(50) DEFAULT 'Pending',
          category VARCHAR(100),
          assigned_volunteer_id INTEGER REFERENCES users(id),
          assigned_by_id INTEGER REFERENCES users(id),
          assignment_type VARCHAR(50)
        );
      `);

      await pool.query(`
        ALTER TABLE locations DROP CONSTRAINT IF EXISTS locations_name_address_key;
      `);

      await pool.query(`
        ALTER TABLE locations ADD COLUMN IF NOT EXISTS notes TEXT;
      `);

      await pool.query(`
        CREATE TABLE IF NOT EXISTS audit_logs (
          id SERIAL PRIMARY KEY,
          location_id INTEGER REFERENCES locations(id),
          user_id INTEGER REFERENCES users(id),
          previous_status VARCHAR(50),
          new_status VARCHAR(50),
          timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
      `);

      await pool.query(`
        CREATE TABLE IF NOT EXISTS grid_squares (
          id SERIAL PRIMARY KEY,
          north DOUBLE PRECISION NOT NULL,
          south DOUBLE PRECISION NOT NULL,
          east DOUBLE PRECISION NOT NULL,
          west DOUBLE PRECISION NOT NULL,
          assigned_volunteer_id INTEGER REFERENCES users(id)
        );
      `);

      await pool.query(`
        DROP TABLE IF EXISTS assignments;
      `);

      await pool.query(`
        CREATE TABLE IF NOT EXISTS uploaded_images (
          id SERIAL PRIMARY KEY,
          filename VARCHAR(255) NOT NULL,
          mime_type VARCHAR(100) NOT NULL,
          data BYTEA NOT NULL,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
      `);

      await pool.query(`
        CREATE TABLE IF NOT EXISTS feedback (
          id SERIAL PRIMARY KEY,
          user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          user_email VARCHAR(255) NOT NULL,
          user_name VARCHAR(255),
          message TEXT NOT NULL,
          status VARCHAR(50) DEFAULT 'User Submitted',
          admin_unread BOOLEAN NOT NULL DEFAULT TRUE,
          user_is_admin BOOLEAN NOT NULL DEFAULT FALSE,
          email_sent BOOLEAN DEFAULT FALSE,
          email_error TEXT,
          created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
        );
      `);

      await pool.query(`
        ALTER TABLE feedback ADD COLUMN IF NOT EXISTS admin_unread BOOLEAN NOT NULL DEFAULT TRUE;
        DO $$
        BEGIN
          IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'feedback' AND column_name = 'user_is_admin') THEN
            ALTER TABLE feedback ADD COLUMN user_is_admin BOOLEAN NOT NULL DEFAULT FALSE;
            UPDATE feedback SET user_is_admin = TRUE
              FROM users WHERE feedback.user_id = users.id AND users.role = 'Application Administrator';
          END IF;
        END $$;
        UPDATE feedback SET admin_unread = FALSE WHERE status = 'Reviewed';
        UPDATE feedback SET status = 'User Submitted' WHERE status IN ('New', 'Reviewed');
        ALTER TABLE feedback ALTER COLUMN status SET DEFAULT 'User Submitted';
        CREATE TABLE IF NOT EXISTS feedback_replies (
          id SERIAL PRIMARY KEY,
          feedback_id INTEGER NOT NULL REFERENCES feedback(id),
          author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
          author_name VARCHAR(255),
          is_admin BOOLEAN NOT NULL,
          message TEXT NOT NULL,
          created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS feedback_replies_author_created_idx ON feedback_replies (author_id, created_at);
        CREATE INDEX IF NOT EXISTS feedback_replies_feedback_idx ON feedback_replies (feedback_id, id);
      `);
      
      const adminEmail = 'chris@dotson97.org';
      const adminPassword = 'changeme';
      
      const res = await pool.query('SELECT * FROM users WHERE email = $1', [adminEmail]);
      if (res.rows.length === 0) {
        const hash = await bcrypt.hash(adminPassword, 10);
        await pool.query('INSERT INTO users (email, password_hash, role) VALUES ($1, $2, $3)', [adminEmail, hash, 'Application Administrator']);
        console.log('Admin user created');
      }
      
      // Default settings
      await pool.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', ['google_api_key', '']);
      await pool.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', ['google_places_limit', '10']);
      await pool.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', ['default_map_center', '38.0406, -84.5037']);
      await pool.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', ['default_map_radius_miles', '5']);
      await pool.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', ['login_page_content', '']);
      await pool.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', ['info_page_html', '']);
      await pool.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', ['smtp_host', '192.168.205.12']);
      await pool.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', ['smtp_port', '25']);
      await pool.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', ['smtp_from', 'noreply@cardiaccrusade.org']);
      await pool.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', ['smtp_user', '']);
      await pool.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', ['smtp_pass', '']);

      console.log('Database initialized');
      break;
    } catch (err) {
      console.error('Failed to initialize database, retrying...', err.message);
      retries -= 1;
      await new Promise(res => setTimeout(res, 5000));
    }
  }
}

initDB();

// --- Auth Middleware ---
const authenticateToken = (req, res, next) => {
    const token = req.cookies.token;
    if (!token) {
        console.log('No token found in cookies for request:', req.path);
        return res.sendStatus(401);
    }

    jwt.verify(token, JWT_SECRET, (err, user) => {
        if (err) {
            console.log('JWT verification failed for request:', req.path, err.message);
            return res.sendStatus(403);
        }
        console.log(`Authenticated: ${user.email} (${user.role}) for ${req.path}`);
        req.user = user;
        next();
    });
};

const authorizeRoles = (...roles) => {
    return (req, res, next) => {
        if (!roles.includes(req.user.role)) {
            console.log(`Role authorization failed for ${req.path}. Required: ${roles}, User: ${req.user.role}`);
            return res.status(403).json({ message: 'Access denied' });
        }
        console.log(`Authorized: ${req.user.email} for ${req.path}`);
        next();
    };
};

// --- FIDO2 Stubs & State ---
// In a real app, these challenges should be stored in the session or DB tied to a user/session.
// For this prototype, we'll use a simple in-memory map or just trust the client (not secure for production).
const currentChallenges = new Map();

// --- Auth Endpoints ---

mainRouter.use(createSignupRouter({ pool, jwtSecret: JWT_SECRET, rpId: RP_ID, origin: ORIGIN }));
mainRouter.use(createAccountRouter({ pool, jwtSecret: JWT_SECRET, authenticateToken, currentChallenges, rpId: RP_ID, origin: ORIGIN }));
mainRouter.use(createFeedbackRouter({ pool, authenticateToken, authorizeRoles }));

mainRouter.post('/api/login', async (req, res) => {
    const { email, password } = req.body;
    try {
        const result = await pool.query('SELECT * FROM users WHERE LOWER(email) = LOWER($1)', [email]);
        if (result.rows.length > 0) {
            const user = result.rows[0];
            if (!user.password_hash) {
                return res.status(401).json({ success: false, message: 'This account uses social or passkey login' });
            }
            const match = await bcrypt.compare(password, user.password_hash);
            if (match) {
                await pool.query('UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE id = $1', [user.id]);
                const token = jwt.sign({ id: user.id, email: user.email, role: user.role }, JWT_SECRET, { expiresIn: '24h' });
                res.cookie('token', token, { httpOnly: true, secure: process.env.NODE_ENV === 'production' });
                res.json({ success: true, user: { id: user.id, email: user.email, name: user.name, role: user.role, hasPassword: Boolean(user.password_hash) } });
            } else {
                res.status(401).json({ success: false, message: 'Invalid credentials' });
            }
        } else {
            res.status(401).json({ success: false, message: 'Invalid credentials' });
        }
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});

mainRouter.post('/api/logout', (req, res) => {
    res.clearCookie('token');
    res.json({ success: true });
});

mainRouter.get('/api/me', authenticateToken, async (req, res) => {
    try {
        const result = await pool.query(
            'SELECT id, email, name, role, (password_hash IS NOT NULL) AS "hasPassword" FROM users WHERE id = $1',
            [req.user.id]
        );
        if (result.rows.length === 0) {
            return res.sendStatus(401);
        }
        res.json({ user: result.rows[0] });
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});

// --- FIDO2 (WebAuthn) ---

mainRouter.post('/api/auth/fido2/register-options', async (req, res) => {
    const { email } = req.body;
    try {
        const result = await pool.query('SELECT * FROM users WHERE LOWER(email) = LOWER($1)', [email]);
        const user = result.rows[0];
        
        const options = await generateRegistrationOptions({
            rpName: 'Cardiac Crusade',
            rpID: RP_ID,
            userID: user ? isoUint8Array.fromUTF8String(user.id.toString()) : isoUint8Array.fromUTF8String('new-user'),
            userName: email,
            attestationType: 'none',
            authenticatorSelection: {
                residentKey: 'preferred',
                userVerification: 'preferred',
            },
        });

        currentChallenges.set(email, options.challenge);
        res.json(options);
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});

mainRouter.post('/api/auth/fido2/register-verify', async (req, res) => {
    const { email, body, deviceName } = req.body;
    const expectedChallenge = currentChallenges.get(email);

    try {
        const verification = await verifyRegistrationResponse({
            response: body,
            expectedChallenge,
            expectedOrigin: ORIGIN,
            expectedRPID: RP_ID,
        });

        if (verification.verified) {
            const { registrationInfo } = verification;
            const credentialID = registrationInfo?.credential?.id;
            const credentialPublicKey = registrationInfo?.credential?.publicKey;
            const counter = registrationInfo?.credential?.counter;

            if (!credentialID || !credentialPublicKey) {
                console.error('Missing credentialID or credentialPublicKey in registrationInfo', JSON.stringify(registrationInfo));
                return res.status(400).json({ verified: false, message: 'Invalid registration info' });
            }

            const newCredential = {
                credentialID: typeof credentialID === 'string' ? credentialID : Buffer.from(credentialID).toString('base64url'),
                credentialPublicKey: Buffer.from(credentialPublicKey).toString('base64'),
                counter,
                transports: body.response.transports || registrationInfo?.credential?.transports || [],
                createdAt: new Date().toISOString(),
                deviceName: deviceName || body.authenticatorAttachment || 'Unknown Device',
            };

            const result = await pool.query('SELECT * FROM users WHERE LOWER(email) = LOWER($1)', [email]);
            if (result.rows.length > 0) {
                const user = result.rows[0];
                const updatedCredentials = [...(user.fido2_credentials || []), newCredential];
                await pool.query('UPDATE users SET fido2_credentials = $1 WHERE id = $2', [JSON.stringify(updatedCredentials), user.id]);
            } else {
                // If user doesn't exist, we might want to create one if registration is allowed
                return res.status(400).json({ verified: false, message: 'User must exist to register passkey in this prototype' });
            }

            res.json({ verified: true });
        } else {
            res.status(400).json({ verified: false });
        }
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});

mainRouter.post('/api/auth/fido2/login-options', async (req, res) => {
    const { email } = req.body;
    try {
        let user = null;
        if (email) {
            const result = await pool.query('SELECT * FROM users WHERE LOWER(email) = LOWER($1)', [email]);
            user = result.rows[0];
        }

        const options = await generateAuthenticationOptions({
            rpID: RP_ID,
            allowCredentials: user ? (user.fido2_credentials || []).map(cred => ({
                id: cred.credentialID,
                type: 'public-key',
                transports: cred.transports,
            })) : [],
            userVerification: 'preferred',
        });

        currentChallenges.set(email || 'discoverable', options.challenge);
        res.json(options);
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});

mainRouter.post('/api/auth/fido2/login-verify', async (req, res) => {
    const { email, body } = req.body;
    const expectedChallenge = currentChallenges.get(email || 'discoverable');

    try {
        let user;
        if (email) {
            const result = await pool.query('SELECT * FROM users WHERE LOWER(email) = LOWER($1)', [email]);
            user = result.rows[0];
        } else {
            // Discoverable login: search all users for this credentialID
            const result = await pool.query("SELECT * FROM users WHERE fido2_credentials @> $1", [JSON.stringify([{ credentialID: body.id }])]);
            user = result.rows[0];
        }

        if (!user) return res.status(400).json({ verified: false, message: 'User not found' });

        const dbCred = (user.fido2_credentials || []).find(c => c.credentialID === body.id);
        if (!dbCred) {
            console.error('Credential not found in user credentials list. body.id:', body.id);
            return res.status(400).json({ verified: false, message: 'Credential not found' });
        }

        console.log('Found dbCred:', JSON.stringify(dbCred));

        const verification = await verifyAuthenticationResponse({
            response: body,
            expectedChallenge,
            expectedOrigin: ORIGIN,
            expectedRPID: RP_ID,
            credential: {
                id: dbCred.credentialID,
                publicKey: Buffer.from(dbCred.credentialPublicKey, 'base64'),
                counter: dbCred.counter || 0,
                transports: dbCred.transports || [],
            },
        });

        if (verification.verified) {
            // Update counter and last_login
            const updatedCredentials = user.fido2_credentials.map(c => 
                c.credentialID === body.id ? { ...c, counter: verification.authenticationInfo.newCounter } : c
            );
            await pool.query('UPDATE users SET fido2_credentials = $1, last_login = CURRENT_TIMESTAMP WHERE id = $2', [JSON.stringify(updatedCredentials), user.id]);

            const token = jwt.sign({ id: user.id, email: user.email, role: user.role }, JWT_SECRET, { expiresIn: '24h' });
            res.cookie('token', token, { httpOnly: true, secure: process.env.NODE_ENV === 'production' });
            res.json({ verified: true, user: { id: user.id, email: user.email, role: user.role, hasPassword: Boolean(user.password_hash) } });
        } else {
            res.status(400).json({ verified: false });
        }
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});

mainRouter.get('/api/auth/fido2/credentials', authenticateToken, async (req, res) => {
    try {
        const result = await pool.query('SELECT fido2_credentials FROM users WHERE id = $1', [req.user.id]);
        const credentials = result.rows[0].fido2_credentials || [];
        // Map to remove sensitive public key from the list view
        const list = credentials.map(c => ({
            id: c.credentialID,
            createdAt: c.createdAt || new Date(0).toISOString(),
            deviceName: c.deviceName || 'Unknown Device',
            transports: c.transports || [],
        }));
        res.json(list);
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});

mainRouter.delete('/api/auth/fido2/credentials/:id', authenticateToken, async (req, res) => {
    const credentialId = req.params.id;
    try {
        const result = await pool.query('SELECT fido2_credentials FROM users WHERE id = $1', [req.user.id]);
        const credentials = result.rows[0].fido2_credentials || [];
        const filtered = credentials.filter(c => c.credentialID !== credentialId);
        
        await pool.query('UPDATE users SET fido2_credentials = $1 WHERE id = $2', [JSON.stringify(filtered), req.user.id]);
        res.json({ success: true });
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});

// --- OTP Logic ---

mainRouter.post('/api/auth/forgot-password', async (req, res) => {
    const { email } = req.body;
    try {
        const userRes = await pool.query('SELECT * FROM users WHERE LOWER(email) = LOWER($1)', [email]);
        if (userRes.rows.length === 0) {
            return res.json({ success: true, message: 'If that email exists, an OTP has been sent.' });
        }
        
        const user = userRes.rows[0];
        if (user.social_ids && Object.keys(user.social_ids).length > 0) {
            const providers = Object.keys(user.social_ids).join(', ');
            return res.json({ success: true, isSocial: true, message: `This account is linked to social login: ${providers}. Please login using those methods.` });
        }

        // Brute force protection check
        const otpRes = await pool.query('SELECT * FROM otp_storage WHERE email = $1', [email]);
        if (otpRes.rows.length > 0) {
            const otpData = otpRes.rows[0];
            if (otpData.blocked_until && new Date(otpData.blocked_until) > new Date()) {
                return res.status(429).json({ success: false, message: 'Too many attempts. Blocked for 5 minutes.' });
            }
        }

        const otp = Math.floor(100000 + Math.random() * 900000).toString();
        const otpHash = await bcrypt.hash(otp, 10);
        const expiresAt = new Date(Date.now() + 10 * 60000); // 10 minutes

        await pool.query(`
            INSERT INTO otp_storage (email, otp_hash, expires_at, attempts) 
            VALUES ($1, $2, $3, 0) 
            ON CONFLICT (email) DO UPDATE SET otp_hash = $2, expires_at = $3, attempts = 0, blocked_until = NULL
        `, [email, otpHash, expiresAt]);

        console.log(`OTP for ${email}: ${otp}`); // Log to console for development
        
        // In a real app, send email here
        // transporter.sendMail(...)

        res.json({ success: true, message: 'OTP sent to your email.' });
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});

mainRouter.post('/api/auth/verify-otp', async (req, res) => {
    const { email, otp } = req.body;
    try {
        const otpRes = await pool.query('SELECT * FROM otp_storage WHERE email = $1', [email]);
        if (otpRes.rows.length === 0) return res.status(400).json({ success: false, message: 'OTP not found' });

        const otpData = otpRes.rows[0];
        if (otpData.blocked_until && new Date(otpData.blocked_until) > new Date()) {
            return res.status(429).json({ success: false, message: 'Account temporarily blocked.' });
        }
        if (new Date(otpData.expires_at) < new Date()) {
            return res.status(400).json({ success: false, message: 'OTP expired' });
        }

        const match = await bcrypt.compare(otp, otpData.otp_hash);
        if (match) {
            await pool.query('DELETE FROM otp_storage WHERE email = $1', [email]);
            // In a real app, we might return a short-lived token to allow password reset
            const userRes = await pool.query('SELECT * FROM users WHERE email = $1', [email]);
            const user = userRes.rows[0];
            const token = jwt.sign({ id: user.id, email: user.email, role: user.role, isOtpVerified: true }, JWT_SECRET, { expiresIn: '15m' });
            res.json({ success: true, resetToken: token });
        } else {
            const newAttempts = otpData.attempts + 1;
            if (newAttempts >= 3) {
                const blockedUntil = new Date(Date.now() + 5 * 60000); // 5 mins
                await pool.query('UPDATE otp_storage SET attempts = $1, blocked_until = $2 WHERE email = $3', [newAttempts, blockedUntil, email]);
                res.status(429).json({ success: false, message: 'Too many incorrect attempts. Blocked for 5 minutes.' });
            } else {
                await pool.query('UPDATE otp_storage SET attempts = $1 WHERE email = $3', [newAttempts, email]);
                res.status(400).json({ success: false, message: 'Invalid OTP' });
            }
        }
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});

mainRouter.post('/api/auth/reset-password', async (req, res) => {
    const { token, newPassword } = req.body;
    try {
        const decoded = jwt.verify(token, JWT_SECRET);
        if (!decoded.isOtpVerified) return res.status(401).json({ message: 'Invalid reset token' });

        const hash = await bcrypt.hash(newPassword, 10);
        await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, decoded.id]);
        res.json({ success: true, message: 'Password reset successful' });
    } catch (err) {
        res.status(401).json({ message: 'Invalid or expired reset token' });
    }
});

// --- Social Login Stubs ---
mainRouter.get('/api/auth/google', (req, res) => res.status(501).json({ message: 'Google Login stub' }));
mainRouter.get('/api/auth/facebook', (req, res) => res.status(501).json({ message: 'Facebook Login stub' }));

// --- Users Management (Phase 2) ---

mainRouter.get('/api/users', authenticateToken, authorizeRoles('Application Administrator', 'City Coordinator', 'Volunteer leader'), async (req, res) => {
    try {
        const { role, id } = req.user;
        let query = '';
        let params = [];

        if (role === 'Application Administrator') {
            query = `
                SELECT u.id, u.email, u.name, u.role, u.roll_up_to_id, r.email as roll_up_to_email, u.last_login, u.created_at 
                FROM users u 
                LEFT JOIN users r ON u.roll_up_to_id = r.id
            `;
        } else if (role === 'City Coordinator') {
            // City Coordinators see users they created OR users created by Volunteer leaders they supervise
            query = `
                SELECT u.id, u.email, u.name, u.role, u.roll_up_to_id, r.email as roll_up_to_email, u.last_login, u.created_at 
                FROM users u 
                LEFT JOIN users r ON u.roll_up_to_id = r.id
                WHERE u.roll_up_to_id = $1 
                OR u.roll_up_to_id IN (SELECT id FROM users WHERE roll_up_to_id = $1 AND role = 'Volunteer leader')
            `;
            params = [id];
        } else if (role === 'Volunteer leader') {
            query = `
                SELECT u.id, u.email, u.name, u.role, u.roll_up_to_id, r.email as roll_up_to_email, u.last_login, u.created_at 
                FROM users u 
                LEFT JOIN users r ON u.roll_up_to_id = r.id
                WHERE u.roll_up_to_id = $1
            `;
            params = [id];
        }

        const result = await pool.query(query, params);
        res.json(result.rows);
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});

mainRouter.post('/api/users', authenticateToken, authorizeRoles('Application Administrator', 'City Coordinator', 'Volunteer leader'), async (req, res) => {
    const { email, name, password, role } = req.body;
    const creatorRole = req.user.role;
    const creatorId = req.user.id;

    // Hierarchy validation
    if (creatorRole === 'City Coordinator' && !['Volunteer leader', 'Volunteer'].includes(role)) {
        return res.status(403).json({ message: 'City Coordinators can only create Volunteer leaders or Volunteers' });
    }
    if (creatorRole === 'Volunteer leader' && role !== 'Volunteer') {
        return res.status(403).json({ message: 'Volunteer leaders can only create Volunteers' });
    }

    try {
        const hash = await bcrypt.hash(password, 10);
        const result = await pool.query(
            'INSERT INTO users (email, name, password_hash, role, roll_up_to_id) VALUES ($1, $2, $3, $4, $5) RETURNING id, email, name, role',
            [email, name || null, hash, role, creatorId]
        );
        res.json(result.rows[0]);
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});

mainRouter.post('/api/users/bulk', authenticateToken, authorizeRoles('Application Administrator', 'City Coordinator'), async (req, res) => {
    const { users } = req.body; // Array of { email, name, role, rolls_up_to_email }
    try {
        for (const u of users) {
            let supervisorId = null;
            if (u.rolls_up_to_email) {
                const supervisorRes = await pool.query('SELECT id FROM users WHERE email = $1', [u.rolls_up_to_email]);
                supervisorId = supervisorRes.rows[0]?.id || null;
            }
            const hash = await bcrypt.hash('changeme', 10); // Default password
            await pool.query(
                'INSERT INTO users (email, name, password_hash, role, roll_up_to_id) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (email) DO NOTHING',
                [u.email, u.name || null, hash, u.role || 'Volunteer', supervisorId]
            );
        }
        res.json({ success: true });
    } catch (err) {
        console.error('Error in bulk users route:', err);
        res.status(500).json({ error: err.message });
    }
});

mainRouter.patch('/api/users/:id', authenticateToken, authorizeRoles('Application Administrator', 'City Coordinator', 'Volunteer leader'), async (req, res) => {
    const { email, name, role, roll_up_to_id } = req.body;
    const targetId = req.params.id;
    const requesterRole = req.user.role;

    try {
        const userRes = await pool.query('SELECT * FROM users WHERE id = $1', [targetId]);
        if (userRes.rows.length === 0) return res.status(404).json({ message: 'User not found' });
        const targetUser = userRes.rows[0];

        // Role modification logic
        if (role && role !== targetUser.role) {
            if (requesterRole === 'Volunteer leader') {
                return res.status(403).json({ message: 'Volunteer leaders cannot change roles' });
            }
            if (requesterRole === 'City Coordinator') {
                if (!['City Coordinator', 'Volunteer leader', 'Volunteer'].includes(role)) {
                    return res.status(403).json({ message: 'City Coordinators can only assign City Coordinator, Volunteer leader, or Volunteer roles' });
                }
            }
            // Admins can set any role
        }

        let newEmail = targetUser.email;
        if (email !== undefined) {
            try {
                newEmail = normalizeAndValidateEmail(email);
            } catch (validationErr) {
                return res.status(400).json({ message: validationErr.message });
            }
            const existing = await pool.query(
                'SELECT id FROM users WHERE LOWER(email) = $1 AND id != $2',
                [newEmail, targetId]
            );
            if (existing.rows.length > 0) {
                return res.status(400).json({ message: 'An account with this email already exists' });
            }
        }
        const newName = name !== undefined ? name : targetUser.name;
        const newRole = role !== undefined ? role : targetUser.role;
        const newRollUpTo = roll_up_to_id !== undefined ? roll_up_to_id : targetUser.roll_up_to_id;

        await pool.query(
            'UPDATE users SET email=$1, name=$2, role=$3, roll_up_to_id=$4 WHERE id=$5',
            [newEmail, newName, newRole, newRollUpTo, targetId]
        );

        if (newEmail.toLowerCase() !== (targetUser.email || '').toLowerCase()) {
            await pool.query('DELETE FROM otp_storage WHERE LOWER(email) = LOWER($1)', [targetUser.email]);
        }

        if (String(targetId) === String(req.user.id)) {
            const token = jwt.sign({ id: targetUser.id, email: newEmail, role: newRole }, JWT_SECRET, { expiresIn: '24h' });
            res.cookie('token', token, { httpOnly: true, secure: process.env.NODE_ENV === 'production' });
        }

        res.json({ success: true });
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});

// --- Settings Management ---

mainRouter.get('/api/settings', authenticateToken, async (req, res) => {
    try {
        const result = await pool.query('SELECT * FROM settings');
        const settings = {};
        const isAdmin = req.user.role === 'Application Administrator';
        result.rows.forEach(row => {
            if (!isAdmin && (row.key.startsWith('smtp_') || row.key === 'info_page_html')) {
                return;
            }
            settings[row.key] = row.value;
        });
        res.json(settings);
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});

mainRouter.post('/api/settings', authenticateToken, authorizeRoles('Application Administrator'), async (req, res) => {
    const { settings } = req.body; // { key1: value1, key2: value2 }
    try {
        for (const [key, value] of Object.entries(settings)) {
            await pool.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = $2', [key, value]);
        }
        res.json({ success: true });
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});

// Public settings accessible by unauthenticated visitors (e.g. login screen content)
mainRouter.get('/api/public-settings', async (req, res) => {
    try {
        const result = await pool.query("SELECT key, value FROM settings WHERE key IN ('login_page_content')");
        const settings = {};
        result.rows.forEach(row => {
            settings[row.key] = row.value;
        });
        res.json(settings);
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});

// Upload image for rich text content (stored in PostgreSQL)
mainRouter.post('/api/settings/images', authenticateToken, authorizeRoles('Application Administrator'), async (req, res) => {
    try {
        const { cleanFilename, mimeType, buffer } = validateImageUpload(req.body);
        const result = await pool.query(
            'INSERT INTO uploaded_images (filename, mime_type, data) VALUES ($1, $2, $3) RETURNING id',
            [cleanFilename, mimeType, buffer]
        );
        const id = result.rows[0].id;
        res.json({
            id,
            url: `api/media/${id}`,
            filename: cleanFilename
        });
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(400).json({ error: err.message });
    }
});

// Public stream endpoint for uploaded images
mainRouter.get('/api/media/:id', async (req, res) => {
    try {
        const id = parseInt(req.params.id, 10);
        if (isNaN(id)) {
            return res.status(400).json({ error: 'Invalid image ID' });
        }

        const result = await pool.query('SELECT mime_type, data, filename FROM uploaded_images WHERE id = $1', [id]);
        if (result.rows.length === 0) {
            return res.status(404).send('Image not found');
        }

        const image = result.rows[0];
        res.setHeader('Content-Type', image.mime_type);
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(image.filename)}"`);
        res.send(image.data);
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});

mainRouter.post('/api/settings/change-password', authenticateToken, async (req, res) => {
    const { currentPassword, newPassword } = req.body;
    try {
        const result = await pool.query('SELECT * FROM users WHERE id = $1', [req.user.id]);
        const user = result.rows[0];
        
        if (user.password_hash) {
            const match = await bcrypt.compare(currentPassword, user.password_hash);
            if (!match) return res.status(401).json({ message: 'Incorrect current password' });
        }

        const hash = await bcrypt.hash(newPassword, 10);
        await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, req.user.id]);
        res.json({ success: true });
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});

// --- Locations & Assignments (Phases 3 & 4) ---

import stringSimilarity from 'string-similarity';
import axios from 'axios';

mainRouter.get('/api/categories', (req, res) => {
    const categories = [
        "Airports", "Amusement Park", "Aquarium", "Apartment Complex", "Auditoriums", "Arena", "Bank", "Bar", 
        "Businesses", "Cafeterias", "Camping Site", "Casino", "Church", "Clinic", "College", "Community Center", 
        "Convention Center", "Correctional Facility", "Courthouse", "Dentist", "Doctor", "Factory", "Fire Station", 
        "Gas Station", "Golf Course", "Government Building", "Grocery or Supermarket", "Gym or Sports Club", 
        "Hospital", "Library", "Lodging / Hotel", "Long Term Care Facility", "Medical Care", "Movie Theater", 
        "Museum", "Music Venue", "Night Club", "Office", "Park", "Parking Area", "Police Station", "Post Office", 
        "Preschool / Nursery", "Public Transit Station", "Recreation Center", "Residential Home", "Restaurant", 
        "Retirement Community", "RV Park", "Schools", "Senior Center", "Shopping malls", "Stadium", "Theater", 
        "University", "Veterinarian", "Warehouse", "Water Park", "Zoo"
    ];
    res.json(categories);
});

mainRouter.get('/api/locations', authenticateToken, async (req, res) => {
    const { role, id } = req.user;
    const fetchAll = req.query.all === 'true';
    
    try {
        let query = 'SELECT l.*, u.email as assigned_volunteer_email FROM locations l LEFT JOIN users u ON l.assigned_volunteer_id = u.id';
        let params = [];

        if (fetchAll || role === 'Application Administrator') {
            // See all
        } else if (role === 'City Coordinator') {
            query += ` WHERE l.assigned_volunteer_id IN (
                SELECT id FROM users WHERE roll_up_to_id = $1 OR id = $1
                OR roll_up_to_id IN (SELECT id FROM users WHERE roll_up_to_id = $1 AND role = 'Volunteer leader')
            ) OR l.assigned_volunteer_id IS NULL`;
            params = [id];
        } else if (role === 'Volunteer leader') {
            query += ` WHERE l.assigned_volunteer_id IN (SELECT id FROM users WHERE roll_up_to_id = $1 OR id = $1) OR l.assigned_volunteer_id IS NULL`;
            params = [id];
        } else if (role === 'Volunteer') {
            query += ' WHERE l.assigned_volunteer_id = $1';
            params = [id];
        }

        const result = await pool.query(query, params);
        res.json(result.rows);
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});

mainRouter.post('/api/locations', authenticateToken, authorizeRoles('Application Administrator', 'City Coordinator'), async (req, res) => {
    const { name, address, lat, lng, phone, category, assigned_volunteer_id, status, notes } = req.body;
    try {
        let finalVolunteerId = assigned_volunteer_id || null;
        let finalAssignmentType = assigned_volunteer_id ? 'Manual' : null;

        if (!assigned_volunteer_id) {
            // Auto calculate grid
            const gridRes = await pool.query(`
                SELECT assigned_volunteer_id FROM grid_squares
                WHERE $1 <= north AND $1 >= south AND $2 <= east AND $2 >= west
                AND assigned_volunteer_id IS NOT NULL LIMIT 1
            `, [lat, lng]);
            if (gridRes.rows.length > 0) {
                finalVolunteerId = gridRes.rows[0].assigned_volunteer_id;
                finalAssignmentType = 'Grid';
            }
        }

        const result = await pool.query(
            'INSERT INTO locations (name, address, lat, lng, phone, category, status, assigned_volunteer_id, assignment_type, notes) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id',
            [name, address, lat, lng, phone, category, status || 'Unvisited', finalVolunteerId, finalAssignmentType, notes || null]
        );
        res.json(result.rows[0]);
    } catch (err) {
        console.error('Error adding location:', err);
        res.status(500).json({ error: err.message });
    }
});

mainRouter.delete('/api/locations/:id', authenticateToken, authorizeRoles('Application Administrator', 'City Coordinator'), async (req, res) => {
    try {
        await pool.query('DELETE FROM audit_logs WHERE location_id = $1', [req.params.id]);
        await pool.query('DELETE FROM locations WHERE id = $1', [req.params.id]);
        res.json({ success: true });
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});

mainRouter.post('/api/locations/bulk-delete', authenticateToken, authorizeRoles('Application Administrator', 'City Coordinator'), async (req, res) => {
    try {
        await pool.query('DELETE FROM audit_logs WHERE location_id = ANY($1)', [req.body.ids]);
        await pool.query('DELETE FROM locations WHERE id = ANY($1)', [req.body.ids]);
        res.json({ success: true });
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});

mainRouter.post('/api/locations/bulk-delete-all', authenticateToken, authorizeRoles('Application Administrator'), async (req, res) => {
    try {
        await pool.query('DELETE FROM audit_logs');
        await pool.query('DELETE FROM locations');
        res.json({ success: true });
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});

mainRouter.get('/api/locations/:id', authenticateToken, async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT l.*, v.email as volunteer_email, b.email as assigned_by_email 
            FROM locations l 
            LEFT JOIN users v ON l.assigned_volunteer_id = v.id 
            LEFT JOIN users b ON l.assigned_by_id = b.id 
            WHERE l.id = $1
        `, [req.params.id]);
        if (result.rows.length === 0) return res.status(404).json({ message: 'Location not found' });
        res.json(result.rows[0]);
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});

mainRouter.patch('/api/locations/:id/status', authenticateToken, async (req, res) => {
    const { status } = req.body;
    const locationId = req.params.id;
    const userId = req.user.id;

    try {
        const locRes = await pool.query('SELECT status FROM locations WHERE id = $1', [locationId]);
        if (locRes.rows.length === 0) return res.status(404).json({ message: 'Location not found' });
        const oldStatus = locRes.rows[0].status;

        await pool.query('UPDATE locations SET status = $1 WHERE id = $2', [status, locationId]);
        await pool.query('INSERT INTO audit_logs (location_id, user_id, previous_status, new_status) VALUES ($1, $2, $3, $4)', 
            [locationId, userId, oldStatus, status]);

        res.json({ success: true });
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});

mainRouter.patch('/api/locations/:id/notes', authenticateToken, async (req, res) => {
    const { notes } = req.body;
    const locationId = req.params.id;

    try {
        const locRes = await pool.query('SELECT id FROM locations WHERE id = $1', [locationId]);
        if (locRes.rows.length === 0) return res.status(404).json({ message: 'Location not found' });

        await pool.query('UPDATE locations SET notes = $1 WHERE id = $2', [notes, locationId]);

        res.json({ success: true });
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});

const haversineDistanceMiles = (lat1, lon1, lat2, lon2) => {
    const toRad = x => (x * Math.PI) / 180;
    const R = 3958.8; // Earth radius in miles
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
              Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
              Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
};

mainRouter.post('/api/locations/search', authenticateToken, authorizeRoles('Application Administrator', 'City Coordinator'), async (req, res) => {
    let { category, city, radiusMiles } = req.body;
    try {
        const keyRes = await pool.query("SELECT value FROM settings WHERE key = 'google_api_key'");
        const apiKey = keyRes.rows[0]?.value;
        if (!apiKey) return res.status(400).json({ message: 'Google API key not configured' });

        const limitRes = await pool.query("SELECT value FROM settings WHERE key = 'google_places_limit'");
        const rawLimit = parseInt(limitRes.rows[0]?.value);
        const targetLimit = isNaN(rawLimit) ? 20 : Math.max(1, rawLimit);

        if (!city || typeof city !== 'string' || !city.trim()) {
            const centerRes = await pool.query("SELECT value FROM settings WHERE key = 'default_map_center'");
            city = centerRes.rows[0]?.value || 'Lexington, KY';
        }

        const currentLocs = await pool.query('SELECT name, address FROM locations');

        // Check if city matches GPS coordinates (lat, lng)
        let isCoordinates = false;
        let lat, lng;
        if (typeof city === 'string') {
            const parts = city.split(',').map(s => parseFloat(s.trim()));
            if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1]) && parts[0] >= -90 && parts[0] <= 90 && parts[1] >= -180 && parts[1] <= 180) {
                isCoordinates = true;
                lat = parts[0];
                lng = parts[1];
            }
        }

        let miles = parseFloat(radiusMiles);
        if (isNaN(miles) || miles <= 0) {
            const radRes = await pool.query("SELECT value FROM settings WHERE key = 'default_map_radius_miles'");
            const radVal = parseFloat(radRes.rows[0]?.value);
            miles = (!isNaN(radVal) && radVal > 0) ? radVal : 5;
        }
        miles = Math.min(31, miles);

        let query = `${category} in ${city}`.trim();
        let locationRestriction = null;

        if (isCoordinates) {
            query = (category || '').trim();
            const dLat = miles / 69.05;
            const cosLat = Math.cos((lat * Math.PI) / 180);
            const dLng = cosLat > 0.0001 ? miles / (69.05 * cosLat) : 180;

            locationRestriction = {
                rectangle: {
                    low: {
                        latitude: Math.max(-90, lat - dLat),
                        longitude: Math.max(-180, lng - dLng)
                    },
                    high: {
                        latitude: Math.min(90, lat + dLat),
                        longitude: Math.min(180, lng + dLng)
                    }
                }
            };
        }

        let allResults = [];
        let pageToken = '';
        const pageSize = 20;

        while (allResults.length < targetLimit) {
            const currentLimit = Math.min(pageSize, targetLimit - allResults.length);
            const payload = { textQuery: query, pageSize: currentLimit };
            if (locationRestriction) {
                payload.locationRestriction = locationRestriction;
            }
            if (pageToken) payload.pageToken = pageToken;

            const response = await axios.post('https://places.googleapis.com/v1/places:searchText', 
                payload,
                {
                    headers: {
                        'Content-Type': 'application/json',
                        'X-Goog-Api-Key': apiKey,
                        'X-Goog-FieldMask': 'places.displayName,places.formattedAddress,places.location,places.internationalPhoneNumber,places.types,places.primaryType,places.primaryTypeDisplayName,nextPageToken'
                    }
                }
            );

            const places = response.data.places || [];
            allResults = allResults.concat(places);

            pageToken = response.data.nextPageToken;
            if (!pageToken || places.length === 0) break;
        }

        const candidates = [];

        for (const place of allResults) {
            const name = place.displayName?.text || 'Unknown';
            const address = place.formattedAddress || 'No Address';
            const placeLat = place.location?.latitude;
            const placeLng = place.location?.longitude;
            const phone = place.internationalPhoneNumber || null;
            const types = place.types || [];

            let distMiles = null;
            if (isCoordinates && placeLat !== undefined && placeLng !== undefined) {
                distMiles = haversineDistanceMiles(lat, lng, placeLat, placeLng);
                if (distMiles > miles) {
                    continue; // Skip results outside the circular search radius
                }
            }

            let isDuplicate = false;
            for (const existing of currentLocs.rows) {
                const nameSim = stringSimilarity.compareTwoStrings(name.toLowerCase(), existing.name.toLowerCase());
                const addrSim = stringSimilarity.compareTwoStrings(address.toLowerCase(), existing.address.toLowerCase());
                if (nameSim > 0.8 && addrSim > 0.8) {
                    isDuplicate = true;
                    break;
                }
            }

            if (!isDuplicate) {
                candidates.push({ 
                    name, 
                    address, 
                    lat: placeLat, 
                    lng: placeLng, 
                    phone, 
                    category,
                    categories: types,
                    distance: distMiles !== null ? Math.round(distMiles * 10) / 10 : null
                });
            }
        }

        if (isCoordinates) {
            candidates.sort((a, b) => ((a.distance !== null ? a.distance : 999) - (b.distance !== null ? b.distance : 999)));
        }

        res.json(candidates);
    } catch (err) {
        const errorData = err.response?.data;
        console.error('Error in search route:', JSON.stringify(errorData || err.message));
        if (errorData?.error?.status === 'PERMISSION_DENIED') {
            return res.status(403).json({ message: `Google API Error: ${errorData.error.message}. Please ensure "Places API (New)" is enabled.` });
        }
        res.status(500).json({ error: err.message });
    }
});

mainRouter.post('/api/locations/search-by-name', authenticateToken, authorizeRoles('Application Administrator', 'City Coordinator'), async (req, res) => {
    const { name, center, radiusMiles } = req.body;
    if (!name || typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ message: 'Business name is required' });
    }

    try {
        const keyRes = await pool.query("SELECT value FROM settings WHERE key = 'google_api_key'");
        const apiKey = keyRes.rows[0]?.value;
        if (!apiKey) return res.status(400).json({ message: 'Google API key not configured' });

        const limitRes = await pool.query("SELECT value FROM settings WHERE key = 'google_places_limit'");
        const rawLimit = parseInt(limitRes.rows[0]?.value);
        const targetLimit = isNaN(rawLimit) ? 20 : Math.max(1, rawLimit);

        // Determine coordinates
        let lat = center?.lat;
        let lng = center?.lng;

        if (lat === undefined || lng === undefined || isNaN(parseFloat(lat)) || isNaN(parseFloat(lng))) {
            const centerRes = await pool.query("SELECT value FROM settings WHERE key = 'default_map_center'");
            const centerVal = centerRes.rows[0]?.value;
            if (centerVal) {
                const parts = centerVal.split(',').map(s => parseFloat(s.trim()));
                if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
                    lat = parts[0];
                    lng = parts[1];
                }
            }
        }

        if (lat === undefined || lng === undefined || isNaN(parseFloat(lat)) || isNaN(parseFloat(lng))) {
            lat = 38.0406;
            lng = -84.5037;
        } else {
            lat = parseFloat(lat);
            lng = parseFloat(lng);
        }

        // Radius calculation
        let miles = parseFloat(radiusMiles);
        if (isNaN(miles) || miles <= 0) {
            const radRes = await pool.query("SELECT value FROM settings WHERE key = 'default_map_radius_miles'");
            const radVal = parseFloat(radRes.rows[0]?.value);
            miles = (!isNaN(radVal) && radVal > 0) ? radVal : 5;
        }
        // Cap miles up to 31 (approx 50km Google Places max limit)
        miles = Math.min(31, miles);

        // Bounding box for locationRestriction (Google Places API strictly constrains results to this rectangle)
        const dLat = miles / 69.05;
        const cosLat = Math.cos((lat * Math.PI) / 180);
        const dLng = cosLat > 0.0001 ? miles / (69.05 * cosLat) : 180;

        const low = {
            latitude: Math.max(-90, lat - dLat),
            longitude: Math.max(-180, lng - dLng)
        };
        const high = {
            latitude: Math.min(90, lat + dLat),
            longitude: Math.min(180, lng + dLng)
        };

        const currentLocs = await pool.query('SELECT name, address FROM locations');

        const formatCategory = (p) => {
            if (p.primaryTypeDisplayName?.text) return p.primaryTypeDisplayName.text;
            const raw = p.primaryType || (p.types && p.types[0]) || 'General';
            return raw.replace(/_/g, ' ')
                      .split(' ')
                      .map(word => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
                      .join(' ');
        };

        const normalizeText = (s) => (s || '')
            .toLowerCase()
            .replace(/['’]/g, '')
            .replace(/[^a-z0-9\s]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();

        const matchesSearchQuery = (placeName, query) => {
            if (!placeName || !query) return false;
            const pLower = placeName.toLowerCase();
            const qLower = query.toLowerCase().trim();
            if (pLower.includes(qLower)) return true;
            const pNorm = normalizeText(placeName);
            const qNorm = normalizeText(query);
            if (qNorm && pNorm.includes(qNorm)) return true;
            return false;
        };

        const candidates = [];
        let pageToken = '';
        let pageCount = 0;
        const maxPages = 3; // Google Places searchText allows up to 60 results (3 pages of 20)

        while (candidates.length < targetLimit && pageCount < maxPages) {
            pageCount++;
            const payload = {
                textQuery: name.trim(),
                pageSize: 20,
                locationRestriction: {
                    rectangle: {
                        low,
                        high
                    }
                }
            };
            if (pageToken) payload.pageToken = pageToken;

            const response = await axios.post('https://places.googleapis.com/v1/places:searchText',
                payload,
                {
                    headers: {
                        'Content-Type': 'application/json',
                        'X-Goog-Api-Key': apiKey,
                        'X-Goog-FieldMask': 'places.displayName,places.formattedAddress,places.location,places.internationalPhoneNumber,places.primaryType,places.primaryTypeDisplayName,places.types,nextPageToken'
                    }
                }
            );

            const places = response.data.places || [];
            if (places.length === 0) break;

            for (const place of places) {
                const placeName = place.displayName?.text || 'Unknown';

                // Enforce that the business name contains the search term as a substring
                if (!matchesSearchQuery(placeName, name)) {
                    continue;
                }

                const address = place.formattedAddress || 'No Address';
                const placeLat = place.location?.latitude;
                const placeLng = place.location?.longitude;
                const phone = place.internationalPhoneNumber || null;
                const category = formatCategory(place);

                // Calculate precise circular distance and filter out any place outside the radius
                let distMiles = null;
                if (placeLat !== undefined && placeLng !== undefined) {
                    distMiles = haversineDistanceMiles(lat, lng, placeLat, placeLng);
                    if (distMiles > miles) {
                        continue; // Skip results outside the circular search radius
                    }
                }

                // Check for duplicates in current database locations
                let isDuplicate = false;
                for (const existing of currentLocs.rows) {
                    const nameSim = stringSimilarity.compareTwoStrings(placeName.toLowerCase(), existing.name.toLowerCase());
                    const addrSim = stringSimilarity.compareTwoStrings(address.toLowerCase(), existing.address.toLowerCase());
                    if (nameSim > 0.8 && addrSim > 0.8) {
                        isDuplicate = true;
                        break;
                    }
                }

                // Check for duplicate candidates across pages
                const alreadyCandidate = candidates.some(c => 
                    stringSimilarity.compareTwoStrings(c.name.toLowerCase(), placeName.toLowerCase()) > 0.8 &&
                    stringSimilarity.compareTwoStrings(c.address.toLowerCase(), address.toLowerCase()) > 0.8
                );
                if (alreadyCandidate) {
                    continue;
                }

                if (!isDuplicate) {
                    candidates.push({ 
                        name: placeName, 
                        address, 
                        lat: placeLat, 
                        lng: placeLng, 
                        phone, 
                        category,
                        distance: distMiles !== null ? Math.round(distMiles * 10) / 10 : null
                    });
                    if (candidates.length >= targetLimit) {
                        break;
                    }
                }
            }

            pageToken = response.data.nextPageToken;
            if (!pageToken) break;
        }

        // Sort candidates by distance closest first
        candidates.sort((a, b) => ((a.distance !== null ? a.distance : 999) - (b.distance !== null ? b.distance : 999)));

        res.json(candidates);
    } catch (err) {
        const errorData = err.response?.data;
        console.error('Error in search-by-name route:', JSON.stringify(errorData || err.message));
        if (errorData?.error?.status === 'PERMISSION_DENIED') {
            return res.status(403).json({ message: `Google API Error: ${errorData.error.message}. Please ensure "Places API (New)" is enabled.` });
        }
        res.status(500).json({ error: err.message });
    }
});

mainRouter.post('/api/locations/search-nearby', authenticateToken, authorizeRoles('Application Administrator', 'City Coordinator'), async (req, res) => {
    const { bounds } = req.body;
    try {
        const keyRes = await pool.query("SELECT value FROM settings WHERE key = 'google_api_key'");
        const apiKey = keyRes.rows[0]?.value;
        if (!apiKey) return res.status(400).json({ message: 'Google API key not configured' });

        const limitRes = await pool.query("SELECT value FROM settings WHERE key = 'google_places_limit'");
        const rawLimit = parseInt(limitRes.rows[0]?.value);
        const targetLimit = isNaN(rawLimit) ? 20 : Math.max(1, rawLimit);

        let allResults = [];
        let pageToken = '';
        const pageSize = 20;

        while (allResults.length < targetLimit) {
            const currentLimit = Math.min(pageSize, targetLimit - allResults.length);
            const payload = { 
                textQuery: "business", 
                pageSize: currentLimit,
                locationRestriction: {
                    rectangle: {
                        low: { latitude: bounds._southWest.lat, longitude: bounds._southWest.lng },
                        high: { latitude: bounds._northEast.lat, longitude: bounds._northEast.lng }
                    }
                }
            };
            if (pageToken) payload.pageToken = pageToken;

            const response = await axios.post('https://places.googleapis.com/v1/places:searchText', 
                payload,
                {
                    headers: {
                        'Content-Type': 'application/json',
                        'X-Goog-Api-Key': apiKey,
                        'X-Goog-FieldMask': 'places.displayName,places.formattedAddress,places.location,places.internationalPhoneNumber,places.types,nextPageToken'
                    }
                }
            );

            const places = response.data.places || [];
            allResults = allResults.concat(places);

            pageToken = response.data.nextPageToken;
            if (!pageToken || places.length === 0) break;
        }

        const results = allResults.map(p => ({
            name: p.displayName?.text || 'Unknown',
            address: p.formattedAddress || 'No Address',
            lat: p.location?.latitude,
            lng: p.location?.longitude,
            phone: p.internationalPhoneNumber || null,
            categories: p.types || []
        }));

        res.json(results);
    } catch (err) {
        const errorData = err.response?.data;
        console.error('CRITICAL: search-nearby failure:', JSON.stringify(errorData || err.message));
        if (errorData?.error?.status === 'PERMISSION_DENIED') {
            return res.status(403).json({ message: `Google API Error: ${errorData.error.message}. Please ensure "Places API (New)" is enabled.` });
        }
        res.status(500).json({ error: err.message });
    }
});

mainRouter.post('/api/locations/confirm-import', authenticateToken, authorizeRoles('Application Administrator', 'City Coordinator'), async (req, res) => {
    const { locations } = req.body;
    try {
        // Fetch all current grid squares
        const gridRes = await pool.query('SELECT assigned_volunteer_id, north, south, east, west FROM grid_squares WHERE assigned_volunteer_id IS NOT NULL');
        const grids = gridRes.rows;

        let importedCount = 0;
        for (const loc of locations) {
            let assignedVolunteerId = null;
            let assignmentType = null;

            // Check if location falls within any assigned grid square
            for (const grid of grids) {
                if (loc.lat <= grid.north && loc.lat >= grid.south && 
                    loc.lng <= grid.east && loc.lng >= grid.west) {
                    assignedVolunteerId = grid.assigned_volunteer_id;
                    assignmentType = 'Grid';
                    break;
                }
            }

            const existing = await pool.query('SELECT id FROM locations WHERE name = $1 AND address = $2', [loc.name, loc.address]);
            if (existing.rows.length === 0) {
                await pool.query(
                    'INSERT INTO locations (name, address, lat, lng, phone, category, status, assigned_volunteer_id, assignment_type) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
                    [loc.name, loc.address, loc.lat, loc.lng, loc.phone, loc.category, 'Unvisited', assignedVolunteerId, assignmentType]
                );
                importedCount++;
            }
        }
        res.json({ success: true, importedCount });
    } catch (err) {
        console.error('Error in confirm-import route:', err);
        res.status(500).json({ error: err.message });
    }
});

mainRouter.post('/api/locations/geocode', authenticateToken, authorizeRoles('Application Administrator', 'City Coordinator'), async (req, res) => {
    const { address } = req.body;
    try {
        const keyRes = await pool.query("SELECT value FROM settings WHERE key = 'google_api_key'");
        const apiKey = keyRes.rows[0]?.value;
        if (!apiKey) return res.status(400).json({ message: 'Google API key not configured' });

        // Use Places API (New) instead of Geocoding API to reduce required APIs
        const response = await axios.post('https://places.googleapis.com/v1/places:searchText', {
            textQuery: address
        }, {
            headers: {
                'Content-Type': 'application/json',
                'X-Goog-Api-Key': apiKey,
                'X-Goog-FieldMask': 'places.formattedAddress,places.location'
            }
        });

        if (!response.data.places || response.data.places.length === 0) {
            console.error('Google Places API Error: No results found for geocode query');
            return res.status(400).json({ message: `Could not find location for: ${address}.` });
        }

        const geo = response.data.places[0];
        res.json({ 
            lat: geo.location.latitude, 
            lng: geo.location.longitude, 
            formatted_address: geo.formattedAddress 
        });
    } catch (err) {
        console.error('CRITICAL: geocode failure:', JSON.stringify(err.response?.data || err.message));
        res.status(500).json({ error: err.message });
    }
});

mainRouter.post('/api/locations/import-csv', authenticateToken, authorizeRoles('Application Administrator'), async (req, res) => {
    const { rows } = req.body;
    const failedRows = [];
    const ignoredRows = [];
    let successCount = 0;

    try {
        const keyRes = await pool.query("SELECT value FROM settings WHERE key = 'google_api_key'");
        const apiKey = keyRes.rows[0]?.value;

        for (const row of rows) {

            // 2. Geocode
            let lat, lng, formattedAddress = row.address;
            if (apiKey) {
                try {
                    const geoRes = await axios.post('https://places.googleapis.com/v1/places:searchText', {
                        textQuery: row.address
                    }, {
                        headers: {
                            'Content-Type': 'application/json',
                            'X-Goog-Api-Key': apiKey,
                            'X-Goog-FieldMask': 'places.formattedAddress,places.location'
                        }
                    });

                    if (!geoRes.data.places || geoRes.data.places.length === 0) {
                        failedRows.push(row);
                        continue;
                    }
                    const geo = geoRes.data.places[0];
                    lat = geo.location.latitude;
                    lng = geo.location.longitude;
                    formattedAddress = geo.formattedAddress;
                } catch (err) {
                    console.error("Geocode failed for row:", row.address);
                    failedRows.push(row);
                    continue;
                }
            } else {
                failedRows.push(row);
                continue;
            }

            // 3. User check / creation
            let volunteerId = null;
            if (row.assignto) {
                const userRes = await pool.query('SELECT id FROM users WHERE name ILIKE $1 OR email ILIKE $1', [row.assignto]);
                if (userRes.rows.length > 0) {
                    volunteerId = userRes.rows[0].id;
                } else {
                    const email = row.assignto.includes('@') ? row.assignto : `${row.assignto.replace(/[^a-zA-Z0-9]/g, '').toLowerCase()}${Date.now()}@placeholder.local`;
                    const newU = await pool.query('INSERT INTO users (email, name, role) VALUES ($1, $2, $3) RETURNING id', [email, row.assignto, 'Volunteer']);
                    volunteerId = newU.rows[0].id;
                }
            }
            
            let finalAssignmentType = volunteerId ? 'Manual' : null;
            if (!volunteerId) {
                const gridRes = await pool.query(`
                    SELECT assigned_volunteer_id FROM grid_squares
                    WHERE $1 <= north AND $1 >= south AND $2 <= east AND $2 >= west
                    AND assigned_volunteer_id IS NOT NULL LIMIT 1
                `, [lat, lng]);
                if (gridRes.rows.length > 0) {
                    volunteerId = gridRes.rows[0].assigned_volunteer_id;
                    finalAssignmentType = 'Grid';
                }
            }

            // 4. Check for duplicate / exact match
            const existing = await pool.query('SELECT * FROM locations WHERE name = $1 AND address = $2', [row.name, formattedAddress]);
            
            let isExactMatch = false;
            if (existing.rows.length > 0) {
                for (const dbRow of existing.rows) {
                    if ((dbRow.phone || '') === (row.phone || '') &&
                        (dbRow.category || '') === (row.category || '') &&
                        (dbRow.status || 'Unvisited') === (row.status || 'Unvisited') &&
                        (dbRow.notes || '') === (row.notes || '') &&
                        dbRow.assigned_volunteer_id === volunteerId) {
                        
                        isExactMatch = true;
                        break;
                    }
                }
            }

            if (isExactMatch) {
                // Exact duplicate found, ignore
                ignoredRows.push(row);
                continue;
            }

            // 5. Insert (create a new location even if name/address exist, since fields differ)
            await pool.query(
                'INSERT INTO locations (name, address, lat, lng, phone, category, status, assigned_volunteer_id, assignment_type, notes) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)',
                [row.name, formattedAddress, lat, lng, row.phone || null, row.category || null, row.status || 'Unvisited', volunteerId, finalAssignmentType, row.notes || null]
            );
            successCount++;
        }

        res.json({
            successCount,
            failedRows,
            ignoredRows
        });
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});


mainRouter.get('/api/grids', authenticateToken, async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT g.*, u.email as assigned_volunteer_email 
            FROM grid_squares g 
            LEFT JOIN users u ON g.assigned_volunteer_id = u.id
        `);
        res.json(result.rows);
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});

mainRouter.post('/api/grids/generate', authenticateToken, authorizeRoles('Application Administrator', 'City Coordinator'), async (req, res) => {
    const { bounds, gridSizeMiles } = req.body;
    try {
        await pool.query("UPDATE locations SET assigned_volunteer_id = NULL, assignment_type = NULL WHERE assignment_type = 'Grid'");
        await pool.query("DELETE FROM grid_squares");

        const { _northEast, _southWest } = bounds;
        const latDegrees = gridSizeMiles / 69.0;
        const lngDegrees = gridSizeMiles / 54.6; // approx for scaling
        
        let startLat = _southWest.lat;
        let queries = [];
        
        while (startLat < _northEast.lat) {
            let startLng = _southWest.lng;
            let endLat = startLat + latDegrees;
            
            while (startLng < _northEast.lng) {
                let endLng = startLng + lngDegrees;
                queries.push(pool.query(
                    'INSERT INTO grid_squares (north, south, east, west) VALUES ($1, $2, $3, $4)',
                    [endLat, startLat, endLng, startLng]
                ));
                startLng = endLng;
            }
            startLat = endLat;
        }
        
        await Promise.all(queries);
        res.json({ success: true, count: queries.length });
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});

mainRouter.post('/api/grids/:id/assign', authenticateToken, authorizeRoles('Application Administrator', 'City Coordinator', 'Volunteer leader', 'Volunteer'), async (req, res) => {
    const { volunteerId } = req.body;
    const gridId = req.params.id;
    try {
        if (req.user.role === 'Volunteer') {
            if (volunteerId !== null && String(volunteerId) !== String(req.user.id)) {
                 return res.status(403).json({ message: 'Volunteers can only assign grid squares to themselves.' });
            }
            if (volunteerId !== null) {
                const checkRes = await pool.query('SELECT assigned_volunteer_id FROM grid_squares WHERE id = $1', [gridId]);
                if (checkRes.rows.length > 0 && checkRes.rows[0].assigned_volunteer_id && String(checkRes.rows[0].assigned_volunteer_id) !== String(req.user.id)) {
                     return res.status(403).json({ message: 'Grid is already assigned to another volunteer.' });
                }
            }
            if (volunteerId === null) {
                const checkRes = await pool.query('SELECT assigned_volunteer_id FROM grid_squares WHERE id = $1', [gridId]);
                if (checkRes.rows.length > 0 && String(checkRes.rows[0].assigned_volunteer_id) !== String(req.user.id)) {
                     return res.status(403).json({ message: 'Cannot unassign a grid you do not own.' });
                }
            }
        }

        // Update Grid Owner
        await pool.query('UPDATE grid_squares SET assigned_volunteer_id = $1 WHERE id = $2', [volunteerId, gridId]);
        
        // Dynamic cascading update to locations in the grid that are NOT manually assigned
        if (volunteerId) {
            const gridRes = await pool.query('SELECT * FROM grid_squares WHERE id = $1', [gridId]);
            if (gridRes.rows.length === 0) return res.status(404).json({ message: 'Grid not found' });
            const g = gridRes.rows[0];
            await pool.query(`
                UPDATE locations 
                SET assigned_volunteer_id = $1, assignment_type = 'Grid' 
                WHERE lat <= $2 AND lat >= $3 AND lng <= $4 AND lng >= $5
                AND (assignment_type IS NULL OR assignment_type != 'Manual')
            `, [volunteerId, g.north, g.south, g.east, g.west]);
        } else {
            // Unassigning grid: remove grid assignments from locations in this grid
            const gridRes = await pool.query('SELECT * FROM grid_squares WHERE id = $1', [gridId]);
            if (gridRes.rows.length === 0) return res.status(404).json({ message: 'Grid not found' });
            const g = gridRes.rows[0];
            await pool.query(`
                UPDATE locations 
                SET assigned_volunteer_id = NULL, assignment_type = NULL
                WHERE lat <= $1 AND lat >= $2 AND lng <= $3 AND lng >= $4
                AND assignment_type = 'Grid'
            `, [g.north, g.south, g.east, g.west]);
        }
        res.json({ success: true });
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});


mainRouter.get('/api/users/assignable', authenticateToken, authorizeRoles('Application Administrator', 'City Coordinator', 'Volunteer leader'), async (req, res) => {
    try {
        const { role, id } = req.user;
        let query = '';
        let params = [];

        if (role === 'Application Administrator') {
            query = 'SELECT id, email, role FROM users';
        } else if (role === 'City Coordinator') {
            // Self + children + grandchildren
            query = `
                SELECT id, email, role FROM users 
                WHERE id = $1 
                OR roll_up_to_id = $1 
                OR roll_up_to_id IN (SELECT id FROM users WHERE roll_up_to_id = $1)
            `;
            params = [id];
        } else if (role === 'Volunteer leader') {
            // Self + children
            query = 'SELECT id, email, role FROM users WHERE id = $1 OR roll_up_to_id = $1';
            params = [id];
        }

        const result = await pool.query(query, params);
        res.json(result.rows);
    } catch (err) {
        console.error('Error in assignable users route:', err);
        res.status(500).json({ error: err.message });
    }
});

mainRouter.post('/api/locations/:id/assign', authenticateToken, authorizeRoles('Application Administrator', 'City Coordinator', 'Volunteer leader'), async (req, res) => {
    const { volunteerId } = req.body;
    const locationId = req.params.id;
    const creatorId = req.user.id;
    const creatorRole = req.user.role;

    try {
        // Validation: Is the target user in the hierarchy?
        if (creatorRole !== 'Application Administrator') {
            let validQuery = '';
            if (creatorRole === 'City Coordinator') {
                validQuery = `
                    SELECT id FROM users 
                    WHERE id = $1 AND (
                        id = $2 OR roll_up_to_id = $2 
                        OR roll_up_to_id IN (SELECT id FROM users WHERE roll_up_to_id = $2)
                    )
                `;
            } else if (creatorRole === 'Volunteer leader') {
                validQuery = 'SELECT id FROM users WHERE id = $1 AND (id = $2 OR roll_up_to_id = $2)';
            }
            const validRes = await pool.query(validQuery, [volunteerId, creatorId]);
            if (validRes.rows.length === 0) {
                return res.status(403).json({ message: 'Target user is not in your hierarchy' });
            }
        }

        await pool.query(
            "UPDATE locations SET assigned_volunteer_id = $1, assigned_by_id = $2, assignment_type = 'Manual' WHERE id = $3",
            [volunteerId, creatorId, locationId]
        );
        res.json({ success: true });
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});



// --- Reporting (Phase 5) ---

mainRouter.get('/api/reporting/metrics', authenticateToken, async (req, res) => {
    const { role, id } = req.user;
    try {
        let userScopeQuery = '';
        let params = [];

        if (role === 'Application Administrator') {
            userScopeQuery = 'SELECT id, email, role, roll_up_to_id FROM users';
        } else if (role === 'City Coordinator') {
            userScopeQuery = `
                SELECT id, email, role, roll_up_to_id FROM users 
                WHERE roll_up_to_id = $1 
                OR roll_up_to_id IN (SELECT id FROM users WHERE roll_up_to_id = $1)
                OR id = $1
            `;
            params = [id];
        } else if (role === 'Volunteer leader') {
            userScopeQuery = 'SELECT id, email, role, roll_up_to_id FROM users WHERE roll_up_to_id = $1 OR id = $1';
            params = [id];
        } else {
            userScopeQuery = 'SELECT id, email, role, roll_up_to_id FROM users WHERE id = $1';
            params = [id];
        }

        const usersRes = await pool.query(userScopeQuery, params);
        const users = usersRes.rows;
        const userIds = users.map(u => u.id);

        if (userIds.length === 0) return res.json([]);

        const metricsRes = await pool.query(`
            SELECT 
                assigned_volunteer_id,
                COUNT(*) as total,
                COUNT(*) FILTER (WHERE status ILIKE '%Done%' OR status = 'Already Has AED' OR status = 'Refused/Not Interested') as done,
                COUNT(*) FILTER (WHERE status ILIKE '%Follow-up%' OR status ILIKE '%Follow up%' OR status = 'Left Literature' OR status = 'Engaged/No Answer' OR status = 'Interested') as followup,
                COUNT(*) FILTER (WHERE status = 'Unvisited' OR status = 'Pending') as unvisited
            FROM locations
            WHERE assigned_volunteer_id = ANY($1)
            GROUP BY assigned_volunteer_id
        `, [userIds]);

        const metricsMap = {};
        metricsRes.rows.forEach(row => {
            metricsMap[row.assigned_volunteer_id] = row;
        });

        const report = users.map(u => ({
            ...u,
            metrics: metricsMap[u.id] || { total: 0, done: 0, followup: 0, unvisited: 0 }
        }));

        res.json(report);
    } catch (err) {
        console.error('Error in route:', req.path, err);
        res.status(500).json({ error: err.message });
    }
});

// --- Backup/Restore Stubs ---
mainRouter.post('/api/admin/backup', authenticateToken, authorizeRoles('Application Administrator'), (req, res) => {
    res.json({ message: 'Backup initiated. (Stub)' });
});

mainRouter.post('/api/admin/restore', authenticateToken, authorizeRoles('Application Administrator'), (req, res) => {
    res.json({ message: 'Restore initiated. (Stub)' });
});

// Serve configurable public info page from database
mainRouter.get('/info', async (req, res) => {
  try {
    const result = await pool.query('SELECT value FROM settings WHERE key = $1', ['info_page_html']);
    const html = result.rows[0]?.value;
    if (!html || !html.trim()) {
      return res.status(404).send('Info page has not been configured yet.');
    }
    res.type('html').send(html);
  } catch (err) {
    console.error('Error serving /info:', err);
    res.status(500).send('Error loading info page');
  }
});

// Serve frontend static files
mainRouter.use(express.static(path.join(__dirname, '../client/dist'), { index: false }));
mainRouter.use((req, res) => {
  const indexPath = path.join(__dirname, '../client/dist/index.html');
  try {
    let indexHtml = fs.readFileSync(indexPath, 'utf8');
    // Inject the base tag and window variable
    const baseHref = BASE_PATH.endsWith('/') ? BASE_PATH : `${BASE_PATH}/`;
    const injection = `<base href="${baseHref}"><script>window.__BASE_PATH__ = "${BASE_PATH}";</script>`;
    indexHtml = indexHtml.replace('<head>', '<head>' + injection);
    res.send(indexHtml);
  } catch (err) {
    res.status(500).send('Error loading index.html');
  }
});

app.use(BASE_PATH, mainRouter);

// For development/direct access support, also mount on root or redirect
app.get('/', (req, res) => res.redirect(BASE_PATH));

const PORT = process.env.PORT || 3000;
if (process.env.NODE_ENV !== 'test') {
  app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
  });
}

export default app;
