import {
  RECOVERY_VERSION,
  buildRecoveryQrValue,
  parseRecoveryQrValue,
  publicKeyFingerprint,
  verifyRecoveryPayload,
} from '../recovery';

jest.mock('../RSA', () => ({
  encrypt: jest.fn(async () => 'ciphertext'),
  decrypt: jest.fn(async () => 'tkirda-recovery-key-check'),
}));

const PRIVATE_KEY =
  '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----';
const PUBLIC_KEY = '-----BEGIN PUBLIC KEY-----\nMIIBIjANBg\n-----END PUBLIC KEY-----';
const UID = 'user-123';

describe('recovery payload', () => {
  it('round-trips the private key', async () => {
    const raw = await buildRecoveryQrValue({
      uid: UID,
      publicKey: PUBLIC_KEY,
      privateKey: PRIVATE_KEY,
    });
    const payload = parseRecoveryQrValue(raw);

    expect(payload.v).toBe(RECOVERY_VERSION);
    expect(payload.uid).toBe(UID);
    expect(payload.key).toBe(PRIVATE_KEY);
    expect(payload.fp).toBe(await publicKeyFingerprint(PUBLIC_KEY));
  });

  it('rejects malformed payloads', () => {
    expect(() => parseRecoveryQrValue('not-json')).toThrow('recovery_invalid_qr');
    expect(() =>
      parseRecoveryQrValue(
        JSON.stringify({v: 99, uid: UID, fp: 'a'.repeat(64), key: PRIVATE_KEY}),
      ),
    ).toThrow('recovery_unsupported_version');
    expect(() =>
      parseRecoveryQrValue(
        JSON.stringify({v: RECOVERY_VERSION, uid: UID, fp: 'a'.repeat(64), key: 'nope'}),
      ),
    ).toThrow('recovery_invalid_private_key');
  });

  it('verifies the uid, fingerprint and key pair', async () => {
    const raw = await buildRecoveryQrValue({
      uid: UID,
      publicKey: PUBLIC_KEY,
      privateKey: PRIVATE_KEY,
    });
    const payload = parseRecoveryQrValue(raw);

    await expect(verifyRecoveryPayload(payload, UID, PUBLIC_KEY)).resolves.toBeUndefined();
    await expect(verifyRecoveryPayload(payload, 'other-user', PUBLIC_KEY)).rejects.toThrow(
      'recovery_uid_mismatch',
    );
  });
});
