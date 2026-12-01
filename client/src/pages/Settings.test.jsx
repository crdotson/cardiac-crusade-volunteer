// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Settings from './Settings';
import Navbar from '../components/Navbar';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import { startAuthentication } from '@simplewebauthn/browser';

vi.mock('axios', () => ({
  default: { get: vi.fn(), post: vi.fn(), delete: vi.fn(), isAxiosError: (err) => Boolean(err?.response) },
}));
vi.mock('../context/AuthContext', () => ({ useAuth: vi.fn() }));
vi.mock('@simplewebauthn/browser', () => ({ startRegistration: vi.fn(), startAuthentication: vi.fn() }));

const user = { email: 'person@example.com', name: 'Jane Doe', role: 'Volunteer', hasPassword: true };
const settings = {
  google_places_limit: '10',
  default_map_center: '38, -84',
  login_page_content: '<p>Existing content</p>',
};

beforeEach(() => {
  vi.resetAllMocks();
  useAuth.mockReturnValue({ user, checkAuth: vi.fn().mockResolvedValue(true) });
  axios.get.mockImplementation((url) => Promise.resolve({
    data: url === 'api/settings' ? settings : [],
  }));
  axios.post.mockResolvedValue({ data: {} });
  startAuthentication.mockResolvedValue({ id: 'passkey' });
});

afterEach(cleanup);

describe('welcome greeting', () => {
  it('updates the time-based greeting when navigating between tabs', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 0, 1, 11, 59));
      render(<MemoryRouter initialEntries={['/map']}><Navbar /></MemoryRouter>);
      expect(screen.getByText('Good Morning, Jane')).toBeTruthy();
      vi.setSystemTime(new Date(2026, 0, 1, 12, 0));
      fireEvent.click(screen.getByRole('link', { name: 'List' }));
      expect(screen.getByText('Good Afternoon, Jane')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('settings view and edit modes', () => {
  it('prefills the name and saves both edits with one password, retaining drafts on failure', async () => {
    render(<Settings />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Name' }));
    expect(screen.getByLabelText('New Full Name').value).toBe('Jane Doe');
    fireEvent.change(screen.getByLabelText('New Full Name'), { target: { value: 'Jane Smith' } });
    fireEvent.change(screen.getByLabelText('Current Password'), { target: { value: 'password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Edit Email' }));
    expect(screen.getAllByLabelText('Current Password')).toHaveLength(1);
    expect(screen.getByLabelText('Current Password').value).toBe('password');
    fireEvent.change(screen.getByLabelText('New Email Address'), { target: { value: 'new@example.com' } });
    axios.post.mockRejectedValueOnce({ response: { data: { message: 'Incorrect current password' } } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Email and Name' }));
    expect(await screen.findByText('Incorrect current password')).toBeTruthy();
    expect(screen.getByLabelText('New Full Name').value).toBe('Jane Smith');
    expect(screen.getByLabelText('New Email Address').value).toBe('new@example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Save Email and Name' }));
    await waitFor(() => expect(screen.queryByLabelText('New Full Name')).toBeNull());
    expect(axios.post).toHaveBeenLastCalledWith('api/settings/change-profile', {
      newEmail: 'new@example.com', newName: 'Jane Smith', currentPassword: 'password',
    });
  });

  it('keeps an unchanged prefilled name out of an email update and cancels both drafts', async () => {
    render(<Settings />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Email' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit Name' }));
    fireEvent.change(screen.getByLabelText('New Email Address'), { target: { value: 'new@example.com' } });
    fireEvent.change(screen.getByLabelText('Current Password'), { target: { value: 'password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit Email' }));
    expect(screen.getByLabelText('New Email Address').value).toBe('');
    expect(screen.getByLabelText('Current Password').value).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Edit Name' }));
    fireEvent.change(screen.getByLabelText('New Email Address'), { target: { value: 'new@example.com' } });
    fireEvent.change(screen.getByLabelText('Current Password'), { target: { value: 'password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Email and Name' }));
    await waitFor(() => expect(screen.queryByLabelText('New Full Name')).toBeNull());
    expect(axios.post).toHaveBeenLastCalledWith('api/settings/change-email', {
      newEmail: 'new@example.com', currentPassword: 'password',
    });
  });

  it('supports saving only a name for passkey-only accounts', async () => {
    useAuth.mockReturnValue({ user: { ...user, hasPassword: false }, checkAuth: vi.fn().mockResolvedValue(true) });
    render(<Settings />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Name' }));
    expect(screen.queryByLabelText('Current Password')).toBeNull();
    fireEvent.change(screen.getByLabelText('New Full Name'), { target: { value: ' Jane Smith ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Update Name' }));
    await waitFor(() => expect(screen.queryByLabelText('New Full Name')).toBeNull());
    expect(axios.post).toHaveBeenLastCalledWith('api/settings/verify-and-change', {
      action: 'name', newName: 'Jane Smith', newEmail: undefined, webauthnResponse: { id: 'passkey' },
    });
  });

  it('keeps security forms hidden until requested and resets cancelled fields', async () => {
    render(<Settings />);
    expect(screen.getByText('Role: Volunteer')).toBeTruthy();
    expect(screen.queryByLabelText('New Email Address')).toBeNull();
    expect(screen.queryByLabelText('New Password')).toBeNull();
    expect(screen.getByText('Registered Passkeys')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Edit Email' }));
    fireEvent.change(screen.getByLabelText('New Email Address'), { target: { value: 'new@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit Email' }));
    expect(screen.getByLabelText('New Email Address').value).toBe('');
    fireEvent.change(screen.getByLabelText('New Email Address'), { target: { value: 'new@example.com' } });
    fireEvent.change(screen.getByLabelText('Current Password'), { target: { value: 'password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Update Email' }));
    await waitFor(() => expect(screen.queryByLabelText('New Email Address')).toBeNull());
    expect(axios.post).toHaveBeenCalledWith('api/settings/change-email', {
      newEmail: 'new@example.com', currentPassword: 'password',
    });

    fireEvent.click(screen.getByRole('button', { name: 'Change Password' }));
    fireEvent.change(screen.getByLabelText('Current Password'), { target: { value: 'password' } });
    fireEvent.change(screen.getByLabelText('New Password'), { target: { value: 'newpassword' } });
    fireEvent.change(screen.getByLabelText('Confirm New Password'), { target: { value: 'newpassword' } });
    axios.post.mockRejectedValueOnce({ response: { data: { message: 'Incorrect password' } } });
    fireEvent.click(screen.getByRole('button', { name: 'Update Password' }));
    expect(await screen.findByText('Incorrect password')).toBeTruthy();
    expect(screen.getByLabelText('New Password').value).toBe('newpassword');
    fireEvent.click(screen.getByRole('button', { name: 'Update Password' }));
    await waitFor(() => expect(screen.queryByLabelText('New Password')).toBeNull());
  });

  it('preserves passkey-only email change behavior', async () => {
    useAuth.mockReturnValue({ user: { ...user, hasPassword: false }, checkAuth: vi.fn().mockResolvedValue(true) });
    render(<Settings />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Email' }));
    expect(screen.queryByLabelText('Current Password')).toBeNull();
    fireEvent.change(screen.getByLabelText('New Email Address'), { target: { value: 'new@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Update Email' }));
    await waitFor(() => expect(screen.queryByLabelText('New Email Address')).toBeNull());
    expect(axios.post).toHaveBeenCalledWith('api/settings/verify-and-change', {
      action: 'email', newEmail: 'new@example.com', newName: undefined, webauthnResponse: { id: 'passkey' },
    });
  });

  it('lets passkey-only users add a password without a current password', async () => {
    useAuth.mockReturnValue({ user: { ...user, hasPassword: false }, checkAuth: vi.fn().mockResolvedValue(true) });
    render(<Settings />);
    fireEvent.click(screen.getByRole('button', { name: 'Add Password' }));
    expect(screen.queryByLabelText('Current Password')).toBeNull();
    fireEvent.change(screen.getByLabelText('New Password'), { target: { value: 'newpassword' } });
    fireEvent.change(screen.getByLabelText('Confirm New Password'), { target: { value: 'newpassword' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add Password' }));
    await waitFor(() => expect(axios.post).toHaveBeenCalledWith('api/settings/change-password', {
      currentPassword: '', newPassword: 'newpassword',
    }));
    expect(await screen.findByText('Password added successfully')).toBeTruthy();
  });

  it('verifies a registered passkey before removing a password', async () => {
    axios.get.mockImplementation((url) => Promise.resolve({ data: url === 'api/settings' ? settings : [{ id: 'passkey', deviceName: 'Device' }] }));
    render(<Settings />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Password' }));
    fireEvent.click(screen.getByRole('button', { name: 'Verify Passkey and Remove Password' }));
    await waitFor(() => expect(axios.post).toHaveBeenCalledWith('api/settings/remove-password', {
      webauthnResponse: { id: 'passkey' },
    }));
    expect(axios.post).toHaveBeenCalledWith('api/auth/fido2/remove-password-options');
    expect(await screen.findByText('Password removed successfully')).toBeTruthy();
  });

  it('edits admin settings separately from the login content draft', async () => {
    useAuth.mockReturnValue({ user: { ...user, role: 'Application Administrator' }, checkAuth: vi.fn() });
    const { container } = render(<Settings />);
    await screen.findByText('Existing content');
    const host = screen.getByLabelText('SMTP Host');
    expect(host.matches(':disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Backup DB' }).disabled).toBe(false);
    expect(screen.getByRole('button', { name: 'Save Login Content' }).disabled).toBe(true);
    expect(screen.queryByTitle('Bold')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const editor = container.querySelector('[contenteditable="true"]');
    editor.innerHTML = '<p>Draft content</p>';
    fireEvent.input(editor);
    expect(screen.getByRole('button', { name: 'Save Login Content' }).disabled).toBe(false);

    const editButton = screen.getByRole('button', { name: 'Edit Admin Settings' });
    fireEvent.click(editButton);
    expect(host.matches(':disabled')).toBe(false);
    expect(screen.getByRole('button', { name: 'Save Admin Settings' })).not.toBe(editButton);
    expect(axios.post).not.toHaveBeenCalled();
    fireEvent.change(host, { target: { value: 'mail.example.com' } });
    axios.post.mockRejectedValueOnce({ response: { data: { message: 'Save failed' } } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Admin Settings' }));
    expect(await screen.findByText('Save failed')).toBeTruthy();
    expect(host.matches(':disabled')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Save Admin Settings' }));
    await waitFor(() => expect(host.matches(':disabled')).toBe(true));
    const adminPayload = axios.post.mock.calls.at(-1)[1].settings;
    expect(adminPayload.smtp_host).toBe('mail.example.com');
    expect(adminPayload).not.toHaveProperty('login_page_content');
    expect(screen.getByRole('button', { name: 'Save Login Content' }).disabled).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Save Login Content' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save Login Content' }).disabled).toBe(true));
    expect(axios.post).toHaveBeenLastCalledWith('api/settings', {
      settings: { login_page_content: '<p>Draft content</p>' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Live Login Preview' }));
    expect(screen.getByText('Draft content')).toBeTruthy();
  });

  it('keeps later login-content edits unsaved when an earlier save completes', async () => {
    useAuth.mockReturnValue({ user: { ...user, role: 'Application Administrator' }, checkAuth: vi.fn() });
    const { container } = render(<Settings />);
    await screen.findByText('Existing content');
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    const editor = container.querySelector('[contenteditable="true"]');
    editor.innerHTML = '<p>First draft</p>';
    fireEvent.input(editor);

    let finishSave;
    axios.post.mockImplementationOnce(() => new Promise(resolve => { finishSave = resolve; }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Login Content' }));
    editor.innerHTML = '<p>Second draft</p>';
    fireEvent.input(editor);
    finishSave({ data: {} });

    await waitFor(() => expect(screen.getByRole('button', { name: 'Save Login Content' }).disabled).toBe(false));
    expect(axios.post).toHaveBeenCalledWith('api/settings', {
      settings: { login_page_content: '<p>First draft</p>' },
    });
  });

  it('cancels admin edits and restores the most recently saved values', async () => {
    useAuth.mockReturnValue({ user: { ...user, role: 'Application Administrator' }, checkAuth: vi.fn() });
    render(<Settings />);
    await screen.findByText('Existing content');
    const host = screen.getByLabelText('SMTP Host');
    const limit = screen.getByLabelText('Google Places Limit');
    fireEvent.click(screen.getByRole('button', { name: 'Edit Admin Settings' }));
    fireEvent.change(host, { target: { value: 'saved.example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Admin Settings' }));
    expect(await screen.findByText('Admin settings saved successfully')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Edit Admin Settings' }));
    expect(screen.queryByText('Admin settings saved successfully')).toBeNull();
    fireEvent.change(host, { target: { value: 'draft.example.com' } });
    fireEvent.change(limit, { target: { value: '42' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(host.value).toBe('saved.example.com');
    expect(limit.value).toBe('10');
    expect(host.matches(':disabled')).toBe(true);
    expect(screen.getByRole('button', { name: 'Edit Admin Settings' })).toBeTruthy();
    expect(axios.post).toHaveBeenCalledTimes(1);
  });

  it('does not allow admin editing when settings could not be loaded', async () => {
    useAuth.mockReturnValue({ user: { ...user, role: 'Application Administrator' }, checkAuth: vi.fn() });
    axios.get.mockImplementation((url) => url === 'api/settings'
      ? Promise.reject(new Error('Network error')) : Promise.resolve({ data: [] }));
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      render(<Settings />);
      expect(await screen.findByText('Failed to load settings. Reload the page to try again.')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Edit Admin Settings' }).disabled).toBe(true);
    } finally {
      consoleError.mockRestore();
    }
  });

  it('dismisses old success messages for subsequent security actions', async () => {
    useAuth.mockReturnValue({ user: { ...user, role: 'Application Administrator' }, checkAuth: vi.fn() });
    render(<Settings />);
    await screen.findByText('Existing content');
    fireEvent.click(screen.getByRole('button', { name: 'Edit Admin Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Admin Settings' }));
    expect(await screen.findByText('Admin settings saved successfully')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Email' }));
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.change(screen.getByLabelText('New Email Address'), { target: { value: 'new@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('does not show an old success after a newer action during a save', async () => {
    useAuth.mockReturnValue({ user: { ...user, role: 'Application Administrator' }, checkAuth: vi.fn() });
    render(<Settings />);
    await screen.findByText('Existing content');
    let finishSave;
    axios.post.mockImplementationOnce(() => new Promise(resolve => { finishSave = resolve; }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit Admin Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Admin Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Edit Email' }));
    finishSave({ data: {} });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit Admin Settings' })).toBeTruthy());
    expect(screen.queryByText('Admin settings saved successfully')).toBeNull();
  });

  it('keeps login-content save disabled without a real edit, including HTML normalization', async () => {
    useAuth.mockReturnValue({ user: { ...user, role: 'Application Administrator' }, checkAuth: vi.fn() });
    axios.get.mockImplementation((url) => Promise.resolve({
      data: url === 'api/settings' ? { ...settings, login_page_content: '<p class=welcome>Existing content</p>' } : [],
    }));
    const { container } = render(<Settings />);
    await screen.findByText('Existing content');
    const save = screen.getByRole('button', { name: 'Save Login Content' });
    expect(save.disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(save.disabled).toBe(true);
    const editor = container.querySelector('[contenteditable="true"]');
    fireEvent.input(editor);
    expect(save.disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Live Login Preview' }));
    expect(save.disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    container.querySelector('[contenteditable="true"]').innerHTML = '<p>Changed content</p>';
    fireEvent.input(container.querySelector('[contenteditable="true"]'));
    expect(save.disabled).toBe(false);
  });

  it('cancels login content changes from edit or preview and restores the last saved content', async () => {
    useAuth.mockReturnValue({ user: { ...user, role: 'Application Administrator' }, checkAuth: vi.fn() });
    const { container } = render(<Settings />);
    expect(screen.getByText('Role: Application Administrator')).toBeTruthy();
    await screen.findByText('Existing content');
    fireEvent.click(screen.getByRole('button', { name: 'Edit', exact: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel Login Content' }));
    expect(container.querySelector('[contenteditable="true"]')).toBeNull();
    expect(screen.getByText('Existing content')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Edit', exact: true }));
    let editor = container.querySelector('[contenteditable="true"]');
    editor.innerHTML = '<p>Saved content</p>';
    fireEvent.input(editor);
    fireEvent.click(screen.getByRole('button', { name: 'Save Login Content' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save Login Content' }).disabled).toBe(true));
    editor.innerHTML = '<p>Unsaved draft</p>';
    fireEvent.input(editor);
    fireEvent.click(screen.getByRole('button', { name: 'Live Login Preview' }));
    expect(screen.getByText('Unsaved draft')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel Login Content' }));
    expect(screen.getByText('Saved content')).toBeTruthy();
    expect(screen.queryByText('Unsaved draft')).toBeNull();
    expect(screen.getByRole('button', { name: 'Save Login Content' }).disabled).toBe(true);
    expect(axios.post).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Edit', exact: true }));
    editor = container.querySelector('[contenteditable="true"]');
    expect(editor.innerHTML).toBe('<p>Saved content</p>');
  });

  it('waits for an image upload before allowing cancel or preview', async () => {
    useAuth.mockReturnValue({ user: { ...user, role: 'Application Administrator' }, checkAuth: vi.fn() });
    let finishUpload;
    axios.post.mockImplementationOnce(() => new Promise(resolve => { finishUpload = resolve; }));
    document.execCommand = vi.fn(() => false);
    try {
      const { container } = render(<Settings />);
      await screen.findByText('Existing content');
      fireEvent.click(screen.getByRole('button', { name: 'Edit', exact: true }));
      const file = new File(['image'], 'picture.png', { type: 'image/png' });
      fireEvent.change(container.querySelector('input[type="file"]'), { target: { files: [file] } });
      await waitFor(() => expect(axios.post).toHaveBeenCalledWith('api/settings/images', expect.any(Object)));
      expect(screen.getByRole('button', { name: 'Cancel Login Content' }).disabled).toBe(true);
      expect(screen.getByRole('button', { name: 'Live Login Preview' }).disabled).toBe(true);
      expect(screen.getByRole('button', { name: 'Save Login Content' }).disabled).toBe(true);
      finishUpload({ data: { url: 'api/media/1' } });
      await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel Login Content' }).disabled).toBe(false));
      expect(screen.getByRole('button', { name: 'Save Login Content' }).disabled).toBe(false);
      fireEvent.click(screen.getByRole('button', { name: 'Cancel Login Content' }));
      expect(screen.getByText('Existing content')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Save Login Content' }).disabled).toBe(true);
    } finally {
      delete document.execCommand;
    }
  });
});
