function focusHeading(heading) {
  heading?.focus();
}

export default function AuthenticatorSetup({ qrCode, setupKey }) {
  return (
    <div className="account-access__setup">
      <h2 ref={focusHeading} tabIndex={-1}>Set Up Authenticator</h2>
      <p>Scan this QR code with your authenticator app, then enter its six-digit code.</p>
      <img src={qrCode} alt="Authenticator Setup QR Code" width="220" height="220" />
      <label>
        Manual Setup Key
        <input value={setupKey} readOnly />
      </label>
    </div>
  );
}
