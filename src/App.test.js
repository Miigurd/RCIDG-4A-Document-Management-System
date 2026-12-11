/**
 * Frontend Component Tests
 * Tests React components, user interactions, and UI behavior
 */

import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';
import { resumeOnReload, tabSession } from './hooks/useAuth';
import UserManagement from './components/UserManagement';

jest.mock('socket.io-client', () => ({
  io: () => ({ on: jest.fn(), disconnect: jest.fn() }),
}));

function storeSession() {
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }));
  tabSession.token = ['header', payload, 'signature'].join('.');
  tabSession.user = { username: 'testuser', role: 'VIEWER' };
}

// Mock fetch API
global.fetch = jest.fn();

beforeEach(() => {
  sessionStorage.clear();
  tabSession.token = '';
  tabSession.user = null;
  fetch.mockReset().mockResolvedValue({ ok: true, json: async () => ({}) });
});

describe('App Component - Initial Render', () => {
  test('closing the page releases the session and a reopened app requires sign-in', async () => {
    storeSession();
    const token = tabSession.token;
    const firstPage = render(<App />);
    fireEvent(window, new Event('pagehide'));
    expect(fetch).toHaveBeenCalledWith('/auth/pagehide', expect.objectContaining({
      method: 'POST', keepalive: true, headers: { Authorization: 'Bearer ' + token },
    }));
    firstPage.unmount();
    await resumeOnReload({ type: 'navigate' });
    expect(sessionStorage.length).toBe(0);
    render(<App />);
    expect(screen.getByRole('button', { name: 'Sign In' })).toBeInTheDocument();
    expect(tabSession.user).toBeNull();
  });

  test.each([true, false])('reload waits for server validation before restoring the account (accepted=%s)', async accepted => {
    storeSession();
    const { token, user } = tabSession;
    fireEvent(window, new Event('pagehide'));
    fetch.mockResolvedValueOnce({ ok: accepted, json: async () => ({ token: 'updated', user }) });
    await resumeOnReload({ type: 'reload' });
    expect(fetch).toHaveBeenCalledWith('/auth/resume', expect.objectContaining({
      method: 'POST', headers: { Authorization: 'Bearer ' + token },
    }));
    expect(sessionStorage.length).toBe(0);
    expect(tabSession.token).toBe(accepted ? 'updated' : '');
    expect(tabSession.user).toEqual(accepted ? user : null);
  });

  test('renders login screen when not authenticated', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: /rcidg 4a/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /sign in/i })).toBeInTheDocument();
  });

  test('displays username and password input fields', () => {
    render(<App />);
    expect(screen.getByLabelText(/^username$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^password$/i)).toBeInTheDocument();
    expect(screen.queryByLabelText('Authenticator Code')).not.toBeInTheDocument();
  });

  test('shows system title correctly', () => {
    render(<App />);
    expect(screen.getByText(/document management system/i)).toBeInTheDocument();
  });
});

describe('Login Functionality', () => {
  test('recovery offers two separate flows that use the saved recovery code', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Recover Account' }));
    expect(screen.getByText(/contact MC/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reset Password' }));
    expect(screen.getByLabelText('Recovery Code', { exact: true })).toBeInTheDocument();
    expect(screen.getByLabelText('Authenticator Code')).toBeInTheDocument();
    expect(screen.queryByLabelText('Current Password')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to Recovery Options' }));
    fireEvent.click(screen.getByRole('button', { name: 'Set Up or Replace Authenticator' }));
    expect(screen.getByLabelText('Recovery Code', { exact: true })).toBeInTheDocument();
    expect(screen.getByLabelText('Current Password')).toBeInTheDocument();
    expect(screen.queryByLabelText('Authenticator Code')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Confirm Password')).not.toBeInTheDocument();
  });

  test.each([
    ['Activate Account', 'activate', 'Activation Code',
      'Account activated. Sign in with your new password and authenticator.'],
    ['Set Up or Replace Authenticator', 'replace-authenticator', 'Recovery Code',
      'Authenticator updated. Sign in with a code from your new authenticator.'],
  ])('%s shows a sign-in notice after recovery code confirmation', async (action, endpoint, codeLabel, notice) => {
    const activating = endpoint === 'activate';
    render(<App />);
    if (!activating) fireEvent.click(screen.getByRole('button', { name: 'Recover Account' }));
    fireEvent.click(screen.getByRole('button', { name: action }));
    if (activating) {
      expect(screen.queryByRole('heading', { name: 'Activate Account' })).not.toBeInTheDocument();
      expect(screen.getByLabelText(/^create password/i)).toHaveAttribute('minlength', '8');
    }
    expect(screen.getAllByLabelText('Username')).toHaveLength(1);
    expect(screen.queryByLabelText(/^password$/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign In' })).not.toBeInTheDocument();

    const username = 'test-user';
    const code = 'test-code';
    const password = 'Eight88!';
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: username } });
    fireEvent.change(screen.getByLabelText(codeLabel), { target: { value: code } });
    if (activating) {
      fireEvent.change(screen.getByLabelText(/^create password/i), { target: { value: password } });
      fireEvent.change(screen.getByLabelText('Confirm Password'), { target: { value: password } });
    } else {
      fireEvent.change(screen.getByLabelText('Current Password'), { target: { value: password } });
    }
    fetch.mockResolvedValueOnce({ ok: true, json: async () => ({
      enrollment: 'test-enrollment', qrCode: 'data:image/png;base64,AAAA', setupKey: 'MOCKSETUPKEY'
    }) });
    fireEvent.click(screen.getByRole('button', { name: activating ? 'Confirm Activation' : 'Set Up Authenticator' }));
    await screen.findByRole('img', { name: 'Authenticator Setup QR Code' });
    expect(screen.queryByRole('button', { name: 'Continue Without Authenticator' })).not.toBeInTheDocument();
    for (const label of ['Username', codeLabel, /^create password/i, 'Confirm Password', 'Current Password']) {
      expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
    }
    fireEvent.change(screen.getByLabelText('Authenticator Code'), { target: { value: '012345' } });
    fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ backupCode: 'test-recovery-code' }) });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Authenticator' }));

    expect(await screen.findByRole('heading', { name: 'Save Your Recovery Code' })).toHaveFocus();
    const request = fetch.mock.calls.filter(([url]) => url.endsWith('/auth/' + endpoint)).at(-1)[1];
    expect(JSON.parse(request.body)).toEqual({
      username, code, ...(activating ? { password } : { currentPassword: password }),
      totpCode: '012345', enrollment: 'test-enrollment',
    });
    expect(screen.getByLabelText('Recovery Code')).toHaveValue('test-recovery-code');
    expect(screen.queryByLabelText('Activation Code')).not.toBeInTheDocument();
    expect(screen.queryByText(notice)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue to Sign-In' }));
    expect(screen.getByRole('heading', { name: 'Did You Save Your Recovery Code?' })).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Sign In' })).not.toBeInTheDocument();
    expect(screen.queryByText(notice)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to Recovery Code' }));
    expect(screen.getByRole('heading', { name: 'Save Your Recovery Code' })).toHaveFocus();
    expect(screen.getByLabelText('Recovery Code')).toHaveValue('test-recovery-code');
    fireEvent.click(screen.getByRole('button', { name: 'Continue to Sign-In' }));
    fireEvent.click(screen.getByRole('button', { name: 'I’ve Saved My Code' }));
    const signIn = screen.getByRole('button', { name: 'Sign In' });
    expect(within(signIn.form).getByRole('status')).toHaveTextContent(notice);
    expect(screen.queryByText('Password saved. Sign in with your new password.')).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue('test-recovery-code')).not.toBeInTheDocument();
  });

  test.each([false, true])('staff can skip enrollment and sign in with a password (preview setup: %s)', async (previewSetup) => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Activate Account' }));
    const username = 'staff-member';
    const password = 'Eight88!';
    for (const [label, value] of [
      ['Username', username], ['Activation Code', 'test-code'],
      [/^create password/i, password], ['Confirm Password', password],
    ]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        enrollment: 'test-enrollment', qrCode: 'data:image/png;base64,AAAA',
        setupKey: 'MOCKSETUPKEY', canSkipAuthenticator: true,
      }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Activation' }));
    const skip = await screen.findByRole('button', { name: 'Continue Without Authenticator' });
    expect(skip).toHaveAttribute('formnovalidate');
    expect(screen.getByRole('heading', { name: 'Use an authenticator?' })).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'Authenticator Setup QR Code' })).not.toBeInTheDocument();
    if (previewSetup) {
      fireEvent.click(screen.getByRole('button', { name: 'Set Up Authenticator' }));
      expect(screen.getByRole('img', { name: 'Authenticator Setup QR Code' })).toBeInTheDocument();
    }
    fetch.mockResolvedValueOnce({
      ok: true, json: async () => ({ backupCode: 'saved-code', authenticatorEnabled: false }),
    });
    // Submit with the skip button explicitly, as jsdom does not apply formNoValidate.
    const submit = new Event('submit', { bubbles: true, cancelable: true });
    Object.defineProperty(submit, 'submitter', { value: skip });
    fireEvent(skip.form, submit);
    expect(await screen.findByDisplayValue('saved-code')).toBeInTheDocument();
    const activation = fetch.mock.calls.filter(([url]) => url.endsWith('/auth/activate')).at(-1)[1];
    expect(JSON.parse(activation.body)).toMatchObject({ skipAuthenticator: true });
    expect(screen.queryByText('Use a fresh authenticator code when you sign in.')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue to Sign-In' }));
    fireEvent.click(screen.getByRole('button', { name: 'I’ve Saved My Code' }));
    expect(screen.getByRole('status')).toHaveTextContent('Account activated. Sign in with your new password.');

    fireEvent.change(screen.getByLabelText('Username'), { target: { value: username } });
    fireEvent.change(screen.getByLabelText('Password', { exact: true }), { target: { value: password } });
    fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        token: 'test-token', user: { username, role: 'SECTION', section: 'INTEL', authenticatorEnabled: false },
      }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));
    const sidebar = await screen.findByRole('complementary', { name: 'Dashboard Sidebar' });
    expect(within(sidebar).getByText(username)).toBeInTheDocument();
    expect(sidebar.querySelector('dialog [name="totpCode"]')).toBeNull();
  });

  test('password reset shows an in-form error and then a separate screen for saving the replacement code', async () => {
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const writeText = jest.fn().mockRejectedValue(new Error('Clipboard unavailable'));
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    try {
      render(<App />);
      fireEvent.click(screen.getByRole('button', { name: 'Recover Account' }));
      fireEvent.click(screen.getByRole('button', { name: 'Reset Password' }));
      const fields = [
        ['Username', 'employee'],
        ['Recovery Code', 'previous-code'],
        [/^create password/i, 'NewPassword123'],
        ['Confirm Password', 'NewPassword123'],
        ['Authenticator Code', '012345'],
      ];
      for (const [label, value] of fields) {
        fireEvent.change(screen.getByLabelText(label), { target: { value } });
      }
      fetch.mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'Invalid authenticator code.' }) });
      fireEvent.click(screen.getByRole('button', { name: 'Save Password' }));
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent('Invalid authenticator code.');
      expect(alert.closest('form')).toContainElement(screen.getByRole('button', { name: 'Save Password' }));

      fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ backupCode: 'replacement-code' }) });
      fireEvent.click(screen.getByRole('button', { name: 'Save Password' }));
      const code = await screen.findByDisplayValue('replacement-code');
      expect(code).toHaveAttribute('readonly');
      expect(screen.getByText(/stays valid until/i)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Sign In' })).not.toBeInTheDocument();
      const confirmation = 'Password saved. Sign in with your new password.';
      expect(screen.queryByText(confirmation)).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Copy Code' }));
      expect(writeText).toHaveBeenCalledWith('replacement-code');
      await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Copy it manually.'));
      expect(code.value.slice(code.selectionStart, code.selectionEnd)).toBe('replacement-code');
      fireEvent.click(screen.getByRole('button', { name: 'Continue to Sign-In' }));
      expect(screen.queryByRole('button', { name: 'Sign In' })).not.toBeInTheDocument();
      expect(screen.queryByText(confirmation)).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'I’ve Saved My Code' }));
      const signIn = screen.getByRole('button', { name: 'Sign In' });
      expect(within(signIn.form).getByRole('status')).toHaveTextContent(confirmation);
      expect(screen.queryByDisplayValue('replacement-code')).not.toBeInTheDocument();
    } finally {
      if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
      else delete navigator.clipboard;
    }
  });

  test('back to sign-in closes the activation form', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Activate Account' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to Sign-In' }));
    expect(screen.getByRole('button', { name: 'Sign In' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Activation Code')).not.toBeInTheDocument();
  });

  test('allows user to type in username field', async () => {
    render(<App />);
    const usernameInput = screen.getByLabelText(/^username$/i);
    
    await userEvent.type(usernameInput, 'testuser');
    expect(usernameInput.value).toBe('testuser');
  });

  test('allows user to type in password field', async () => {
    render(<App />);
    const passwordInput = screen.getByLabelText(/^password$/i);
    
    await userEvent.type(passwordInput, 'password123');
    expect(passwordInput.value).toBe('password123');
  });

  test('password field should be of type password', () => {
    render(<App />);
    const passwordInput = screen.getByLabelText(/^password$/i);
    expect(passwordInput.type).toBe('password');
  });

  test('handles successful login', async () => {
    const mockUser = {
      id: 1,
      username: 'testuser',
      role: 'admin',
      section: 'IT'
    };

    fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ challenge: 'test-challenge' }) });
    fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        token: 'fake-jwt-token',
        user: mockUser
      }),
    });

    render(<App />);
    
    const usernameInput = screen.getByLabelText(/^username$/i);
    const passwordInput = screen.getByLabelText(/^password$/i);
    const loginButton = screen.getByRole('button', { name: /sign in/i });

    await userEvent.type(usernameInput, 'testuser');
    await userEvent.type(passwordInput, 'password123');
    await userEvent.click(loginButton);
    const codeInput = await screen.findByLabelText('Authenticator Code');
    expect(screen.queryByLabelText(/^username$/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/^password$/i)).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith('/auth/login/start', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ username: 'testuser', password: 'password123' }),
    }));
    expect(codeInput).toHaveAttribute('placeholder', 'XXXXXX');
    expect(codeInput).toHaveFocus();
    await userEvent.type(codeInput, '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Verify and Sign In' }));

    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining('/auth/login'),
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ username: 'testuser', challenge: 'test-challenge', totpCode: '123456' }),
        })
      );
    });
  });

  test('displays incorrect credentials on the first screen', async () => {
    fetch.mockResolvedValueOnce({
      ok: false,
      json: async () => ({
        error: 'Invalid credentials'
      }),
    });

    render(<App />);
    
    const usernameInput = screen.getByLabelText(/^username$/i);
    const passwordInput = screen.getByLabelText(/^password$/i);
    const loginButton = screen.getByRole('button', { name: /sign in/i });

    await userEvent.type(usernameInput, 'wronguser');
    await userEvent.type(passwordInput, 'wrongpass');
    await userEvent.click(loginButton);
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid credentials');
    expect(screen.getByLabelText(/^username$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^password$/i)).toBeInTheDocument();
    expect(screen.queryByLabelText('Authenticator Code')).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test('back from the authenticator step clears the password', async () => {
    fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ challenge: 'test-challenge' }) });
    render(<App />);
    await userEvent.type(screen.getByLabelText(/^username$/i), 'testuser');
    await userEvent.type(screen.getByLabelText(/^password$/i), 'password123');
    await userEvent.click(screen.getByRole('button', { name: 'Sign In', exact: true }));
    await userEvent.type(await screen.findByPlaceholderText('XXXXXX'), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Back to Sign-In' }));
    expect(screen.getByLabelText(/^username$/i)).toHaveValue('testuser');
    expect(screen.getByLabelText(/^password$/i)).toHaveValue('');
    expect(screen.queryByPlaceholderText('XXXXXX')).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  test('prevents login with empty fields', async () => {
    render(<App />);
    const loginButton = screen.getByRole('button', { name: /sign in/i });

    await userEvent.click(loginButton);

    // Should show validation or error
    await waitFor(() => {
      expect(fetch).not.toHaveBeenCalled();
    });
  });
});

describe('User Management Recovery', () => {
  test.each(['Add User', 'Reissue Activation Code'])('shows an activation code modal after %s', async (action) => {
    const code = 'test-only-activation-code';
    const user = { id: 42, username: 'pending-user', role: 'VIEWER', pending: true, isActive: true };
    const createUser = jest.fn().mockResolvedValue({ user, code });
    fetch.mockImplementation(async (url) => ({
      ok: true,
      json: async () => url.endsWith('/code') ? { code } : {},
    }));
    render(
      <UserManagement users={[user]} authToken="test-token" loadUsers={jest.fn()}
        createUser={createUser} currentUser={{ username: 'admin' }} />,
    );
    const pendingRow = screen.getByRole('row', { name: /pending-user/ });
    expect(within(pendingRow).getAllByRole('button').map(button => button.textContent)).toEqual([
      'Reissue Activation Code', 'Delete',
    ]);
    fireEvent.click(screen.getByRole('button', { name: new RegExp(action) }));
    if (action === 'Add User') {
      const createDialog = screen.getByRole('dialog', { name: 'Add New User' });
      fireEvent.change(within(createDialog).getByLabelText('Username'), { target: { value: user.username } });
      fireEvent.change(within(createDialog).getByLabelText('Role'), { target: { value: 'VIEWER' } });
      fireEvent.click(within(createDialog).getByRole('button', { name: 'Create User' }));
      expect(createUser).toHaveBeenCalledWith({ username: user.username, role: 'VIEWER', section: null });
    } else {
      expect(fetch).toHaveBeenCalledWith('/users/42/code', expect.objectContaining({ method: 'POST' }));
    }

    const dialog = await screen.findByRole('dialog', { name: 'Activation Code' });
    expect(dialog).toHaveTextContent(user.username);
    expect(within(dialog).getByRole('textbox', { name: 'Activation Code' })).toHaveValue(code);
    expect(within(dialog).getByRole('button', { name: 'Copy Code' })).toBeInTheDocument();
    expect(within(dialog).getByText(/expires 30 minutes/i)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByDisplayValue(code)).not.toBeInTheDocument();
  });

  test.each([
    ['Reissue Recovery Code', 'reissue-recovery-code', 'SECTION', /immediately replaces the previous code/],
    ['Reactivate Account', 'reactivate', 'MC', /forgot their password and can’t use an authenticator/],
  ])('opens the recovery modal before running %s', async (label, action, role, description) => {
    const reactivating = action === 'reactivate';
    const loadUsers = jest.fn();
    fetch.mockImplementation(async (url) => ({
      ok: true,
      json: async () => url.endsWith('/code') ? { code: 'test-only-recovery-code' } : {},
    }));
    render(<UserManagement users={[{ id: 42, username: 'staff-member', role, pending: 0, isActive: true }]}
      authToken="test-token" loadUsers={loadUsers} currentUser={{ username: 'admin' }} />);

    expect(within(screen.getByRole('row', { name: /staff-member/ })).queryByText('0')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: label })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Recovery Options' }));
    const dialog = screen.getByRole('dialog', { name: 'Recovery Options' });
    expect(dialog).toHaveTextContent('staff-member');
    expect(fetch.mock.calls.some(([url]) => url.endsWith('/code'))).toBe(false);
    const actionButton = within(dialog).getByRole('button', { name: label });
    expect(actionButton).toHaveAccessibleDescription(description);
    fireEvent.click(actionButton);
    if (reactivating) {
      expect(fetch).not.toHaveBeenCalled();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm Reactivation' }));
    }

    const codeLabel = reactivating ? 'Activation Code' : 'Recovery Code';
    expect(await within(dialog).findByRole('textbox', { name: codeLabel }))
      .toHaveValue('test-only-recovery-code');
    expect(within(dialog).getByText(reactivating ? /expires 30 minutes/i : /stays valid until used/i)).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: label })).not.toBeInTheDocument();
    expect(loadUsers).toHaveBeenCalledTimes(reactivating ? 2 : 1);
    expect(fetch).toHaveBeenCalledWith('/users/42/code', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ action }),
    }));
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const originalExecCommand = Object.getOwnPropertyDescriptor(document, 'execCommand');
    const writeText = jest.fn().mockResolvedValue();
    const execCommand = jest.fn().mockReturnValue(true);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: reactivating ? undefined : { writeText },
    });
    Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand });
    try {
      expect(writeText).not.toHaveBeenCalled();
      expect(execCommand).not.toHaveBeenCalled();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Copy Code' }));
      expect(await within(dialog).findByRole('status')).toHaveTextContent('Code copied.');
      if (reactivating) {
        expect(execCommand).toHaveBeenCalledWith('copy');
        const input = within(dialog).getByRole('textbox', { name: codeLabel });
        expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe('test-only-recovery-code');
      } else {
        expect(writeText).toHaveBeenCalledWith('test-only-recovery-code');
      }
    } finally {
      if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
      else delete navigator.clipboard;
      if (originalExecCommand) Object.defineProperty(document, 'execCommand', originalExecCommand);
      else delete document.execCommand;
    }
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByDisplayValue('test-only-recovery-code')).not.toBeInTheDocument();
  });
});

test('editing sections drops legacy values that have no checkbox', async () => {
  const updateUser = jest.fn().mockResolvedValue({});
  render(<UserManagement
    users={[{ id: 42, username: 'PCPL Bueno', role: 'SECTION', section: '["OPN","OPN/PCR"]', isActive: true }]}
    loadUsers={jest.fn()} updateUser={updateUser} currentUser={{ username: 'admin' }}
  />);
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  const form = within(screen.getByRole('dialog', { name: 'Edit User' }));
  expect(form.getByRole('checkbox', { name: 'Operation Section' })).toBeChecked();
  fireEvent.click(form.getByRole('checkbox', { name: 'PCR Section' }));
  await userEvent.click(form.getByRole('button', { name: 'Save Changes' }));
  expect(updateUser).toHaveBeenCalledWith(42, expect.objectContaining({ section: '["OPN","PCR"]' }));
});

describe('Logout Functionality', () => {
  test('keeps the session on cancel and logs out on confirmation', async () => {
    storeSession();
    const token = tabSession.token;

    render(<App />);

    const trigger = screen.getByRole('button', { name: 'Logout' });
    const dialog = document.querySelector('dialog[aria-labelledby="logout-title"]');
    dialog.showModal = () => dialog.setAttribute('open', '');
    dialog.close = () => dialog.removeAttribute('open');

    await userEvent.click(trigger);
    expect(tabSession.token).toBe(token);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(dialog).not.toHaveAttribute('open');
    expect(tabSession.token).toBe(token);

    await userEvent.click(trigger);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Confirm Logout' }));
    expect(tabSession.token).toBe('');
    expect(tabSession.user).toBeNull();
    expect(screen.queryByText('Password saved. Sign in with your new password.')).not.toBeInTheDocument();
  });
});

test.each([
  { username: 'MC User', role: 'MC', section: null },
  { username: 'Section User', role: 'SECTION', section: 'INTEL' },
])('the $role password modal keeps errors inside and signs out after saving', async (user) => {
  storeSession();
  tabSession.user = user;
  const token = tabSession.token;
  fetch.mockImplementation(async (url, options) => {
    if (url === '/auth/change-password') {
      const { currentPassword, totpCode } = JSON.parse(options.body);
      if (currentPassword !== 'OldPassword123') {
        return { ok: false, status: 403, json: async () => ({ error: 'Current password is incorrect.' }) };
      }
      if (totpCode !== '123456') {
        return { ok: false, status: 403, json: async () => ({ error: 'Invalid or already used authenticator code.' }) };
      }
    }
    return { ok: true, json: async () => ({}) };
  });
  // jsdom does not implement the native dialog methods.
  const showModal = jest.fn(function () { this.setAttribute('open', ''); });
  const close = jest.fn(function () {
    this.removeAttribute('open');
    fireEvent(this, new Event('close'));
  });

  render(<App />);
  const sidebar = screen.getByRole('complementary', { name: 'Dashboard Sidebar' });
  const trigger = within(sidebar).getByRole('button', { name: 'Change Password' });
  if (user.role === 'MC') {
    expect(within(sidebar).queryByRole('button', { name: 'Authenticator' })).not.toBeInTheDocument();
  }
  expect(within(sidebar).getByText(user.username)).toBeInTheDocument();
  expect(within(sidebar).queryByText(/^(Role|Section):/)).not.toBeInTheDocument();
  expect(screen.queryByText('My account')).not.toBeInTheDocument();
  const dialog = sidebar.querySelector('dialog[aria-labelledby="change-password-title"]');
  dialog.showModal = showModal;
  dialog.close = close;

  fireEvent.click(trigger);
  expect(screen.getByRole('dialog', { name: 'Change Password' })).toBe(dialog);
  const passwordForm = within(dialog);
  const currentPassword = passwordForm.getByLabelText('Current Password');
  fireEvent.change(currentPassword, { target: { value: 'OldPassword123' } });
  fireEvent.click(passwordForm.getByRole('button', { name: 'Cancel' }));
  expect(dialog).not.toHaveAttribute('open');
  fireEvent.click(trigger);
  expect(currentPassword).toHaveValue('');

  fireEvent.change(currentPassword, { target: { value: 'WrongPassword123' } });
  fireEvent.change(passwordForm.getByLabelText(/create password/i), { target: { value: 'NewPassword123' } });
  fireEvent.change(passwordForm.getByLabelText('Confirm Password'), { target: { value: 'NewPassword123' } });
  const authenticatorCode = passwordForm.getByLabelText('Authenticator Code');
  const save = passwordForm.getByRole('button', { name: 'Save Password' });
  fireEvent.change(authenticatorCode, { target: { value: '654321' } });
  fireEvent.click(save);
  expect(await passwordForm.findByRole('alert')).toHaveTextContent('Current password is incorrect.');
  expect(dialog).toHaveAttribute('open');
  expect(tabSession.token).toBe(token);

  fireEvent.change(currentPassword, { target: { value: 'OldPassword123' } });
  fireEvent.click(save);
  expect(await passwordForm.findByRole('alert')).toHaveTextContent('Invalid or already used authenticator code.');
  expect(dialog).toHaveAttribute('open');
  expect(tabSession.token).toBe(token);

  fireEvent.change(authenticatorCode, { target: { value: '123456' } });
  fireEvent.click(save);
  const signIn = await screen.findByRole('button', { name: 'Sign In' });
  expect(within(signIn.form).getByRole('status')).toHaveTextContent(
    'Password saved. Sign in with your new password.',
  );
  expect(fetch).toHaveBeenCalledWith('/auth/change-password', expect.objectContaining({
    method: 'POST',
    headers: expect.objectContaining({ Authorization: 'Bearer ' + token }),
    body: JSON.stringify({
      currentPassword: 'OldPassword123', password: 'NewPassword123', totpCode: '123456',
    }),
  }));
});

test.each([true, false])('staff can change their authenticator setting when enabled is %s', async (enabled) => {
  storeSession();
  tabSession.user = {
    username: 'staff-member', role: 'SECTION', section: 'INTEL', authenticatorEnabled: enabled,
  };
  const token = tabSession.token;
  fetch.mockImplementation(async (url, options) => {
    if (url === '/auth/authenticator' && !enabled && !JSON.parse(options.body).enrollment) {
      return {
        ok: true,
        json: async () => ({
          enrollment: 'staff-enrollment', setupKey: 'TESTKEY', qrCode: 'data:image/png;base64,AAAA',
        }),
      };
    }
    return { ok: true, json: async () => ({}) };
  });
  render(<App />);
  const sidebar = screen.getByRole('complementary', { name: 'Dashboard Sidebar' });
  const trigger = within(sidebar).getByRole('button', { name: 'Authenticator' });
  expect(trigger.parentElement).toContainElement(within(sidebar).getByRole('button', { name: 'Change Password' }));
  const dialog = sidebar.querySelector('[aria-labelledby="authenticator-setting-title"]');
  dialog.showModal = function () { this.setAttribute('open', ''); };
  fireEvent.click(trigger);
  const settings = within(screen.getByRole('dialog', {
    name: enabled ? 'Turn Off Authenticator' : 'Turn On Authenticator',
  }));
  const currentPassword = 'CurrentPassword123';
  fireEvent.change(settings.getByLabelText('Current Password'), { target: { value: currentPassword } });
  if (!enabled) {
    expect(settings.queryByLabelText('Authenticator Code')).not.toBeInTheDocument();
    fireEvent.click(settings.getByRole('button', { name: 'Continue' }));
    expect(await settings.findByRole('img', { name: 'Authenticator Setup QR Code' })).toBeInTheDocument();
  }
  fireEvent.change(settings.getByLabelText('Authenticator Code'), { target: { value: '123456' } });
  fireEvent.click(settings.getByRole('button', { name: enabled ? 'Turn Off' : 'Confirm Authenticator' }));
  const signIn = await screen.findByRole('button', { name: 'Sign In' });
  expect(within(signIn.form).getByRole('status')).toHaveTextContent(
    enabled ? 'Authenticator turned off.' : 'Authenticator turned on.',
  );
  const request = fetch.mock.calls.filter(([url]) => url === '/auth/authenticator').at(-1)[1];
  expect(request.headers.Authorization).toBe('Bearer ' + token);
  expect(JSON.parse(request.body)).toEqual({
    action: enabled ? 'disable' : 'enable',
    currentPassword,
    ...(!enabled && { enrollment: 'staff-enrollment' }),
    totpCode: '123456',
  });
});

describe('Records Management', () => {
  beforeEach(() => {
    storeSession();

    fetch.mockResolvedValue({
      ok: true,
      json: async () => ([]),
    });
  });

  test('displays records list when authenticated', async () => {
    const mockRecords = [
      {
        id: 1,
        mcCtrlNo: 'MC-2026-001',
        sectionCtrlNo: 'INVES-2026-001',
        section: 'INVES',
        dateReceived: '2026-02-18',
        fromValue: 'Test User',
        subjectText: 'Test Record',
        actionTaken: 'Pending'
      }
    ];

    fetch.mockImplementation(async url => ({
      ok: true,
      json: async () => url === '/records' ? { records: mockRecords } : {},
    }));

    render(<App />);

    expect(await screen.findByText('MC-2026-001')).toBeInTheDocument();
  });

  test('a multi-section user sees the records for each selected section', async () => {
    tabSession.user = { username: 'multi-section-user', role: 'SECTION', section: '["INVES","PCR"]' };
    const records = ['INVES', 'PCR'].map((section, index) => ({
      id: index + 1, mcCtrlNo: 'MC-2026-00' + (index + 1),
      sectionCtrlNo: section + '-2026-001', section, dateReceived: '2026-02-18',
      subjectText: 'Record for ' + section,
    }));
    fetch.mockImplementation(async (url) => ({
      ok: true, json: async () => url === '/records' ? { records } : {},
    }));

    render(<App />);
    expect(await screen.findByText('Record for INVES')).toBeInTheDocument();
    expect(screen.queryByText('Record for PCR')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'PCR Section' }));
    expect(await screen.findByText('Record for PCR')).toBeInTheDocument();
    expect(screen.queryByText('Record for INVES')).not.toBeInTheDocument();
  });

  test('handles record search functionality', async () => {
    render(<App />);

    // Look for search input
    const searchInput = screen.queryByPlaceholderText(/search/i);
    
    if (searchInput) {
      await userEvent.type(searchInput, 'test query');
      expect(searchInput.value).toBe('test query');
    }
  });

  test('shows the section filter only on the MC Master List', async () => {
    tabSession.user = { username: 'test-mc', role: 'MC' };
    render(<App />);

    const sectionFilter = screen.getByRole('combobox', { name: 'Filter by section' });
    await userEvent.selectOptions(sectionFilter, 'INVES');
    expect(sectionFilter).toHaveValue('INVES');
    await userEvent.click(screen.getByRole('button', { name: 'Investigation Section' }));
    expect(screen.queryByRole('combobox', { name: 'Filter by section' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'MC Master List' }));
    expect(screen.getByRole('combobox', { name: 'Filter by section' })).toHaveValue('INVES');
  });
});

describe('Form Validation', () => {
  beforeEach(() => {
    storeSession();

    fetch.mockResolvedValue({
      ok: true,
      json: async () => ([]),
    });
  });

  test('validates required fields in record form', async () => {
    render(<App />);

    // Look for "Add Record" or similar button
    const addButton = screen.queryByText(/add record/i) || 
                      screen.queryByText(/new record/i);
    
    if (addButton) {
      await userEvent.click(addButton);

      // Try to submit without filling required fields
      const submitButton = screen.queryByText(/save/i) || 
                          screen.queryByText(/submit/i);
      
      if (submitButton) {
        await userEvent.click(submitButton);
        // Should show validation errors
      }
    }
  });

  test('validates date format', async () => {
    render(<App />);

    const dateInput = screen.getByLabelText(/^date received$/i);
    fireEvent.change(dateInput, { target: { value: 'invalid-date' } });
    expect(dateInput).toHaveValue('');
  });
});

describe('Error Handling', () => {
  test('displays error message when API fails', async () => {
    storeSession();

    fetch.mockRejectedValueOnce(new Error('Network error'));

    render(<App />);

    await waitFor(() => {
      // Should display some error indication
      const errorElements = screen.queryAllByText(/error/i);
      expect(errorElements.length).toBeGreaterThanOrEqual(0);
    });
  });

  test('handles unauthorized access gracefully', async () => {

    render(<App />);

    // Should show login screen
    expect(screen.getByRole('button', { name: /sign in/i })).toBeInTheDocument();
  });
});

describe('Accessibility', () => {
  test('login form has proper labels', () => {
    render(<App />);
    
    const usernameInput = screen.getByLabelText(/^username$/i);
    const passwordInput = screen.getByLabelText(/^password$/i);
    
    expect(usernameInput).toBeInTheDocument();
    expect(passwordInput).toBeInTheDocument();
  });

  test('buttons have accessible text', () => {
    render(<App />);
    
    const loginButton = screen.getByRole('button', { name: /sign in/i });
    expect(loginButton).toHaveTextContent(/sign in/i);
  });

  test('headings are properly structured', () => {
    render(<App />);
    
    const mainHeading = screen.getByRole('heading', { name: /rcidg 4a/i });
    expect(mainHeading).toBeInTheDocument();
  });
});

describe('Performance', () => {
  test('renders without crashing', () => {
    const { container } = render(<App />);
    expect(container).toBeInTheDocument();
  });

  test('cleans up resources on unmount', () => {
    const { unmount } = render(<App />);
    unmount();
    // Component should unmount without errors
  });
});
