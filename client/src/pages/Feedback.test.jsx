// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import axios from 'axios';
import Feedback from './Feedback';
import { useAuth } from '../context/AuthContext';

vi.mock('axios', () => ({
  default: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), isAxiosError: err => Boolean(err?.response) },
}));
vi.mock('../context/AuthContext', () => ({ useAuth: vi.fn() }));

const entries = [
  { id: 1, user_id: 7, user_name: 'Jane', user_is_admin: false, message: 'A suggestion', status: 'User Submitted', admin_unread: true, reply_count: 0, email_sent: true, created_at: '2026-01-01T00:00:00Z' },
  { id: 2, user_id: 7, user_name: 'Jane', user_is_admin: false, message: 'Withdrawn without replies', status: 'User Withdrawn', admin_unread: true, reply_count: 0, email_sent: true, created_at: '2026-01-01T00:00:00Z' },
  { id: 3, user_id: 7, user_name: 'Jane', user_is_admin: false, message: 'Withdrawn with replies', status: 'User Withdrawn', admin_unread: true, reply_count: 1, email_sent: true, created_at: '2026-01-01T00:00:00Z' },
];

beforeEach(() => {
  vi.resetAllMocks();
  useAuth.mockReturnValue({ user: { id: 3, email: 'admin@example.org', role: 'Application Administrator' }, checkAuth: vi.fn() });
  axios.get.mockImplementation(url => Promise.resolve({ data: url === 'api/feedback' ? entries : {
    replies: [{ id: 1, author_name: 'Cardiac Crusade Admin', is_admin: true, message: 'Can you clarify?', created_at: '2026-01-01T00:00:00Z' }],
  } }));
  axios.patch.mockResolvedValue({ data: {} });
  axios.post.mockResolvedValue({ data: {} });
});
afterEach(cleanup);

describe('feedback workflow', () => {
  it('shows contextual view help on click and dismisses it without changing filters', async () => {
    render(<MemoryRouter><Feedback /></MemoryRouter>);
    await screen.findByText('A suggestion');
    const help = screen.getByRole('button', { name: 'Feedback view help' });
    expect(help.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('tooltip')).toBeNull();
    fireEvent.click(help);
    expect(help.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('tooltip').textContent).toContain('Includes unread feedback in every state.');
    expect(screen.getByRole('tooltip').textContent).toContain('Expanded threads remain visible until closed when marked read.');
    fireEvent.click(screen.getByLabelText('Show unread only'));
    expect(screen.getByRole('tooltip').textContent).toContain('Includes all open feedback and unread feedback in other states.');
    expect(screen.getByRole('tooltip').textContent).not.toContain('Expanded threads');
    fireEvent.change(screen.getByLabelText('View'), { target: { value: 'Admin Approved' } });
    expect(screen.getByRole('tooltip').textContent).toContain('Shows only approved feedback. Both read and unread items are shown.');
    fireEvent.click(screen.getByLabelText('Show unread only'));
    expect(screen.getByRole('tooltip').textContent).toContain('Only unread items are shown.');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(help.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(screen.getByLabelText('View').value).toBe('Admin Approved');
    expect(screen.getByLabelText('Show unread only').checked).toBe(true);
    fireEvent.click(help);
    fireEvent.pointerDown(screen.getByLabelText('View'));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('shows view help on mouse hover and closes it on pointer leave', async () => {
    render(<MemoryRouter><Feedback /></MemoryRouter>);
    await screen.findByText('A suggestion');
    const help = screen.getByRole('button', { name: 'Feedback view help' });
    const over = new Event('pointerover', { bubbles: true });
    Object.defineProperty(over, 'pointerType', { value: 'mouse' });
    fireEvent(help.parentElement, over);
    expect(screen.getByRole('tooltip').textContent).toContain('Includes unread feedback in every state.');
    const out = new Event('pointerout', { bubbles: true });
    Object.defineProperty(out, 'pointerType', { value: 'mouse' });
    fireEvent(help.parentElement, out);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('includes unread withdrawals in the default view and lets admins inspect their threads', async () => {
    render(<MemoryRouter><Feedback /></MemoryRouter>);
    expect(await screen.findByText('Withdrawn with replies')).toBeTruthy();
    expect(screen.getByText('Withdrawn without replies')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'View user details' })).toHaveLength(3);
    const card = screen.getByText('Withdrawn with replies').parentElement;
    const toggle = within(card).getByRole('button', { name: 'Show replies (1)' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(await screen.findByText('Withdrawn feedback is read-only.')).toBeTruthy();
    expect(within(card).getByRole('button', { name: 'Hide replies (1)' }).getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Cardiac Crusade Admin')).toBeTruthy();
    expect(within(card).queryByRole('button', { name: 'Send reply' })).toBeNull();
  });

  it('opens the exact user in a dialog and preserves the feedback workflow after editing', async () => {
    let unread = true;
    let users = [
      { id: 8, name: 'Jane', email: 'other@example.org', role: 'Volunteer', roll_up_to_id: null, roll_up_to_email: null },
      { id: 7, name: 'Jane', email: 'jane@example.org', role: 'Volunteer', roll_up_to_id: null, roll_up_to_email: null },
    ];
    axios.get.mockImplementation(url => {
      if (url === 'api/users') return Promise.resolve({ data: users });
      if (url === 'api/feedback/1') {
        unread = false;
        return Promise.resolve({ data: { replies: [] } });
      }
      return Promise.resolve({ data: [{ ...entries[0], admin_unread: unread }] });
    });
    const Location = () => <span data-testid="location">{useLocation().pathname}</span>;
    render(<MemoryRouter initialEntries={['/feedback']}><Feedback /><Location /></MemoryRouter>);
    fireEvent.change(await screen.findByLabelText('View'), { target: { value: 'User Submitted' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Show replies (0)' }));
    await waitFor(() => expect(screen.getByText('Read')).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Reply or optional decision message'), { target: { value: 'Draft reply' } });
    const trigger = screen.getByRole('button', { name: 'View user details' });
    expect(axios.get).not.toHaveBeenCalledWith('api/users');
    fireEvent.click(trigger);
    const dialog = await screen.findByRole('dialog', { name: 'User Details' });
    expect(within(dialog).getByLabelText('Email').value).toBe('jane@example.org');
    expect(within(dialog).getByLabelText('Email').matches(':disabled')).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Edit' }));
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Discarded' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(within(dialog).getByLabelText('Name').value).toBe('Jane');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Edit' }));
    fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Janet' } });
    users = [users[0], { ...users[1], name: 'Janet' }];
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(within(dialog).getByLabelText('Name').matches(':disabled')).toBe(true));
    expect(axios.patch).toHaveBeenCalledWith('api/users/7', {
      email: 'jane@example.org', name: 'Janet', role: 'Volunteer', roll_up_to_id: null,
    });
    expect(within(dialog).getByLabelText('Name').value).toBe('Janet');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close user details' }));
    expect(screen.getByTestId('location').textContent).toBe('/feedback');
    expect(screen.getByLabelText('View').value).toBe('User Submitted');
    expect(screen.getByLabelText('Show unread only').checked).toBe(true);
    expect(screen.getByRole('button', { name: 'Hide replies (0)' })).toBeTruthy();
    expect(screen.getByLabelText('Reply or optional decision message').value).toBe('Draft reply');
    expect(document.activeElement).toBe(trigger);
  });

  it.each([
    ['is missing', () => Promise.resolve({ data: [] }), 'The requested user no longer exists.'],
    ['cannot be loaded', () => Promise.reject(new Error('Network error')), 'Failed to load user details.'],
  ])('reports when the selected user %s without leaving feedback', async (_label, loadUsers, expected) => {
    axios.get.mockImplementation(url => url === 'api/users' ? loadUsers() : Promise.resolve({ data: entries }));
    render(<MemoryRouter initialEntries={['/feedback']}><Feedback /></MemoryRouter>);
    fireEvent.click((await screen.findAllByRole('button', { name: 'View user details' }))[0]);
    expect((await screen.findByRole('alert')).textContent).toBe(expected);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('A suggestion')).toBeTruthy();
  });

  it('reports a saved user whose details cannot be refreshed', async () => {
    const user = { id: 7, name: 'Jane', email: 'jane@example.org', role: 'Volunteer', roll_up_to_id: null, roll_up_to_email: null };
    let userRequests = 0;
    axios.get.mockImplementation(url => {
      if (url === 'api/users') {
        userRequests++;
        return userRequests === 1 ? Promise.resolve({ data: [user] }) : Promise.reject(new Error('Network error'));
      }
      return Promise.resolve({ data: entries });
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      render(<MemoryRouter><Feedback /></MemoryRouter>);
      fireEvent.click((await screen.findAllByRole('button', { name: 'View user details' }))[0]);
      const dialog = await screen.findByRole('dialog', { name: 'User Details' });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Edit' }));
      fireEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
      expect((await screen.findByRole('alert')).textContent).toBe('User was saved, but the updated details could not be loaded.');
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.getByText('A suggestion')).toBeTruthy();
    } finally {
      log.mockRestore();
    }
  });

  it('retains a thread in an unread-only view when opening it marks it read', async () => {
    let firstUnread = true;
    axios.get.mockImplementation(url => {
      if (url === 'api/feedback/1') {
        firstUnread = false;
        return Promise.resolve({ data: { replies: [] } });
      }
      return Promise.resolve({ data: [
        { ...entries[0], admin_unread: firstUnread },
        entries[1],
        { ...entries[2], admin_unread: false },
      ] });
    });
    render(<MemoryRouter><Feedback /></MemoryRouter>);
    const unreadEntry = (await screen.findByText('A suggestion')).parentElement;
    expect(unreadEntry.classList.contains('feedback-entry-unread')).toBe(true);
    fireEvent.change(screen.getByLabelText('View'), { target: { value: 'User Submitted' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show replies (0)' }));
    await screen.findByRole('button', { name: 'Hide replies (0)' });
    await waitFor(() => expect(unreadEntry.classList.contains('feedback-entry-unread')).toBe(false));
    expect(screen.getByText('A suggestion')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hide replies (0)' }));
    expect(screen.queryByText('A suggestion')).toBeNull();
    fireEvent.change(screen.getByLabelText('View'), { target: { value: 'User Withdrawn' } });
    expect(screen.getByText('Withdrawn without replies')).toBeTruthy();
  });

  it('defaults to unread in every state and shows all open entries when unread-only is disabled', async () => {
    const all = [
      { ...entries[0], id: 1, message: 'Open read', admin_unread: false },
      { ...entries[0], id: 2, message: 'Open unread', admin_unread: true },
      ...['Admin Approved', 'Admin Rejected', 'User Withdrawn'].flatMap((status, i) => [
        { ...entries[0], id: 10 + i * 2, status, message: `${status} read`, admin_unread: false },
        { ...entries[0], id: 11 + i * 2, status, message: `${status} unread`, admin_unread: true },
      ]),
    ];
    axios.get.mockResolvedValue({ data: all });
    render(<MemoryRouter><Feedback /></MemoryRouter>);
    expect(await screen.findByText('Open unread')).toBeTruthy();
    expect(screen.getByLabelText('View').value).toBe('attention');
    expect(screen.getByLabelText('Show unread only').checked).toBe(true);
    for (const item of all) {
      expect(Boolean(screen.queryByText(item.message))).toBe(item.admin_unread);
    }
    fireEvent.click(screen.getByLabelText('Show unread only'));
    for (const item of all) {
      expect(Boolean(screen.queryByText(item.message))).toBe(item.status === 'User Submitted' || item.admin_unread);
    }
    fireEvent.change(screen.getByLabelText('View'), { target: { value: 'Admin Approved' } });
    expect(screen.getByText('Admin Approved read')).toBeTruthy();
    expect(screen.getByLabelText('Show unread only').checked).toBe(false);
    fireEvent.change(screen.getByLabelText('View'), { target: { value: 'attention' } });
    expect(screen.getByText('Open read')).toBeTruthy();
  });

  it.each([
    ['User Submitted', 'Open'],
    ['Admin Approved', 'Approved'],
    ['Admin Rejected', 'Rejected'],
    ['User Withdrawn', 'Withdrawn'],
  ])('filters the %s view to its state and honors the unread toggle', async (status, label) => {
    const all = [
      ...['User Submitted', 'Admin Approved', 'Admin Rejected', 'User Withdrawn'].flatMap((itemStatus, i) => [
        { ...entries[0], id: i * 2 + 1, status: itemStatus, message: `${itemStatus} read`, admin_unread: false },
        { ...entries[0], id: i * 2 + 2, status: itemStatus, message: `${itemStatus} unread`, admin_unread: true },
      ]),
    ];
    axios.get.mockResolvedValue({ data: all });
    render(<MemoryRouter><Feedback /></MemoryRouter>);
    await screen.findByText('User Submitted unread');
    const view = screen.getByLabelText('View');
    fireEvent.change(view, { target: { value: status } });
    expect(view.selectedOptions[0].textContent).toBe(label);
    for (const item of all) expect(Boolean(screen.queryByText(item.message))).toBe(item.status === status && item.admin_unread);
    fireEvent.click(screen.getByLabelText('Show unread only'));
    expect(screen.getByText(`${status} read`)).toBeTruthy();
    for (const item of all) expect(Boolean(screen.queryByText(item.message))).toBe(item.status === status);
  });

  it('keeps an unread finalized thread visible in the default view until closed', async () => {
    let unread = true;
    axios.get.mockImplementation(url => {
      if (url === 'api/feedback/1') {
        unread = false;
        return Promise.resolve({ data: { replies: [] } });
      }
      return Promise.resolve({ data: [{ ...entries[0], status: 'Admin Approved', admin_unread: unread }] });
    });
    render(<MemoryRouter><Feedback /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'Show replies (0)' }));
    await waitFor(() => expect(screen.getByText('Read')).toBeTruthy());
    expect(screen.getByText('A suggestion')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hide replies (0)' }));
    expect(screen.queryByText('A suggestion')).toBeNull();
  });

  it('keeps an unread open thread visible after it is marked read in the default view', async () => {
    let unread = true;
    axios.get.mockImplementation(url => {
      if (url === 'api/feedback/1') {
        unread = false;
        return Promise.resolve({ data: { replies: [] } });
      }
      return Promise.resolve({ data: [{ ...entries[0], admin_unread: unread }] });
    });
    render(<MemoryRouter><Feedback /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'Show replies (0)' }));
    await waitFor(() => expect(screen.getByText('Read')).toBeTruthy());
    expect(screen.getByText('A suggestion')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Hide replies (0)' }));
    expect(screen.queryByText('A suggestion')).toBeNull();
  });

  it('keeps a reopened thread accessible in the default unread-only view', async () => {
    let unread = true;
    let status = 'Admin Rejected';
    axios.get.mockImplementation(url => {
      if (url === 'api/feedback/1') {
        unread = false;
        return Promise.resolve({ data: { replies: [] } });
      }
      return Promise.resolve({ data: [{ ...entries[0], status, admin_unread: unread }] });
    });
    axios.patch.mockImplementation((_url, data) => {
      status = data.status;
      return Promise.resolve({ data: {} });
    });
    render(<MemoryRouter><Feedback /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'Show replies (0)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Reopen' }));
    expect(await screen.findByRole('button', { name: 'Approve' })).toBeTruthy();
    expect(screen.getByLabelText('View').value).toBe('attention');
    fireEvent.click(screen.getByRole('button', { name: 'Hide replies (0)' }));
    expect(screen.queryByText('A suggestion')).toBeNull();
  });

  it('sends an optional decision message and supports marking read entries unread', async () => {
    axios.get.mockImplementation(url => Promise.resolve({ data: url === 'api/feedback'
      ? [{ ...entries[0], admin_unread: false }]
      : { replies: [] } }));
    render(<MemoryRouter><Feedback /></MemoryRouter>);
    fireEvent.click(screen.getByLabelText('Show unread only'));
    fireEvent.click(await screen.findByRole('button', { name: 'Show replies (0)' }));
    fireEvent.change(await screen.findByLabelText('Reply or optional decision message'), { target: { value: 'Thanks' } });
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(axios.patch).toHaveBeenCalledWith('api/feedback/1', { status: 'Admin Approved', message: 'Thanks' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Mark unread' }).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Mark unread' }));
    await waitFor(() => expect(axios.patch).toHaveBeenCalledWith('api/feedback/1/read', { unread: true }));
  });

  it.each(['Admin Approved', 'Admin Rejected'])('reopens %s feedback before allowing a new decision', async (initialStatus) => {
    let status = initialStatus;
    axios.get.mockImplementation(url => Promise.resolve({ data: url === 'api/feedback'
      ? [{ ...entries[0], status, admin_unread: false }]
      : { replies: [] } }));
    axios.patch.mockImplementation((_url, data) => {
      status = data.status;
      return Promise.resolve({ data: {} });
    });
    render(<MemoryRouter><Feedback /></MemoryRouter>);
    fireEvent.click(screen.getByLabelText('Show unread only'));
    fireEvent.change(screen.getByLabelText('View'), { target: { value: initialStatus } });
    fireEvent.click(await screen.findByRole('button', { name: 'Show replies (0)' }));
    const text = await screen.findByLabelText('Reply or optional decision message');
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reject' })).toBeNull();
    fireEvent.change(text, { target: { value: 'Need more details' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reopen' }));
    await waitFor(() => expect(axios.patch).toHaveBeenCalledWith('api/feedback/1', {
      status: 'User Submitted', message: 'Need more details',
    }));
    expect(await screen.findByRole('button', { name: 'Approve' })).toBeTruthy();
    expect(screen.getByLabelText('View').value).toBe('User Submitted');
    expect(screen.getByRole('button', { name: 'Reject' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reopen' })).toBeNull();
  });

  it('keeps a reopened thread accessible when the unread-only filter is active', async () => {
    let status = 'Admin Rejected';
    let unread = true;
    axios.get.mockImplementation(url => {
      if (url === 'api/feedback/1') {
        unread = false;
        return Promise.resolve({ data: { replies: [] } });
      }
      return Promise.resolve({ data: [{ ...entries[0], status, admin_unread: unread }] });
    });
    axios.patch.mockImplementation((_url, data) => {
      status = data.status;
      return Promise.resolve({ data: {} });
    });
    render(<MemoryRouter><Feedback /></MemoryRouter>);
    await screen.findByText('A suggestion');
    fireEvent.change(screen.getByLabelText('View'), { target: { value: 'Admin Rejected' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show replies (0)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Reopen' }));
    expect(await screen.findByRole('button', { name: 'Approve' })).toBeTruthy();
    expect(screen.getByLabelText('View').value).toBe('User Submitted');
    expect(screen.getByLabelText('Show unread only').checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Hide replies (0)' }));
    expect(screen.queryByText('A suggestion')).toBeNull();
  });

  it('reports a saved reopen accurately if refreshing its replies fails', async () => {
    let status = 'Admin Rejected';
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      axios.get.mockImplementation(url => url === 'api/feedback'
        ? Promise.resolve({ data: [{ ...entries[0], status, admin_unread: false }] })
        : Promise.resolve({ data: { replies: [] } }));
      axios.patch.mockImplementation(() => {
        status = 'User Submitted';
        axios.get.mockImplementation(url => url === 'api/feedback'
          ? Promise.resolve({ data: [{ ...entries[0], status, admin_unread: false }] })
          : Promise.reject(new Error('Offline')));
        return Promise.resolve({ data: {} });
      });
      render(<MemoryRouter><Feedback /></MemoryRouter>);
      fireEvent.click(screen.getByLabelText('Show unread only'));
      fireEvent.change(screen.getByLabelText('View'), { target: { value: 'Admin Rejected' } });
      fireEvent.click(await screen.findByRole('button', { name: 'Show replies (0)' }));
      fireEvent.change(await screen.findByLabelText('Reply or optional decision message'), { target: { value: 'Reconsider' } });
      fireEvent.click(screen.getByRole('button', { name: 'Reopen' }));
      expect((await screen.findByRole('alert')).textContent).toContain('Your change was saved');
      expect(await screen.findByRole('button', { name: 'Approve' })).toBeTruthy();
      expect(screen.getByLabelText('Reply or optional decision message').value).toBe('');
    } finally { log.mockRestore(); }
  });

  it('lets admins mark an unread entry read without expanding its replies', async () => {
    let unread = true;
    axios.get.mockImplementation(url => Promise.resolve({ data: url === 'api/feedback'
      ? [{ ...entries[0], admin_unread: unread }] : { replies: [] } }));
    axios.patch.mockImplementation(() => { unread = false; return Promise.resolve({ data: {} }); });
    render(<MemoryRouter><Feedback /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'Mark read' }));
    await waitFor(() => expect(axios.patch).toHaveBeenCalledWith('api/feedback/1/read', { unread: false }));
    await waitFor(() => expect(screen.queryByText('A suggestion')).toBeNull());
    fireEvent.click(screen.getByLabelText('Show unread only'));
    expect(await screen.findByRole('button', { name: 'Mark unread' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show replies (0)' }).getAttribute('aria-expanded')).toBe('false');
    expect(axios.get).not.toHaveBeenCalledWith('api/feedback/1');
  });

  it('keeps another open thread and its reply draft when marking an entry unread', async () => {
    axios.get.mockImplementation(url => Promise.resolve({ data: url === 'api/feedback'
      ? [entries[0], { ...entries[2], status: 'User Submitted', admin_unread: false }] : { replies: [] } }));
    render(<MemoryRouter><Feedback /></MemoryRouter>);
    fireEvent.click(screen.getByLabelText('Show unread only'));
    fireEvent.click(await screen.findByRole('button', { name: 'Show replies (0)' }));
    const reply = await screen.findByLabelText('Reply or optional decision message');
    fireEvent.change(reply, { target: { value: 'Draft reply' } });
    fireEvent.click(screen.getByRole('button', { name: 'Mark unread' }));
    await waitFor(() => expect(axios.patch).toHaveBeenCalledWith('api/feedback/3/read', { unread: true }));
    expect(screen.getByLabelText('Reply or optional decision message').value).toBe('Draft reply');
    expect(screen.getByRole('button', { name: 'Hide replies (0)' }).getAttribute('aria-expanded')).toBe('true');
  });

  it('requires confirmation to withdraw and displays reply failures', async () => {
    useAuth.mockReturnValue({ user: { id: 7, role: 'Volunteer' } });
    axios.get.mockImplementation(url => Promise.resolve({ data: url === 'api/feedback' ? [entries[0]] : { replies: [] } }));
    axios.post.mockRejectedValueOnce({ response: { data: { message: 'Reply limit reached. Please try again later.' } } });
    render(<MemoryRouter><Feedback /></MemoryRouter>);
    expect(screen.queryByLabelText('Show unread only')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Feedback view help' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Show replies (0)' }));
    fireEvent.change(await screen.findByLabelText('Reply'), { target: { value: 'Details' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Reply limit reached');
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(axios.post).not.toHaveBeenCalledWith('api/feedback/1/withdraw');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm withdrawal' }));
    await waitFor(() => expect(axios.post).toHaveBeenCalledWith('api/feedback/1/withdraw'));
  });
});
