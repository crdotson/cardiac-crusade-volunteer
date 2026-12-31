import { useState, type FC, type FormEvent } from 'react';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';

export interface ManagedUser {
  id: number;
  email: string;
  name: string | null;
  role: string;
  roll_up_to_id: number | null;
  roll_up_to_email: string | null;
  last_login?: string | null;
  created_at?: string | null;
}

interface Props {
  target: ManagedUser;
  users: ManagedUser[];
  initialEdit: boolean;
  refreshUsers: () => Promise<ManagedUser[] | null>;
  onClose: () => void;
  onSaveStart: () => void;
  onSaved: () => void;
  onRefreshFailed: () => void;
}

const UserDetailsDialog: FC<Props> = ({ target, users, initialEdit, refreshUsers, onClose, onSaveStart, onSaved, onRefreshFailed }) => {
  const { user: currentUser, checkAuth } = useAuth();
  const [savedUser, setSavedUser] = useState(target);
  const [editingUser, setEditingUser] = useState(target);
  const [isEditing, setIsEditing] = useState(initialEdit);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');

  const handleUpdate = async (e: FormEvent) => {
    e.preventDefault();
    if (!isEditing || isSaving) return;
    setError('');
    onSaveStart();
    setIsSaving(true);
    try {
      let supervisorId = editingUser.roll_up_to_id;
      if (editingUser.roll_up_to_email?.trim()) {
        const supervisorEmail = editingUser.roll_up_to_email.trim();
        if (supervisorEmail === currentUser?.email) {
          supervisorId = currentUser.id;
        } else {
          const supervisor = users.find(user => user.email === supervisorEmail);
          if (!supervisor) {
            setError('Supervisor email not found in your user list');
            return;
          }
          supervisorId = supervisor.id;
        }
      } else {
        supervisorId = null;
      }

      await axios.patch(`api/users/${editingUser.id}`, {
        email: editingUser.email,
        name: editingUser.name,
        role: editingUser.role,
        roll_up_to_id: supervisorId,
      });
      onSaved();
      const refreshedUsers = await refreshUsers();
      const updated = refreshedUsers?.find(user => user.id === editingUser.id);
      if (updated) {
        setSavedUser(updated);
        setEditingUser(updated);
        setIsEditing(false);
      } else {
        onClose();
        onRefreshFailed();
      }
      if (editingUser.id === currentUser?.id) await checkAuth();
    } catch (err) {
      setError(axios.isAxiosError(err) && typeof err.response?.data?.message === 'string'
        ? err.response.data.message : 'Failed to update user');
    } finally {
      setIsSaving(false);
    }
  };

  const roles = currentUser?.role === 'Application Administrator'
    ? ['Application Administrator', 'City Coordinator', 'Volunteer leader', 'Volunteer']
    : currentUser?.role === 'City Coordinator' ? ['City Coordinator', 'Volunteer leader', 'Volunteer'] : [editingUser.role];
  const supervisors = users.filter(user => user.role !== 'Volunteer' && user.id !== editingUser.id)
    .map(user => ({ email: user.email, name: user.name, role: user.role }));
  if (currentUser && currentUser.role !== 'Volunteer' && currentUser.id !== editingUser.id &&
      !supervisors.some(user => user.email === currentUser.email)) {
    supervisors.push({ email: currentUser.email, name: null, role: currentUser.role });
  }
  if (editingUser.roll_up_to_email && !supervisors.some(user => user.email === editingUser.roll_up_to_email)) {
    supervisors.push({ email: editingUser.roll_up_to_email, name: 'Current Supervisor', role: 'Unknown' });
  }

  return (
    <div className="modal-overlay">
      <div className="card modal-content" role="dialog" aria-modal="true" aria-labelledby="user-dialog-title" style={{ maxWidth: '600px', width: '90%' }}>
        <button type="button" className="close-btn" aria-label="Close user details" disabled={isSaving} onClick={onClose} autoFocus>&times;</button>
        <h2 id="user-dialog-title" style={{ color: 'var(--primary-color)' }}>{isEditing ? 'Edit User' : 'User Details'}</h2>
        {error && <div className="error-message" role="alert">{error}</div>}
        <form onSubmit={handleUpdate}>
          <fieldset disabled={!isEditing || isSaving} className="settings-fields">
            <div style={{ marginBottom: '1rem' }}>
              <label htmlFor="user-detail-email">Email</label>
              <input id="user-detail-email" type="email" value={editingUser.email}
                onChange={e => setEditingUser({ ...editingUser, email: e.target.value })} required />
            </div>
            <div style={{ marginBottom: '1rem' }}>
              <label htmlFor="user-detail-name">Name</label>
              <input id="user-detail-name" type="text" value={editingUser.name || ''}
                onChange={e => setEditingUser({ ...editingUser, name: e.target.value })} />
            </div>
            <div style={{ marginBottom: '1rem' }}>
              <label htmlFor="user-detail-role">Role</label>
              <select id="user-detail-role" value={editingUser.role} disabled={currentUser?.role === 'Volunteer leader'}
                onChange={e => setEditingUser({ ...editingUser, role: e.target.value })}>
                {roles.map(role => <option key={role} value={role}>{role}</option>)}
              </select>
            </div>
            <div style={{ marginBottom: '1.5rem' }}>
              <label htmlFor="user-detail-supervisor">Rolls Up To (Supervisor)</label>
              <select id="user-detail-supervisor" value={editingUser.roll_up_to_email || ''}
                onChange={e => setEditingUser({ ...editingUser, roll_up_to_email: e.target.value })}>
                <option value="">None / Unassigned</option>
                {supervisors.map(user => <option key={user.email} value={user.email}>
                  {user.name ? `${user.name} (${user.email})` : user.email} - {user.role}
                </option>)}
              </select>
            </div>
          </fieldset>
          <div style={{ display: 'flex', gap: '1rem', justifyContent: 'flex-end' }}>
            {isEditing ? <>
              <button type="button" className="secondary" disabled={isSaving} onClick={() => {
                setEditingUser(savedUser);
                setIsEditing(false);
                setError('');
              }}>Cancel</button>
              <button type="submit" className="primary" disabled={isSaving}>{isSaving ? 'Saving...' : 'Save Changes'}</button>
            </> : <button type="button" className="secondary" onClick={() => setIsEditing(true)}>Edit</button>}
          </div>
        </form>
      </div>
    </div>
  );
};

export default UserDetailsDialog;
