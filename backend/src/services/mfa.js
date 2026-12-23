import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { AppError } from '../errors.js';
import { ownerOf } from './users.js';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP_SECONDS = 30;
const MAX_FAILURES = 5;
const CHALLENGE_MS = 2 * 60_000;

function base32Decode(text) {
  let bits = '';
  for (const char of text) bits += ALPHABET.indexOf(char).toString(2).padStart(5, '0');
  return Buffer.from(bits.match(/.{8}/g).map((byte) => parseInt(byte, 2)));
}

const newSecret = () => Array.from(randomBytes(32), (byte) => ALPHABET[byte & 31]).join('');

export const currentStep = (now = Date.now()) => Math.floor(now / 1000 / STEP_SECONDS);

/** RFC 6238 time-based code: HMAC-SHA-1, six digits, 30 seconds. */
export function totp(secret, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = mac[19] & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

export class Mfa {
  constructor({ config, db, vault, users, attempts }) {
    this.config = config;
    this.vault = vault;
    this.users = users;
    this.attempts = attempts;
    this.challenges = db.main.collection('challenges');
  }

  isEnrolled(user) {
    return Boolean(user.totp?.confirmedAt) || user.passkeys.length > 0;
  }

  recentFailures(user) {
    return this.attempts.count(`mfa-recent:${user._id}`);
  }

  async #guard(user, check) {
    const lock = `mfa-lock:${user._id}`;
    // Count the attempt before checking it: guesses sent in parallel must not all see "four so far".
    if ((await this.attempts.count(lock)) >= MAX_FAILURES || (await this.attempts.fail(lock)) > MAX_FAILURES) {
      throw new AppError(429, 'mfa_locked', 'Too many failed attempts. Try again in 15 minutes.');
    }
    if (await check()) return this.attempts.clear(lock);
    await this.attempts.fail(`mfa-recent:${user._id}`);
    return false;
  }

  // ---- Authenticator app ----

  async setupTotp(user) {
    const secret = newSecret();
    await this.users.update(user._id, { pendingTotp: this.vault.seal(secret, ownerOf(user)) });
    const label = encodeURIComponent(`ApprovalChain:${user.email}`);
    return { secret, uri: `otpauth://totp/${label}?secret=${secret}&issuer=ApprovalChain` };
  }

  async confirmTotp(user, code) {
    if (!user.pendingTotp) throw new AppError(400, 'no_setup', 'Start the setup again.');
    const step = this.#matchingStep(this.vault.open(user.pendingTotp, ownerOf(user)), code);
    if (step === null) throw new AppError(400, 'wrong_code', 'That code is not right. Check the time on your phone and try the next one.');
    await this.users.update(user._id, { totp: { secretEnc: user.pendingTotp, lastStep: step, confirmedAt: new Date() }, pendingTotp: null });
  }

  /** Accepts the current code and its neighbours, for clock drift, and each code only once. */
  async verifyTotp(user, code) {
    if (!user.totp?.confirmedAt) throw new AppError(409, 'mfa_not_enrolled', 'Set up an authenticator app or passkey first.');
    const passed = await this.#guard(user, async () => {
      const step = this.#matchingStep(this.vault.open(user.totp.secretEnc, ownerOf(user)), code);
      if (step === null) return false;
      const claimed = await this.users.collection.updateOne(
        { _id: user._id, 'totp.lastStep': { $lt: step } }, { $set: { 'totp.lastStep': step } },
      );
      return claimed.modifiedCount === 1;
    });
    if (passed === false) throw new AppError(403, 'wrong_code', 'That code is wrong or was already used. Wait for the next one.');
  }

  #matchingStep(secret, code) {
    const now = currentStep();
    return [now, now - 1, now + 1].find((step) => timingSafeEqual(Buffer.from(totp(secret, step)), Buffer.from(code))) ?? null;
  }

  // ---- Passkeys and hardware keys (WebAuthn) ----

  async passkeyRegistrationOptions(user) {
    const options = await generateRegistrationOptions({
      rpName: 'ApprovalChain', rpID: this.config.rpId, userName: user.email, userDisplayName: user.name,
      userID: Buffer.from(String(user._id)), attestationType: 'none',
      excludeCredentials: user.passkeys.map(({ id, transports }) => ({ id, transports })),
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
    });
    await this.#remember(options.challenge, { userId: user._id, purpose: 'register' });
    return options;
  }

  async registerPasskey(user, response, name) {
    const expectedChallenge = await this.#redeem(response, { userId: user._id, purpose: 'register' });
    const { verified, registrationInfo } = await this.#checked(() => verifyRegistrationResponse({
      response, expectedChallenge, expectedOrigin: this.config.publicUrl, expectedRPID: this.config.rpId, requireUserVerification: true,
    }));
    if (!verified) throw new AppError(400, 'passkey_failed', 'The passkey could not be verified.');
    const { credential } = registrationInfo;
    const passkey = {
      id: credential.id, publicKey: Buffer.from(credential.publicKey).toString('base64'), counter: credential.counter,
      transports: credential.transports ?? [], name, createdAt: new Date(),
    };
    await this.users.collection.updateOne({ _id: user._id }, { $push: { passkeys: passkey } });
  }

  /** `binding` ties the challenge to one request and one decision. */
  async passkeyOptions(user, binding) {
    if (!user.passkeys.length) throw new AppError(409, 'mfa_not_enrolled', 'Add a passkey to your account first.');
    const options = await generateAuthenticationOptions({
      rpID: this.config.rpId, userVerification: 'required',
      allowCredentials: user.passkeys.map(({ id, transports }) => ({ id, transports })),
    });
    await this.#remember(options.challenge, { userId: user._id, purpose: 'step-up', ...binding });
    return options;
  }

  async verifyPasskey(user, response, binding) {
    const passed = await this.#guard(user, async () => {
      const passkey = user.passkeys.find(({ id }) => id === response.id);
      if (!passkey) return false;
      const expectedChallenge = await this.#redeem(response, { userId: user._id, purpose: 'step-up', ...binding });
      const { verified, authenticationInfo } = await this.#checked(() => verifyAuthenticationResponse({
        response, expectedChallenge, expectedOrigin: this.config.publicUrl, expectedRPID: this.config.rpId, requireUserVerification: true,
        credential: { id: passkey.id, publicKey: Buffer.from(passkey.publicKey, 'base64'), counter: passkey.counter, transports: passkey.transports },
      }));
      if (!verified) return false;
      await this.users.collection.updateOne(
        { _id: user._id, 'passkeys.id': passkey.id }, { $set: { 'passkeys.$.counter': authenticationInfo.newCounter } },
      );
      return true;
    });
    if (passed === false) throw new AppError(403, 'passkey_failed', 'The passkey could not be verified.');
  }

  #remember(challenge, binding) {
    return this.challenges.insertOne({ _id: challenge, ...binding, expiresAt: new Date(Date.now() + CHALLENGE_MS) });
  }

  /** A challenge can be answered once, by the person and for the purpose it was made for. */
  async #redeem(response, binding) {
    let challenge;
    try {
      ({ challenge } = JSON.parse(Buffer.from(response.response.clientDataJSON, 'base64url').toString()));
    } catch {
      throw new AppError(400, 'passkey_failed', 'The passkey response was not readable.');
    }
    const found = await this.challenges.findOneAndDelete({ _id: String(challenge), ...binding, expiresAt: { $gt: new Date() } });
    if (!found) throw new AppError(400, 'challenge_expired', 'This took too long. Try again.');
    return found._id;
  }

  async #checked(verify) {
    try {
      return await verify();
    } catch {
      return { verified: false };
    }
  }
}
