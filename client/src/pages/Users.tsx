import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { useAuth } from '../context/AuthContext';
import Papa from 'papaparse';
import { useLocation } from 'react-router-dom';
import UserDetailsDialog, { type ManagedUser as User } from '../components/UserDetailsDialog';

const Users: React.FC = () => {
  const [users, setUsers] = useState<User[]>([]);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('Volunteer');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [importData, setImportData] = useState<any[]>([]);
  const [showPreview, setShowPreview] = useState(false);
  const [userDialog, setUserDialog] = useState<{ target: User; edit: boolean } | null>(null);
  const { user: currentUser } = useAuth();
  const location = useLocation();

  const openUser = (target: User, edit: boolean) => {
    setUserDialog({ target, edit });
  };

  const fetchUsers = async (targetId?: string | null) => {
    try {
      const res = await axios.get<User[]>('api/users');
      setUsers(res.data);
      if (targetId && currentUser?.role === 'Application Administrator') {
        const target = res.data.find((item: User) => String(item.id) === targetId);
        if (target) openUser(target, false);
        else setError('The requested user no longer exists.');
      }
      return res.data;
    } catch (err: any) {
      setError('Failed to fetch users');
      return null;
    }
  };

  const formatDateTime = (dateStr: string | null | undefined): string => {
    if (!dateStr) return 'Never';
    const date = new Date(dateStr);
    if (isNaN(date.getTime())) return 'Never';
    return date.toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true
    });
  };

  useEffect(() => {
    fetchUsers(new URLSearchParams(location.search).get('userId'));
  }, []);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      await axios.post('api/users', { email, name, password, role });
      setMessage('User created successfully');
      setEmail('');
      setName('');
      setPassword('');
      fetchUsers();
    } catch (err: any) {
      setError(err.response?.data?.message || 'Failed to create user');
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      Papa.parse(file, {
        header: false,
        skipEmptyLines: true,
        complete: (results) => {
          const rows = results.data as string[][];
          if (rows.length === 0) return;

          let data: any[] = [];
          const firstRow = rows[0];
          
          // Detection: check if any cell in the first row contains "email" (case-insensitive)
          const hasHeader = firstRow.some(cell => 
            cell && typeof cell === 'string' && cell.toLowerCase().includes('email')
          );

          if (hasHeader) {
            const headers = firstRow.map(h => (h || '').toLowerCase().trim());
            const emailIdx = headers.findIndex(h => h.includes('email'));
            const nameIdx = headers.findIndex(h => h.includes('name'));
            const roleIdx = headers.findIndex(h => h.includes('role'));
            const supervisorIdx = headers.findIndex(h => 
              h.includes('rolls up to') || h.includes('supervisor') || h.includes('rolls_up_to')
            );

            data = rows.slice(1).map(row => ({
              email: emailIdx !== -1 ? row[emailIdx] || '' : '',
              name: nameIdx !== -1 ? row[nameIdx] || '' : '',
              role: roleIdx !== -1 ? row[roleIdx] || 'Volunteer' : 'Volunteer',
              rolls_up_to_email: supervisorIdx !== -1 ? row[supervisorIdx] || '' : ''
            }));
          } else {
            // No headers: Map by index
            data = rows.map(row => {
              const values = Object.values(row).filter(v => v !== null && v !== undefined && String(v).trim() !== '');
              if (values.length === 1) {
                return { 
                  email: values[0], 
                  name: '', 
                  role: 'Volunteer', 
                  rolls_up_to_email: '' 
                };
              }
              return {
                email: row[0] || '',
                name: row[1] || '',
                role: row[2] || 'Volunteer',
                rolls_up_to_email: row[3] || ''
              };
            });
          }

          // Ensure email is present and default role to Volunteer if missing
          const finalData = data
            .filter(u => u.email && u.email.trim() !== '')
            .map(u => ({
              ...u,
              role: u.role || 'Volunteer'
            }));

          setImportData(finalData);
          setShowPreview(true);
        }
      });
    }
  };

  const handleBulkImport = async () => {
    try {
      await axios.post('api/users/bulk', { users: importData });
      setMessage('Bulk import successful');
      setShowPreview(false);
      setImportData([]);
      fetchUsers();
    } catch (err: any) {
      setError('Bulk import failed');
    }
  };

  const getAvailableRoles = () => {
    if (currentUser?.role === 'Application Administrator') {
      return ['Application Administrator', 'City Coordinator', 'Volunteer leader', 'Volunteer'];
    }
    if (currentUser?.role === 'City Coordinator') {
      return ['Volunteer leader', 'Volunteer'];
    }
    if (currentUser?.role === 'Volunteer leader') {
      return ['Volunteer'];
    }
    return [];
  };

  return (
    <div className="container">
      <div className="card" style={{ marginBottom: '2rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
          <h2 style={{ color: 'var(--primary-color)', margin: 0 }}>Create User</h2>
          {(currentUser?.role === 'Application Administrator' || currentUser?.role === 'City Coordinator') && (
            <div>
              <input 
                type="file" 
                accept=".csv" 
                style={{ display: 'none' }} 
                id="csv-upload" 
                onChange={handleFileChange} 
              />
              <label htmlFor="csv-upload" className="button secondary" style={{ cursor: 'pointer' }}>
                Bulk Import Users
              </label>
            </div>
          )}
        </div>
        {error && <div className="error-message">{error}</div>}
        {message && <div className="success-message">{message}</div>}
        <form onSubmit={handleCreateUser} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem', alignItems: 'end' }}>
          <div>
            <label>Email</label>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </div>
          <div>
            <label>Name</label>
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <label>Password</label>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          </div>
          <div>
            <label>Role</label>
            <select value={role} onChange={(e) => setRole(e.target.value)}>
              {getAvailableRoles().map(r => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </div>
          <button type="submit" className="primary" style={{ marginBottom: '1rem' }}>Create User</button>
        </form>
      </div>

      <div className="card">
        <h2 style={{ color: 'var(--primary-color)' }}>Users</h2>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
            <thead>
              <tr style={{ borderBottom: '2px solid var(--light-gray)' }}>
                <th style={{ padding: '1rem' }}>Email</th>
                <th style={{ padding: '1rem' }}>Name</th>
                <th style={{ padding: '1rem' }}>Role</th>
                <th style={{ padding: '1rem' }}>Rolls Up To</th>
                <th style={{ padding: '1rem' }}>Last Login</th>
                <th style={{ padding: '1rem' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.map(u => (
                <tr key={u.id} style={{ borderBottom: '1px solid var(--light-gray)' }}>
                  <td style={{ padding: '1rem' }}>{u.email}</td>
                  <td style={{ padding: '1rem' }}>{u.name || <span style={{ color: 'var(--gray)', fontStyle: 'italic' }}>N/A</span>}</td>
                  <td style={{ padding: '1rem' }}>{u.role}</td>
                  <td style={{ padding: '1rem' }}>
                    {u.roll_up_to_email || <span style={{ color: 'var(--gray)', fontStyle: 'italic' }}>N/A</span>}
                  </td>
                  <td style={{ padding: '1rem', whiteSpace: 'nowrap' }}>
                    {u.last_login ? (
                      formatDateTime(u.last_login)
                    ) : (
                      <span style={{ color: 'var(--gray)', fontStyle: 'italic' }}>Never</span>
                    )}
                  </td>
                  <td style={{ padding: '1rem' }}>
                    <button className="button secondary small" onClick={() => openUser(u, true)}>Edit</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {showPreview && (
        <div className="modal-overlay">
          <div className="card modal-content" style={{ maxWidth: '800px', width: '90%' }}>
            <button className="close-btn" onClick={() => setShowPreview(false)}>&times;</button>
            <h2 style={{ color: 'var(--primary-color)' }}>Preview Users for Import</h2>
            <div style={{ maxHeight: '400px', overflowY: 'auto', marginBottom: '1.5rem' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr>
                    <th>Email</th>
                    <th>Name</th>
                    <th>Role</th>
                    <th>Rolls Up To</th>
                  </tr>
                </thead>
                <tbody>
                  {importData.map((u, i) => (
                    <tr key={i}>
                      <td>{u.email}</td>
                      <td>{u.name || <span style={{ color: 'var(--gray)', fontStyle: 'italic' }}>N/A</span>}</td>
                      <td>{u.role}</td>
                      <td>{u.rolls_up_to_email || <span style={{ color: 'var(--gray)', fontStyle: 'italic' }}>N/A</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div style={{ display: 'flex', gap: '1rem', justifyContent: 'flex-end' }}>
              <button className="secondary" onClick={() => setShowPreview(false)}>Cancel</button>
              <button className="primary" onClick={handleBulkImport}>Import {importData.length} Users</button>
            </div>
          </div>
        </div>
      )}

      {userDialog && <UserDetailsDialog
        target={userDialog.target} users={users} initialEdit={userDialog.edit}
        refreshUsers={() => fetchUsers()} onClose={() => setUserDialog(null)}
        onSaveStart={() => { setError(''); setMessage(''); }}
        onSaved={() => setMessage('User updated successfully')}
        onRefreshFailed={() => setError('User was saved, but the updated details could not be loaded.')}
      />}
    </div>
  );
};

export default Users;
