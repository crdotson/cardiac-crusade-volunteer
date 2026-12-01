import React, { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import axios from 'axios';
import { startRegistration } from '@simplewebauthn/browser';

const ForgotPassword: React.FC = () => {
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [step, setStep] = useState<'email' | 'code' | 'choice' | 'password' | 'done'>('email');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [resetToken, setResetToken] = useState('');
  const navigate = useNavigate();

  const handleSendOTP = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const res = await axios.post('api/auth/forgot-password', { email });
      setMessage(res.data.message);
      setStep('code');
    } catch (err: any) {
      setError(err.response?.data?.message || 'Failed to send OTP');
    }
  };

  const handleVerifyOTP = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const res = await axios.post('api/auth/verify-otp', { email, otp });
      setResetToken(res.data.resetToken);
      setMessage('');
      setStep('choice');
    } catch (err: any) {
      setError(err.response?.data?.message || 'OTP verification failed');
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match');
      return;
    }
    setBusy(true);
    try {
      await axios.post('api/auth/reset-password', { token: resetToken, newPassword });
      setStep('done');
      setMessage('Password saved. You can now sign in.');
      setTimeout(() => navigate('/login'), 2000);
    } catch (err: any) {
      setError(err.response?.data?.message || 'Password reset failed');
    } finally {
      setBusy(false);
    }
  };

  const handleRecoverPasskey = async () => {
    setError('');
    setBusy(true);
    try {
      const options = await axios.post('api/auth/recovery-passkey-options', { token: resetToken });
      const body = await startRegistration({ optionsJSON: options.data });
      await axios.post('api/auth/recovery-passkey-verify', { token: resetToken, body });
      setStep('done');
      setMessage('Passkey added. You can now sign in.');
      setTimeout(() => navigate('/login'), 2000);
    } catch (err: unknown) {
      setError(axios.isAxiosError(err) ? err.response?.data?.message || 'Passkey setup failed' : 'Passkey setup failed or was cancelled');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="container" style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '80vh' }}>
      <div className="card" style={{ width: '100%', maxWidth: '400px' }}>
        <h2 style={{ textAlign: 'center', color: 'var(--primary-color)' }}>Account Recovery</h2>
        {error && <div className="error-message">{error}</div>}
        {message && <div className="success-message">{message}</div>}

        {step === 'email' && (
          <form onSubmit={handleSendOTP}>
            <p style={{ marginBottom: '1rem' }}>Enter your email. If an account exists, we will send a 6-digit recovery code.</p>
            <label htmlFor="recovery-email">Email</label>
            <input id="recovery-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
            <button type="submit" className="primary" style={{ width: '100%' }}>Send OTP</button>
          </form>
        )}

        {step === 'code' && (
          <form onSubmit={handleVerifyOTP}>
            <p style={{ marginBottom: '1rem' }}>Enter the 6-digit code if you received one.</p>
            <label htmlFor="recovery-code">OTP</label>
            <input id="recovery-code" type="text" value={otp} onChange={(e) => setOtp(e.target.value)} required maxLength={6} />
            <button type="submit" className="primary" style={{ width: '100%' }}>Verify OTP</button>
            <button type="button" className="secondary" style={{ width: '100%', marginTop: '0.5rem' }} onClick={() => { setStep('email'); setMessage(''); }}>Back</button>
          </form>
        )}

        {step === 'choice' && (
          <div>
            <p>Choose how to regain access. Your existing passkeys will remain available.</p>
            <button type="button" className="primary" disabled={busy} onClick={() => setStep('password')}>Set a Password</button>
            <button type="button" className="secondary" disabled={busy} onClick={handleRecoverPasskey}>{busy ? 'Setting up passkey...' : 'Add a Passkey'}</button>
          </div>
        )}

        {step === 'password' && (
          <form onSubmit={handleResetPassword}>
            <p style={{ marginBottom: '1rem' }}>Enter your new password.</p>
            <label htmlFor="recovery-password">New Password</label>
            <input id="recovery-password" autoComplete="new-password" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required minLength={8} />
            <label htmlFor="recovery-confirm">Confirm New Password</label>
            <input id="recovery-confirm" autoComplete="new-password" type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required minLength={8} />
            <button type="submit" className="primary" disabled={busy} style={{ width: '100%' }}>Save Password</button>
            <button type="button" className="secondary" disabled={busy} onClick={() => setStep('choice')}>Back</button>
          </form>
        )}

        <div style={{ textAlign: 'center', marginTop: '1.5rem' }}>
          <Link to="/login" style={{ color: 'var(--gray)' }}>Back to Login</Link>
        </div>
      </div>
    </div>
  );
};

export default ForgotPassword;
