import {getCurrentUser} from './authService';

/**
 * Free serverless FCM sender (see `server/`). When the URL is not configured,
 * the app silently relies on the optional Cloud Function instead.
 */
const NOTIFY_URL = process.env.EXPO_PUBLIC_MESSAGE_NOTIFY_URL ?? '';

export function isMessageNotifyConfigured(): boolean {
  return NOTIFY_URL.length > 0;
}

export async function sendMessageNotification(args: {
  toUid: string;
  messageId: string;
}): Promise<void> {
  if (!NOTIFY_URL) return;

  const user = getCurrentUser();
  if (!user) return;

  const idToken = await user.getIdToken();
  const response = await fetch(NOTIFY_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(args),
  });

  if (!response.ok) {
    throw new Error(`message_notify_failed_${response.status}`);
  }
}
