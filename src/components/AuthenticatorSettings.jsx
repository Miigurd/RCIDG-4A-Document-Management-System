import { useRef, useState } from 'react';
import { credentialRequest } from '../accountCredentials';
import AuthenticatorCode from './AuthenticatorCode';
import AuthenticatorSetup from './AuthenticatorSetup';
import { CurrentPasswordField } from './PasswordFields';

export default function AuthenticatorSettings({ token, authenticatorEnabled, onChanged }) {
  const dialog = useRef(null);
  const form = useRef(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState(null);
  const action = authenticatorEnabled ? 'disable' : 'enable';

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError('');
    try {
      const result = await credentialRequest('/auth/authenticator', {
        action,
        currentPassword: setup?.currentPassword ?? fields.currentPassword,
        enrollment: setup?.enrollment,
        totpCode: fields.totpCode,
      }, token);
      if (result.enrollment) {
        setSetup({ ...result, currentPassword: fields.currentPassword });
        return;
      }
      onChanged(!authenticatorEnabled);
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
        Authenticator
      </button>
      <dialog
        className="modal__card account-dialog"
        ref={dialog}
        aria-labelledby="authenticator-setting-title"
        onCancel={(event) => {
          if (busy) event.preventDefault();
        }}
        onClose={() => {
          form.current.reset();
          setSetup(null);
          setError('');
        }}
      >
        <h3 id="authenticator-setting-title">
          {authenticatorEnabled ? 'Turn Off Authenticator' : 'Turn On Authenticator'}
        </h3>
        <form ref={form} className="login__form" onSubmit={submit}>
          {error && <div className="form-panel__error" role="alert">{error}</div>}
          {!setup && (
            <>
              {authenticatorEnabled && <p>After you turn it off, you’ll sign in with your password.</p>}
              <CurrentPasswordField />
            </>
          )}
          {setup && <AuthenticatorSetup qrCode={setup.qrCode} setupKey={setup.setupKey} />}
          {(authenticatorEnabled || setup) && <AuthenticatorCode />}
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
              {authenticatorEnabled ? 'Turn Off' : setup ? 'Confirm Authenticator' : 'Continue'}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
