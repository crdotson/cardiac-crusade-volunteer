// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import axios from 'axios';
import { startRegistration } from '@simplewebauthn/browser';
import ForgotPassword from './ForgotPassword';

vi.mock('axios', () => ({
  default: { post: vi.fn(), isAxiosError: (err) => Boolean(err?.response) },
}));
vi.mock('@simplewebauthn/browser', () => ({ startRegistration: vi.fn() }));

beforeEach(() => {
  vi.resetAllMocks();
  axios.post.mockImplementation((url) => {
    if (url === 'api/auth/forgot-password') return Promise.resolve({ data: { message: 'If an account exists, a recovery code will be sent.' } });
    if (url === 'api/auth/verify-otp') return Promise.resolve({ data: { resetToken: 'recovery-token' } });
    return Promise.resolve({ data: {} });
  });
  startRegistration.mockResolvedValue({ id: 'new-passkey' });
});
afterEach(cleanup);

async function enterRecovery() {
  render(<MemoryRouter><ForgotPassword /></MemoryRouter>);
  fireEvent.change(screen.getByLabelText('Email', { selector: 'input' }), { target: { value: 'person@example.org' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send OTP' }));
  await screen.findByText('If an account exists, a recovery code will be sent.');
  fireEvent.change(screen.getByLabelText('OTP', { selector: 'input' }), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Verify OTP' }));
  await screen.findByRole('button', { name: 'Set a Password' });
}

describe('account recovery', () => {
  it('lets a user set a password after the code without knowing the old password', async () => {
    await enterRecovery();
    fireEvent.click(screen.getByRole('button', { name: 'Set a Password' }));
    fireEvent.change(screen.getByLabelText('New Password'), { target: { value: 'new-password' } });
    fireEvent.change(screen.getByLabelText('Confirm New Password'), { target: { value: 'mismatch' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Password' }));
    expect(await screen.findByText('New passwords do not match')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Confirm New Password'), { target: { value: 'new-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Password' }));
    await waitFor(() => expect(axios.post).toHaveBeenCalledWith('api/auth/reset-password', { token: 'recovery-token', newPassword: 'new-password' }));
    expect(await screen.findByText('Password saved. You can now sign in.')).toBeTruthy();
  });

  it('lets a user recover with a passkey instead of a password', async () => {
    await enterRecovery();
    fireEvent.click(screen.getByRole('button', { name: 'Add a Passkey' }));
    await waitFor(() => expect(axios.post).toHaveBeenCalledWith('api/auth/recovery-passkey-verify', { token: 'recovery-token', body: { id: 'new-passkey' } }));
    expect(await screen.findByText('Passkey added. You can now sign in.')).toBeTruthy();
    expect(axios.post).not.toHaveBeenCalledWith('api/auth/reset-password', expect.anything());
  });
});
