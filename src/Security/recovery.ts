import * as RSA from './RSA';
import {sha256} from './SHA';

/**
 * Private-key recovery payload.
 *
 * The QR carries the private key plus the owning uid and a short fingerprint
 * of the public key. The fingerprint lets a new device verify that the scanned
 * key belongs to the account it is signed into before storing it.
 *
 * This payload is plaintext on purpose: the user explicitly exports it as a
 * recovery image. Treat the QR exactly like a password.
 */

export const RECOVERY_VERSION = 1;

export type RecoveryPayload = {
  v: number;
  uid: string;
  fp: string;
  key: string;
};

const PRIVATE_KEY_PATTERN =
  /-----BEGIN (?:RSA )?PRIVATE KEY-----[\s\S]+-----END (?:RSA )?PRIVATE KEY-----/;

const FINGERPRINT_PATTERN = /^[a-f0-9]{64}$/;

export function isPrivateKey(value: unknown): value is string {
  return typeof value === 'string' && PRIVATE_KEY_PATTERN.test(value.trim());
}

export async function publicKeyFingerprint(publicKey: string): Promise<string> {
  return sha256(publicKey.trim());
}

export async function buildRecoveryQrValue(args: {
  uid: string;
  publicKey: string;
  privateKey: string;
}): Promise<string> {
  if (!args.uid.trim()) throw new Error('recovery_missing_uid');
  if (!isPrivateKey(args.privateKey)) throw new Error('recovery_invalid_private_key');

  const fingerprint = await publicKeyFingerprint(args.publicKey);
  const payload: RecoveryPayload = {
    v: RECOVERY_VERSION,
    uid: args.uid,
    fp: fingerprint,
    key: args.privateKey.trim(),
  };
  return JSON.stringify(payload);
}

export function parseRecoveryQrValue(raw: string): RecoveryPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('recovery_invalid_qr');
  }

  if (!parsed || typeof parsed !== 'object') throw new Error('recovery_invalid_qr');

  const candidate = parsed as Partial<RecoveryPayload>;
  if (candidate.v !== RECOVERY_VERSION) throw new Error('recovery_unsupported_version');
  if (typeof candidate.uid !== 'string' || !candidate.uid.trim()) {
    throw new Error('recovery_invalid_qr');
  }
  if (typeof candidate.fp !== 'string' || !FINGERPRINT_PATTERN.test(candidate.fp)) {
    throw new Error('recovery_invalid_qr');
  }
  if (!isPrivateKey(candidate.key)) throw new Error('recovery_invalid_private_key');

  return {
    v: candidate.v,
    uid: candidate.uid,
    fp: candidate.fp.toLowerCase(),
    key: candidate.key.trim(),
  };
}

/**
 * Prove that `privateKey` is the counterpart of `publicKey` by sealing a small
 * probe. This catches a QR that was edited or belongs to another account.
 */
export async function verifyKeyPair(publicKey: string, privateKey: string): Promise<boolean> {
  const probe = 'tkirda-recovery-key-check';
  try {
    const cipher = await RSA.encrypt(publicKey, probe);
    const plain = await RSA.decrypt(privateKey, cipher);
    return plain === probe;
  } catch {
    return false;
  }
}

/** Validate a parsed payload against the signed-in account + Firestore key. */
export async function verifyRecoveryPayload(
  payload: RecoveryPayload,
  expectedUid: string,
  publicKey: string,
): Promise<void> {
  if (payload.uid !== expectedUid) throw new Error('recovery_uid_mismatch');

  const fingerprint = await publicKeyFingerprint(publicKey);
  if (fingerprint !== payload.fp) throw new Error('recovery_public_key_mismatch');

  if (!(await verifyKeyPair(publicKey, payload.key))) {
    throw new Error('recovery_key_mismatch');
  }
}

export function recoveryErrorMessage(error: unknown): string {
  const code = error instanceof Error ? error.message : '';
  switch (code) {
    case 'recovery_invalid_qr':
    case 'recovery_invalid_private_key':
      return 'This QR code is not a valid Tkirda recovery key.';
    case 'recovery_unsupported_version':
      return 'This recovery code was made by a newer app version.';
    case 'recovery_uid_mismatch':
      return 'This recovery key belongs to a different account.';
    case 'recovery_public_key_mismatch':
    case 'recovery_key_mismatch':
      return 'This recovery key does not match your account.';
    default:
      return 'Could not restore your key. Please try again.';
  }
}
