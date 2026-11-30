import React from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { HelpCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

const Navbar: React.FC = () => {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const isActive = (path: string) => location.pathname === path ? 'active' : '';

  const getTimeBasedGreeting = (): string => {
    const hour = new Date().getHours();
    if (hour < 12) return 'Good Morning';
    if (hour < 18) return 'Good Afternoon';
    return 'Good Evening';
  };

  if (!user) return null;

  const canViewUsers = ['Application Administrator', 'City Coordinator', 'Volunteer leader'].includes(user.role);
  const displayName = user.name ? user.name.split(' ')[0] : user.email.split('@')[0];

  return (
    <nav className="nav-bar">
      <div className="nav-top">
        <div className="nav-brand">
          <h2 className="brand-title">Cardiac Crusade</h2>
        </div>

        <div className="nav-user-controls">
          <span className="user-email">{user.email}</span>
          <span className="user-role">({user.role})</span>
          <Link to="/feedback" title="Feedback" aria-label="Feedback" className="settings-link" style={{ display: 'flex', alignItems: 'center', textDecoration: 'none', color: 'var(--primary-color)' }}>
            <HelpCircle size={20} />
          </Link>
          <Link to="/settings" title={`Settings (v${typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : ''})`} className="settings-link" style={{ display: 'flex', alignItems: 'center', gap: '4px', textDecoration: 'none' }}>
            <span style={{ fontSize: '1.2rem' }}>⚙️</span>
          </Link>
          <button onClick={handleLogout} className="secondary logout-button" title="Logout">
            <span className="logout-text">Logout</span>
            <span className="logout-icon" style={{ display: 'none' }}>⏻</span>
          </button>
        </div>
      </div>

      <ul className="nav-links">
        {canViewUsers && (
          <li>
            <Link to="/users" className={isActive('/users')}>Users</Link>
          </li>
        )}
        <li>
          <Link to="/map" className={isActive('/map')}>Map</Link>
        </li>
        <li>
          <Link to="/list" className={isActive('/list')}>List</Link>
        </li>
        <li>
          <Link to="/reporting" className={isActive('/reporting')}>Reporting</Link>
        </li>
        <li id="navbar-actions" style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <span style={{ fontSize: '0.95rem', color: 'var(--gray)', whiteSpace: 'nowrap', marginRight: '1rem' }}>
            {getTimeBasedGreeting()}, {displayName}
          </span>
        </li>
      </ul>
    </nav>
  );
};

export default Navbar;
