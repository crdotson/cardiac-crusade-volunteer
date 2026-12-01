// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import axios from 'axios';
import { startAuthentication } from '@simplewebauthn/browser';
import Login from './Login';

vi.mock('axios', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ login: vi.fn(), checkAuth: vi.fn().mockResolvedValue(true) }) }));
vi.mock('@simplewebauthn/browser', () => ({ startAuthentication: vi.fn() }));

beforeEach(() => {
  vi.resetAllMocks();
  axios.get.mockResolvedValue({ data: {} });
  axios.post.mockImplementation(url => Promise.resolve({ data: url.endsWith('login-verify') ? { verified: true } : {} }));
  startAuthentication.mockResolvedValue({ id: 'passkey' });
});
afterEach(cleanup);

describe('passkey login', () => {
  it.each([
    ['', undefined],
    ['Person@Example.org', 'person@example.org'],
  ])('uses the optional account email for passkey authentication', async (email, expected) => {
    render(<MemoryRouter><Login /></MemoryRouter>);
    if (email) fireEvent.change(screen.getByLabelText('Email'), { target: { value: email } });
    fireEvent.click(screen.getByRole('button', { name: 'Use a Passkey / FaceID' }));
    await waitFor(() => expect(axios.post).toHaveBeenCalledWith('api/auth/fido2/login-verify', { email: expected, body: { id: 'passkey' } }));
    expect(axios.post).toHaveBeenCalledWith('api/auth/fido2/login-options', { email: expected });
  });
});
