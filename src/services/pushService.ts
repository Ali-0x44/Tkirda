import {
  AuthorizationStatus,
  getInitialNotification,
  getMessaging,
  getToken,
  onMessage,
  onNotificationOpenedApp,
  onTokenRefresh,
  requestPermission,
  setBackgroundMessageHandler,
} from '@react-native-firebase/messaging';
import type { RemoteMessage } from '@react-native-firebase/messaging';
import { PermissionsAndroid, Platform } from 'react-native';

import { getCurrentUser } from './authService';
import { removePushToken, upsertPushToken } from './userService';

export const PUSH_TYPE_INCOMING_CALL = 'incoming_call';
export const PUSH_TYPE_MESSAGE = 'message';

/**
 * FCM payload carried by the Cloud Function relay for `incoming_call`.
 */
export type IncomingCallPushData = {
  type: string;
  callId: string;
  initiatorId?: string;
  callerName?: string;
  mediaType?: string;
  timestamp?: string;
};

/** FCM payload carried by the Cloud Function relay for a new chat message. */
export type MessagePushData = {
  type: string;
  threadId?: string;
  messageId?: string;
  senderId?: string;
  senderName?: string;
  senderPublicKey?: string;
};

let registered = false;
let token = '';

function readString(
  data: Record<string, unknown> | undefined,
  key: string,
): string | undefined {
  const value = data?.[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** Normalise the `data` object of a message notification. */
export function parseMessagePushData(
  data: Record<string, unknown> | undefined,
): MessagePushData | null {
  if (data?.type !== PUSH_TYPE_MESSAGE) return null;
  return {
    type: PUSH_TYPE_MESSAGE,
    threadId: readString(data, 'threadId'),
    messageId: readString(data, 'messageId'),
    senderId: readString(data, 'senderId'),
    senderName: readString(data, 'senderName'),
    senderPublicKey: readString(data, 'senderPublicKey'),
  };
}

/**
 * Registers the FCM background handler. Must run as early as possible (module
 * scope of the root layout) so data-only pushes wake headless JS when the app
 * is killed. The handler itself is fully guarded: if anything fails the
 * Firestore in-app incoming flow still catches the call when the app is open.
 *
 * Message pushes include a `notification` payload, so the OS shows them while
 * the app is backgrounded; this handler only needs the data-only call pushes.
 */
export function attachBackgroundMessageHandler(): void {
  try {
    setBackgroundMessageHandler(getMessaging(), async (message: RemoteMessage) => {
      await handleCallPushData(message.data as IncomingCallPushData | undefined);
    });
  } catch (err) {
    console.warn('Failed to attach FCM background handler:', err);
  }
}

/**
 * Hands a call push to the native ringing UI. Safe to call from either the
 * background handler or a foreground listener — fails are swallowed.
 */
export async function handleCallPushData(
  data: IncomingCallPushData | undefined,
): Promise<void> {
  try {
    if (!data || data.type !== PUSH_TYPE_INCOMING_CALL || !data.callId) return;
    const callerName = (data.callerName || 'Unknown').trim() || 'Unknown';
    const hasVideo = data.mediaType !== 'audio';
    // Load the call stack only when a call push arrives. This keeps the
    // headless FCM handler light and avoids pulling WebRTC into every startup.
    const {presentIncomingCall} = await import('./callKeepService');
    await presentIncomingCall(data.callId, callerName, hasVideo);
  } catch (err) {
    console.warn('Failed to handle call push:', err);
  }
}

/**
 * Foreground message notifications. FCM does not display notification payloads
 * while the app is in the foreground, so the UI decides what to show.
 */
export function subscribeForegroundMessages(
  onMessageData: (message: MessagePushData) => void,
): () => void {
  try {
    return onMessage(getMessaging(), remote => {
      const data = parseMessagePushData(remote.data);
      if (data) onMessageData(data);
    });
  } catch (err) {
    console.warn('Failed to subscribe to foreground messages:', err);
    return () => {};
  }
}

/**
 * Fires when the user taps a message notification, both for a running app
 * (`onNotificationOpenedApp`) and for a cold start (`getInitialNotification`).
 */
export function subscribeNotificationOpens(
  onOpen: (message: MessagePushData) => void,
): () => void {
  let unsubscribe = () => {};
  try {
    const messaging = getMessaging();

    unsubscribe = onNotificationOpenedApp(messaging, remote => {
      const data = parseMessagePushData(remote.data);
      if (data) onOpen(data);
    });

    void getInitialNotification(messaging)
      .then(remote => {
        if (!remote) return;
        const data = parseMessagePushData(remote.data);
        if (data) onOpen(data);
      })
      .catch(() => {
        // No initial notification, or messaging is not available.
      });
  } catch (err) {
    console.warn('Failed to subscribe to notification opens:', err);
  }
  return unsubscribe;
}

/**
 * Registers this device for FCM and stores its token on the user doc.
 * Returns true when the device is reachable for pushes.
 */
export async function registerPush(uid: string): Promise<boolean> {
  if (registered) return true;
  try {
    const messaging = getMessaging();

    // Android 13+ needs a runtime notification permission.
    if (Platform.OS === 'android' && Platform.Version >= 33) {
      await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
      ).catch(() => undefined);
    }

    const status = await requestPermission(messaging);
    const granted =
      status === AuthorizationStatus.AUTHORIZED || status === AuthorizationStatus.PROVISIONAL;
    if (!granted) {
      return false;
    }

    const deviceToken = await getToken(messaging);
    if (!deviceToken) return false;

    token = deviceToken;
    await upsertPushToken(uid, {token: deviceToken, platform: Platform.OS === 'ios' ? 'ios' : 'android'});
    registered = true;
    return true;
  } catch (err) {
    console.warn('Push registration failed (in-app flow still works):', err);
    return false;
  }
}

/** Re-stores the FCM token when the provider rotates it. */
export function subscribePushTokenRefresh(uid: string): () => void {
  try {
    const messaging = getMessaging();
    return onTokenRefresh(messaging, async (next: string) => {
      try {
        if (!next || next === token) return;
        token = next;
        await upsertPushToken(uid, {
          token: next,
          platform: Platform.OS === 'ios' ? 'ios' : 'android',
        });
      } catch {
        // Never let token rotation break the app.
      }
    });
  } catch (err) {
    console.warn('Failed to subscribe to token refresh:', err);
    return () => {};
  }
}

/** Removes this device's token so logged-out devices stop receiving pushes. */
export async function unregisterPush(): Promise<void> {
  const deviceToken = token;
  registered = false;
  token = '';
  if (!deviceToken) return;
  try {
    const user = getCurrentUser();
    if (user) await removePushToken(user.uid, deviceToken);
  } catch {
    // Best-effort; a stale token is harmless (only rings for calls meant for
    // the previously signed-in user).
  }
}
