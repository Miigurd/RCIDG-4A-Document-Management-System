import { useState } from 'react';
import { makeApiFetch } from '../utils';
import { credentialRequest } from '../accountCredentials';

export default function AccountCredentials({ token, onChanged, isMc }) {
  const [mode, setMode] = useState('');
  const [message, setMessage] = useState('');
  const [keys, setKeys] = useState([]);
  const [busy, setBusy] = useState(false);
  function open(value) {
    setMode(value);
    setMessage('');
  }
  async function submit(e) {
    e.preventDefault();
    const fields = Object.fromEntries(new FormData(e.currentTarget));
    if (mode !== 'manage-key' && fields.password !== fields.confirmation) {
      setMessage('Passwords must match.');
      return;
    }
    delete fields.confirmation;
    setBusy(true);
    try {
      const result = await credentialRequest('/auth/' + mode, fields, token);
      setMode('');
      setMessage(
        result.backupCode
          ? 'Store this recovery code privately before signing in: ' + result.backupCode
          : 'Password saved. Sign in with your new password.',
      );
      if (token) onChanged();
    } catch (err) {
      setMessage(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="account-access" aria-label="Account access">
      {token ? (
        <>
          <button onClick={() => open('change-password')}>Change password</button>
          {isMc && (
            <button
              onClick={async () => {
                try {
                  const data = await makeApiFetch(token)('/auth/keys');
                  setKeys(data.keys);
                  open('manage-key');
                } catch (e) {
                  setMessage(e.message);
                }
              }}
            >
              Manage security keys
            </button>
          )}
        </>
      ) : (
        <>
          <button onClick={() => open('activate')}>Activate account</button>
          <button onClick={() => open('reset')}>Forgot password?</button>
        </>
      )}
      {mode && (
        <form className="login__form" key={mode} onSubmit={submit}>
          {mode === 'reset' && (
            <p>
              Contact MC for an identity check and reset code. MC users can use their recovery code
              and registered key, or{' '}
              <button type="button" onClick={() => open('recover-mc')}>
                use an agency IT recovery code
              </button>
              .
            </p>
          )}
          {!token && (
            <>
              <label>
                Username
                <input name="username" autoComplete="username" required />
              </label>
              <label>
                {mode === 'activate' ? 'Activation code' : 'Recovery code'}
                <input name="code" autoComplete="off" required />
              </label>
            </>
          )}
          {token && (
            <label>
              Current password
              <input
                name="currentPassword"
                type="password"
                autoComplete="current-password"
                required
              />
            </label>
          )}
          {mode === 'manage-key' ? (
            <label>
              Security key action
              <select name="remove">
                <option value="">Register backup key</option>
                {keys.map((id) => (
                  <option key={id} value={id}>
                    Remove key ending {id.slice(-8)}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <>
              <label>
                New password (at least 15 characters)
                <input
                  name="password"
                  type="password"
                  autoComplete="new-password"
                  minLength={15}
                  required
                />
              </label>
              <label>
                Confirm password
                <input name="confirmation" type="password" autoComplete="new-password" required />
              </label>
            </>
          )}
          <button disabled={busy}>
            {mode === 'manage-key' ? 'Update security keys' : 'Save password'}
          </button>
          <button type="button" disabled={busy} onClick={() => open('')}>
            Cancel
          </button>
        </form>
      )}
      {message && (
        <p role="status">
          {message} <button onClick={() => setMessage('')}>Dismiss</button>
        </p>
      )}
    </section>
  );
}
