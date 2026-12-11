import { useRef, useState } from 'react';
import { credentialRequest } from '../accountCredentials';
import { copyCode } from '../utils';
import AuthenticatorCode from './AuthenticatorCode';
import AuthenticatorSetup from './AuthenticatorSetup';
import { CurrentPasswordField, NewPasswordFields } from './PasswordFields';

function focusHeading(heading) {
  heading?.focus();
}

export default function AccountCredentials({ children, signInPending, onRecoveryCodeSaved }) {
  const [mode, setMode] = useState('');
  const [error, setError] = useState('');
  const [backupCode, setBackupCode] = useState('');
  const [authenticatorEnabled, setAuthenticatorEnabled] = useState(true);
  const [copyMessage, setCopyMessage] = useState('');
  const [confirmingSavedCode, setConfirmingSavedCode] = useState(false);
  const codeInput = useRef(null);
  const [setup, setSetup] = useState(null);
  const [busy, setBusy] = useState(false);
  const replacing = mode === 'replace-authenticator';
  const choosingRecovery = mode === 'recovery-options';
  const recovering = replacing || mode === 'reset';
  const enrolling = mode === 'activate' || replacing;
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
      setSetup(null);
      setAuthenticatorEnabled(result.authenticatorEnabled !== false);
      setBackupCode(result.backupCode);
    } catch (error) {
      setError(error.message);
    } finally {
      setBusy(false);
    }
  }

  if (confirmingSavedCode) {
    return (
      <section
        key="confirm-recovery-code"
        className="login__form account-access__save-code"
        aria-labelledby="confirm-recovery-code"
      >
        <h2 id="confirm-recovery-code" ref={focusHeading} tabIndex={-1}>
          Did You Save Your Recovery Code?
        </h2>
        <p>Save the code somewhere private. Once you return to sign-in, you can’t view it again.</p>
        <button type="button" onClick={() => setConfirmingSavedCode(false)}>
          Back to Recovery Code
        </button>
        <button
          type="button"
          onClick={() => {
            setBackupCode('');
            setCopyMessage('');
            setConfirmingSavedCode(false);
            open('');
            onRecoveryCodeSaved(mode, authenticatorEnabled);
          }}
        >
          I’ve Saved My Code
        </button>
      </section>
    );
  }

  if (backupCode) {
    return (
      <section className="login__form account-access__save-code" aria-labelledby="save-recovery-code">
        <h2 id="save-recovery-code" ref={focusHeading} tabIndex={-1}>
          Save Your Recovery Code
        </h2>
        <p>
          Store this single-use code somewhere private. It stays valid until you use it, replace it,
          or reactivate your account.
        </p>
        <label>
          Recovery Code
          <input ref={codeInput} value={backupCode} readOnly autoComplete="off" spellCheck={false} />
        </label>
        <div className="account-access__copy-code">
          <span role="status">{copyMessage}</span>
          <button
            type="button"
            onClick={async () => {
              const input = codeInput.current;
              const message = await copyCode(input);
              if (codeInput.current === input) setCopyMessage(message);
            }}
          >
            Copy Code
          </button>
        </div>
        {authenticatorEnabled && <p>Use a fresh authenticator code when you sign in.</p>}
        <button type="button" onClick={() => setConfirmingSavedCode(true)}>
          Continue to Sign-In
        </button>
      </section>
    );
  }

  return (
    <>
      {!mode && children}
      <section className="account-access" aria-label="Account Access">
        {!mode && (
          <>
            <button type="button" disabled={signInPending} onClick={() => open('activate')}>
              Activate Account
            </button>
            <button type="button" disabled={signInPending} onClick={() => open('recovery-options')}>
              Recover Account
            </button>
          </>
        )}
        {choosingRecovery && (
          <div className="login__form account-access__recovery-options">
            <p>
              Resetting your password requires an authenticator. Contact MC if you lost your
              recovery code or forgot your password and can’t use an authenticator.
            </p>
            <button type="button" onClick={() => open('reset')}>
              Reset Password
            </button>
            <button type="button" onClick={() => open('replace-authenticator')}>
              Set Up or Replace Authenticator
            </button>
            <button type="button" onClick={() => open('')}>
              Back to Sign-In
            </button>
          </div>
        )}
        {mode && !choosingRecovery && (
          <form className="login__form" key={setup ? mode + '-setup' : mode} onSubmit={submit}>
            {recovering && !setup && (
              <h2>{replacing ? 'Set Up or Replace Authenticator' : 'Reset Password'}</h2>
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
                <label>
                  {recovering ? 'Recovery Code' : 'Activation Code'}
                  <input name="code" autoComplete="off" required />
                </label>
              </>
            )}
            {!setup && replacing && <CurrentPasswordField />}
            {!setup && !replacing && <NewPasswordFields />}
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
                {(!enrolling || setup) && <AuthenticatorCode />}
                <button disabled={busy}>
                  {enrolling
                    ? setup
                      ? 'Confirm Authenticator'
                      : replacing ? 'Set Up Authenticator' : 'Confirm Activation'
                    : 'Save Password'}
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
            <button
              type="button"
              disabled={busy}
              onClick={() => open(recovering ? 'recovery-options' : '')}
            >
              {recovering ? 'Back to Recovery Options' : 'Back to Sign-In'}
            </button>
          </form>
        )}
      </section>
    </>
  );
}
