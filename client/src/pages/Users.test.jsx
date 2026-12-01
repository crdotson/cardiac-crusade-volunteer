// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import axios from 'axios';
import Users from './Users';
import { useAuth } from '../context/AuthContext';

vi.mock('axios', () => ({ default: { get: vi.fn(), patch: vi.fn(), isAxiosError: err => Boolean(err?.response) } }));
vi.mock('../context/AuthContext', () => ({ useAuth: vi.fn() }));
const users = [
  { id: 7, name: 'Jane', email: 'one@example.org', role: 'Volunteer', roll_up_to_id: null, roll_up_to_email: null },
  { id: 8, name: 'Jane', email: 'two@example.org', role: 'Volunteer', roll_up_to_id: null, roll_up_to_email: null },
];

beforeEach(() => {
  vi.resetAllMocks();
  useAuth.mockReturnValue({ user: { id: 1, email: 'admin@example.org', role: 'Application Administrator' }, checkAuth: vi.fn() });
  axios.get.mockResolvedValue({ data: users });
  axios.patch.mockResolvedValue({ data: { success: true } });
});
afterEach(cleanup);

it('opens the exact linked user in view mode and cancels edits without saving', async () => {
  render(<MemoryRouter initialEntries={['/users?userId=8']}><Users /></MemoryRouter>);
  const dialog = await screen.findByRole('dialog', { name: 'User Details' });
  const email = within(dialog).getByLabelText('Email');
  expect(email.value).toBe('two@example.org');
  expect(email.matches(':disabled')).toBe(true);
  expect(within(dialog).getByLabelText('Role').matches(':disabled')).toBe(true);
  fireEvent.click(within(dialog).getByRole('button', { name: 'Edit' }));
  expect(email.matches(':disabled')).toBe(false);
  fireEvent.change(email, { target: { value: 'changed@example.org' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(within(dialog).getByLabelText('Email').value).toBe('two@example.org');
  expect(within(dialog).getByLabelText('Email').matches(':disabled')).toBe(true);
  expect(axios.patch).not.toHaveBeenCalled();
});

it('saves edits and returns to view mode with refreshed values', async () => {
  render(<MemoryRouter initialEntries={['/users?userId=8']}><Users /></MemoryRouter>);
  const dialog = await screen.findByRole('dialog', { name: 'User Details' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Edit' }));
  fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: 'Janet' } });
  axios.get.mockResolvedValue({ data: [users[0], { ...users[1], name: 'Janet' }] });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
  await waitFor(() => expect(axios.patch).toHaveBeenCalledWith('api/users/8', {
    email: 'two@example.org', name: 'Janet', role: 'Volunteer', roll_up_to_id: null,
  }));
  await screen.findByRole('dialog', { name: 'User Details' });
  expect(within(dialog).getByLabelText('Name').value).toBe('Janet');
  expect(within(dialog).getByLabelText('Name').matches(':disabled')).toBe(true);
});

it('keeps unsaved edits and shows errors inside the dialog on failure', async () => {
  axios.patch.mockRejectedValue({ response: { data: { message: 'Email is already in use' } } });
  render(<MemoryRouter initialEntries={['/users?userId=8']}><Users /></MemoryRouter>);
  const dialog = await screen.findByRole('dialog', { name: 'User Details' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Edit' }));
  fireEvent.change(within(dialog).getByLabelText('Email'), { target: { value: 'changed@example.org' } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
  expect((await within(dialog).findByRole('alert')).textContent).toBe('Email is already in use');
  expect(within(dialog).getByLabelText('Email').value).toBe('changed@example.org');
  expect(within(dialog).getByLabelText('Email').matches(':disabled')).toBe(false);
});

it('preserves direct edit from the users table', async () => {
  render(<MemoryRouter><Users /></MemoryRouter>);
  const row = (await screen.findByText('two@example.org')).closest('tr');
  fireEvent.click(within(row).getByRole('button', { name: 'Edit' }));
  const dialog = screen.getByRole('dialog', { name: 'Edit User' });
  expect(within(dialog).getByLabelText('Email').value).toBe('two@example.org');
  expect(within(dialog).getByLabelText('Email').matches(':disabled')).toBe(false);
});
