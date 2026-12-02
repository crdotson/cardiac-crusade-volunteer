import { useState, useEffect, useRef, type FC, type FormEvent } from 'react';
import axios from 'axios';
import { ChevronDown, ChevronRight, HelpCircle } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { FEEDBACK_CHANGED } from '../utils/feedback-events';
import UserDetailsDialog, { type ManagedUser } from '../components/UserDetailsDialog';

interface FeedbackEntry {
  id: number;
  user_id: number | null;
  user_name: string | null;
  user_is_admin: boolean;
  message: string;
  status: 'User Submitted' | 'User Withdrawn' | 'Admin Approved' | 'Admin Rejected';
  admin_unread?: boolean;
  email_sent?: boolean;
  email_error?: string | null;
  reply_count: number;
  created_at: string;
}

interface Reply {
  id: number;
  author_name: string | null;
  is_admin: boolean;
  message: string;
  created_at: string;
}

const feedbackViews = [
  { value: 'attention', label: 'Open + Any Unread' },
  { value: 'User Submitted', label: 'Open' },
  { value: 'Admin Approved', label: 'Approved' },
  { value: 'Admin Rejected', label: 'Rejected' },
  { value: 'User Withdrawn', label: 'Withdrawn' },
] as const;
type FeedbackView = typeof feedbackViews[number]['value'];

const viewDescriptions: Record<Exclude<FeedbackView, 'attention'>, string> = {
  'User Submitted': 'Shows only open feedback.',
  'Admin Approved': 'Shows only approved feedback.',
  'Admin Rejected': 'Shows only rejected feedback.',
  'User Withdrawn': 'Shows only withdrawn feedback.',
};

const FeedbackViewHelp: FC<{ view: FeedbackView; unreadOnly: boolean; retainedThread: boolean }> = ({ view, unreadOnly, retainedThread }) => {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const helpRef = useRef<HTMLSpanElement>(null);
  const visible = hovered || pinned;

  useEffect(() => {
    if (!visible) return;
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !helpRef.current?.contains(event.target)) {
        setHovered(false);
        setPinned(false);
      }
    };
    const dismissEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setHovered(false);
        setPinned(false);
      }
    };
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('keydown', dismissEscape);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('keydown', dismissEscape);
    };
  }, [visible]);

  const description = view === 'attention'
    ? unreadOnly ? 'Includes unread feedback in every state.' : 'Includes all open feedback and unread feedback in other states.'
    : `${viewDescriptions[view]} ${unreadOnly ? 'Only unread items are shown.' : 'Both read and unread items are shown.'}`;

  return (
    <span ref={helpRef} onPointerEnter={e => { if (e.pointerType === 'mouse') setHovered(true); }}
      onPointerLeave={e => { if (e.pointerType === 'mouse') setHovered(false); }}>
      <button type="button" className="feedback-view-help-button" aria-label="Feedback view help"
        aria-expanded={visible} aria-controls="feedback-view-help" aria-describedby={visible ? 'feedback-view-help' : undefined}
        onFocus={e => { if (e.currentTarget.matches(':focus-visible')) setHovered(true); }}
        onBlur={() => { setHovered(false); setPinned(false); }}
        onClick={() => {
          if (pinned) setHovered(false);
          setPinned(!pinned);
        }}>
        <HelpCircle size={20} aria-hidden="true" />
      </button>
      <span id="feedback-view-help" role="tooltip" className="feedback-view-help-popover" hidden={!visible}>
        {description}
        {(unreadOnly || retainedThread) && <> Expanded threads remain visible until closed when marked read.</>}
      </span>
    </span>
  );
};

const errorMessage = (err: unknown, fallback: string) =>
  axios.isAxiosError(err) && typeof err.response?.data?.message === 'string'
    ? err.response.data.message : fallback;

const Feedback: FC = () => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'Application Administrator';
  const [message, setMessage] = useState('');
  const [entries, setEntries] = useState<FeedbackEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);
  const [replies, setReplies] = useState<Reply[]>([]);
  const [reply, setReply] = useState('');
  const [feedbackView, setFeedbackView] = useState<FeedbackView>('attention');
  const [showUnreadOnly, setShowUnreadOnly] = useState(true);
  const [openedInView, setOpenedInView] = useState<FeedbackView | null>(null);
  const [retainedAttentionId, setRetainedAttentionId] = useState<number | null>(null);
  const [confirmWithdraw, setConfirmWithdraw] = useState<number | null>(null);
  const [userDialog, setUserDialog] = useState<{ target: ManagedUser; users: ManagedUser[] } | null>(null);
  const [loadingUser, setLoadingUser] = useState<number | null>(null);
  const fetchSequence = useRef(0);
  const userDetailsTrigger = useRef<HTMLButtonElement | null>(null);

  const openUserDetails = async (id: number, entryId: number, trigger: HTMLButtonElement) => {
    setError('');
    setLoadingUser(entryId);
    try {
      const res = await axios.get<ManagedUser[]>('api/users');
      const target = res.data.find(item => item.id === id);
      if (!target) {
        setError('The requested user no longer exists.');
        return;
      }
      userDetailsTrigger.current = trigger;
      setUserDialog({ target, users: res.data });
    } catch (err) {
      setError(errorMessage(err, 'Failed to load user details.'));
    } finally {
      setLoadingUser(null);
    }
  };

  const refreshDialogUsers = async () => {
    try {
      const res = await axios.get<ManagedUser[]>('api/users');
      setUserDialog(current => current ? { ...current, users: res.data } : null);
      return res.data;
    } catch (err) {
      console.error('Failed to refresh user details', err);
      return null;
    }
  };

  const closeUserDetails = () => {
    setUserDialog(null);
    if (userDetailsTrigger.current?.isConnected) userDetailsTrigger.current.focus();
    userDetailsTrigger.current = null;
  };

  const fetchFeedback = async () => {
    const request = ++fetchSequence.current;
    try {
      const res = await axios.get<FeedbackEntry[]>('api/feedback');
      if (request === fetchSequence.current) {
        setEntries(res.data);
        setLoadError('');
      }
    } catch (err) {
      if (request === fetchSequence.current) setLoadError(errorMessage(err, 'Failed to load feedback.'));
    } finally {
      if (request === fetchSequence.current) setLoading(false);
    }
  };

  useEffect(() => {
    void fetchFeedback();
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void fetchFeedback();
    };
    const timer = isAdmin ? window.setInterval(refreshWhenVisible, 30000) : undefined;
    if (isAdmin) document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      fetchSequence.current++;
      if (timer !== undefined) window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [isAdmin, user?.id]);

  const openThread = async (entry: FeedbackEntry) => {
    setError('');
    if (openId === entry.id) {
      setOpenId(null);
      setOpenedInView(null);
      setRetainedAttentionId(null);
      setReply('');
      return;
    }
    setBusy(true);
    try {
      const res = await axios.get<{ replies: Reply[] }>(`api/feedback/${entry.id}`);
      if (isAdmin) window.dispatchEvent(new Event(FEEDBACK_CHANGED));
      setReplies(res.data.replies);
      setReply('');
      setOpenId(entry.id);
      setOpenedInView(feedbackView);
      setRetainedAttentionId(feedbackView === 'attention' && entry.status !== 'User Submitted' && entry.admin_unread ? entry.id : null);
      await fetchFeedback();
    } catch (err) {
      setError(errorMessage(err, 'Failed to load the feedback thread.'));
    } finally { setBusy(false); }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccess('');
    setBusy(true);
    try {
      const res = await axios.post('api/feedback', { message });
      window.dispatchEvent(new Event(FEEDBACK_CHANGED));
      setMessage('');
      setSuccess(res.data.email_sent
        ? 'Thank you! Your feedback has been logged and emailed to the administrator.'
        : 'Thank you! Your feedback has been logged.');
      await fetchFeedback();
    } catch (err) {
      setError(errorMessage(err, 'Failed to submit feedback.'));
    } finally { setBusy(false); }
  };

  const performAction = async (entry: FeedbackEntry, action: 'reply' | 'approve' | 'reject' | 'reopen' | 'withdraw' | 'read' | 'unread') => {
    setError('');
    setSuccess('');
    setBusy(true);
    try {
      if (action === 'reply') {
        await axios.post(`api/feedback/${entry.id}/replies`, { message: reply });
      } else if (action === 'approve' || action === 'reject' || action === 'reopen') {
        await axios.patch(`api/feedback/${entry.id}`, {
          status: action === 'approve' ? 'Admin Approved' : action === 'reject' ? 'Admin Rejected' : 'User Submitted', message: reply,
        });
      } else if (action === 'withdraw') {
        await axios.post(`api/feedback/${entry.id}/withdraw`);
      } else {
        await axios.patch(`api/feedback/${entry.id}/read`, { unread: action === 'unread' });
      }
      window.dispatchEvent(new Event(FEEDBACK_CHANGED));
      if (action === 'approve' || action === 'reject' || action === 'reopen') {
        setRetainedAttentionId(null);
      }
      if (action === 'reopen' && feedbackView !== 'attention') {
        setFeedbackView('User Submitted');
        setOpenedInView('User Submitted');
      }
      if (action === 'withdraw' || action === 'unread') {
        if (openId === entry.id) {
          setOpenId(null);
          setOpenedInView(null);
          setRetainedAttentionId(null);
          setReply('');
        }
        setConfirmWithdraw(null);
      } else if (action !== 'read') {
        setReply('');
        try {
          const res = await axios.get<{ replies: Reply[] }>(`api/feedback/${entry.id}`);
          if (isAdmin) window.dispatchEvent(new Event(FEEDBACK_CHANGED));
          setReplies(res.data.replies);
        } catch (err) {
          console.error('Failed to refresh feedback replies', err);
          setError('Your change was saved, but replies could not be refreshed. Close and reopen the thread to try again.');
        }
      }
      await fetchFeedback();
    } catch (err) {
      setError(errorMessage(err, 'Failed to update feedback.'));
    } finally { setBusy(false); }
  };

  const visibleEntries = entries.filter(entry => {
    if (!isAdmin) return true;
    if (feedbackView === 'attention') {
      return entry.admin_unread || (entry.status === 'User Submitted' && !showUnreadOnly) ||
        (entry.id === openId && openedInView === 'attention' &&
          (entry.id === retainedAttentionId || (entry.status === 'User Submitted' && showUnreadOnly)));
    }
    return entry.status === feedbackView &&
      (!showUnreadOnly || entry.admin_unread || (entry.id === openId && openedInView === feedbackView));
  });

  return (
    <div className="container">
      <h2 style={{ color: 'var(--primary-color)', marginBottom: '1rem' }}>Feedback</h2>
      {loadError && <div className="error-message" role="alert">{loadError}</div>}
      {error && <div className="error-message" role="alert">{error}</div>}
      {success && <div className="success-message">{success}</div>}
      <div className="card" style={{ marginBottom: '1.5rem' }}>
        <h3 style={{ marginTop: 0 }}>Send Feedback</h3>
        <p>Share bug reports, suggestions, or questions. Feedback is saved and administrators are notified by email when available.</p>
        <form onSubmit={handleSubmit}>
          <label htmlFor="feedback-message">Your Feedback</label>
          <textarea id="feedback-message" value={message} onChange={e => setMessage(e.target.value)}
            rows={5} maxLength={10000} required style={{ width: '100%', boxSizing: 'border-box', marginBottom: '1rem' }} />
          <button type="submit" className="primary" disabled={busy || !message.trim()}>Submit Feedback</button>
        </form>
      </div>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>{isAdmin ? 'Internal Feedback Log' : 'My Submitted Feedback'}</h3>
        {isAdmin && <>
          <div className="feedback-filters">
            <label htmlFor="feedback-view">View</label>
            <select id="feedback-view" value={feedbackView} disabled={busy} onChange={e => {
              const selected = feedbackViews.find(view => view.value === e.target.value);
              if (selected) setFeedbackView(selected.value);
            }}>
              {feedbackViews.map(view => <option key={view.value} value={view.value}>{view.label}</option>)}
            </select>
            <label><input type="checkbox" checked={showUnreadOnly} disabled={busy}
              onChange={e => setShowUnreadOnly(e.target.checked)} /> Show unread only</label>
            <FeedbackViewHelp view={feedbackView} unreadOnly={showUnreadOnly}
              retainedThread={feedbackView === 'attention' && openId !== null && openId === retainedAttentionId} />
          </div>
        </>}
        {loading ? <p>Loading feedback...</p> : visibleEntries.length === 0 ? <p>No feedback to show.</p> : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {visibleEntries.map(entry => (
              <div key={entry.id} className={`feedback-entry${isAdmin && entry.admin_unread ? ' feedback-entry-unread' : ''}`}>
                <div className="feedback-entry-header">
                  <div className="feedback-entry-info">
                    <button type="button" className="feedback-thread-toggle" disabled={busy}
                      aria-expanded={openId === entry.id} aria-controls={`feedback-replies-${entry.id}`}
                      aria-label={`${openId === entry.id ? 'Hide' : 'Show'} replies (${entry.reply_count})`}
                      onClick={() => void openThread(entry)}>
                      {openId === entry.id ? <ChevronDown size={20} aria-hidden="true" /> : <ChevronRight size={20} aria-hidden="true" />}
                      <span>Replies ({entry.reply_count})</span>
                    </button>
                    {isAdmin && <strong>{entry.user_name || 'Unnamed user'}</strong>}
                    {isAdmin && entry.user_id && !entry.user_is_admin && <button type="button" className="feedback-user-details"
                      disabled={loadingUser !== null} onClick={e => {
                        if (entry.user_id !== null) void openUserDetails(entry.user_id, entry.id, e.currentTarget);
                      }}>{loadingUser === entry.id ? 'Loading user details...' : 'View user details'}</button>}
                    <span>{new Date(entry.created_at).toLocaleString()}</span>
                    {isAdmin && <span title={entry.email_error || undefined}>{entry.email_sent ? 'Email Sent' : 'Email Failed'}</span>}
                  </div>
                  <div className="feedback-entry-status">
                    <strong>{entry.status}</strong>
                    {isAdmin && <>
                      <strong>{entry.admin_unread ? 'Unread' : 'Read'}</strong>
                      <button type="button" className="secondary" disabled={busy}
                        onClick={() => void performAction(entry, entry.admin_unread ? 'read' : 'unread')}>
                        {entry.admin_unread ? 'Mark read' : 'Mark unread'}
                      </button>
                    </>}
                    {entry.user_id === user?.id && entry.status !== 'User Withdrawn' && (
                      confirmWithdraw === entry.id
                        ? <span>Withdraw this feedback? <button type="button" disabled={busy} onClick={() => void performAction(entry, 'withdraw')}>Confirm withdrawal</button>
                          <button type="button" onClick={() => setConfirmWithdraw(null)}>Cancel</button></span>
                        : <button type="button" className="secondary" disabled={busy} onClick={() => setConfirmWithdraw(entry.id)}>Delete</button>
                    )}
                  </div>
                </div>
                <p style={{ whiteSpace: 'pre-wrap' }}>{entry.message}</p>
                <div id={`feedback-replies-${entry.id}`} hidden={openId !== entry.id} style={{ marginTop: '1rem' }}>
                  {openId === entry.id && <>
                    <h4>Replies</h4>
                    {isAdmin && entry.admin_unread && <p>New activity is available. Collapse and expand replies to refresh.</p>}
                    {replies.length === 0 && <p>No replies yet.</p>}
                    {replies.map(item => <div key={item.id} style={{ borderLeft: '3px solid var(--light-gray)', paddingLeft: '0.75rem', marginBottom: '1rem' }}>
                      <strong>{item.is_admin ? 'Cardiac Crusade Admin' : item.author_name || 'Unnamed user'}</strong>
                      {' '}<span>{new Date(item.created_at).toLocaleString()}</span>
                      <div style={{ whiteSpace: 'pre-wrap' }}>{item.message}</div>
                    </div>)}
                    {entry.status === 'User Withdrawn' ? <p>Withdrawn feedback is read-only.</p> : (
                      <>
                        <label htmlFor={`reply-${entry.id}`}>{isAdmin ? 'Reply or optional decision message' : 'Reply'}</label>
                        <textarea id={`reply-${entry.id}`} rows={3} maxLength={10000} value={reply}
                          onChange={e => setReply(e.target.value)} style={{ width: '100%', boxSizing: 'border-box' }} />
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                          <button type="button" className="primary" disabled={busy || !reply.trim()} onClick={() => void performAction(entry, 'reply')}>Send reply</button>
                          {isAdmin && (entry.status === 'User Submitted' ? <>
                            <button type="button" className="secondary" disabled={busy} onClick={() => void performAction(entry, 'approve')}>Approve</button>
                            <button type="button" className="secondary" disabled={busy} onClick={() => void performAction(entry, 'reject')}>Reject</button>
                          </> : <button type="button" className="secondary" disabled={busy} onClick={() => void performAction(entry, 'reopen')}>Reopen</button>)}
                        </div>
                      </>
                    )}
                  </>}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      {userDialog && <UserDetailsDialog
        target={userDialog.target} users={userDialog.users} initialEdit={false}
        refreshUsers={refreshDialogUsers} onClose={closeUserDetails}
        onSaveStart={() => { setError(''); setSuccess(''); }}
        onSaved={() => setSuccess('User updated successfully.')}
        onRefreshFailed={() => setError('User was saved, but the updated details could not be loaded.')}
      />}
    </div>
  );
};

export default Feedback;
