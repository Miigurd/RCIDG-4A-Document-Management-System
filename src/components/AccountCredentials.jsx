import { useState } from 'react';
import { credentialRequest } from '../accountCredentials';
import AuthenticatorCode from './AuthenticatorCode';

export default function AccountCredentials({ token, onChanged, children }) {
  const [mode, setMode] = useState('');
  const [message, setMessage] = useState('');
  const [setup, setSetup] = useState(null);
  const [busy, setBusy] = useState(false);
  const replacing = mode === 'replace-authenticator';
  const enrolling = ['activate', 'recover-account', 'replace-authenticator'].includes(mode);

  function open(value) {
    setMode(value);
    setSetup(null);
    setMessage('');
  }

  async function submit(event) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    if (!replacing && fields.password !== fields.confirmation) {
      setMessage('Passwords must match.');
      return;
    }
    delete fields.confirmation;
    if (setup) fields.enrollment = setup.enrollment;
    setBusy(true);
    setMessage('');
    try {
      const result = await credentialRequest('/auth/' + mode, fields, token);
      if (result.enrollment) {
        setSetup(result);
        return;
      }
      open('');
      setMessage(
        result.backupCode
          ? 'Store this recovery code privately and wait for a new authenticator code before signing in. Recovery code: ' +
              result.backupCode
          : 'Password saved. Sign in with your new password.',
      );
      if (token) onChanged();
    } catch (error) {
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {!mode && children}
      <section className="account-access" aria-label="Account access">
        {token && (
          <button type="button" onClick={() => open('change-password')}>
            Change password
          </button>
        )}
        {!token && !mode && (
          <>
            <button type="button" onClick={() => open('activate')}>
              Activate account
            </button>
            <button type="button" onClick={() => open('reset')}>
              Forgot password?
            </button>
          </>
        )}
        {mode === 'activate' && <h2>Activate account</h2>}
        {mode && (
          <form className="login__form" key={mode} onSubmit={submit}>
            {mode === 'reset' && (
              <p>
                Use your recovery code with your authenticator to reset your password, or contact MC
                for help.{' '}
                <button type="button" disabled={busy} onClick={() => open('replace-authenticator')}>
                  Replace a lost authenticator
                </button>{' '}
                <button type="button" disabled={busy} onClick={() => open('recover-account')}>
                  Use an assisted recovery code
                </button>
              </p>
            )}
            {!token && (
              <>
                <label>
                  Username
                  <input
                    name="username"
                    autoComplete="username"
                    readOnly={Boolean(setup)}
                    required
                  />
                </label>
                <label>
                  {mode === 'activate' ? 'Activation code' : 'Recovery code'}
                  <input name="code" autoComplete="off" readOnly={Boolean(setup)} required />
                </label>
              </>
            )}
            {(token || replacing) && (
              <label>
                Current password
                <input
                  name="currentPassword"
                  type="password"
                  autoComplete="current-password"
                  readOnly={Boolean(setup)}
                  required
                />
              </label>
            )}
            {!replacing && (
              <>
                <label>
                  New password (at least 15 characters)
                  <input
                    name="password"
                    type="password"
                    autoComplete="new-password"
                    minLength={15}
                    readOnly={Boolean(setup)}
                    required
                  />
                </label>
                <label>
                  Confirm password
                  <input
                    name="confirmation"
                    type="password"
                    autoComplete="new-password"
                    readOnly={Boolean(setup)}
                    required
                  />
                </label>
              </>
            )}
            {setup && (
              <div>
                <p>Scan this QR code with your authenticator app, then enter its six-digit code.</p>
                <img
                  src={setup.qrCode}
                  alt="Authenticator setup QR code"
                  width="220"
                  height="220"
                />
                <label>
                  Manual setup key
                  <input value={setup.setupKey} readOnly />
                </label>
                <button type="button" disabled={busy} onClick={() => setSetup(null)}>
                  Start setup again
                </button>
              </div>
            )}
            {(!enrolling || setup) && <AuthenticatorCode />}
            <button disabled={busy}>
              {enrolling
                ? setup
                  ? 'Confirm authenticator'
                  : 'Set up authenticator'
                : 'Save password'}
            </button>
            <button type="button" disabled={busy} onClick={() => open('')}>
              {token ? 'Cancel' : 'Back to sign-in'}
            </button>
          </form>
        )}
        {message && (
          <p role="status">
            {message}{' '}
            <button type="button" onClick={() => setMessage('')}>
              Dismiss
            </button>
          </p>
        )}
      </section>
    </>
  );
}
