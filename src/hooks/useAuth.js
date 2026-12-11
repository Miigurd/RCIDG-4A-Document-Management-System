import { credentialRequest } from '../accountCredentials';
import { useState, useEffect, useRef } from 'react';
import { API_BASE, DEFAULT_FROM, RECEIVED_BY, SECTION_LABELS, parseSections } from '../constants';

/** Parse the exp claim from a JWT without a library */
function getTokenExpiry(token) {
  try {
    const payload = JSON.parse(atob(token.split('.')[1]));
    return payload.exp ? payload.exp * 1000 : null; // convert to ms
  } catch {
    return null;
  }
}

// Keep credentials in memory except during a same-tab reload.
export const tabSession = { token: '', user: null };
const reloadKey = 'dms.reload';

export async function resumeOnReload(navigation = window.performance.getEntriesByType?.('navigation')[0]) {
  try {
    const saved = sessionStorage.getItem(reloadKey);
    sessionStorage.removeItem(reloadKey);
    if (!saved || navigation?.type !== 'reload') return;
    const { token, expires } = JSON.parse(saved);
    if (!token || !(expires > Date.now())) return;
    const response = await fetch(API_BASE + '/auth/resume', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token },
    });
    if (!response.ok) return;
    const data = await response.json();
    if (data.token && data.user) {
      tabSession.token = data.token;
      tabSession.user = data.user;
    }
  } catch {
    // Without a verified handoff, start at sign-in.
  }
}

function releaseSession(leavingPage = false) {
  const token = tabSession.token;
  tabSession.token = '';
  tabSession.user = null;
  if (!token) return;
  let endpoint = '/auth/logout';
  if (leavingPage) {
    try {
      sessionStorage.setItem(reloadKey, JSON.stringify({ token, expires: Date.now() + 15000 }));
      endpoint = '/auth/pagehide';
    } catch {
      // Storage unavailable, so sign out normally.
    }
  }
  fetch(API_BASE + endpoint, {
    method: 'POST', headers: { Authorization: 'Bearer ' + token }, keepalive: true,
  }).catch(() => {});
}
window.addEventListener('pagehide', event => releaseSession(!event.persisted));
window.addEventListener('pageshow', event => {
  if (event.persisted) window.location.reload();
});

export function useAuth() {
  const [authToken, setAuthToken] = useState(() => tabSession.token);
  const [username, setUsername] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [apiError, setApiError] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [currentUser, setCurrentUser] = useState(() => tabSession.user);
  const refreshTimerRef = useRef(null);

  const isMc = currentUser?.role === 'MC';

  useEffect(() => {
    if (!authToken) return;
    const heartbeat = async () => {
      try {
        const response = await fetch(API_BASE + '/auth/heartbeat', {
          method: 'POST', headers: { Authorization: 'Bearer ' + authToken },
        });
        if (response.status === 401 && tabSession.token === authToken)
          window.dispatchEvent(new CustomEvent('dms-session-expired', { detail: authToken }));
      } catch {
        // Retry when the network is available.
      }
    };
    const interval = setInterval(heartbeat, 30000);
    window.addEventListener('focus', heartbeat);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', heartbeat);
    };
  }, [authToken]);

  // Schedule auto-refresh 5 minutes before the token expires
  useEffect(() => {
    if (!authToken) return;
    clearTimeout(refreshTimerRef.current);
    const expiry = getTokenExpiry(authToken);
    if (!expiry) return;
    const msUntilExpiry = expiry - Date.now();
    const refreshAt = msUntilExpiry - 5 * 60 * 1000; // 5 min before expiry
    if (refreshAt <= 0) return; // already too close to expiry, skip
    refreshTimerRef.current = setTimeout(async () => {
      try {
        const res = await fetch(`${API_BASE}/auth/refresh`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${authToken}` },
        });
        if (res.ok) {
          const data = await res.json();
          if (data.token && tabSession.token === authToken) {
            setAuthToken(data.token);
            tabSession.token = data.token;
          }
        }
      } catch {
        // silent — user will see a 401 on next API call if this fails
      }
    }, refreshAt);
    // eslint-disable-next-line consistent-return
    return () => clearTimeout(refreshTimerRef.current);
  }, [authToken]);

  const finishSignIn = (data, onSuccess) => {
    const loggedUser = data.user;
    setAuthToken(data.token);
    setCurrentUser(loggedUser);
    tabSession.token = data.token;
    tabSession.user = loggedUser;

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

  const logout = () => {
    clearTimeout(refreshTimerRef.current);
    setAuthToken('');
    setCurrentUser(null);
    setUsername('');
    setLoginPassword('');
    setTotpCode('');
    setApiError('');
    releaseSession();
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
