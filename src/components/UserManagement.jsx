import SearchField from './SearchField';
import RecordConfirmDialog from './RecordConfirmDialog';
import { displayTimestamp, copyCode, makeApiFetch } from '../utils';
import { useEffect, useRef, useState } from 'react';
import { SECTIONS, SECTION_LABELS, parseSections, serializeSections } from '../constants';

const isAccountActive = (user) => user.isActive === 1 || user.isActive === true;

const EMPTY_FORM = {
  username: '',
  role: 'SECTION',
  sections: ['INVES'],
  isActive: true,
};

export default function UserManagement({
  users,
  authToken,
  isLoading,
  loadUsers,
  createUser,
  updateUser,
  deleteUser,
  currentUser,
}) {
  const [modal, setModal] = useState({ open: false, mode: 'add', user: null });
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [isIssuingCode, setIsIssuingCode] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(null);
  const accessCodeInput = useRef(null);
  const isReactivationModal = modal.mode === 'reactivate';
  const isActivationCode = modal.mode === 'activation-code';

  useEffect(() => {
    loadUsers();
    const timer = setInterval(() => loadUsers(true), 15000);
    return () => clearInterval(timer);
  }, [loadUsers]);

  const openAdd = () => {
    setForm(EMPTY_FORM);
    setFormError('');
    setModal({ open: true, mode: 'add', user: null });
  };

  const openEdit = (user) => {
    const storedSections = parseSections(user.section);
    const sections = Array.isArray(storedSections)
      ? storedSections.map((section) => section === 'PMSU' ? 'PSMU' : section).filter((section) => SECTIONS.includes(section))
      : [];
    setForm({
      username: user.username,
      role: user.role,
      sections: [...new Set(sections)],
      isActive: isAccountActive(user),
    });
    setFormError('');
    setModal({ open: true, mode: 'edit', user });
  };

  const closeModal = () => {
    setModal({ open: false, mode: 'add', user: null });
    setFormError('');
  };

  const showActivationCode = (user, code) => {
    setModal({ open: true, mode: 'activation-code', user, code });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (form.role === 'SECTION' && form.sections.length === 0) {
      setFormError('Select at least one section.');
      return;
    }
    setFormError('');
    setIsSaving(true);
    try {
      if (modal.mode === 'add') {
        const invite = await createUser({
          username: form.username.trim(),
          role: form.role,
          section: form.role === 'SECTION' ? serializeSections(form.sections) : null,
        });
        showActivationCode(invite.user, invite.code);
      } else {
        const fields = {
          username: form.username.trim(),
          role: form.role,
          section: form.role === 'SECTION' ? serializeSections(form.sections) : null,
          isActive: form.isActive ? 1 : 0,
        };
        await updateUser(modal.user.id, fields);
        closeModal();
      }
    } catch (err) {
      setFormError(err.message);
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (user) => {
    try {
      await deleteUser(user.id, user.username);
    } catch {
      // toast already shown by hook
    } finally {
      setDeleteConfirm(null);
    }
  };

  const handleToggleActive = async (user) => {
    const nowActive = isAccountActive(user);
    try {
      await updateUser(user.id, { isActive: nowActive ? 0 : 1 });
    } catch {
      // toast already shown by hook
    }
  };

  const issueAccessCode = async (user, action) => {
    if (isIssuingCode) return;
    setFormError('');
    setIsIssuingCode(true);
    try {
      const result = await makeApiFetch(authToken)('/users/' + user.id + '/code', {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      showActivationCode(user, result.code);
      if (action === 'reactivate') loadUsers();
    } catch (error) {
      setFormError(error.message);
    } finally {
      setIsIssuingCode(false);
    }
  };

  const copyAccessCode = async () => {
    const code = modal.code;
    const copyMessage = await copyCode(accessCodeInput.current);
    setModal((current) => (current.code === code ? { ...current, copyMessage } : current));
  };

  const [query, setQuery] = useState({});
  const status = user => !isAccountActive(user) ? 'Deactivated' : user.pending ? 'Pending activation' : 'Active';
  const matches = users.filter(user =>
    user.username.toLowerCase().includes((query.username || '').trim().toLowerCase()) &&
    (!query.section || parseSections(user.section).includes(query.section)) &&
    (!query.role || user.role === query.role) && (!query.status || status(user) === query.status));
  const activeUsers = matches.filter(user => status(user) === 'Active');
  const pendingUsers = matches.filter(user => status(user) === 'Pending activation');
  const deactivatedUsers = matches.filter(user => !isAccountActive(user));
  const filter = (field, label, options) => (
    <select aria-label={'Filter users by ' + field} value={query[field] || ''}
      onChange={event => setQuery({ ...query, [field]: event.target.value })}>
      <option value="">{label}</option>
      {options.map(value => <option key={value}>{value}</option>)}
    </select>
  );

  const renderUserRow = (user, idx) => {
    const isActive = isAccountActive(user);
    const pendingActivation = isActive && Boolean(user.pending);
    const isSelf = user.username === currentUser?.username;
    return (
      <tr
        key={user.id}
        className={
          !isActive
            ? 'user-management__row user-management__row--inactive'
            : 'user-management__row'
        }
      >
        <td className="user-management__cell-num">{idx + 1}</td>
        <td>
          <strong>{user.username}</strong>
          {isSelf && <span className="user-management__you"> (you)</span>}
        </td>
        <td>
          <span
            className={`user-management__role user-management__role--${user.role.toLowerCase()}`}
          >
            {user.role}
          </span>
        </td>
        <td>
          {user.section ? (
            parseSections(user.section)
              .map((s) => SECTION_LABELS[s] || s)
              .join(', ')
          ) : (
            <span style={{ color: '#aaa' }}>N/A</span>
          )}
        </td>
        <td>
          <span
            className={`user-management__status user-management__status--${isActive ? 'active' : 'inactive'}`}
          >
            {isActive
              ? pendingActivation
                ? 'Pending activation'
                : 'Active'
              : 'Disabled'}
          </span>
        </td>
        <td>{displayTimestamp(user.lastLogin)}</td>
        <td>{user.online ? 'Online' : 'Offline'}</td>
        <td className="user-management__actions">
          {pendingActivation && (
            <button
              type="button"
              className="um-btn um-btn--edit"
              aria-haspopup="dialog"
              disabled={isIssuingCode}
              onClick={() => issueAccessCode(user)}
            >
              Reissue Activation Code
            </button>
          )}
          {isActive && !pendingActivation && !isSelf && (
            <button
              type="button"
              className="um-btn um-btn--edit"
              aria-haspopup="dialog"
              disabled={isIssuingCode}
              onClick={() => {
                setFormError('');
                setModal({ open: true, mode: 'reactivate', user });
              }}
            >
              Reactivate Account
            </button>
          )}
          {isActive && !pendingActivation && (
            <button className="um-btn um-btn--edit" onClick={() => openEdit(user)}>
              Edit
            </button>
          )}
          {!pendingActivation && !isSelf && (
            <button
              className={`um-btn ${isActive ? 'um-btn--deactivate' : 'um-btn--activate'}`}
              onClick={() => handleToggleActive(user)}
            >
              {isActive ? 'Deactivate' : 'Activate'}
            </button>
          )}
          {!isSelf && (
            <button
              className="um-btn um-btn--delete"
              onClick={() => setDeleteConfirm(user)}
            >
              Delete
            </button>
          )}
        </td>
      </tr>
    );
  };

  return (
    <div className="user-management">
      {formError && !modal.open && <p role="alert">{formError}</p>}
      <div className="user-management__header">
        <h2 className="user-management__title">User Management</h2>
        <button className="user-management__add-btn" onClick={openAdd}>
          + Add User
        </button>
      </div>

      <div className="toolbar__row toolbar__row--main user-filters">
        <SearchField placeholder="Search username…" aria-label="Search username"
          value={query.username || ''} onChange={username => setQuery({ ...query, username })} />
        {filter('section', 'All sections', SECTIONS)}
        {filter('role', 'All roles', ['MC', 'SECTION', 'VIEWER'])}
        {filter('status', 'All statuses', ['Active', 'Pending activation', 'Deactivated'])}
        {Object.values(query).some(Boolean) && <button type="button" className="secondary" onClick={() => setQuery({})}>Clear All</button>}
      </div>

      {isLoading ? (
        <p className="user-management__loading">Loading users...</p>
      ) : (
        <div className="user-management__table-wrap">
          <table className="user-management__table">
            <thead>
              <tr>
                <th>#</th>
                <th>Username</th>
                <th>Role</th>
                <th>Section</th>
                <th>Status</th>
                <th>Last login</th>
                <th>Connection</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {matches.length === 0 && (
                <tr>
                  <td colSpan={8} className="user-management__empty">
                    No users found
                  </td>
                </tr>
              )}
              {activeUsers.length > 0 && <tr><th colSpan={8} scope="rowgroup">Active Accounts</th></tr>}
              {activeUsers.map(renderUserRow)}
            </tbody>
            <tbody>
              {pendingUsers.length > 0 && <tr><th colSpan={8} scope="rowgroup">Pending Activation</th></tr>}
              {pendingUsers.map((user, idx) => renderUserRow(user, activeUsers.length + idx))}
            </tbody>
            {deactivatedUsers.length > 0 && (
              <tbody aria-labelledby="deactivated-accounts-heading">
                <tr>
                  <th id="deactivated-accounts-heading" scope="rowgroup" colSpan={8}>
                    Deactivated Accounts
                  </th>
                </tr>
                {deactivatedUsers.map((user, idx) => renderUserRow(user, activeUsers.length + pendingUsers.length + idx))}
              </tbody>
            )}
          </table>
        </div>
      )}

      {/* â”€â”€ Add / Edit Modal â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
      {modal.open && (
        <div className="modal">
          <div
            className="modal__card user-management__modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="user-management-dialog-title"
          >
            <div className="user-management__modal-head">
              <h3 id="user-management-dialog-title">
                {isActivationCode
                  ? 'Activation Code'
                  : isReactivationModal
                    ? 'Reactivate Account'
                    : modal.mode === 'add'
                      ? 'Add New User'
                      : 'Edit User'}
              </h3>
              <button
                type="button"
                className="user-management__modal-close"
                onClick={closeModal}
                disabled={isReactivationModal && isIssuingCode}
                aria-label="Close"
              >
                &#x2715;
              </button>
            </div>
            {modal.code ? (
              <div className="user-management__activation-actions">
                <p>
                  Hand this code to <strong>{modal.user.username}</strong> after verifying their
                  identity.
                </p>
                <label className="user-management__access-code">
                  Activation Code
                  <input
                    ref={accessCodeInput}
                    value={modal.code}
                    readOnly
                    autoComplete="off"
                    spellCheck={false}
                  />
                </label>
                <p>This code expires 30 minutes after it was issued. Enter it under Activate Account.</p>
                <button type="button" className="user-management__add-btn" onClick={copyAccessCode}>
                  Copy Code
                </button>
                {modal.copyMessage && <p role="status">{modal.copyMessage}</p>}
              </div>
            ) : isReactivationModal ? (
              <div className="user-management__activation-actions">
                {formError && (
                  <div className="form-panel__error" role="alert">
                    {formError}
                  </div>
                )}
                <p>
                  Verify the identity of <strong>{modal.user.username}</strong> before continuing.
                  Reactivation signs them out and clears their password and any enrolled authenticator.
                </p>
                <button
                  type="button"
                  className="user-management__add-btn"
                  disabled={isIssuingCode}
                  onClick={() => issueAccessCode(modal.user, 'reactivate')}
                >
                  Confirm Reactivation
                </button>
                <button type="button" className="um-btn um-btn--edit" disabled={isIssuingCode} onClick={closeModal}>
                  Cancel
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit}>
                {formError && <div className="form-panel__error">{formError}</div>}

                <div className="modal__grid">
                  <label className={modal.mode === 'edit' ? 'modal__span user-management__credential' : 'user-management__credential'}>
                    Username
                    <input
                      type="text"
                      value={form.username}
                      onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))}
                      required
                      autoComplete="off"
                    />
                  </label>

                  <label>
                    Role
                    <select
                      value={form.role}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          role: e.target.value,
                          sections:
                            e.target.value === 'MC' || e.target.value === 'VIEWER'
                              ? []
                              : f.sections?.length
                                ? f.sections
                                : ['INVES'],
                        }))
                      }
                    >
                      <option value="MC">MC (Master Control)</option>
                      <option value="SECTION">SECTION</option>
                      <option value="VIEWER">VIEWER (Read-only)</option>
                    </select>
                  </label>

                  {modal.mode === 'edit' && (
                    <label className="user-management__checkbox-label">
                      <input
                        type="checkbox"
                        checked={form.isActive}
                        onChange={(e) => setForm((f) => ({ ...f, isActive: e.target.checked }))}
                        disabled={modal.user?.username === currentUser?.username}
                      />
                      Active account
                    </label>
                  )}

                  {form.role === 'SECTION' && form.role !== 'VIEWER' && (
                    <fieldset className={`user-management__sections${modal.mode === 'edit' ? ' modal__span' : ''}`}>
                      <legend>Section(s)</legend>
                      <div className="user-management__section-checks">
                        {SECTIONS.map((s) => (
                          <label key={s} className="user-management__section-check-label">
                            <input
                              type="checkbox"
                              checked={form.sections.includes(s)}
                              onChange={(e) => {
                                const next = e.target.checked
                                  ? [...form.sections, s]
                                  : form.sections.filter((x) => x !== s);
                                if (next.length > 0) setForm((f) => ({ ...f, sections: next }));
                              }}
                            />
                            <span>{SECTION_LABELS[s]}</span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}
                </div>

                <div className={`modal__actions modal__actions--spread${modal.mode === 'edit' ? ' user-management__edit-actions' : ''}`}>
                  <div />
                  <div className="modal__actions">
                    <button type="button" className="secondary" onClick={closeModal}>
                      Cancel
                    </button>
                    <button type="submit" disabled={isSaving}>
                      {isSaving
                        ? 'Saving...'
                        : modal.mode === 'add'
                          ? 'Create User'
                          : 'Save Changes'}
                    </button>
                  </div>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* â”€â”€ Delete Confirmation â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
      {deleteConfirm && <RecordConfirmDialog title="Confirm Delete"
        description={'Permanently remove ' + deleteConfirm.username + '? This action cannot be undone.'}
        confirmLabel="Delete" cancelLabel="Cancel" onKeepEditing={() => setDeleteConfirm(null)}
        onConfirm={() => { setDeleteConfirm(null); handleDelete(deleteConfirm); }} />}
    </div>
  );
}
