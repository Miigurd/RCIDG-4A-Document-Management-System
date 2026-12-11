export function CurrentPasswordField() {
  return (
    <label>
      Current Password
      <input name="currentPassword" type="password" autoComplete="current-password" required />
    </label>
  );
}

export function NewPasswordFields() {
  return (
    <>
      <label>
        Create Password (at Least 8 Characters)
        <input name="password" type="password" autoComplete="new-password" minLength={8} required />
      </label>
      <label>
        Confirm Password
        <input name="confirmation" type="password" autoComplete="new-password" required />
      </label>
    </>
  );
}
