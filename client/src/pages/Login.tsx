import { useState, useEffect, type FC, type FormEvent } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import axios from 'axios';
import { startAuthentication } from '@simplewebauthn/browser';

const sanitizeHtml = (html: string) => {
  if (!html) return '';
  return html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/on\w+="[^"]*"/gi, '')
    .replace(/on\w+='[^']*'/gi, '')
    .replace(/javascript:/gi, '');
};

const Login: FC = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loginContent, setLoginContent] = useState('');
  const { login, checkAuth } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    const fetchPublicSettings = async () => {
      try {
        const res = await axios.get('api/public-settings');
        if (res.data?.login_page_content) {
          setLoginContent(res.data.login_page_content);
        }
      } catch (err) {
        console.warn('Could not load public settings', err);
      }
    };
    fetchPublicSettings();
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await login(email, password);
      navigate('/');
    } catch (err: any) {
      setError(err.response?.data?.message || 'Login failed');
    }
  };

  const handlePasskeyLogin = async () => {
    setError('');
    try {
      const passkeyEmail = email.trim().toLowerCase() || undefined;
      const optionsRes = await axios.post('api/auth/fido2/login-options', { email: passkeyEmail });
      const authResponse = await startAuthentication({
        optionsJSON: optionsRes.data
      });
      const verifyRes = await axios.post('api/auth/fido2/login-verify', {
        email: passkeyEmail,
        body: authResponse,
      });

      if (verifyRes.data.verified) {
        await checkAuth();
        navigate('/');
      } else {
        setError('Passkey verification failed');
      }
    } catch (err: any) {
      console.error('Passkey login error:', err);
      setError('Passkey login failed. Please ensure you have a registered passkey on this device.');
    }
  };

  return (
    <div className="container" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', minHeight: '80vh', padding: '2rem 1rem' }}>
      <div className="card" style={{ width: '100%', maxWidth: '400px' }}>
        <h2 style={{ textAlign: 'center', color: 'var(--primary-color)' }}>Login</h2>
        {error && <div className="error-message">{error}</div>}

        <form onSubmit={handleSubmit}>
          <label htmlFor="login-email">Email</label>
          <input id="login-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <label htmlFor="login-password">Password</label>
          <input id="login-password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          <button type="submit" className="primary" style={{ width: '100%', marginBottom: '1.5rem' }}>Login with Password</button>
        </form>

        <div style={{ textAlign: 'center', marginBottom: '1.5rem' }}>
          <div style={{ position: 'relative', height: '1px', background: 'var(--light-gray)', margin: '1rem 0' }}>
            <span style={{ 
              position: 'absolute', 
              top: '50%', 
              left: '50%', 
              transform: 'translate(-50%, -50%)', 
              background: 'white', 
              padding: '0 10px', 
              color: 'var(--gray)',
              fontSize: '0.8rem'
            }}>OR</span>
          </div>
        </div>

        <button 
          type="button" 
          className="secondary" 
          style={{ width: '100%', marginBottom: '1rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }} 
          onClick={handlePasskeyLogin}
        >
          <span>Use a Passkey / FaceID</span>
        </button>
        <p style={{ textAlign: 'center', color: 'var(--gray)', fontSize: '0.85rem' }}>
          Leave email blank for a discoverable passkey, or enter your email to use a passkey for that account.
        </p>

        <div style={{ textAlign: 'center', marginTop: '1.5rem' }}>
          <Link to="/forgot-password" style={{ color: 'var(--primary-color)', fontWeight: 600 }}>Forgot Password or Passkey?</Link>
        </div>

        <div style={{ textAlign: 'center', marginTop: '1.25rem', paddingTop: '1.25rem', borderTop: '1px solid var(--light-gray)' }}>
          <span style={{ color: 'var(--gray)', fontSize: '0.9rem' }}>Don't have an account? </span>
          <Link to="/signup" style={{ color: 'var(--primary-color)', fontWeight: 600, fontSize: '0.9rem' }}>Sign Up</Link>
        </div>
      </div>

      {loginContent && (
        <div className="card login-rich-content" style={{ width: '100%', maxWidth: '400px', marginTop: '1.5rem', background: '#ffffff' }}>
          <div
            className="login-rich-content-display"
            dangerouslySetInnerHTML={{ __html: sanitizeHtml(loginContent) }}
          />
        </div>
      )}
    </div>
  );
};

export default Login;
