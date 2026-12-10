import { startAuthentication, startRegistration } from '@simplewebauthn/browser';
import { makeApiFetch } from './utils';

export async function credentialRequest(path, body, token) {
  const send = (payload) =>
    makeApiFetch(token)(path, { method: 'POST', body: JSON.stringify(payload) });
  let result = await send(body);
  while (result.options) {
    const ceremony = result.enroll ? startRegistration : startAuthentication;
    const proof = await ceremony({ optionsJSON: result.options });
    result = await send({
      ...body,
      challengeId: result.challengeId,
      enrollment: result.enrollment,
      proof,
    });
  }
  return result;
}
