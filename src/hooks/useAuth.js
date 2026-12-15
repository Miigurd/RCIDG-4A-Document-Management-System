import { credentialRequest } from '../accountCredentials';
import { useState, useEffect } from 'react';
import { API_BASE, DEFAULT_FROM, RECEIVED_BY, SECTION_LABELS, parseSections } from '../constants';

import { saveSession, forgetSession, readSession } from '../sessionMemory';

// The only value persisted across browser restarts can revoke a session, never resume it.
export const tabSession = { token: '', user: null, sessionId: '' };
const sessionKey = 'dms.session';

function remember(data) {
  Object.assign(tabSession, { token: data.token, user: data.user, sessionId: data.sessionId || '' });
  if (data.sessionId) {
    saveSession(data.sessionId, data.token);
    localStorage.setItem(sessionKey, data.sessionId);
  }
}

function clearIfCurrent(value) {
  if (value && localStorage.getItem(sessionKey) === value) localStorage.removeItem(sessionKey);
}

async function sendLogout(id, token) {
  const headers = token ? { Authorization: 'Bearer ' + token } : { 'X-DMS-Session': id };
  const response = await fetch(API_BASE + (token ? '/auth/logout' : '/auth/release'), { method: 'POST', headers, keepalive: true });
  if (response.ok || response.status === 401) clearIfCurrent('logout:' + id);
  else throw new Error('Logout pending');
}

async function retryLogout() {
  const pending = localStorage.getItem(sessionKey);
  if (pending?.startsWith('logout:')) await sendLogout(pending.slice(7));
}

export async function restoreSession() {
  const id = localStorage.getItem(sessionKey);
  if (!id) return;
  if (id.startsWith('logout:')) return retryLogout();
  const token = await readSession(id);
  if (localStorage.getItem(sessionKey) !== id || token === undefined) return;
  if (!token) {
    localStorage.setItem(sessionKey, 'logout:' + id);
    return sendLogout(id);
  }
  const response = await fetch(API_BASE + '/auth/resume', {
    method: 'POST', headers: { Authorization: 'Bearer ' + token },
  });
  if (response.status === 401) return clearIfCurrent(id);
  if (!response.ok) throw new Error('Session check unavailable');
  const data = await response.json();
  if (data.token && data.user && data.sessionId === id && localStorage.getItem(sessionKey) === id) {
    remember(data);
  }
}

function releaseSession(explicit) {
  const { token, sessionId } = tabSession;
  Object.assign(tabSession, { token: '', user: null, sessionId: '' });
  if (sessionId) forgetSession(sessionId);
  if (!explicit) return clearIfCurrent(sessionId);
  if (sessionId && localStorage.getItem(sessionKey) === sessionId) {
    localStorage.setItem(sessionKey, 'logout:' + sessionId);
  }
  if (token) sendLogout(sessionId, token).catch(() => {}); // Retry when online or reopened.
}

export function useAuth() {
  const [authToken, setAuthToken] = useState(() => tabSession.token);
  const [username, setUsername] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [apiError, setApiError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [currentUser, setCurrentUser] = useState(() => tabSession.user);

  const isMc = currentUser?.role === 'MC';

  useEffect(() => {
    if (!authToken) {
      const retry = () => retryLogout().catch(() => {});
      window.addEventListener('online', retry);
      const timer = setInterval(retry, 30000);
      return () => {
        window.removeEventListener('online', retry);
        clearInterval(timer);
      };
    }
    const expire = () => window.dispatchEvent(new CustomEvent('dms-session-expired', { detail: authToken }));
    const checkBrowser = () => {
      const id = tabSession.sessionId;
      if (id && localStorage.getItem(sessionKey) !== id) {
        expire();
        return false;
      }
      return true;
    };
    const check = async () => {
      if (!checkBrowser()) return;
      try {
        const response = await fetch(API_BASE + '/auth/heartbeat', {
          method: 'POST', headers: { Authorization: 'Bearer ' + authToken },
        });
        if (response.status === 401 && tabSession.token === authToken) expire();
      } catch {
        // A network failure is not evidence of a revoked session.
      }
    };
    const interval = setInterval(check, 30000);
    const events = ['focus', 'online', 'pageshow'];
    events.forEach(name => window.addEventListener(name, check));
    window.addEventListener('storage', checkBrowser);
    return () => {
      clearInterval(interval);
      events.forEach(name => window.removeEventListener(name, check));
      window.removeEventListener('storage', checkBrowser);
    };
  }, [authToken]);

  const finishSignIn = (data, onSuccess) => {
    const loggedUser = data.user;
    setAuthToken(data.token);
    setCurrentUser(loggedUser);
    remember(data);

    const section = loggedUser.role === 'SECTION'
      ? parseSections(loggedUser.section).find((key) => Object.hasOwn(SECTION_LABELS, key))
      : undefined;
    const sectionDefaults =
      section
        ? {
            section,
            activeSection: SECTION_LABELS[section],
            fromValue: DEFAULT_FROM[section],
            receivedBy: RECEIVED_BY[section]?.[0] || '',
          }
        : {};
    onSuccess(data.token, loggedUser, sectionDefaults);
  };

  const startLogin = async (onSuccess) => {
    const trimmedUsername = username.trim();
    if (!trimmedUsername || !loginPassword) {
      setApiError('Username and password are required');
      return;
    }

    setApiError('');
    setIsLoading(true);
    try {
      const data = await credentialRequest('/auth/login/start', {
        username: trimmedUsername, password: loginPassword,
      });
      if (!data.challenge && (!data.token || !data.user))
        throw new Error('Could not start sign-in. Try again.');
      setLoginPassword('');
      if (data.token && data.user) finishSignIn(data, onSuccess);
      return data.challenge;
    } catch (error) {
      setApiError(error.message);
    } finally {
      setIsLoading(false);
    }
  };

  const login = async (challenge, onSuccess) => {
    setApiError('');
    setIsLoading(true);
    try {
      const data = await credentialRequest('/auth/login', {
        username: username.trim(), challenge, totpCode,
      });

      finishSignIn(data, onSuccess);
    } catch (error) {
      setApiError(error.message);
    } finally {
      setTotpCode('');
      setIsLoading(false);
    }
  };

  const logout = (explicit = true) => {
    setAuthToken('');
    setCurrentUser(null);
    setUsername('');
    setLoginPassword('');
    setTotpCode('');
    setApiError('');
    releaseSession(explicit);
  };

  return {
    authToken,
    username,
    setUsername,
    loginPassword,
    setLoginPassword,
    totpCode,
    setTotpCode,
    apiError,
    setApiError,
    isLoading,
    currentUser,
    isMc,
    startLogin,
    login,
    logout,
  };
}
