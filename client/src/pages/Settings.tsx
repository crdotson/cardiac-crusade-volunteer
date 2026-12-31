import { useState, useEffect, type FC, type FormEvent } from 'react';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import { startRegistration } from '@simplewebauthn/browser';
import { RichTextEditor } from '../components/RichTextEditor';
import { Eye, EyeOff } from 'lucide-react';
import { validatePasswordChange } from '../utils/password-validation';

const Settings: FC = () => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [emailPassword, setEmailPassword] = useState('');
  const [showEmailPassword, setShowEmailPassword] = useState(false);
  const [isUpdatingEmail, setIsUpdatingEmail] = useState(false);
  const [googleApiKey, setGoogleApiKey] = useState('');
  const [googlePlacesLimit, setGooglePlacesLimit] = useState('10');
  const [defaultMapCenter, setDefaultMapCenter] = useState('');
  const [defaultMapRadiusMiles, setDefaultMapRadiusMiles] = useState('5');
  const [smtpHost, setSmtpHost] = useState('192.168.205.12');
  const [smtpPort, setSmtpPort] = useState('25');
  const [smtpFrom, setSmtpFrom] = useState('noreply@cardiaccrusade.org');
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpPass, setSmtpPass] = useState('');
  const [loginPageContent, setLoginPageContent] = useState('');
  const [isSavingContent, setIsSavingContent] = useState(false);
  const [infoPageHtml, setInfoPageHtml] = useState('');
  const [isSavingInfoPage, setIsSavingInfoPage] = useState(false);
  const [credentials, setCredentials] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const { user, checkAuth } = useAuth();

  const fetchSettings = async () => {
    try {
      const res = await axios.get('api/settings');
      setGoogleApiKey(res.data.google_api_key || '');
      setGooglePlacesLimit(res.data.google_places_limit || '10');
      setDefaultMapCenter(res.data.default_map_center || '38.0406, -84.5037');
      setDefaultMapRadiusMiles(res.data.default_map_radius_miles || '5');
      setSmtpHost(res.data.smtp_host || '192.168.205.12');
      setSmtpPort(res.data.smtp_port || '25');
      setSmtpFrom(res.data.smtp_from || 'noreply@cardiaccrusade.org');
      setSmtpUser(res.data.smtp_user || '');
      setSmtpPass(res.data.smtp_pass || '');
      setLoginPageContent(res.data.login_page_content || '');
      setInfoPageHtml(res.data.info_page_html || '');
    } catch (err) {
      console.error('Failed to fetch settings');
    }
  };

  const fetchCredentials = async () => {
    try {
      const res = await axios.get('api/auth/fido2/credentials');
      setCredentials(res.data);
    } catch (err) {
      console.error('Failed to fetch credentials');
    }
  };

  useEffect(() => {
    fetchSettings();
    fetchCredentials();
  }, []);

  const handleChangeEmail = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');

    const trimmedEmail = newEmail.trim();
    if (!trimmedEmail) {
      setError('New email address is required');
      return;
    }

    setIsUpdatingEmail(true);
    try {
      await axios.post('api/settings/change-email', {
        newEmail: trimmedEmail,
        currentPassword: emailPassword,
      });
      await checkAuth();
      setMessage('Email address updated successfully');
      setNewEmail('');
      setEmailPassword('');
      setShowEmailPassword(false);
    } catch (err: any) {
      setError(err.response?.data?.message || 'Failed to update email address');
    } finally {
      setIsUpdatingEmail(false);
    }
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');

    const validation = validatePasswordChange(currentPassword, newPassword, confirmPassword);
    if (!validation.isValid) {
      setError(validation.error || 'Invalid password input');
      return;
    }

    try {
      await axios.post('api/settings/change-password', { currentPassword, newPassword });
      setMessage('Password updated successfully');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowCurrentPassword(false);
      setShowNewPassword(false);
      setShowConfirmPassword(false);
    } catch (err: any) {
      setError(err.response?.data?.message || 'Failed to update password');
    }
  };

  const handleSaveAdminSettings = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      await axios.post('api/settings', {
        settings: {
          google_api_key: googleApiKey,
          google_places_limit: googlePlacesLimit,
          default_map_center: defaultMapCenter,
          default_map_radius_miles: defaultMapRadiusMiles,
          smtp_host: smtpHost,
          smtp_port: smtpPort,
          smtp_from: smtpFrom,
          smtp_user: smtpUser,
          smtp_pass: smtpPass,
          login_page_content: loginPageContent,
          info_page_html: infoPageHtml,
        }
      });
      setMessage('Admin settings saved successfully');
    } catch (err: any) {
      setError(err.response?.data?.message || 'Failed to save admin settings');
    }
  };

  const handleSaveLoginContent = async () => {
    setError('');
    setMessage('');
    setIsSavingContent(true);
    try {
      await axios.post('api/settings', {
        settings: {
          login_page_content: loginPageContent,
        }
      });
      setMessage('Login screen content saved successfully');
    } catch (err: any) {
      setError(err.response?.data?.message || 'Failed to save login screen content');
    } finally {
      setIsSavingContent(false);
    }
  };

  const handleInfoFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setInfoPageHtml(text);
      setMessage(`Loaded ${file.name} (${(text.length / 1024).toFixed(1)} KB). Click "Save Info Page" to publish.`);
    } catch (err) {
      setError('Failed to read HTML file');
    }
  };

  const handleSaveInfoPage = async (htmlOverride?: string) => {
    setError('');
    setMessage('');
    setIsSavingInfoPage(true);
    const valueToSave = htmlOverride !== undefined ? htmlOverride : infoPageHtml;
    try {
      await axios.post('api/settings', {
        settings: {
          info_page_html: valueToSave,
        }
      });
      if (htmlOverride !== undefined) {
        setInfoPageHtml(htmlOverride);
      }
      setMessage(valueToSave.trim() ? 'Info page saved successfully' : 'Info page cleared');
    } catch (err: any) {
      setError(err.response?.data?.message || 'Failed to save info page');
    } finally {
      setIsSavingInfoPage(false);
    }
  };

  const handleRegisterPasskey = async () => {
    setError('');
    setMessage('');
    
    const passkeyName = window.prompt("Provide a name for this passkey, to remind you which device you created it on.");
    if (!passkeyName) return;

    try {
      const optionsRes = await axios.post('api/auth/fido2/register-options', { email: user?.email });
      const regResponse = await startRegistration({
        optionsJSON: optionsRes.data
      });
      const verifyRes = await axios.post('api/auth/fido2/register-verify', {
        email: user?.email,
        body: regResponse,
        deviceName: passkeyName,
      });

      if (verifyRes.data.verified) {
        setMessage('Passkey registered successfully');
        fetchCredentials(); // Refresh list
      } else {
        setError('Passkey registration failed');
      }
    } catch (err: any) {
      setError(err.response?.data?.message || 'Passkey registration failed');
    }
  };

  const handleDeletePasskey = async (id: string) => {
    if (!window.confirm('Are you sure you want to delete this passkey?')) return;
    try {
      await axios.delete(`api/auth/fido2/credentials/${id}`);
      setMessage('Passkey deleted successfully');
      fetchCredentials(); // Refresh list
    } catch (err: any) {
      setError(err.response?.data?.message || 'Failed to delete passkey');
    }
  };

  const handleBackup = async () => {
    const res = await axios.post('api/admin/backup');
    alert(res.data.message);
  };

  const handleRestore = async () => {
    const res = await axios.post('api/admin/restore');
    alert(res.data.message);
  };

  const isAdmin = user?.role === 'Application Administrator';

  return (
    <div className="container">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '1rem' }}>
        <h2 style={{ color: 'var(--primary-color)', margin: 0 }}>Settings</h2>
      </div>
      {error && <div className="error-message">{error}</div>}
      {message && <div className="success-message">{message}</div>}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '2rem' }}>
        <div className="card">
          <h3>Security</h3>
          <div style={{ marginBottom: '1rem' }}>
            <div style={{ fontSize: '0.9rem', color: 'var(--gray)', marginBottom: '0.75rem' }}>
              Current Email: <strong>{user?.email}</strong>
            </div>
            <form onSubmit={handleChangeEmail}>
              <label htmlFor="new-email">New Email Address</label>
              <input
                id="new-email"
                name="new-email"
                type="email"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                autoComplete="email"
                placeholder="Enter new email address"
                required
              />

              {user?.hasPassword !== false && (
                <>
                  <label htmlFor="email-current-password">Current Password</label>
                  <div className="password-input-wrapper">
                    <input
                      id="email-current-password"
                      name="email-current-password"
                      type={showEmailPassword ? 'text' : 'password'}
                      value={emailPassword}
                      onChange={(e) => setEmailPassword(e.target.value)}
                      autoComplete="current-password"
                      required
                    />
                    <button
                      type="button"
                      className="password-toggle-btn"
                      onClick={() => setShowEmailPassword((prev) => !prev)}
                      aria-label={showEmailPassword ? 'Hide current password' : 'Show current password'}
                      tabIndex={-1}
                    >
                      {showEmailPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                    </button>
                  </div>
                </>
              )}

              <button
                type="submit"
                className="primary"
                disabled={isUpdatingEmail}
                style={{ width: '100%', marginBottom: '0.5rem' }}
              >
                {isUpdatingEmail ? 'Updating Email...' : 'Update Email'}
              </button>
            </form>
          </div>
          <hr style={{ margin: '1rem 0', borderColor: 'var(--light-gray)' }} />
          <form onSubmit={handleChangePassword}>
            <label htmlFor="current-password">Current Password</label>
            <div className="password-input-wrapper">
              <input
                id="current-password"
                name="current-password"
                type={showCurrentPassword ? 'text' : 'password'}
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
              <button
                type="button"
                className="password-toggle-btn"
                onClick={() => setShowCurrentPassword((prev) => !prev)}
                aria-label={showCurrentPassword ? 'Hide current password' : 'Show current password'}
                tabIndex={-1}
              >
                {showCurrentPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>

            <label htmlFor="new-password">New Password</label>
            <div className="password-input-wrapper">
              <input
                id="new-password"
                name="new-password"
                type={showNewPassword ? 'text' : 'password'}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                autoComplete="new-password"
                required
                minLength={8}
              />
              <button
                type="button"
                className="password-toggle-btn"
                onClick={() => setShowNewPassword((prev) => !prev)}
                aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                tabIndex={-1}
              >
                {showNewPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>

            <label htmlFor="confirm-new-password">Confirm New Password</label>
            <div className="password-input-wrapper">
              <input
                id="confirm-new-password"
                name="confirm-new-password"
                type={showConfirmPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                required
                minLength={8}
              />
              <button
                type="button"
                className="password-toggle-btn"
                onClick={() => setShowConfirmPassword((prev) => !prev)}
                aria-label={showConfirmPassword ? 'Hide confirm new password' : 'Show confirm new password'}
                tabIndex={-1}
              >
                {showConfirmPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>

            <button type="submit" className="primary" style={{ width: '100%', marginBottom: '1rem' }}>Update Password</button>
          </form>
          <hr style={{ margin: '1rem 0', borderColor: 'var(--light-gray)' }} />
          <h3>Passkeys / FIDO2</h3>
          <p style={{ color: 'var(--gray)', fontSize: '0.9rem', marginBottom: '1rem' }}>
            Passkeys provide a more secure, passwordless login experience.
          </p>
          <button onClick={handleRegisterPasskey} className="secondary" style={{ width: '100%', marginBottom: '1rem' }}>Register New Passkey</button>
          
          <div className="credentials-list" style={{ marginTop: '1rem' }}>
            <h4>Registered Passkeys</h4>
            {credentials.length === 0 ? (
              <p style={{ fontStyle: 'italic', fontSize: '0.9rem', color: 'var(--gray)' }}>No passkeys registered yet.</p>
            ) : (
              credentials.map((cred) => (
                <div key={cred.id} style={{ 
                  display: 'flex', 
                  justifyContent: 'space-between', 
                  alignItems: 'center', 
                  padding: '0.75rem', 
                  border: '1px solid var(--light-gray)',
                  borderRadius: '4px',
                  marginBottom: '0.5rem'
                }}>
                  <div>
                    <div style={{ fontWeight: 600 }}>{cred.deviceName}</div>
                    <div style={{ fontSize: '0.8rem', color: 'var(--gray)' }}>
                      Added: {new Date(cred.createdAt).toLocaleDateString()}
                    </div>
                  </div>
                  <button 
                    onClick={() => handleDeletePasskey(cred.id)}
                    className="danger" 
                    style={{ padding: '0.25rem 0.5rem', fontSize: '0.8rem' }}
                  >
                    Delete
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        {isAdmin && (
          <div className="card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <h3 style={{ margin: 0 }}>Admin Controls</h3>
              <span style={{ fontSize: '0.85rem', color: 'var(--gray)' }}>
                Build: <strong>{typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : ''}</strong>
              </span>
            </div>
            <form onSubmit={handleSaveAdminSettings}>
              <label>Google Places API Key</label>
              <input type="password" value={googleApiKey} onChange={(e) => setGoogleApiKey(e.target.value)} />
              <label>Google Places Limit</label>
              <input type="number" value={googlePlacesLimit} onChange={(e) => setGooglePlacesLimit(e.target.value)} />
              <label>Default Map Center (Lat, Lng)</label>
              <input type="text" value={defaultMapCenter} onChange={(e) => setDefaultMapCenter(e.target.value)} />
              <label>Default Map Radius (Miles)</label>
              <input type="number" step="0.1" value={defaultMapRadiusMiles} onChange={(e) => setDefaultMapRadiusMiles(e.target.value)} />
              <hr style={{ margin: '1rem 0', borderColor: 'var(--light-gray)' }} />
              <h4 style={{ marginTop: 0, marginBottom: '0.75rem' }}>Email Server (SMTP)</h4>
              <label>SMTP Host</label>
              <input type="text" value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} placeholder="192.168.205.12" />
              <label>SMTP Port</label>
              <input type="number" value={smtpPort} onChange={(e) => setSmtpPort(e.target.value)} placeholder="25" />
              <label>From Email Address</label>
              <input type="email" value={smtpFrom} onChange={(e) => setSmtpFrom(e.target.value)} placeholder="noreply@cardiaccrusade.org" />
              <label>SMTP Username (Optional)</label>
              <input type="text" value={smtpUser} onChange={(e) => setSmtpUser(e.target.value)} autoComplete="off" />
              <label>SMTP Password (Optional)</label>
              <input type="password" value={smtpPass} onChange={(e) => setSmtpPass(e.target.value)} autoComplete="new-password" />
              <button type="submit" className="primary" style={{ width: '100%', marginBottom: '1rem' }}>Save Admin Settings</button>
            </form>
            <hr style={{ margin: '1rem 0', borderColor: 'var(--light-gray)' }} />
            <h3>Database</h3>
            <div style={{ display: 'flex', gap: '1rem' }}>
              <button onClick={handleBackup} className="secondary" style={{ flex: 1 }}>Backup DB</button>
              <button onClick={handleRestore} className="secondary" style={{ flex: 1 }}>Restore DB</button>
            </div>
          </div>
        )}

        {isAdmin && (
          <div className="card" style={{ gridColumn: '1 / -1' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem', flexWrap: 'wrap', gap: '8px' }}>
              <h3 style={{ margin: 0 }}>Login Screen Rich Content & Pictures</h3>
              <span style={{ fontSize: '0.85rem', color: 'var(--gray)' }}>
                Displayed below the login box on the public login page
              </span>
            </div>
            <p style={{ fontSize: '0.9rem', color: 'var(--gray)', marginTop: 0, marginBottom: '0.75rem' }}>
              Format text, add bullet points, links, and upload pictures (such as mobile app store QR codes, announcements, or instructions). Uploaded images are stored securely in PostgreSQL.
            </p>
            <RichTextEditor value={loginPageContent} onChange={setLoginPageContent} />
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '0.75rem' }}>
              <button
                type="button"
                className="primary"
                onClick={handleSaveLoginContent}
                disabled={isSavingContent}
                style={{ padding: '0.5rem 1.25rem', marginBottom: 0 }}
              >
                {isSavingContent ? 'Saving...' : 'Save Login Content'}
              </button>
            </div>
          </div>
        )}

        {isAdmin && (
          <div className="card" style={{ gridColumn: '1 / -1' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.5rem', flexWrap: 'wrap', gap: '8px' }}>
              <h3 style={{ margin: 0 }}>Public Info Page (/info)</h3>
              <span style={{ fontSize: '0.85rem', color: 'var(--gray)' }}>
                {infoPageHtml.trim()
                  ? `Configured (${(infoPageHtml.length / 1024).toFixed(1)} KB)`
                  : 'Not configured (returns 404)'}
              </span>
            </div>
            <p style={{ fontSize: '0.9rem', color: 'var(--gray)', marginTop: 0, marginBottom: '0.75rem' }}>
              Upload a standalone HTML file (e.g., <code>cardiac-cats-info.html</code>) or paste raw HTML to serve at the public <code>/info</code> URL for this instance.
            </p>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.75rem', flexWrap: 'wrap' }}>
              <input
                type="file"
                accept=".html,.htm,text/html"
                onChange={handleInfoFileUpload}
              />
              {infoPageHtml.trim() && (
                <a href="info" target="_blank" rel="noopener noreferrer" style={{ fontSize: '0.9rem' }}>
                  Preview /info
                </a>
              )}
            </div>
            <textarea
              value={infoPageHtml}
              onChange={(e) => setInfoPageHtml(e.target.value)}
              placeholder="Paste raw HTML here or upload an .html file above..."
              rows={6}
              style={{ width: '100%', fontFamily: 'monospace', fontSize: '0.85rem', padding: '0.5rem', boxSizing: 'border-box' }}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '0.75rem' }}>
              {infoPageHtml.trim() && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => handleSaveInfoPage('')}
                  disabled={isSavingInfoPage}
                  style={{ padding: '0.5rem 1.25rem', marginBottom: 0 }}
                >
                  Clear Info Page
                </button>
              )}
              <button
                type="button"
                className="primary"
                onClick={() => handleSaveInfoPage()}
                disabled={isSavingInfoPage}
                style={{ padding: '0.5rem 1.25rem', marginBottom: 0 }}
              >
                {isSavingInfoPage ? 'Saving...' : 'Save Info Page'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default Settings;
