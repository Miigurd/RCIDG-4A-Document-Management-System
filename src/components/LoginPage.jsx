import AccountCredentials from './AccountCredentials';
import AuthenticatorCode from './AuthenticatorCode';
import loginBg from '../assets/login-bg.png';
import logo from '../assets/cidg-logo.svg';

export default function LoginPage({
  username,
  setUsername,
  loginPassword,
  setLoginPassword,
  totpCode,
  setTotpCode,
  handleLogin,
  isLoading,
  apiError,
}) {
  return (
    <section className="login" aria-label="Login">
      <div className="login__image" aria-hidden="true">
        <img src={loginBg} alt="" />
      </div>
      <div className="login__panel">
        <div className="login__card">
          <div className="seal-wrap">
            <img className="login__seal" src={logo} alt="RCIDG 4A Seal" />
          </div>
          <h1>RCIDG 4A</h1>
          <p className="login__subtitle">Document Management System</p>
          <AccountCredentials>
            <form
              className="login__form"
              onSubmit={(event) => {
                event.preventDefault();
                handleLogin();
              }}
            >
              {apiError && <div className="form-panel__error">{apiError}</div>}
              <label>
                Username
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Enter your username"
                  autoComplete="username"
                />
              </label>
              <label>
                Password
                <input
                  type="password"
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  autoComplete="current-password"
                />
              </label>
              <AuthenticatorCode value={totpCode} onChange={(e) => setTotpCode(e.target.value)} />
              <button disabled={isLoading}>{isLoading ? 'Signing In...' : 'Sign In'}</button>
            </form>
          </AccountCredentials>
        </div>
      </div>
    </section>
  );
}
