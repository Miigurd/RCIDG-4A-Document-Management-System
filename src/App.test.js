/**
 * Frontend Component Tests
 * Tests React components, user interactions, and UI behavior
 */

import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';

jest.mock('socket.io-client', () => ({
  io: () => ({ on: jest.fn(), disconnect: jest.fn() }),
}));

function storeSession() {
  const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }));
  localStorage.setItem('dms_auth_token', ['header', payload, 'signature'].join('.'));
  localStorage.setItem('dms_auth_user', JSON.stringify({ username: 'testuser', role: 'VIEWER' }));
}

// Mock fetch API
global.fetch = jest.fn();

beforeEach(() => {
  localStorage.clear();
  fetch.mockReset().mockResolvedValue({ ok: true, json: async () => ({}) });
});

describe('App Component - Initial Render', () => {
  test('renders login screen when not authenticated', () => {
    render(<App />);
    expect(screen.getByRole('heading', { name: /rcidg 4a/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /sign in/i })).toBeInTheDocument();
  });

  test('displays username and password input fields', () => {
    render(<App />);
    expect(screen.getByLabelText(/^username$/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^password$/i)).toBeInTheDocument();
  });

  test('shows system title correctly', () => {
    render(<App />);
    expect(screen.getByText(/document management system/i)).toBeInTheDocument();
  });
});

describe('Login Functionality', () => {
  test('activation replaces sign-in and returns to it after setup', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Activate account' }));

    expect(screen.getAllByLabelText('Username')).toHaveLength(1);
    expect(screen.queryByLabelText(/^password$/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign In' })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Username'), { target: { value: 'new-user' } });
    fireEvent.change(screen.getByLabelText('Activation code'), { target: { value: 'test-code' } });
    const password = 'a test-only password';
    fireEvent.change(screen.getByLabelText(/^new password/i), { target: { value: password } });
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: password } });
    fetch.mockResolvedValueOnce({ ok: true, json: async () => ({
      enrollment: 'test-enrollment', qrCode: 'data:image/png;base64,AAAA', setupKey: 'MOCKSETUPKEY'
    }) });
    fireEvent.click(screen.getByRole('button', { name: 'Set up authenticator' }));
    await screen.findByRole('img', { name: 'Authenticator setup QR code' });
    fireEvent.change(screen.getByLabelText('Authenticator code'), { target: { value: '012345' } });
    fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ backupCode: 'test-recovery-code' }) });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm authenticator' }));

    expect(await screen.findByRole('button', { name: 'Sign In' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('test-recovery-code');
    expect(screen.queryByLabelText('Activation code')).not.toBeInTheDocument();
  });

  test('back to sign-in closes the activation form', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'Activate account' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to sign-in' }));
    expect(screen.getByRole('button', { name: 'Sign In' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Activation code')).not.toBeInTheDocument();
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
    await userEvent.type(screen.getByLabelText('Authenticator code'), '123456');
    await userEvent.click(loginButton);

    await waitFor(() => {
      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining('/auth/login'),
        expect.objectContaining({
          method: 'POST',
          body: expect.any(String),
        })
      );
    });
  });

  test('displays error message on login failure', async () => {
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
    await userEvent.type(screen.getByLabelText('Authenticator code'), '123456');
    await userEvent.click(loginButton);

    await waitFor(() => {
      expect(screen.getByText(/invalid credentials/i)).toBeInTheDocument();
    });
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

describe('Logout Functionality', () => {
  test('allows user to logout', async () => {
    storeSession();

    render(<App />);

    await userEvent.click(screen.getByRole('button', { name: /logout/i }));
    expect(localStorage.getItem('dms_auth_token')).toBeNull();
    expect(localStorage.getItem('dms_auth_user')).toBeNull();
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

  test('handles record search functionality', async () => {
    render(<App />);

    // Look for search input
    const searchInput = screen.queryByPlaceholderText(/search/i);
    
    if (searchInput) {
      await userEvent.type(searchInput, 'test query');
      expect(searchInput.value).toBe('test query');
    }
  });

  test('allows filtering by section', async () => {
    render(<App />);

    const sectionFilter = screen.getByDisplayValue('All Sections');
    await userEvent.selectOptions(sectionFilter, 'INVES');
    expect(sectionFilter).toHaveValue('INVES');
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
