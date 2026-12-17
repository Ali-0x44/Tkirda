import {getCurrentUser} from './authService';

/**
 * Free serverless call-push sender (see `server/api/call.js`). When the URL is
 * not configured, calls still work through the in-app Firestore flow while the
 * app is running.
 */
const CALL_NOTIFY_URL = process.env.EXPO_PUBLIC_CALL_NOTIFY_URL ?? '';

export function isCallNotifyConfigured(): boolean {
  return CALL_NOTIFY_URL.length > 0;
}

export async function sendCallNotification(callId: string): Promise<void> {
  if (!CALL_NOTIFY_URL) return;

  const user = getCurrentUser();
  if (!user) return;

  const idToken = await user.getIdToken();
  const response = await fetch(CALL_NOTIFY_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({callId}),
  });

  if (!response.ok) {
    throw new Error(`call_notify_failed_${response.status}`);
  }
}
