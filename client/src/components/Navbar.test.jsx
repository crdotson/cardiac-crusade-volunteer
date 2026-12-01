// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import axios from 'axios';
import Navbar from './Navbar';
import Feedback from '../pages/Feedback';
import { useAuth } from '../context/AuthContext';
import { FEEDBACK_CHANGED } from '../utils/feedback-events';

vi.mock('axios', () => ({
  default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), isAxiosError: err => Boolean(err?.response) },
}));
vi.mock('../context/AuthContext', () => ({ useAuth: vi.fn() }));
const admin = { id: 1, name: 'Admin', email: 'admin@example.test', role: 'Application Administrator' };

beforeEach(() => {
  vi.resetAllMocks();
  useAuth.mockReturnValue({ user: admin });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('unread feedback indicator', () => {
  it('updates immediately when a feedback item is marked read', async () => {
    let unread = true;
    const entry = { id: 1, user_id: 7, user_name: 'Jane', user_is_admin: false, message: 'A suggestion', status: 'User Submitted', reply_count: 0, email_sent: true, created_at: '2026-01-01T00:00:00Z' };
    axios.get.mockImplementation(url => Promise.resolve({ data: url === 'api/feedback/unread-count'
      ? { count: unread ? 1 : 0 } : [{ ...entry, admin_unread: unread }] }));
    axios.patch.mockImplementation(() => { unread = false; return Promise.resolve({ data: {} }); });
    render(<MemoryRouter><Navbar /><Feedback /></MemoryRouter>);
    expect(await screen.findByRole('link', { name: 'Feedback (1 unread)' })).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Mark read' }));
    await waitFor(() => expect(screen.getByRole('link', { name: 'Feedback' })).toBeTruthy());
    expect(screen.queryByRole('link', { name: 'Feedback (1 unread)' })).toBeNull();
  });

  it('refreshes periodically and cleans up its timer', async () => {
    vi.useFakeTimers();
    axios.get.mockResolvedValueOnce({ data: { count: 2 } }).mockResolvedValueOnce({ data: { count: 3 } });
    const { unmount } = render(<MemoryRouter><Navbar /></MemoryRouter>);
    await act(async () => {});
    expect(screen.getByRole('link', { name: 'Feedback (2 unread)' })).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
    expect(screen.getByRole('link', { name: 'Feedback (3 unread)' })).toBeTruthy();
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('shows an unavailable indicator on failure and recovers on refresh', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      axios.get.mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce({ data: { count: 101 } });
      render(<MemoryRouter><Navbar /></MemoryRouter>);
      expect(await screen.findByRole('link', { name: 'Feedback (unread count unavailable)' })).toBeTruthy();
      act(() => window.dispatchEvent(new Event(FEEDBACK_CHANGED)));
      const link = await screen.findByRole('link', { name: 'Feedback (101 unread)' });
      expect(link.textContent).toBe('99+');
    } finally { consoleError.mockRestore(); }
  });

  it('does not request or display an unread count for regular users', async () => {
    useAuth.mockReturnValue({ user: { ...admin, role: 'Volunteer' } });
    render(<MemoryRouter><Navbar /></MemoryRouter>);
    expect(screen.getByRole('link', { name: 'Feedback' })).toBeTruthy();
    expect(axios.get).not.toHaveBeenCalled();
  });
});
