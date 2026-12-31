import { useState, useEffect, useRef, type FC, type FormEvent } from 'react';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import { startRegistration, startAuthentication } from '@simplewebauthn/browser';
import { RichTextEditor } from '../components/RichTextEditor';
import { Eye, EyeOff } from 'lucide-react';
import { validatePasswordChange } from '../utils/password-validation';

const normalizeContent = (html: string) => {
  const template = document.createElement('template');
  template.innerHTML = html;
  return template.innerHTML;
};

const Settings: FC = () => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [newName, setNewName] = useState('');
  const [isEditingName, setIsEditingName] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [emailPassword, setEmailPassword] = useState('');
  const [showEmailPassword, setShowEmailPassword] = useState(false);
  const [isUpdatingProfile, setIsUpdatingProfile] = useState(false);
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);
  const [isEditingEmail, setIsEditingEmail] = useState(false);
  const [isEditingPassword, setIsEditingPassword] = useState(false);
  const [isRemovingPassword, setIsRemovingPassword] = useState(false);
  const [isEditingAdmin, setIsEditingAdmin] = useState(false);
  const [isSavingAdmin, setIsSavingAdmin] = useState(false);
  const [googleApiKey, setGoogleApiKey] = useState('');
  const [googlePlacesLimit, setGooglePlacesLimit] = useState('10');
  const [defaultMapCenter, setDefaultMapCenter] = useState('');
  const [defaultMapRadiusMiles, setDefaultMapRadiusMiles] = useState('5');
  const [smtpHost, setSmtpHost] = useState('192.168.205.12');
  const [smtpPort, setSmtpPort] = useState('25');
  const [smtpFrom, setSmtpFrom] = useState('noreply@cardiaccrusade.org');
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpPass, setSmtpPass] = useState('');
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const adminSnapshot = useRef<{
    googleApiKey: string; googlePlacesLimit: string; defaultMapCenter: string;
    defaultMapRadiusMiles: string; smtpHost: string; smtpPort: string;
    smtpFrom: string; smtpUser: string; smtpPass: string;
  } | null>(null);
  const [loginPageContent, setLoginPageContent] = useState('');
  const [savedLoginPageContent, setSavedLoginPageContent] = useState('');
  const [isSavingContent, setIsSavingContent] = useState(false);
  const [loginContentTab, setLoginContentTab] = useState<'edit' | 'preview'>('preview');
  const [isUploadingContentImage, setIsUploadingContentImage] = useState(false);
  const [infoPageHtml, setInfoPageHtml] = useState('');
  const [isSavingInfoPage, setIsSavingInfoPage] = useState(false);
  const [infoPageSaved, setInfoPageSaved] = useState(false);
  const [credentials, setCredentials] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const activity = useRef(0);
  const { user, checkAuth } = useAuth();

  const clearSuccess = () => {
    activity.current += 1;
    setMessage('');
  };

  const showSuccess = (text: string, action: number) => {
    if (activity.current === action) setMessage(text);
  };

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
      setSavedLoginPageContent(res.data.login_page_content || '');
      setInfoPageHtml(res.data.info_page_html || '');
      setSettingsLoaded(true);
    } catch (err) {
      console.error('Failed to fetch settings', err);
      setError('Failed to load settings. Reload the page to try again.');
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

  const handleChangeProfile = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    const action = activity.current;

    const trimmedEmail = newEmail.trim();
    const trimmedName = newName.trim();
    if (isEditingEmail && !trimmedEmail) {
      setError('New email address is required');
      return;
    }
    if (isEditingName && !trimmedName) {
      setError('Full name is required');
      return;
    }

    const emailChanged = isEditingEmail && trimmedEmail.toLowerCase() !== user?.email.toLowerCase();
    const nameChanged = isEditingName && trimmedName !== (user?.name || '');
    if (!emailChanged && !nameChanged) {
      setError('Make a change before saving');
      return;
    }

    // Check if passkey verification is needed (passkey-only user)
    const needsPasskey = !user?.hasPassword && (emailChanged || nameChanged);

    if (needsPasskey) {
      // Passkey verification flow
      setIsUpdatingProfile(true);
      try {
        // Step 1: Get passkey challenge
        const challengeRes = await axios.post('api/auth/fido2/settings-challenge');

        // Step 2: Authenticate with passkey
        const authResponse = await startAuthentication({
          optionsJSON: challengeRes.data,
        });

        // Step 3: Verify and change account
        await axios.post('api/settings/verify-and-change', {
          action: emailChanged && nameChanged ? 'both' : emailChanged ? 'email' : 'name',
          newName: nameChanged ? trimmedName : undefined,
          newEmail: emailChanged ? trimmedEmail : undefined,
          webauthnResponse: authResponse,
        });

        // Success: Update session and clear form
        if (!await checkAuth()) {
          setError('Changes were saved, but your session could not be refreshed. Please sign in again.');
        } else {
          showSuccess('Account details updated successfully', action);
        }
        setNewEmail('');
        setNewName('');
        setEmailPassword('');
        setShowEmailPassword(false);
        setIsEditingEmail(false);
        setIsEditingName(false);
      } catch (err: unknown) {
        setError(axios.isAxiosError(err) ? err.response?.data?.message || err.response?.data?.error || 'Failed to verify passkey and update account' : 'Failed to verify passkey and update account');
      } finally {
        setIsUpdatingProfile(false);
      }
    } else {
      // Password-based verification flow (existing behavior)
      setIsUpdatingProfile(true);
      try {
        const payload = {
          ...(emailChanged && { newEmail: trimmedEmail }),
          ...(nameChanged && { newName: trimmedName }),
          currentPassword: emailPassword,
        };
        const endpoint = emailChanged && nameChanged ? 'change-profile' : emailChanged ? 'change-email' : 'change-name';
        await axios.post(`api/settings/${endpoint}`, payload);
        if (!await checkAuth()) {
          setError('Changes were saved, but your session could not be refreshed. Please sign in again.');
        } else {
          showSuccess('Account details updated successfully', action);
        }
        setNewEmail('');
        setNewName('');
        setEmailPassword('');
        setShowEmailPassword(false);
        setIsEditingEmail(false);
        setIsEditingName(false);
      } catch (err: unknown) {
        setError(axios.isAxiosError(err) ? err.response?.data?.message || 'Failed to update account details' : 'Failed to update account details');
      } finally {
        setIsUpdatingProfile(false);
      }
    }
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    const action = activity.current;

    const validation = validatePasswordChange(currentPassword, newPassword, confirmPassword, Boolean(user?.hasPassword));
    if (!validation.isValid) {
      setError(validation.error || 'Invalid password input');
      return;
    }

    setIsUpdatingPassword(true);
    try {
      await axios.post('api/settings/change-password', { currentPassword, newPassword });
      if (!await checkAuth()) {
        setError('Password was saved, but your session could not be refreshed. Please sign in again.');
      } else {
        showSuccess(user?.hasPassword ? 'Password updated successfully' : 'Password added successfully', action);
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowCurrentPassword(false);
      setShowNewPassword(false);
      setShowConfirmPassword(false);
      setIsEditingPassword(false);
    } catch (err: any) {
      setError(err.response?.data?.message || 'Failed to update password');
    } finally {
      setIsUpdatingPassword(false);
    }
  };

  const handleRemovePassword = async () => {
    setError('');
    setMessage('');
    const action = activity.current;
    setIsUpdatingPassword(true);
    try {
      const options = await axios.post('api/auth/fido2/remove-password-options');
      const response = await startAuthentication({ optionsJSON: options.data });
      await axios.post('api/settings/remove-password', { webauthnResponse: response });
      setIsRemovingPassword(false);
      if (!await checkAuth()) {
        setError('Password was removed, but your session could not be refreshed. Please sign in again.');
      } else {
        showSuccess('Password removed successfully', action);
      }
    } catch (err: unknown) {
      setError(axios.isAxiosError(err) ? err.response?.data?.message || 'Failed to remove password' : 'Passkey verification failed or was cancelled');
    } finally {
      setIsUpdatingPassword(false);
    }
  };

  const handleSaveAdminSettings = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    const action = activity.current;
    setIsSavingAdmin(true);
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
        }
      });
      showSuccess('Admin settings saved successfully', action);
      setIsEditingAdmin(false);
    } catch (err: any) {
      setError(err.response?.data?.message || 'Failed to save admin settings');
    } finally {
      setIsSavingAdmin(false);
    }
  };

  const handleSaveLoginContent = async () => {
    setError('');
    setMessage('');
    const action = activity.current;
    setIsSavingContent(true);
    const contentToSave = loginPageContent;
    try {
      await axios.post('api/settings', {
        settings: {
          login_page_content: contentToSave,
        }
      });
      showSuccess('Login screen content saved successfully', action);
      setSavedLoginPageContent(contentToSave);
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
      setInfoPageSaved(false);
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
      setInfoPageSaved(Boolean(valueToSave.trim()));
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
    const action = activity.current;
    
    const passkeyName = window.prompt("Provide a name for this passkey, to remind you which device you created it on.");
    if (!passkeyName) return;

    try {
      const optionsRes = await axios.post('api/auth/fido2/register-options');
      const regResponse = await startRegistration({
        optionsJSON: optionsRes.data
      });
      const verifyRes = await axios.post('api/auth/fido2/register-verify', {
        body: regResponse,
        deviceName: passkeyName,
      });

      if (verifyRes.data.verified) {
        showSuccess('Passkey registered successfully', action);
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
    const action = activity.current;
    try {
      await axios.delete(`api/auth/fido2/credentials/${id}`);
      showSuccess('Passkey deleted successfully', action);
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
  const isLoginContentDirty = normalizeContent(loginPageContent) !== normalizeContent(savedLoginPageContent);

  return (
    <div className="container" onClickCapture={(e) => {
      if ((e.target as Element).closest('button')) clearSuccess();
    }} onInputCapture={clearSuccess} onChangeCapture={clearSuccess} onSubmitCapture={clearSuccess}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <h2 style={{ color: 'var(--primary-color)', margin: 0 }}>Settings</h2>
          {user?.role && <p style={{ color: 'var(--gray)', fontSize: '0.9rem', overflowWrap: 'anywhere' }}>Role: {user.role}</p>}
        </div>
      </div>
      {error && <div className="error-message">{error}</div>}
      {message && <div className="success-message" role="status">{message}</div>}

      <div className={`settings-grid${isAdmin ? ' settings-grid-admin' : ''}`}>
        <div className="card">
          <h3>Security</h3>
          <div style={{ marginBottom: '1rem' }}>
            <div style={{ fontSize: '0.9rem', color: 'var(--gray)', overflowWrap: 'anywhere' }}>
              Current Email: <strong>{user?.email}</strong>
            </div>
            <div style={{ fontSize: '0.9rem', color: 'var(--gray)', marginBottom: '0.75rem', overflowWrap: 'anywhere' }}>
              Current Name: <strong>{user?.name || 'Not set'}</strong>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.75rem' }}>
              {!isEditingEmail && (
                <button type="button" className="secondary" disabled={isUpdatingProfile} onClick={() => setIsEditingEmail(true)}>Edit Email</button>
              )}
              {!isEditingName && (
                <button type="button" className="secondary" disabled={isUpdatingProfile} onClick={() => {
                  setNewName(user?.name || '');
                  setIsEditingName(true);
                }}>Edit Name</button>
              )}
            </div>
            {(isEditingEmail || isEditingName) && <form onSubmit={handleChangeProfile}>
              {isEditingEmail && <>
                <label htmlFor="new-email">New Email Address</label>
                <input id="new-email" name="new-email" type="email" value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)} autoComplete="email"
                  placeholder="Enter new email address" required disabled={isUpdatingProfile} />
              </>}
              {isEditingName && <>
                <label htmlFor="new-name">New Full Name</label>
                <input id="new-name" name="new-name" type="text" value={newName}
                  onChange={(e) => setNewName(e.target.value)} autoComplete="name"
                  placeholder="Enter your full name" required disabled={isUpdatingProfile} />
              </>}
              {user?.hasPassword === false ? (
                <div style={{ padding: '0.75rem', backgroundColor: 'var(--light-gray)', borderRadius: '4px', marginBottom: '1rem' }}>
                  <div style={{ fontSize: '0.9rem', color: 'var(--gray)', marginBottom: '0.5rem' }}>
                    <strong>Passkey Authentication Required</strong>
                  </div>
                  <div style={{ fontSize: '0.85rem', color: 'var(--gray)' }}>
                    You'll be prompted to verify with your passkey (Face ID, Touch ID, or device lock).
                  </div>
                </div>
              ) : (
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
                      disabled={isUpdatingProfile}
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
                disabled={isUpdatingProfile}
                style={{ width: '100%', marginBottom: '0.5rem' }}
              >
                {isUpdatingProfile ? 'Saving...' : isEditingEmail && isEditingName ? 'Save Email and Name' : isEditingEmail ? 'Update Email' : 'Update Name'}
              </button>
              <button type="button" className="secondary" disabled={isUpdatingProfile} onClick={() => {
                setIsEditingEmail(false);
                setIsEditingName(false);
                setNewEmail('');
                setNewName('');
                setEmailPassword('');
                setShowEmailPassword(false);
                setError('');
              }}>Cancel</button>
            </form>}
          </div>
          <hr style={{ margin: '1rem 0', borderColor: 'var(--light-gray)' }} />
          {user && (
            <>
              {!isEditingPassword && (
                <button type="button" className="secondary" onClick={() => setIsEditingPassword(true)}>{user.hasPassword ? 'Change Password' : 'Add Password'}</button>
              )}
              {isEditingPassword && <form onSubmit={handleChangePassword}>
            {user.hasPassword && <>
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
            </>}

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

            <button type="submit" className="primary" disabled={isUpdatingPassword} style={{ width: '100%', marginBottom: '1rem' }}>{isUpdatingPassword ? 'Saving Password...' : user.hasPassword ? 'Update Password' : 'Add Password'}</button>
            <button type="button" className="secondary" disabled={isUpdatingPassword} onClick={() => {
              setIsEditingPassword(false);
              setCurrentPassword('');
              setNewPassword('');
              setConfirmPassword('');
              setShowCurrentPassword(false);
              setShowNewPassword(false);
              setShowConfirmPassword(false);
              setError('');
            }}>Cancel</button>
            </form>}
            {user.hasPassword && credentials.length > 0 && !isEditingPassword && (
              isRemovingPassword ? (
                <div>
                  <p>Remove your password? You must verify a passkey to continue.</p>
                  <button type="button" className="secondary" disabled={isUpdatingPassword} onClick={handleRemovePassword}>Verify Passkey and Remove Password</button>
                  <button type="button" className="secondary" disabled={isUpdatingPassword} onClick={() => setIsRemovingPassword(false)}>Cancel</button>
                </div>
              ) : (
                <button type="button" className="secondary" onClick={() => setIsRemovingPassword(true)}>Remove Password</button>
              )
            )}
            </>
          )}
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
              <fieldset disabled={!isEditingAdmin || isSavingAdmin} className="settings-fields">
              <label htmlFor="google-api-key">Google Places API Key</label>
              <input id="google-api-key" type="password" value={googleApiKey} onChange={(e) => setGoogleApiKey(e.target.value)} />
              <label htmlFor="google-places-limit">Google Places Limit</label>
              <input id="google-places-limit" type="number" value={googlePlacesLimit} onChange={(e) => setGooglePlacesLimit(e.target.value)} />
              <label htmlFor="default-map-center">Default Map Center (Lat, Lng)</label>
              <input id="default-map-center" type="text" value={defaultMapCenter} onChange={(e) => setDefaultMapCenter(e.target.value)} />
              <label htmlFor="default-map-radius">Default Map Radius (Miles)</label>
              <input id="default-map-radius" type="number" step="0.1" value={defaultMapRadiusMiles} onChange={(e) => setDefaultMapRadiusMiles(e.target.value)} />
              <hr style={{ margin: '1rem 0', borderColor: 'var(--light-gray)' }} />
              <h4 style={{ marginTop: 0, marginBottom: '0.75rem' }}>Email Server (SMTP)</h4>
              <label htmlFor="smtp-host">SMTP Host</label>
              <input id="smtp-host" type="text" value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} placeholder="192.168.205.12" />
              <label htmlFor="smtp-port">SMTP Port</label>
              <input id="smtp-port" type="number" value={smtpPort} onChange={(e) => setSmtpPort(e.target.value)} placeholder="25" />
              <label htmlFor="smtp-from">From Email Address</label>
              <input id="smtp-from" type="email" value={smtpFrom} onChange={(e) => setSmtpFrom(e.target.value)} placeholder="noreply@cardiaccrusade.org" />
              <label htmlFor="smtp-user">SMTP Username (Optional)</label>
              <input id="smtp-user" type="text" value={smtpUser} onChange={(e) => setSmtpUser(e.target.value)} autoComplete="off" />
              <label htmlFor="smtp-pass">SMTP Password (Optional)</label>
              <input id="smtp-pass" type="password" value={smtpPass} onChange={(e) => setSmtpPass(e.target.value)} autoComplete="new-password" />
              </fieldset>
              {/* Replacing the button prevents the edit click from submitting the newly rendered form. */}
              {isEditingAdmin ? (
                <div key="editing">
                <button key="save" type="submit" className="primary" disabled={isSavingAdmin} style={{ width: '100%', marginBottom: '1rem' }}>
                  {isSavingAdmin ? 'Saving...' : 'Save Admin Settings'}
                </button>
                <button type="button" className="secondary" disabled={isSavingAdmin} onClick={() => {
                  if (adminSnapshot.current) {
                    const snapshot = adminSnapshot.current;
                    setGoogleApiKey(snapshot.googleApiKey);
                    setGooglePlacesLimit(snapshot.googlePlacesLimit);
                    setDefaultMapCenter(snapshot.defaultMapCenter);
                    setDefaultMapRadiusMiles(snapshot.defaultMapRadiusMiles);
                    setSmtpHost(snapshot.smtpHost);
                    setSmtpPort(snapshot.smtpPort);
                    setSmtpFrom(snapshot.smtpFrom);
                    setSmtpUser(snapshot.smtpUser);
                    setSmtpPass(snapshot.smtpPass);
                  }
                  setIsEditingAdmin(false);
                  setError('');
                }}>Cancel</button>
                </div>
              ) : (
                <button key="edit" type="button" className="secondary" disabled={!settingsLoaded} onClick={() => {
                  adminSnapshot.current = {
                    googleApiKey, googlePlacesLimit, defaultMapCenter, defaultMapRadiusMiles,
                    smtpHost, smtpPort, smtpFrom, smtpUser, smtpPass,
                  };
                  setIsEditingAdmin(true);
                }} style={{ width: '100%', marginBottom: '1rem' }}>Edit Admin Settings</button>
              )}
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
            <RichTextEditor
              value={loginPageContent}
              onChange={setLoginPageContent}
              activeTab={loginContentTab}
              onActiveTabChange={setLoginContentTab}
              isUploading={isUploadingContentImage}
              onUploadingChange={setIsUploadingContentImage}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.75rem' }}>
              {(loginContentTab === 'edit' || isLoginContentDirty) && (
                <button
                  type="button"
                  className="secondary"
                  disabled={isSavingContent || isUploadingContentImage}
                  onClick={() => {
                    setLoginPageContent(savedLoginPageContent);
                    setLoginContentTab('preview');
                    setError('');
                  }}
                  style={{ padding: '0.5rem 1.25rem', marginBottom: 0 }}
                >
                  Cancel Login Content
                </button>
              )}
              <button
                type="button"
                className="primary login-content-save"
                onClick={handleSaveLoginContent}
                disabled={isSavingContent || isUploadingContentImage || !isLoginContentDirty}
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
              onChange={(e) => {
                setInfoPageHtml(e.target.value);
                setInfoPageSaved(false);
              }}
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
                style={{
                  padding: '0.5rem 1.25rem',
                  marginBottom: 0,
                  ...(infoPageSaved && !isSavingInfoPage
                    ? { backgroundColor: '#16a34a', borderColor: '#16a34a', color: '#ffffff' }
                    : {}),
                }}
              >
                {isSavingInfoPage ? 'Saving...' : infoPageSaved ? 'Saved' : 'Save Info Page'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default Settings;
