import { useState } from 'react';
import AccountCredentials from './AccountCredentials';
import AuthenticatorCode from './AuthenticatorCode';
import loginBg from '../assets/login-bg.png';
import logo from '../assets/cidg-logo.svg';

function focusCode(input) {
  input?.focus();
}

export default function LoginPage({
  officeName = 'RCIDG 4A',
  username,
  setUsername,
  loginPassword,
  setLoginPassword,
  totpCode,
  setTotpCode,
  startLogin,
  handleLogin,
  isLoading,
  signInNotice,
  onAccountComplete,
  apiError,
  setApiError,
}) {
  const [challenge, setChallenge] = useState('');

  async function continueToAuthenticator(event) {
    event.preventDefault();
    if (isLoading) return;
    const verifiedChallenge = await startLogin();
    if (verifiedChallenge) setChallenge(verifiedChallenge);
  }

  function backToSignIn() {
    setTotpCode('');
    setLoginPassword('');
    setApiError('');
    setChallenge('');
  }

  return (
    <section className="login" aria-label="Login">
      <div className="login__image" aria-hidden="true">
        <img src={loginBg} alt="" />
      </div>
      <div className="login__panel">
        <div className="login__card">
          <div className="seal-wrap">
            <img className="login__seal" src={logo} alt="CIDG Seal" />
          </div>
          <h1>{officeName}</h1>
          <p className="login__subtitle">Document Management System</p>
          {challenge ? (
            <form
              className="login__form"
              onSubmit={(event) => {
                event.preventDefault();
                if (!isLoading) handleLogin(challenge);
              }}
            >
              {apiError && (
                <div className="form-panel__error" role="alert">
                  {apiError}
                </div>
              )}
              <AuthenticatorCode
                ref={focusCode}
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                disabled={isLoading}
              />
              <button disabled={isLoading}>
                {isLoading ? 'Signing In...' : 'Verify and Sign In'}
              </button>
              <button type="button" disabled={isLoading} onClick={backToSignIn}>
                Back to Sign-In
              </button>
            </form>
          ) : (
            <AccountCredentials signInPending={isLoading} onComplete={(mode, enabled) => {
              backToSignIn();
              onAccountComplete(mode, enabled);
            }}>
              <form className="login__form" onSubmit={continueToAuthenticator}>
                {signInNotice && (
                  <p className="login__success" role="status">
                    {signInNotice}
                  </p>
                )}
                {apiError && (
                  <div className="form-panel__error" role="alert">
                    {apiError}
                  </div>
                )}
                <label>
                  Username
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Enter Your Username"
                    autoComplete="username"
                    disabled={isLoading}
                    required
                  />
                </label>
                <label>
                  Password
                  <input
                    type="password"
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    autoComplete="current-password"
                    disabled={isLoading}
                    required
                  />
                </label>
                <button disabled={isLoading}>
                  {isLoading ? 'Checking Credentials...' : 'Sign In'}
                </button>
              </form>
            </AccountCredentials>
          )}
        </div>
      </div>
    </section>
  );
}
