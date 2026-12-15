import { useState, useCallback, useRef } from 'react';
import { makeApiFetch } from '../utils';

export function useUsers({ authToken, showToast }) {
  const [users, setUsers] = useState([]);
  const [isLoading, setIsLoading] = useState(false);

  const sequence = useRef(0);
  const loadUsers = useCallback(async (quiet = false) => {
    if (!authToken) return;
    const request = ++sequence.current;
    if (!quiet) setIsLoading(true);
    try {
      const apiFetch = makeApiFetch(authToken);
      const data = await apiFetch('/users');
      if (request === sequence.current) setUsers(data.users || []);
    } catch (err) {
      if (!quiet) showToast('error', 'Unable to load accounts', err.message);
    } finally {
      setIsLoading(false);
    }
  }, [authToken, showToast]);

  const createUser = useCallback(
    async ({ username, role, section }) => {
      const apiFetch = makeApiFetch(authToken);
      const data = await apiFetch('/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, role, section }),
      });
      sequence.current += 1;
      setUsers((prev) =>
        [...prev, data.user].sort((a, b) => a.username.localeCompare(b.username))
      );
      showToast('success', 'User Created', `${username} has been created`);
      return data;
    },
    [authToken, showToast]
  );

  const updateUser = useCallback(
    async (id, fields) => {
      const apiFetch = makeApiFetch(authToken);
      const data = await apiFetch(`/users/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fields),
      });
      sequence.current += 1;
      setUsers((prev) => prev.map((u) => (u.id === id ? { ...u, ...data.user } : u)));
      showToast('success', 'User Updated', 'Changes saved');
      return data.user;
    },
    [authToken, showToast]
  );

  const deleteUser = useCallback(
    async (id, username) => {
      const apiFetch = makeApiFetch(authToken);
      await apiFetch(`/users/${id}`, { method: 'DELETE' });
      sequence.current += 1;
      setUsers((prev) => prev.filter((u) => u.id !== id));
      showToast('success', 'User Deleted', `${username} has been removed`);
    },
    [authToken, showToast]
  );

  return { users, isLoading, loadUsers, createUser, updateUser, deleteUser };
}
