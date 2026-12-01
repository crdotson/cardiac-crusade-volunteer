# Wishlist: Admin-Customizable Email Notification Templates (Phase 2)

**Status**: Planned for future enhancement  
**Related Issues**: #14 (Passkey-only settings edits - Phase 1 MVP)  
**Priority**: Low (quality-of-life improvement after Issue #14 is complete)

---

## Overview

Currently, all email notifications in Cardiac Crusade are **hardcoded in JavaScript**. This wishlist outlines a future enhancement to move email templates to the database, allowing **Application Administrators** to customize notification content without code changes or redeployment.

### Current State (MVP - Issue #14)

```
Hardcoded templates → Notifications sent
  ├── Feedback emails (feedback-helpers.js)
  ├── Account change emails (account-notification-helpers.js - NEW)
  └── Custom content only via code + redeploy
```

### Proposed Future State (Phase 2 - This Wishlist)

```
Database templates → Admin UI → Notifications sent
  ├── Settings table stores email_template_* keys
  ├── RichTextEditor in Settings.tsx for customization
  ├── Default templates in code (fallback)
  ├── {{variable}} syntax for dynamic content
  └── Admin can customize without code changes
```

---

## Motivation

### Why This Matters

1. **Operational Flexibility**: Admins can update email content (branding, tone, links) without developer involvement
2. **Consistency**: All account notifications use the same customization mechanism as `login_page_content`
3. **Scalability**: Each new notification type doesn't require code modifications for text changes
4. **User Experience**: Personalization options (address, tone, calls-to-action) can be tailored per organization
5. **Compliance**: Support for localization, specific legal language, or organization-specific notices

### Example Use Case

**Scenario**: City Coordinator wants email notifications to include their local support contact info.

**Current (MVP)**: 
- Contact developer
- Developer edits source code
- Redeploy application
- Change goes live in ~3 minutes

**Proposed (Phase 2)**:
- Coordinator opens Settings → Email Templates
- Modifies email text to add: `"For support, contact: {{supportEmail}}"`
- Clicks Save
- Change is live immediately

---

## Architecture Overview

### Database Schema

**New Settings Keys** (auto-created by `initDB`):

```sql
-- Email notification templates (stored in settings table)
INSERT INTO settings (key, value) VALUES 
  ('email_template_name_change', ''),          -- Default: empty → use code default
  ('email_template_email_change_old', ''),     -- Customized version for old email
  ('email_template_email_change_new', ''),     -- Customized version for new email
  ('email_template_password_reset', ''),       -- Future: password reset emails
  ('email_template_feedback_to_admins', ''),   -- Future: feedback notifications
  ('email_template_welcome_new_user', '');     -- Future: new user onboarding
```

### Code Changes Overview

#### 1. Default Templates (in code)

**File**: `server/email-templates.js` (new file)

```javascript
export const DEFAULT_EMAIL_TEMPLATES = {
  name_change: `Hello {{userName}},

Your Cardiac Crusade account name has been updated to: {{newName}}

If you did not make this change, please contact our support team.

Best regards,
Cardiac Crusade`,

  email_change_old: `Hello {{userName}},

Your Cardiac Crusade account email has been changed to: {{newEmail}}

If you did not authorize this change, please contact our support team immediately at {{supportEmail}}.

Best regards,
Cardiac Crusade`,

  email_change_new: `Hello,

This email address has been added to a Cardiac Crusade account.

If you did not expect this, please contact our support team at {{supportEmail}}.

Best regards,
Cardiac Crusade`,
};
```

#### 2. Template Loader (database override with fallback)

**File**: `server/email-templates.js` (continued)

```javascript
export async function loadEmailTemplate(pool, templateKey) {
  try {
    const res = await pool.query(
      'SELECT value FROM settings WHERE key = $1',
      [`email_template_${templateKey}`]
    );
    
    const customTemplate = res.rows[0]?.value?.trim();
    
    // Use custom template if set, otherwise fallback to default
    if (customTemplate && customTemplate.length > 0) {
      return customTemplate;
    }
  } catch (err) {
    console.error(`Error loading email template '${templateKey}':`, err);
  }

  // Fallback to default
  return DEFAULT_EMAIL_TEMPLATES[templateKey] || '';
}
```

#### 3. Template Rendering (safe variable substitution)

**File**: `server/email-templates.js` (continued)

```javascript
export function renderEmailTemplate(template, variables = {}) {
  // Simple {{variable}} replacement with safety
  // Escapes HTML to prevent injection
  return template.replace(/\{\{(\w+)\}\}/g, (match, key) => {
    const value = variables[key];
    if (value === undefined || value === null) {
      console.warn(`Email template variable not provided: ${key}`);
      return match; // Keep {{variable}} if not provided
    }
    // Basic HTML escape to prevent XSS in email
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#x27;');
  });
}
```

#### 4. Updated Notification Helpers

**File**: `server/account-notification-helpers.js` (Phase 2 version)

```javascript
import { loadEmailTemplate, renderEmailTemplate } from './email-templates.js';

export async function sendAccountChangeNotification({
  pool,
  user,
  changeType,
  oldEmail,
  newEmail,
  newName,
  supportEmail = 'support@cardiaccrusade.org',
  createTransport = nodemailer.createTransport,
}) {
  try {
    // Load SMTP config
    const { transportOptions, from } = buildSmtpTransportConfig(settingsMap);
    const transporter = createTransport(transportOptions);

    // Name change: Notify old email
    if (changeType === 'name' || changeType === 'both') {
      const template = await loadEmailTemplate(pool, 'name_change');
      const emailText = renderEmailTemplate(template, {
        userName: user.name,
        newName,
        supportEmail,
      });

      await transporter.sendMail({
        from,
        to: oldEmail,
        subject: 'Your Cardiac Crusade Account Name Updated',
        text: emailText,
      });
    }

    // Email change notifications...
    // (similar pattern for email changes)

    return { notificationsSent: true, error: null };
  } catch (err) {
    console.error('Error sending account change notifications:', err);
    return {
      notificationsSent: false,
      error: err?.message || 'Failed to send account change notifications',
    };
  }
}
```

#### 5. Admin UI in Settings Page

**File**: `client/src/pages/Settings.tsx` (Phase 2 addition)

New card in Admin Controls section:

```jsx
{isAdmin && (
  <div className="card">
    <h3>Email Notification Templates</h3>
    
    {/* Template selector */}
    <div style={{ marginBottom: '1rem' }}>
      <label htmlFor="template-select">Select Template to Customize</label>
      <select
        id="template-select"
        value={selectedTemplate}
        onChange={(e) => setSelectedTemplate(e.target.value)}
      >
        <option value="">-- Choose a template --</option>
        <option value="name_change">Account Name Change</option>
        <option value="email_change_old">Email Change (Old Address)</option>
        <option value="email_change_new">Email Change (New Address)</option>
      </select>
    </div>

    {selectedTemplate && (
      <div>
        {/* Editor */}
        <label htmlFor={`template-${selectedTemplate}`}>
          Template Content
        </label>
        <textarea
          id={`template-${selectedTemplate}`}
          value={emailTemplates[selectedTemplate] || ''}
          onChange={(e) =>
            setEmailTemplates({
              ...emailTemplates,
              [selectedTemplate]: e.target.value,
            })
          }
          rows={12}
          placeholder="Enter template text. Use {{variable}} for dynamic content."
        />

        {/* Variable helper */}
        <div
          style={{
            backgroundColor: '#f5f5f5',
            padding: '0.75rem',
            borderRadius: '4px',
            marginTop: '0.5rem',
            fontSize: '0.85rem',
          }}
        >
          <strong>Available Variables:</strong>
          <ul style={{ margin: '0.5rem 0', paddingLeft: '1.5rem' }}>
            <li>{{'{{'}}userName{{'}}'}}} - Recipient name</li>
            <li>{{'{{'}}newName{{'}}'}}} - Updated name</li>
            <li>{{'{{'}}newEmail{{'}}'}}} - Updated email</li>
            <li>{{'{{'}}oldEmail{{'}}'}}} - Previous email</li>
            <li>{{'{{'}}supportEmail{{'}}'}}} - Support contact</li>
            <li>{{'{{'}}appName{{'}}'}}} - Application name</li>
          </ul>
        </div>

        {/* Preview */}
        <div style={{ marginTop: '1rem' }}>
          <strong>Preview (using sample data):</strong>
          <div
            style={{
              backgroundColor: '#f9f9f9',
              padding: '1rem',
              borderRadius: '4px',
              whiteSpace: 'pre-wrap',
              fontFamily: 'monospace',
              fontSize: '0.9rem',
              maxHeight: '200px',
              overflowY: 'auto',
            }}
          >
            {renderEmailTemplate(emailTemplates[selectedTemplate], {
              userName: 'Jane Doe',
              newName: 'Jane Smith',
              supportEmail: 'support@cardiaccrusade.org',
            })}
          </div>
        </div>

        {/* Save/Reset buttons */}
        <div style={{ marginTop: '1rem', display: 'flex', gap: '0.5rem' }}>
          <button
            type="button"
            className="primary"
            onClick={() => handleSaveEmailTemplate(selectedTemplate)}
          >
            Save Template
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => handleResetEmailTemplate(selectedTemplate)}
          >
            Reset to Default
          </button>
        </div>
      </div>
    )}
  </div>
)}
```

---

## Implementation Roadmap

### Phase 2a: Backend Infrastructure
- [ ] Create `server/email-templates.js` with defaults and loaders
- [ ] Update account notification helpers to use `loadEmailTemplate()`
- [ ] Add template settings keys to database initialization
- [ ] Write unit tests for template loading and rendering

### Phase 2b: Frontend Admin UI
- [ ] Add Email Templates card to Admin Controls in `Settings.tsx`
- [ ] Implement template selector dropdown
- [ ] Add textarea editor for template content
- [ ] Add variable reference helper
- [ ] Add live preview with sample data
- [ ] Implement Save/Reset buttons

### Phase 2c: Backend Settings Routes
- [ ] Update `GET /api/settings` to include template values
- [ ] Update `POST /api/settings` to accept template updates
- [ ] Validate template content (length limits, XSS prevention)
- [ ] Add permissions check (admin-only)

### Phase 2d: Testing & Documentation
- [ ] Unit tests for template loading with DB overrides
- [ ] Unit tests for safe variable substitution
- [ ] Integration tests for admin UI → database → email rendering
- [ ] Manual testing with actual SMTP

---

## Safety & Security Considerations

### XSS Prevention

Templates are rendered server-side with HTML escaping:
```javascript
// In renderEmailTemplate:
.replace(/</g, '&lt;')     // Prevents HTML injection
.replace(/>/g, '&gt;')
// etc
```

Admins cannot inject arbitrary JavaScript (templates are plain text emails).

### Variable Escaping

Only whitelisted variables are allowed:
```javascript
const ALLOWED_VARIABLES = [
  'userName', 'newName', 'newEmail', 'oldEmail',
  'supportEmail', 'appName', 'appUrl',
];

// Reject unknown variables
```

### Template Limits

- Max length: 10,000 characters (enforced at save time)
- Variables must match `\{\{(\w+)\}\}` pattern
- No code execution possible

### Admin-Only Access

- Settings routes require `authenticateToken` + role check
- Only `Application Administrator` can view/edit templates

---

## Benefits Over Current MVP

| Aspect | MVP (Hardcoded) | Phase 2 (DB + Admin UI) |
|--------|---|---|
| **Customization** | Code + redeploy | Admin UI, instant |
| **Maintenance** | Dev team | Admin team |
| **Scalability** | Grows with code size | Grows with DB records |
| **User Experience** | Static, uniform | Customizable per org |
| **Time to Change** | 3+ minutes (redeploy) | Seconds |
| **Localization** | Requires i18n library | Simple text swap |
| **Admin Control** | None | Full control |

---

## Example Customizations

### Use Case 1: Organization Branding

**Admin updates to:**
```
Hello {{userName}},

The Central Kentucky Cardiac Care Coalition thanks you for updating your 
account name to: {{newName}}

If you need help, our team is available at help@ckcc.org.

— The CKCC Team
```

### Use Case 2: Compliance Language

**Admin updates to:**
```
Hello {{userName}},

Your account email has been changed to: {{newEmail}}

For security: This change took effect immediately. If you did not authorize 
this change, please contact {{supportEmail}} within 24 hours.

[GDPR Compliant Language Included]
```

### Use Case 3: Localization (Spanish)

**Admin creates new template:**
```
Hola {{userName}},

Tu nombre de cuenta se ha actualizado a: {{newName}}

Si no realizaste este cambio, contacta a nuestro equipo de apoyo.

Saludos,
Cardiac Crusade
```

---

## Migration Path from Phase 1 to Phase 2

1. **Phase 1 ships** with hardcoded templates in `account-notification-helpers.js`
2. **Admin requests customization** → Create GitHub issue (Phase 2)
3. **Phase 2 begins**:
   - Create `email-templates.js` with DEFAULT templates
   - Update helpers to use `loadEmailTemplate(pool, key)`
   - Existing hardcoded text becomes DEFAULT fallback
   - Zero behavior change for users (defaults match Phase 1)
4. **Admin UI added** in Settings
5. **Admin can now customize** without code changes

**Zero migration disruption** - Phase 1 and Phase 2 coexist seamlessly.

---

## Future Notifications (Beyond Current Scope)

This system enables many future notification types:

```
email_template_password_reset
  → "Click here to reset your password: {{resetLink}}"

email_template_welcome_new_user
  → "Welcome {{userName}}! Get started here: {{appUrl}}"

email_template_feedback_to_admins
  → "New feedback from {{senderName}}: {{feedbackPreview}}"

email_template_location_assigned
  → "You've been assigned {{locationName}} at {{address}}"

email_template_team_invitation
  → "Join us as a {{role}}: {{inviteLink}}"
```

Each template gets a row in settings and can be customized independently.

---

## Estimated Effort (Phase 2)

| Task | Complexity | Hours |
|------|-----------|-------|
| Backend template system | Medium | 3-4 |
| Frontend admin UI | Medium | 4-5 |
| Settings routes updates | Low | 1-2 |
| Testing | Medium | 3-4 |
| Documentation | Low | 1-2 |
| **Total** | | **12-17 hours** |

---

## Conclusion

This wishlist outlines a **future enhancement** that would give admins complete control over email notification content without developer involvement. It's designed to:

1. ✅ Extend naturally from Issue #14 Phase 1 (hardcoded templates)
2. ✅ Follow the existing pattern used for `login_page_content`
3. ✅ Maintain security (server-side rendering, XSS protection, admin-only)
4. ✅ Support future notification types with minimal code additions
5. ✅ Improve operational efficiency and user customization

**Recommended next step**: After Issue #14 Phase 1 is complete and in production for a few weeks, file GitHub issue for Phase 2 based on this plan.

---

## Related Documents

- [Issue #14 Analysis](../plans/issue-14-analysis.md) - Security analysis of passkey auth
- [Implementation Guide](../plans/implementation-guide.md) - Phase 1 implementation details
- [Email Notification System](../plans/email-notification-system.md) - Current architecture overview
