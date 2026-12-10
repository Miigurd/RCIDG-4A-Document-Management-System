export default function AuthenticatorCode(props) {
  return (
    <label>
      Authenticator code
      <input
        name="totpCode"
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]{6}"
        maxLength={6}
        required
        {...props}
      />
    </label>
  );
}
