import { makeApiFetch } from './utils';

export function credentialRequest(path, body, token) {
  return makeApiFetch(token)(path, { method: 'POST', body: JSON.stringify(body) });
}
