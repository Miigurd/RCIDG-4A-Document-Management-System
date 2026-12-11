import { useRef, useState } from 'react';
import { credentialRequest } from '../accountCredentials';
import AuthenticatorCode from './AuthenticatorCode';
import { CurrentPasswordField, NewPasswordFields } from './PasswordFields';

export default function ChangePassword({ token, onChanged, authenticatorEnabled }) {
  const dialog = useRef(null);
  const form = useRef(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const { confirmation, ...fields } = Object.fromEntries(new FormData(event.currentTarget));
    if (fields.password !== confirmation) {
      setError('Passwords must match.');
      return;
    }

    setError('');
    setBusy(true);
    try {
      await credentialRequest('/auth/change-password', fields, token);
      onChanged();
    } catch (error) {
      setError(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="sidebar__profile-action"
        aria-haspopup="dialog"
        onClick={() => dialog.current.showModal()}
      >
        Change Password
      </button>
      <dialog
        className="modal__card account-dialog"
        ref={dialog}
        aria-labelledby="change-password-title"
        onCancel={(event) => {
          if (busy) event.preventDefault();
        }}
        onClose={() => {
          form.current.reset();
          setError('');
        }}
      >
        <h3 id="change-password-title">Change Password</h3>
        <form ref={form} className="login__form" onSubmit={submit}>
          {error && (
            <div className="form-panel__error" role="alert">
              {error}
            </div>
          )}
          <CurrentPasswordField />
          <NewPasswordFields />
          {authenticatorEnabled && <AuthenticatorCode />}
          <div className="modal__actions">
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => dialog.current.close()}
            >
              Cancel
            </button>
            <button type="submit" disabled={busy}>
              {busy ? 'Saving…' : 'Save Password'}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
