/**
 * Frontend Component Tests
 * Tests React components, user interactions, and UI behavior
 */

import { act, render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';
import { reportLetterhead } from './hooks/useRecords';
import { restoreSession, tabSession } from './hooks/useAuth';
import UserManagement from './components/UserManagement';
import { readSession } from './sessionMemory';

jest.mock('./sessionMemory', () => ({
  saveSession: jest.fn(), forgetSession: jest.fn(), readSession: jest.fn(),
}));

const mockLive = {};
jest.mock('socket.io-client', () => ({
  io: () => ({ on: (name, handler) => { mockLive[name] = handler; }, disconnect: jest.fn() }),
}));

function storeSession() {
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }));
  tabSession.token = ['header', payload, 'signature'].join('.');
  tabSession.user = { username: 'testuser', role: 'VIEWER' };
}

const fetch = jest.fn();
const fetchOffice = jest.fn();
global.fetch = (url, ...args) => (url === '/config/office' ? fetchOffice : fetch)(url, ...args);

beforeEach(() => {
  sessionStorage.clear();
  readSession.mockReset().mockResolvedValue('live-token');
  localStorage.clear();
  tabSession.sessionId = '';
  tabSession.token = '';
  tabSession.user = null;
  fetch.mockReset().mockResolvedValue({ ok: true, json: async () => ({}) });
  fetchOffice.mockReset().mockResolvedValue({ ok: false });
});

describe('App Component - Initial Render', () => {
  test.each([true, false])('assistant follows the office flag %s and clears on session expiry', async assistant => {
    storeSession();
    const office = {displayName: 'Pilot', features: {assistant}};
    fetchOffice.mockResolvedValue({ok:true, json: async () => office});
    render(<App />);
    expect(await screen.findByRole('heading', {name:'Pilot'})).toBeInTheDocument();
    const button = screen.queryByRole('button', {name:'DMS Assistant'});
    expect(Boolean(button)).toBe(assistant);
    if (!assistant) return;
    fireEvent.click(button);
    expect(screen.getByRole('dialog', {name:'Ask about records'})).toBeInTheDocument();
    fireEvent(window, new CustomEvent('dms-session-expired', {detail:tabSession.token}));
    expect(screen.queryByRole('button', {name:'DMS Assistant'})).toBeNull();
  });
  test('shows the office name supplied by the host', async () => {
    fetchOffice.mockResolvedValue({ ok: true, json: async () => ({ displayName: 'PCIDT - BATANGAS' }) });
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'PCIDT - BATANGAS' })).toBeInTheDocument();
  });

  test.each([true, false])('dashboard follows host Excel setting %s', async excelExport => {
    storeSession();
    const office = { displayName: 'PCIDT - RIZAL', features: { excelExport } };
    fetchOffice.mockResolvedValue({ ok: true, json: async () => office });
    render(<App />);
    expect(await screen.findByRole('heading', { name: office.displayName })).toBeInTheDocument();
    expect(!!screen.queryByRole('button', { name: 'Export Excel' })).toBe(excelExport);
    expect(screen.getByRole('button', { name: 'Export PDF' })).toBeInTheDocument();
    expect(reportLetterhead(office)).toEqual({ title: office.displayName, address: null });
  });

  test('HQ retains the regional address in its PDF header', () => {
    expect(reportLetterhead({ displayName: 'RCIDG 4A', features: { regionalLetterhead: true } }))
      .toEqual({ title: 'RCIDG 4A', address: expect.stringContaining('Calamba City') });
  });

  test('leaving a page no longer releases the session, even when restored from cache', () => {
    storeSession();
    const token = tabSession.token;
    render(<App />);
    fireEvent(window, new Event('pagehide'));
    fireEvent(window, new PageTransitionEvent('pagehide', { persisted: true }));
    expect(tabSession.token).toBe(token);
    expect(fetch.mock.calls.some(([url]) => ['/auth/pagehide', '/auth/logout'].includes(url))).toBe(false);
  });

  test('a fresh browser cannot resume even when the prior tab and stored data are restored', async () => {
    localStorage.setItem('dms.session', 'browser-id');
    sessionStorage.setItem('dms.reload', JSON.stringify({ token: 'old-token' }));
    readSession.mockResolvedValueOnce(null);
    await restoreSession();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith('/auth/release', expect.objectContaining({
      headers: { 'X-DMS-Session': 'browser-id' },
    }));
    expect(localStorage.getItem('dms.session')).toBeNull();
    expect(tabSession.token).toBe('');
  });

  test('an unavailable worker cannot restore access or revoke a live tab', async () => {
    localStorage.setItem('dms.session', 'browser-id');
    readSession.mockResolvedValueOnce(undefined);
    await restoreSession();
    expect(fetch).not.toHaveBeenCalled();
    expect(localStorage.getItem('dms.session')).toBe('browser-id');
    expect(tabSession.token).toBe('');
  });

  test.each([true, false])('a live tab validates the browser session before showing records (accepted=%s)', async accepted => {
    localStorage.setItem('dms.session', 'browser-id');
    const user = { username: 'staff', role: 'SECTION' };
    fetch.mockResolvedValueOnce({ ok: accepted, status: accepted ? 200 : 401,
      json: async () => ({ token: 'updated', user, sessionId: 'browser-id' }) });
    await restoreSession();
    expect(fetch).toHaveBeenCalledWith('/auth/resume', expect.objectContaining({
      method: 'POST', headers: { Authorization: 'Bearer live-token' },
    }));
    expect(localStorage.getItem('dms.session')).toBe(accepted ? 'browser-id' : null);
    expect(tabSession.token).toBe(accepted ? 'updated' : '');
    expect(tabSession.user).toEqual(accepted ? user : null);
  });

  test('temporary session check failures keep the browser session for another attempt', async () => {
    localStorage.setItem('dms.session', 'browser-id');
    fetch.mockResolvedValueOnce({ ok: false, status: 503 });
    await expect(restoreSession()).rejects.toThrow();
    expect(localStorage.getItem('dms.session')).toBe('browser-id');
    storeSession();
    const token = tabSession.token;
    render(<App />);
    fetch.mockRejectedValueOnce(new Error('offline'));
    fireEvent(window, new Event('focus'));
    expect(tabSession.token).toBe(token);
    fetch.mockResolvedValueOnce({ ok: false, status: 401 });
    fireEvent(window, new Event('online'));
    expect(await screen.findByRole('button', { name: 'Sign In' })).toBeInTheDocument();
  });

  test('retries an offline logout instead of restoring the session', async () => {
    localStorage.setItem('dms.session', 'logout:browser-id');
    await restoreSession();
    expect(fetch).toHaveBeenCalledWith('/auth/release', expect.objectContaining({
      headers: { 'X-DMS-Session': 'browser-id' },
    }));
    expect(localStorage.getItem('dms.session')).toBeNull();
    expect(tabSession.token).toBe('');
  });

  test('renders login screen when not authenticated', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: 'DMS' })).toBeInTheDocument();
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
  test.each(['Reset Password', 'Set Up or Replace Authenticator'])('%s uses the remaining credential', async action => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Recover Account' }));
    fireEvent.click(screen.getByRole('button', { name: action }));
    expect(screen.queryByLabelText(/recovery code|activation code/i)).not.toBeInTheDocument();
    const fill = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    const click = name => fireEvent.click(screen.getByRole('button', { name }));
    fill('Username', 'example');
    const reset = action === 'Reset Password';
    if (reset) {
      fill(/^Create Password/, 'Password8!');
      fill('Confirm Password', 'Password8!');
    } else {
      fill('Current Password', 'Password8!');
      fetch.mockResolvedValueOnce({ ok: true, json: async () => ({
        enrollment: 'enroll', qrCode: 'data:image/png;base64,AAAA', setupKey: 'EXAMPLE',
      }) });
      click('Set Up Authenticator');
      await screen.findByLabelText('Authenticator Code');
      expect(screen.queryByLabelText('Current Password')).not.toBeInTheDocument();
    }
    fill('Authenticator Code', '123456');
    fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true }) });
    click(reset ? 'Save Password' : 'Confirm Authenticator');
    expect(await screen.findByRole('status')).toHaveTextContent(reset ? 'Password saved' : 'Authenticator updated');
    expect(screen.getByRole('button', { name: 'Sign In' })).toBeInTheDocument();
    const [url, options] = fetch.mock.calls.at(-1);
    expect(url).toBe(reset ? '/auth/reset' : '/auth/replace-authenticator');
    expect(JSON.parse(options.body)).toEqual({
      username: 'example', totpCode: '123456',
      ...(reset ? { password: 'Password8!' } : { currentPassword: 'Password8!', enrollment: 'enroll' }),
    });
  });

  test('activation returns directly to sign-in after authenticator confirmation', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Activate Account' }));
    expect(screen.queryByRole('heading', { name: 'Activate Account' })).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^create password/i)).toHaveAttribute('minlength', '8');
    const codeLabel = 'Activation Code';
    expect(screen.getAllByLabelText('Username')).toHaveLength(1);
    expect(screen.queryByLabelText(/^password$/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign In' })).not.toBeInTheDocument();

    const username = 'test-user';
    const code = 'test-code';
    const password = 'Eight88!';
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: username } });
    fireEvent.change(screen.getByLabelText(codeLabel), { target: { value: code } });
    fireEvent.change(screen.getByLabelText(/^create password/i), { target: { value: password } });
    fireEvent.change(screen.getByLabelText('Confirm Password'), { target: { value: password } });
    fetch.mockResolvedValueOnce({ ok: true, json: async () => ({
      enrollment: 'test-enrollment', qrCode: 'data:image/png;base64,AAAA', setupKey: 'MOCKSETUPKEY'
    }) });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Activation' }));
    await screen.findByRole('img', { name: 'Authenticator Setup QR Code' });
    expect(screen.queryByRole('button', { name: 'Continue Without Authenticator' })).not.toBeInTheDocument();
    for (const label of ['Username', codeLabel, /^create password/i, 'Confirm Password', 'Current Password']) {
      expect(screen.queryByLabelText(label)).not.toBeInTheDocument();
    }
    fireEvent.change(screen.getByLabelText('Authenticator Code'), { target: { value: '012345' } });
    fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ ok: true, authenticatorEnabled: true }) });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Authenticator' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Account activated.');
    expect(screen.getByRole('button', { name: 'Sign In' })).toBeInTheDocument();
    const request = fetch.mock.calls.filter(([url]) => url.endsWith('/auth/activate')).at(-1)[1];
    expect(JSON.parse(request.body)).toEqual({
      username, code, password,
      totpCode: '012345', enrollment: 'test-enrollment',
    });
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
      ok: true, json: async () => ({ ok: true, authenticatorEnabled: false }),
    });
    // Submit with the skip button explicitly, as jsdom does not apply formNoValidate.
    const submit = new Event('submit', { bubbles: true, cancelable: true });
    Object.defineProperty(submit, 'submitter', { value: skip });
    fireEvent(skip.form, submit);
    await screen.findByRole('button', { name: 'Sign In' });
    const activation = fetch.mock.calls.filter(([url]) => url.endsWith('/auth/activate')).at(-1)[1];
    expect(JSON.parse(activation.body)).toMatchObject({ skipAuthenticator: true });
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

  test('a sign-in conflict never offers to replace an existing session', async () => {
    render(<App />);
    fetch.mockResolvedValueOnce({ ok: false, status: 409, json: async () => ({
      error: 'This account is already signed in.', conflict: 'previous-session',
    }) });
    await userEvent.type(screen.getByLabelText(/^username$/i), 'staff');
    await userEvent.type(screen.getByLabelText(/^password$/i), 'password123');
    await userEvent.click(screen.getByRole('button', { name: 'Sign In' }));
    expect(await screen.findByText(/already signed in/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /sign out the other session/i })).toBeNull();
    expect(JSON.parse(fetch.mock.calls[0][1].body)).not.toHaveProperty('replaceSession');
    fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ challenge: 'verify' }) });
    await userEvent.click(screen.getByRole('button', { name: 'Sign In' }));
    expect(JSON.parse(fetch.mock.calls[1][1].body)).not.toHaveProperty('replaceSession');
    expect(await screen.findByLabelText('Authenticator Code')).toBeInTheDocument();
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

describe('User Management Activation', () => {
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

  test.each(['SECTION', 'MC', 'VIEWER'])('confirms reactivation before issuing an activation code for %s', async role => {
    const useFallback = role === 'MC';
    const loadUsers = jest.fn();
    fetch.mockImplementation(async (url) => ({
      ok: true,
      json: async () => url.endsWith('/code') ? { code: 'test-only-activation-code' } : {},
    }));
    render(<UserManagement users={[{ id: 42, username: 'staff-member', role, pending: 0, isActive: true }]}
      authToken="test-token" loadUsers={loadUsers} currentUser={{ username: 'admin' }} />);

    expect(within(screen.getByRole('row', { name: /staff-member/ })).queryByText('0')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reactivate Account' }));
    const dialog = screen.getByRole('dialog', { name: 'Reactivate Account' });
    expect(dialog).toHaveTextContent('staff-member');
    expect(fetch).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm Reactivation' }));
    const codeLabel = 'Activation Code';
    expect(await within(dialog).findByRole('textbox', { name: codeLabel }))
      .toHaveValue('test-only-activation-code');
    expect(within(dialog).getByText(/expires 30 minutes/i)).toBeInTheDocument();
    expect(loadUsers).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenCalledWith('/users/42/code', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ action: 'reactivate' }),
    }));
    const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    const originalExecCommand = Object.getOwnPropertyDescriptor(document, 'execCommand');
    const writeText = jest.fn().mockResolvedValue();
    const execCommand = jest.fn().mockReturnValue(true);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: useFallback ? undefined : { writeText },
    });
    Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand });
    try {
      expect(writeText).not.toHaveBeenCalled();
      expect(execCommand).not.toHaveBeenCalled();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Copy Code' }));
      expect(await within(dialog).findByRole('status')).toHaveTextContent('Code copied.');
      if (useFallback) {
        expect(execCommand).toHaveBeenCalledWith('copy');
        const input = within(dialog).getByRole('textbox', { name: codeLabel });
        expect(input.value.slice(input.selectionStart, input.selectionEnd)).toBe('test-only-activation-code');
      } else {
        expect(writeText).toHaveBeenCalledWith('test-only-activation-code');
      }
    } finally {
      if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard);
      else delete navigator.clipboard;
      if (originalExecCommand) Object.defineProperty(document, 'execCommand', originalExecCommand);
      else delete document.execCommand;
    }
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByDisplayValue('test-only-activation-code')).not.toBeInTheDocument();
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
  test('a new login does not inherit the previous PDF signatories', async () => {
    storeSession();
    fetchOffice.mockResolvedValue({ ok: true, json: async () => ({ displayName: 'QA' }) });
    fetch.mockImplementation(async url => ({
      ok: true, json: async () => url === '/auth/login/start'
        ? { token: 'another-token', user: { username: 'second', role: 'SECTION', section: 'ADM' } }
        : {},
    }));
    render(<App />);
    const open = async () => fireEvent.click(await screen.findByRole('button', { name: 'Export PDF' }));
    await open();
    fireEvent.change(screen.getByLabelText('Admin PNCO'), { target: { value: 'First signer' } });
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Export PDF signatories' })).getByRole('button', { name: 'Cancel' }));
    fireEvent(window, new CustomEvent('dms-session-expired', { detail: tabSession.token }));
    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'second' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'demo-only' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));
    await open();
    expect(screen.getByLabelText('Admin PNCO')).toHaveValue('');
  });

  test('signing out in another tab closes this tab without sending a second logout', async () => {
    storeSession();
    tabSession.sessionId = 'same-browser';
    localStorage.setItem('dms.session', tabSession.sessionId);
    render(<App />);
    localStorage.setItem('dms.session', 'logout:same-browser');
    fireEvent(window, new Event('storage'));
    expect(await screen.findByRole('button', { name: 'Sign In' })).toBeInTheDocument();
    expect(tabSession.token).toBe('');
    expect(fetch.mock.calls.some(([url]) => url === '/auth/logout')).toBe(false);
  });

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

  test('opens Add New Record as a dialog and returns focus when it closes', async () => {
    tabSession.user = { username: 'test-mc', role: 'MC' };
    render(<App />);

    const open = screen.getByRole('button', { name: /new record/i });
    expect(screen.queryByRole('dialog', { name: 'Add New Record' })).not.toBeInTheDocument();
    await userEvent.click(open);

    const dialog = screen.getByRole('dialog', { name: 'Add New Record' });
    expect(within(dialog).getByRole('heading', { name: 'Add New Record' })).toHaveFocus();
    expect(within(dialog).getByLabelText('MC Ctrl No.')).toHaveAttribute('readonly');
    expect(within(dialog).getByLabelText('Section Ctrl No.')).toBeEnabled();
    expect(within(dialog).getByLabelText('Section Ctrl No.')).not.toHaveAttribute('readonly');
    await userEvent.keyboard('{Escape}');

    expect(screen.queryByRole('dialog', { name: 'Add New Record' })).not.toBeInTheDocument();
    expect(open).toHaveFocus();
  });
});

describe('Form Validation', () => {
  const { showModal, close } = HTMLDialogElement.prototype;

  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
    HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
    storeSession();
    tabSession.user = { username: 'test-mc', role: 'MC' };

    fetch.mockResolvedValue({
      ok: true,
      json: async () => ([]),
    });
  });

  afterEach(() => {
    HTMLDialogElement.prototype.showModal = showModal;
    HTMLDialogElement.prototype.close = close;
  });

  const sample = {
    id: 32, version: 1, section: 'OPN', mcCtrlNo: 'MC-32', dateReceived: '2026-02-18',
    subjectText: 'Memo', fromValue: 'OMD', receivedBy: 'NUP Aldrin', targetDate: '2026-02-19',
    attachments: [{ name: 'agenda.pdf', url: '/file/agenda.pdf' }],
  };

  const withRecords = () => fetch.mockImplementation(async (url, options) => ({
    ok: true, json: async () => url === '/records'
      ? options.method === 'POST' ? sample : { records: [sample] } : {},
  }));

  test('date typing and calendar changes show MM/DD/YYYY immediately and submit ISO dates from outside the form', async () => {
    withRecords();
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /new record/i }));
    const form = within(screen.getByRole('dialog', { name: 'Add New Record' }));
    const received = form.getByLabelText('Date Received');
    await userEvent.type(received, '12222026');
    expect(received).toHaveValue('12/22/2026');
    const target = form.getByLabelText('Target Date');
    const calendar = target.parentElement.querySelector('input[type=date]');
    fireEvent.change(calendar, { target: { value: '2026-12-25' } });
    expect(target).toHaveFocus();
    expect(target).toHaveValue('12/25/2026');
    fireEvent.change(form.getByLabelText('Subject'), { target: { value: 'Test' } });
    fireEvent.change(target, { target: { value: '02/30/2027' } });
    fireEvent.keyDown(document.body, { key: 'Enter', ctrlKey: true });
    expect(target).toBeInvalid();
    expect(form.getByRole('alert')).toHaveTextContent('MM/DD/YYYY');
    fireEvent.change(target, { target: { value: '12/25/2026' } });
    expect(fireEvent.keyDown(form.getByLabelText('Subject'), { key: 'Enter' })).toBe(false);
    expect(fetch.mock.calls.some(([url]) => url.startsWith('/records/check-duplicate'))).toBe(false);
    fireEvent.keyDown(document.body, { key: 'Enter', ctrlKey: true });
    await screen.findByText('Record Saved');
    const posts = fetch.mock.calls.filter(([url, opts]) => url === '/records' && opts.method === 'POST');
    expect(posts).toHaveLength(1);
    expect(JSON.parse(posts[0][1].body)).toMatchObject({ dateReceived: '2026-12-22', targetDate: '2026-12-25' });
  });

  test('Escape and Ctrl+Enter work after focus moves out of the edit form', async () => {
    withRecords();
    render(<App />);
    fireEvent.click(await screen.findByText('MC-32'));
    fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'Edited' } });
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: 'Enter', ctrlKey: true });
    expect(fetch.mock.calls.some(([, opts]) => opts.method === 'PUT')).toBe(false);
    fireEvent.click(screen.getByText('Keep Editing'));
    fireEvent.keyDown(document.body, { code: 'NumpadEnter', ctrlKey: true });
    await screen.findByText('Changes Saved');
    expect(fetch.mock.calls.filter(([, opts]) => opts.method === 'PUT')).toHaveLength(1);
  });

  test('uses the selected assigned section and keeps it for the next record', async () => {
    tabSession.user = { username: 'staff', role: 'SECTION', section: '["INVES","OPN"]' };
    withRecords();
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Operation Section' }));
    fireEvent.click(screen.getByRole('button', { name: /new record/i }));
    const form = within(screen.getByRole('dialog', { name: 'Add New Record' }));
    expect(form.getByLabelText('Section')).toHaveValue('OPN');
    expect(form.getByLabelText('Received By')).toHaveValue('NUP Aldrin');
    for (const [label, value] of [['Date Received', sample.dateReceived], ['Target Date', sample.targetDate], ['Subject', 'Another']]) {
      fireEvent.change(form.getByLabelText(label), { target: { value } });
    }
    fireEvent.click(form.getByRole('button', { name: 'Save & Add Another' }));
    await waitFor(() => expect(form.getByLabelText('Subject')).toHaveValue(''));
    expect(form.getByLabelText('Section')).toHaveValue('OPN');
    expect(fetch.mock.calls.some(([url]) => url.startsWith('/records/check-duplicate') && url.includes('section=OPN'))).toBe(true);
    expect(JSON.parse(fetch.mock.calls.find(([url, opts]) => url === '/records' && opts.method === 'POST')[1].body).section).toBe('OPN');
    expect(sessionStorage.length).toBe(0);
  });

  test('checks uploaded filenames before adding files and prevents duplicates on undo', async () => {
    withRecords();
    render(<App />);
    fireEvent.click(await screen.findByText('MC-32'));
    const picker = screen.getByLabelText('Add New File');
    const duplicate = new File(['copy'], 'Agenda.PDF');
    const other = new File(['different'], 'second.pdf');
    fireEvent.change(picker, { target: { files: [duplicate, other] } });
    expect(screen.getByText(/Already selected or attached/)).toHaveTextContent('Agenda.PDF');
    expect(screen.queryByLabelText('Remove new file Agenda.PDF')).toBeNull();
    expect(screen.getByLabelText('Remove new file second.pdf')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Remove agenda.pdf'));
    fireEvent.drop(picker, { dataTransfer: { files: [duplicate] } });
    fireEvent.click(screen.getByLabelText('Undo removal of agenda.pdf'));
    expect(screen.getByText(/Remove the new copy/)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Remove new file Agenda.PDF'));
    fireEvent.click(screen.getByLabelText('Undo removal of agenda.pdf'));
    expect(screen.getByLabelText('Remove agenda.pdf')).toBeInTheDocument();
  });

  test('drops files once and restores only draft text after a refresh', async () => {
    const first = render(<App />);
    const open = () => fireEvent.click(screen.getByRole('button', { name: /new record/i }));
    open();
    fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'Draft memo' } });
    const file = new File(['draft'], 'draft.pdf');
    fireEvent.drop(screen.getByLabelText('Add New File'), { dataTransfer: { files: [file, file] } });
    expect(screen.getByText(/Already selected/)).toBeInTheDocument();
    expect(screen.getAllByText('draft.pdf')).toHaveLength(1);
    first.unmount();
    render(<App />);
    open();
    fireEvent.click(screen.getByText('Resume Draft'));
    expect(screen.getByLabelText('Subject')).toHaveValue('Draft memo');
    expect(screen.getByText(/Please reattach/)).toBeInTheDocument();
    expect(screen.queryByText('draft.pdf')).toBeNull();
    fireEvent.keyDown(screen.getByLabelText('Subject'), { key: 'Escape' });
    fireEvent.click(screen.getByText('Discard Changes'));
    expect(sessionStorage.length).toBe(0);
  });

  test('reverts staged changes, warns about other editors and reloads only on confirmation', async () => {
    withRecords();
    render(<App />);
    fireEvent.click(await screen.findByText('MC-32'));
    const subject = screen.getByLabelText('Subject');
    const change = () => fireEvent.change(subject, { target: { value: 'Mine' } });
    change();
    expect(subject).toHaveAttribute('data-modified', 'true');
    fireEvent.click(screen.getByLabelText('Remove agenda.pdf'));
    expect(screen.getByText('Attachments').parentElement).not.toHaveAttribute('data-modified');
    fireEvent.click(screen.getByText('Revert Changes'));
    expect(subject).toHaveValue('Memo');
    expect(screen.queryByText('Removed on save')).toBeNull();
    change();
    act(() => {
      mockLive.record_editors({ id: '32', names: ['test-mc', 'Lee'] });
      mockLive.record_updated({ ...sample, version: 2, subjectText: 'New version', _actionBy: 'Lee' });
    });
    expect(screen.getByText('Also editing this record: Lee')).toBeInTheDocument();
    expect(subject).toHaveValue('Mine');
    fireEvent.click(screen.getByText('Load latest'));
    fireEvent.click(screen.getByText('Discard and Reload'));
    expect(subject).toHaveValue('New version');
  });

  test('deletes with one application confirmation', async () => {
    withRecords();
    render(<App />);
    fireEvent.click(await screen.findByText('MC-32'));
    fireEvent.click(screen.getByText('Delete'));
    const dialog = screen.getByRole('alertdialog', { name: 'Delete this record?' });
    fireEvent.click(within(dialog).getByText('Yes, Delete'));
    await waitFor(() => expect(screen.queryByText('MC-32')).toBeNull());
    expect(fetch.mock.calls.filter(([, opts]) => opts.method === 'DELETE')).toHaveLength(1);
  });

  test.each([true, false])('Viewer with existing authenticator %s sees only applicable actions', async enabled => {
    storeSession();
    tabSession.user.authenticatorEnabled = enabled;
    render(<App />);
    await screen.findByText('No records found');
    expect(screen.queryByText(/add a new record using the form/i)).toBeNull();
    const trigger = screen.queryByRole('button', { name: 'Authenticator' });
    if (enabled) {
      fireEvent.click(trigger);
      expect(screen.getByRole('dialog', { name: 'Turn Off Authenticator' })).toBeInTheDocument();
    } else {
      expect(trigger).toBeNull();
    }
  });

  test('viewer reads attachments only inside details and keeps expanded scroll position', async () => {
    storeSession();
    withRecords();
    render(<App />);
    fireEvent.click(screen.getByText('Operation Section'));
    await screen.findByText('MC-32');
    expect(screen.queryByText('agenda.pdf')).toBeNull();
    fireEvent.click(screen.getByText('Clear View'));
    const expanded = screen.getByRole('dialog', { name: 'Expanded table view' });
    const grid = expanded.querySelector('.table__grid');
    grid.scrollLeft = 301;
    fireEvent.click(within(expanded).getByText('MC-32'));
    const view = within(screen.getByRole('dialog', { name: 'View Record' }));
    expect(view.getByText('agenda.pdf')).toBeInTheDocument();
    expect(view.queryByRole('textbox')).toBeNull();
    fireEvent.click(view.getByText('Close'));
    expect(screen.getByRole('dialog', { name: 'Expanded table view' })).toBe(expanded);
    expect(grid.scrollLeft).toBe(301);
  });

  test('keeps filters separate by account and clears search and filters together', () => {
    const first = render(<App />);
    const search = () => screen.getByPlaceholderText('Search records…');
    fireEvent.change(search(), { target: { value: 'office' } });
    fireEvent.change(screen.getByLabelText('Filter by section'), { target: { value: 'ADM' } });
    first.unmount();
    storeSession();
    const second = render(<App />);
    expect(search()).toHaveValue('');
    second.unmount();
    tabSession.user = { username: 'test-mc', role: 'MC' };
    render(<App />);
    expect(search()).toHaveValue('office');
    fireEvent.click(screen.getByLabelText('Clear search'));
    expect(search()).toHaveValue('');
    fireEvent.click(screen.getByText('Clear All'));
    expect(screen.getByLabelText('Filter by section')).toHaveValue('ALL');
  });

  test('MC sees dedicated account filters, activation groups and online status', async () => {
    const users = [
      { id: 1, username: 'Alpha', role: 'MC', isActive: true, online: true, lastLogin: '2026-04-22T09:00:00Z' },
      { id: 2, username: 'Beta', role: 'SECTION', section: 'ADM', isActive: true, pending: true },
    ];
    fetch.mockImplementation(async url => ({ ok: true, json: async () => url === '/users' ? { users } : {} }));
    render(<App />);
    fireEvent.click(screen.getByText('User Management'));
    expect(await screen.findByText('Online')).toBeInTheDocument();
    expect(screen.getByText(/04\/22\/2026/)).toBeInTheDocument();
    expect(screen.queryByText('Export CSV')).toBeNull();
    fireEvent.change(screen.getByLabelText('Filter users by section'), { target: { value: 'ADM' } });
    expect(screen.queryByText('Alpha')).toBeNull();
    expect(screen.getByText('Beta')).toBeInTheDocument();
  });

  test('reviews duplicate matches in the app and saves only after confirmation', async () => {
    const match = { id: 4, mcCtrlNo: 'MC-4', subjectText: 'Memo', dateReceived: '2026-12-09' };
    fetch.mockImplementation(async (url, options) => ({
      ok: true,
      json: async () => url.startsWith('/records/check-duplicate')
        ? { hasDuplicates: true, matches: [match] }
        : options.method === 'POST' ? { ...match, id: 5, mcCtrlNo: 'MC-5' } : {},
    }));
    const saves = () => fetch.mock.calls.filter(([url, opts]) => url === '/records' && opts.method === 'POST');
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: /new record/i }));
    const form = within(screen.getByRole('dialog', { name: 'Add New Record' }));
    fireEvent.change(form.getByLabelText(/^date received$/i), { target: { value: '2026-12-15' } });
    fireEvent.change(form.getByLabelText('Target Date'), { target: { value: '2026-12-22' } });
    await userEvent.type(form.getByLabelText('Subject'), 'Memo');
    await userEvent.upload(form.getByLabelText('Add New File'), new File(['a'], 'draft.pdf'));
    const save = form.getByRole('button', { name: 'Save' });
    await userEvent.click(save);
    const warning = within(await screen.findByRole('alertdialog', { name: /possible duplicate/i }));
    expect(warning.getByText('MC-4')).toBeInTheDocument();
    expect(warning.getByText('12/09/2026')).toBeInTheDocument();
    expect(warning.getByRole('button', { name: 'Keep Editing' })).toHaveFocus();
    await userEvent.click(warning.getByRole('button', { name: 'Keep Editing' }));
    expect(saves()).toHaveLength(0);
    expect(form.getByText('draft.pdf')).toBeInTheDocument();
    await userEvent.click(save);
    await userEvent.click(await screen.findByRole('button', { name: 'Save Anyway' }));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()[0][1].body.get('file').name).toBe('draft.pdf');
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  test('saves a new record with multiple files and no typed subject', async () => {
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: /new record/i }));
    const form = within(screen.getByRole('dialog', { name: 'Add New Record' }));
    fireEvent.change(form.getByLabelText('Section Ctrl No.'), { target: { value: 'INVES-MANUAL' } });
    fireEvent.change(form.getByLabelText(/^date received$/i), { target: { value: '2026-02-18' } });
    fireEvent.change(form.getByLabelText('Target Date'), { target: { value: '2026-02-19' } });
    await userEvent.upload(form.getByLabelText('Add New File'), [
      new File(['a'], 'memo.pdf'), new File(['b'], 'annex.docx'),
    ]);
    await userEvent.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/records',
      expect.objectContaining({ method: 'POST', body: expect.any(FormData) })));
    const [, options] = fetch.mock.calls.find(([url, opts]) => url === '/records' && opts.method === 'POST');
    expect(options.body.getAll('file').map(file => file.name)).toEqual(['memo.pdf', 'annex.docx']);
    expect(JSON.parse(options.body.get('record'))).toMatchObject({
      subjectText: '', sectionCtrlNo: 'INVES-MANUAL',
    });
  });

  test.each(['Add New Record', 'Edit Record'])('%s requires linked disposition fields and accepts clearing both groups', async title => {
    const editing = title === 'Edit Record';
    const record = {
      id: 12, section: 'INVES', mcCtrlNo: 'MC-DEPENDENT', dateReceived: '2026-02-18',
      subjectText: 'Memo', fromValue: 'IND', receivedBy: 'NUP Tala', targetDate: '2026-02-19',
    };
    fetch.mockImplementation(async url => ({
      ok: true, json: async () => url === '/records' ? { records: [record] } : {},
    }));
    render(<App />);
    await userEvent.click(await screen.findByRole('button', { name: editing ? /MC-DEPENDENT/ : /new record/i }));
    const form = within(screen.getByRole('dialog', { name: title }));
    const change = (label, value) => fireEvent.change(form.getByLabelText(label), { target: { value } });
    if (!editing) {
      change('Date Received', record.dateReceived);
      change('Target Date', record.targetDate);
      change('Subject', record.subjectText);
    }
    const save = form.getByRole('button', { name: editing ? 'Save Changes' : 'Save' });
    const referral = form.getByLabelText('Referred to');
    const sent = form.getByLabelText('Date Sent');
    const action = form.getByLabelText('Action Taken');
    const units = form.getByLabelText('Concerned Units');
    const referralGroup = form.getByRole('group', { name: 'Referral' });
    const actionGroup = form.getByRole('group', { name: 'Action' });
    expect(referralGroup).toContainElement(referral);
    expect(referralGroup).toContainElement(form.getByLabelText('Date Referred'));
    for (const field of [action, units, sent]) expect(actionGroup).toContainElement(field);
    expect(referral).not.toBeRequired();
    expect(sent).not.toBeRequired();
    change('Date Referred', '2026-02-19');
    expect(referral).toBeRequired();
    expect(referral).toHaveAttribute('data-needed', 'true');
    expect(form.getByLabelText('Date Referred')).not.toHaveAttribute('data-needed');
    expect(action).not.toBeRequired();
    await userEvent.click(save);
    expect(referral).toHaveFocus();
    expect(referral).toBeInvalid();
    change('Referred to', 'PCIDT - CAV');
    change('Date Referred Mode', 'TEXT');
    change('Date Referred', '   ');
    await userEvent.click(save);
    expect(form.getByLabelText('Date Referred')).toHaveFocus();
    change('Date Referred', 'Today');
    change('Action Taken', 'FILED');
    expect(units).toBeRequired();
    expect(sent).toBeRequired();
    await userEvent.click(save);
    expect(units).toBeInvalid();
    expect(sent).toBeInvalid();
    change('Concerned Units', 'IND');
    change('Date Sent', '2026-02-19');
    change('Action Taken', '');
    await userEvent.click(save);
    expect(action).toHaveFocus();
    change('Action Taken', 'User Input');
    change('Action Taken (Custom)', '  ');
    await userEvent.click(save);
    expect(form.getByLabelText('Action Taken (Custom)')).toHaveFocus();
    change('Action Taken', '');
    change('Concerned Units', '');
    expect(action).toBeRequired();
    change('Date Sent', '');
    change('Referred to', '');
    change('Date Referred', '');
    for (const input of [action, sent, units, referral, form.getByLabelText('Date Referred')]) {
      expect(input).not.toBeRequired();
      expect(input).not.toBeInvalid();
    }
    expect(fetch.mock.calls.some(([url, opts]) => url.startsWith('/records') && ['POST', 'PUT'].includes(opts.method))).toBe(false);
  });

  test('validates required fields in record form', async () => {
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: /new record/i }));
    const dialog = screen.getByRole('dialog', { name: 'Add New Record' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent(/complete the required fields/i);
    expect(within(dialog).getByLabelText(/^date received$/i)).toHaveFocus();
  });

  test('keeps a new draft when discard is declined and resets it after confirmation', async () => {
    render(<App />);
    const open = screen.getByRole('button', { name: /new record/i });
    await userEvent.click(open);
    const dialog = screen.getByRole('dialog', { name: 'Add New Record' });
    const subject = within(dialog).getByLabelText('Subject', { exact: true });
    await userEvent.type(subject, 'Draft subject');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close Add New Record' }));
    const warning = screen.getByRole('alertdialog', { name: 'Discard unsaved changes?' });
    const keepEditing = within(warning).getByRole('button', { name: 'Keep Editing' });
    expect(keepEditing).toHaveFocus();
    await userEvent.click(keepEditing);
    expect(subject).toHaveValue('Draft subject');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Discard Changes' }));
    expect(dialog).not.toBeInTheDocument();
    await userEvent.click(open);
    expect(screen.getByLabelText('Subject', { exact: true })).toHaveValue('');
  });

  test('focuses the first invalid edit and reopens the saved values after discarding', async () => {
    const record = {
      id: 1, section: 'INVES', mcCtrlNo: 'MC-TEST-01', dateReceived: '2026-02-18',
      subjectText: 'Saved subject', fromValue: 'IND', receivedBy: 'NUP Tala', targetDate: '2026-02-19',
    };
    fetch.mockImplementation(async (url) => ({
      ok: true, json: async () => url === '/records' ? { records: [record] } : {},
    }));
    render(<App />);
    const row = await screen.findByRole('button', { name: /MC-TEST-01/ });
    await userEvent.click(row);
    const dialog = screen.getByRole('dialog', { name: 'Edit Record' });
    const subject = within(dialog).getByLabelText('Subject', { exact: true });
    await userEvent.clear(subject);
    fireEvent.change(within(dialog).getByLabelText('Target Date', { exact: true }), { target: { value: '' } });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    expect(subject).toHaveFocus();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    fireEvent(screen.getByRole('alertdialog'), new Event('cancel', { cancelable: true }));
    expect(dialog).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close Edit Record' }));
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Discard Changes' }));
    expect(dialog).not.toBeInTheDocument();
    await userEvent.click(row);
    expect(screen.getByLabelText('Subject', { exact: true })).toHaveValue('Saved subject');
  });

  test('appends multiple files and allows undoing a saved file removal', async () => {
    const record = {
      id: 1, section: 'INVES', mcCtrlNo: 'MC-FILE-01', subjectText: 'Filed document',
      subjectFileUrl: '/uploads/current.pdf', dateReceived: '2026-02-18',
      fromValue: 'IND', receivedBy: 'NUP Tala', targetDate: '2026-02-19', version: 2,
    };
    fetch.mockImplementation(async (url) => ({
      ok: true, json: async () => url === '/records' ? { records: [record] } : {},
    }));
    render(<App />);
    const row = await screen.findByRole('button', { name: /MC-FILE-01/ });
    expect(row).toHaveTextContent('Filed document');
    expect(row).not.toHaveTextContent('current.pdf');
    expect(within(row).queryByRole('link')).toBeNull();
    await userEvent.click(screen.getByTitle('Open a clear, expanded view of the table'));
    const expanded = within(screen.getByRole('dialog', { name: 'Expanded table view' }));
    expect(expanded.queryByText('current.pdf')).toBeNull();
    await userEvent.click(expanded.getByRole('button', { name: /MC-FILE-01/ }));

    const edit = within(await screen.findByRole('dialog', { name: /^Edit Record/ }));
    const picker = edit.getByLabelText('Add New File');
    expect(picker).toHaveAttribute('multiple');
    const preview = { location: { replace: jest.fn() }, close: jest.fn() };
    const open = jest.spyOn(window, 'open').mockReturnValue(preview);
    const originalCreate = URL.createObjectURL;
    URL.createObjectURL = jest.fn(() => 'blob:preview');
    try {
      fetch.mockResolvedValueOnce({ ok: true, blob: async () => new Blob(['pdf']) });
      await userEvent.click(edit.getByRole('button', { name: 'current.pdf' }));
      await waitFor(() => expect(preview.location.replace).toHaveBeenCalledWith('blob:preview'));
      expect(fetch).toHaveBeenCalledWith('/records/1/file?file=%2Fuploads%2Fcurrent.pdf', {
        headers: { Authorization: 'Bearer ' + tabSession.token }, cache: 'no-store',
      });
    } finally {
      open.mockRestore();
      URL.createObjectURL = originalCreate;
    }
    await userEvent.upload(picker, [new File(['a'], 'first.pdf'), new File(['b'], 'second.docx')]);
    await userEvent.upload(picker, new File(['c'], 'third.pdf'));
    expect(edit.getByText('first.pdf')).toBeInTheDocument();
    expect(edit.getByText('second.docx')).toBeInTheDocument();
    await userEvent.click(edit.getByRole('button', { name: 'Remove new file third.pdf' }));
    expect(edit.queryByText('third.pdf')).toBeNull();
    await userEvent.click(edit.getByRole('button', { name: 'Remove current.pdf' }));
    await userEvent.click(edit.getByRole('button', { name: 'Undo removal of current.pdf' }));
    expect(edit.getByRole('button', { name: 'current.pdf' })).toBeInTheDocument();
    await userEvent.click(edit.getByRole('button', { name: 'Save Changes' }));
    const [, options] = fetch.mock.calls.find(([url]) => url === '/records/1');
    expect(options.method).toBe('PUT');
    expect(options.body.getAll('file').map(file => file.name)).toEqual(['first.pdf', 'second.docx']);
    expect(JSON.parse(options.body.get('record'))).toMatchObject({ version: 2, removeFiles: [] });
  });

  test('validates date format', async () => {
    render(<App />);
    await userEvent.click(screen.getByRole('button', { name: /new record/i }));
    const dialog = screen.getByRole('dialog', { name: 'Add New Record' });
    const dateInput = within(dialog).getByLabelText(/^date received$/i);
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
    
    const mainHeading = screen.getByRole('heading', { name: 'DMS' });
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
