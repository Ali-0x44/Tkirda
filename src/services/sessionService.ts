import AsyncStorage from '@react-native-async-storage/async-storage';

export type SessionProfile = {
  uid: string;
  name: string;
  email: string;
  phone: string;
};

const SESSION_KEY = 'SESSION_PROFILE';
const RECOVERY_PENDING_KEY = 'RECOVERY_KEY_PENDING';

let recoveryPendingCache: boolean | null = null;
const recoveryListeners = new Set<(pending: boolean) => void>();

let signUpInProgress = false;
const signUpListeners = new Set<(inProgress: boolean) => void>();

function notifyRecovery(pending: boolean): void {
  recoveryPendingCache = pending;
  for (const listener of recoveryListeners) listener(pending);
}

function notifySignUp(inProgress: boolean): void {
  signUpInProgress = inProgress;
  for (const listener of signUpListeners) listener(inProgress);
}

export async function cacheProfile(profile: SessionProfile): Promise<void> {
  await AsyncStorage.setItem(SESSION_KEY, JSON.stringify(profile));
}

export async function getCachedProfile(): Promise<SessionProfile | null> {
  const raw = await AsyncStorage.getItem(SESSION_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as SessionProfile;
  } catch {
    return null;
  }
}

export async function clearProfile(): Promise<void> {
  await AsyncStorage.removeItem(SESSION_KEY);
}

/**
 * True after sign-up until the user has confirmed they saved their private-key
 * QR. Persisted so an interrupted onboarding resumes on the next launch.
 */
export function getRecoveryPendingSync(): boolean | null {
  return recoveryPendingCache;
}

export async function readRecoveryPending(): Promise<boolean> {
  if (recoveryPendingCache !== null) return recoveryPendingCache;
  const raw = await AsyncStorage.getItem(RECOVERY_PENDING_KEY);
  // Another caller may have set the in-memory flag while we were reading.
  if (recoveryPendingCache !== null) return recoveryPendingCache;
  recoveryPendingCache = raw === '1';
  return recoveryPendingCache;
}

export async function markRecoveryPending(): Promise<void> {
  notifyRecovery(true);
  await AsyncStorage.setItem(RECOVERY_PENDING_KEY, '1');
}

export async function clearRecoveryPending(): Promise<void> {
  notifyRecovery(false);
  await AsyncStorage.removeItem(RECOVERY_PENDING_KEY);
}

export function subscribeRecoveryPending(
  listener: (pending: boolean) => void,
): () => void {
  recoveryListeners.add(listener);
  return () => {
    recoveryListeners.delete(listener);
  };
}

/**
 * True while sign-up is still generating/saving the RSA pair and Firestore
 * profile. Firebase auth emits a user as soon as the account is created, so
 * the router must not navigate to the backup screen until this is false.
 */
export function getSignUpInProgressSync(): boolean {
  return signUpInProgress;
}

export function beginSignUp(): void {
  notifySignUp(true);
}

export function endSignUp(): void {
  notifySignUp(false);
}

export function subscribeSignUpInProgress(
  listener: (inProgress: boolean) => void,
): () => void {
  signUpListeners.add(listener);
  return () => {
    signUpListeners.delete(listener);
  };
}
