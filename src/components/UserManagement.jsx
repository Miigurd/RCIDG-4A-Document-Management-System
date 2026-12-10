import { makeApiFetch } from '../utils';
import { useEffect, useState } from 'react';
import { SECTIONS, SECTION_LABELS, parseSections, serializeSections } from '../constants';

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
  const [notices, setNotices] = useState([]);
  const [issued, setIssued] = useState(null);
  const [modal, setModal] = useState({ open: false, mode: 'add', user: null });
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(null);

  useEffect(() => {
    loadUsers();
    makeApiFetch(authToken)('/users/recovery-notices')
      .then((data) => setNotices(data.notices || []))
      .catch((e) => setFormError(e.message));
  }, [loadUsers, authToken]);

  const openAdd = () => {
    setForm(EMPTY_FORM);
    setFormError('');
    setModal({ open: true, mode: 'add', user: null });
  };

  const openEdit = (user) => {
    setForm({
      username: user.username,
      role: user.role,
      sections: parseSections(user.section).length > 0 ? parseSections(user.section) : ['INVES'],
      isActive: user.isActive === 1 || user.isActive === true,
    });
    setFormError('');
    setModal({ open: true, mode: 'edit', user });
  };

  const closeModal = () => {
    setModal({ open: false, mode: 'add', user: null });
    setFormError('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');
    setIsSaving(true);
    try {
      if (modal.mode === 'add') {
        const invite = await createUser({
          username: form.username.trim(),
          role: form.role,
          section: form.role === 'SECTION' ? serializeSections(form.sections) : null,
        });
        setIssued({ username: invite.user.username, code: invite.code });
      } else {
        const fields = {
          username: form.username.trim(),
          role: form.role,
          section: form.role === 'SECTION' ? serializeSections(form.sections) : null,
          isActive: form.isActive ? 1 : 0,
        };
        await updateUser(modal.user.id, fields);
      }
      closeModal();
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
    const nowActive = user.isActive === 1 || user.isActive === true;
    try {
      await updateUser(user.id, { isActive: nowActive ? 0 : 1 });
    } catch {
      // toast already shown by hook
    }
  };

  const issueAccessCode = async (user, replaceAuthenticator = false) => {
    setFormError('');
    try {
      const result = await makeApiFetch(authToken)('/users/' + user.id + '/code', {
        method: 'POST',
        body: JSON.stringify({ replaceAuthenticator }),
      });
      setIssued({ username: user.username, code: result.code });
    } catch (error) {
      setFormError(error.message);
    }
  };

  return (
    <div className="user-management">
      {notices.map((n) => (
        <p key={n.created + n.user_id}>
          Notify {n.username} of password recovery through a verified agency contact.{' '}
          <button
            onClick={async () => {
              try {
                await makeApiFetch(authToken)(`/users/${n.user_id}/notice-completed`, {
                  method: 'POST',
                  body: JSON.stringify({ created: n.created }),
                });
                setNotices((list) => list.filter((item) => item !== n));
              } catch (e) {
                setFormError(e.message);
              }
            }}
          >
            Mark owner notified
          </button>
        </p>
      ))}
      {issued && (
        <p role="status">
          Hand this code to {issued.username} after verifying identity. It expires in 30 minutes.{' '}
          <code>{issued.code}</code> <button onClick={() => setIssued(null)}>Dismiss</button>
        </p>
      )}
      {formError && !modal.open && <p role="alert">{formError}</p>}
      <div className="user-management__header">
        <h2 className="user-management__title">User Management</h2>
        <button className="user-management__add-btn" onClick={openAdd}>
          + Add User
        </button>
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
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.length === 0 && (
                <tr>
                  <td colSpan={6} className="user-management__empty">
                    No users found
                  </td>
                </tr>
              )}
              {users.map((user, idx) => {
                const isActive = user.isActive === 1 || user.isActive === true;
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
                        {isActive ? (user.pending ? 'Pending activation' : 'Active') : 'Disabled'}
                      </span>
                    </td>
                    <td className="user-management__actions">
                      {isActive && (user.pending || user.role !== 'MC') ? (
                        <button onClick={() => issueAccessCode(user)}>
                          {user.pending ? 'Reissue activation code' : 'Initiate password reset'}
                        </button>
                      ) : null}
                      {isActive && !user.pending && user.role !== 'MC' && (
                        <button onClick={() => issueAccessCode(user, true)}>Recover lost authenticator</button>
                      )}
                      <button className="um-btn um-btn--edit" onClick={() => openEdit(user)}>
                        Edit
                      </button>
                      {!isSelf && (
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
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* â”€â”€ Add / Edit Modal â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
      {modal.open && (
        <div className="modal">
          <div className="modal__card user-management__modal-card">
            <div className="user-management__modal-head">
              <h3>{modal.mode === 'add' ? 'Add New User' : 'Edit User'}</h3>
              <button
                type="button"
                className="user-management__modal-close"
                onClick={closeModal}
                aria-label="Close"
              >
                &#x2715;
              </button>
            </div>
            <form onSubmit={handleSubmit}>
              {formError && <div className="form-panel__error">{formError}</div>}

              <div className="modal__grid">
                <label>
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

                {form.role === 'SECTION' && form.role !== 'VIEWER' && (
                  <label>
                    Section(s)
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
                          {SECTION_LABELS[s]}
                        </label>
                      ))}
                    </div>
                  </label>
                )}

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
              </div>

              <div className="modal__actions modal__actions--spread">
                <div />
                <div className="modal__actions">
                  <button type="button" className="secondary" onClick={closeModal}>
                    Cancel
                  </button>
                  <button type="submit" disabled={isSaving}>
                    {isSaving ? 'Saving...' : modal.mode === 'add' ? 'Create User' : 'Save Changes'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* â”€â”€ Delete Confirmation â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
      {deleteConfirm && (
        <div className="modal">
          <div className="modal__card">
            <h3>Confirm Delete</h3>
            <p>
              Permanently remove <strong>{deleteConfirm.username}</strong>? This action cannot be
              undone.
            </p>
            <div className="modal__actions modal__actions--spread">
              <div />
              <div className="modal__actions">
                <button type="button" className="secondary" onClick={() => setDeleteConfirm(null)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="danger"
                  onClick={() => handleDelete(deleteConfirm)}
                >
                  Delete
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
