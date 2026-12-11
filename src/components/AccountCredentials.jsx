import { useState } from 'react';
import { credentialRequest } from '../accountCredentials';
import AuthenticatorCode from './AuthenticatorCode';
import AuthenticatorSetup from './AuthenticatorSetup';
import { CurrentPasswordField, NewPasswordFields } from './PasswordFields';

export default function AccountCredentials({ children, signInPending, onComplete }) {
  const [mode, setMode] = useState('');
  const activating = mode === 'activate';
  const replacing = mode === 'replace-authenticator';
  const resetting = mode === 'reset';
  const [error, setError] = useState('');
  const [setup, setSetup] = useState(null);
  const [busy, setBusy] = useState(false);
  const choosingAuthenticator = setup?.canSkipAuthenticator && !setup.showAuthenticator;

  function open(value) {
    setMode(value);
    setSetup(null);
    setError('');
  }

  async function submit(event) {
    event.preventDefault();
    const fields = { ...setup?.fields, ...Object.fromEntries(new FormData(event.currentTarget)) };
    if (!setup && !replacing && fields.password !== fields.confirmation) {
      setError('Passwords must match.');
      return;
    }
    delete fields.confirmation;
    if (setup) fields.enrollment = setup.enrollment;
    if (setup?.canSkipAuthenticator && event.nativeEvent.submitter?.value === 'skip-authenticator') {
      fields.skipAuthenticator = true;
    }
    setBusy(true);
    setError('');
    try {
      const result = await credentialRequest('/auth/' + mode, fields);
      if (result.enrollment) {
        setSetup({ ...result, fields });
        return;
      }
      open('');
      onComplete(mode, result.authenticatorEnabled);
    } catch (error) {
      setError(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {!mode && children}
      <section className="account-access" aria-label="Account Access">
        {!mode ? (
          <>
            <button type="button" disabled={signInPending} onClick={() => open('activate')}>
              Activate Account
            </button>
            <button type="button" disabled={signInPending} onClick={() => open('options')}>
              Recover Account
            </button>
          </>
        ) : mode === 'options' ? (
          <div className="login__form">
            <p className="account-access__help">
              Use your authenticator to reset your password, or your password to set up a new
              authenticator. If you have neither, contact MC to reactivate your account.
            </p>
            <button type="button" onClick={() => open('reset')}>Reset Password</button>
            <button type="button" onClick={() => open('replace-authenticator')}>
              Set Up or Replace Authenticator
            </button>
            <button type="button" onClick={() => open('')}>Back to Sign-In</button>
          </div>
        ) : (
          <form className="login__form" key={setup ? 'setup' : mode} onSubmit={submit}>
            {!activating && !setup && (
              <h2>{resetting ? 'Reset Password' : 'Set Up or Replace Authenticator'}</h2>
            )}
            {error && (
              <div className="form-panel__error" role="alert">
                {error}
              </div>
            )}
            {!setup && (
              <>
                <label>
                  Username
                  <input name="username" autoComplete="username" required />
                </label>
                {activating && (
                  <label>
                    Activation Code
                    <input name="code" autoComplete="off" required />
                  </label>
                )}
                {replacing ? <CurrentPasswordField /> : <NewPasswordFields />}
              </>
            )}
            {choosingAuthenticator ? (
              <>
                <h2>Use an authenticator?</h2>
                <p>An authenticator adds a verification code when you sign in.</p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setSetup((current) => ({ ...current, showAuthenticator: true }))}
                >
                  Set Up Authenticator
                </button>
              </>
            ) : (
              <>
                {setup && <AuthenticatorSetup qrCode={setup.qrCode} setupKey={setup.setupKey} />}
                {(setup || resetting) && <AuthenticatorCode />}
                <button disabled={busy}>
                  {setup ? 'Confirm Authenticator' : resetting ? 'Save Password'
                    : replacing ? 'Set Up Authenticator' : 'Confirm Activation'}
                </button>
              </>
            )}
            {setup?.canSkipAuthenticator && (
              <button type="submit" value="skip-authenticator" formNoValidate disabled={busy}>
                Continue Without Authenticator
              </button>
            )}
            {setup && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setSetup(null);
                  setError('');
                }}
              >
                Back to Account Setup
              </button>
            )}
            <button type="button" disabled={busy} onClick={() => open(activating ? '' : 'options')}>
              {activating ? 'Back to Sign-In' : 'Back to Recovery Options'}
            </button>
          </form>
        )}
      </section>
    </>
  );
}
