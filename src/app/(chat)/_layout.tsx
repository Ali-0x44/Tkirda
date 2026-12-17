import { Redirect, Tabs, usePathname, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState } from 'react-native';

import COLORS from '@/AUTH/styles/colors';

import { clearCallOffer, subscribeIncomingCalls } from '@/P2P/callSignaling';
import { configureMediaService, disposeMediaService, runScheduledRetries } from '@/P2P/outbox';
import { loadKeys } from '@/Security/keyStore';
import type { AuthUser } from '@/services/authService';
import { watchAuthState } from '@/services/authService';
import { initCallKeep, isCallPresentedNatively } from '@/services/callKeepService';
import { callService } from '@/services/callService';
import {
  registerPush,
  subscribeForegroundMessages,
  subscribeNotificationOpens,
  subscribePushTokenRefresh,
  type MessagePushData,
} from '@/services/pushService';

export default function ChatLayout() {
  const [user, setUser] = useState<AuthUser | null | undefined>(undefined);
  const router = useRouter();
  const pathname = usePathname();
  const seenIncoming = useRef<Set<string>>(new Set());
  const keyCheckDone = useRef<string | null>(null);

  useEffect(() => watchAuthState(setUser), []);

  const userId = user?.uid;

  const openMessageFromPush = useCallback(
    (data: MessagePushData) => {
      if (!data.senderId) return;
      const params = {
        id: data.senderId,
        name: data.senderName ?? 'Contact',
        publicKey: data.senderPublicKey ?? '',
      };
      try {
        router.push({pathname: '/message/[id]', params});
      } catch {
        // Router may not be mounted yet on a cold start.
        setTimeout(() => {
          try {
            router.push({pathname: '/message/[id]', params});
          } catch {
            // Give up quietly; the user can open the chat from Contacts.
          }
        }, 400);
      }
    },
    [router],
  );

  useEffect(() => {
    if (!userId) return;
    let disposed = false;
    void (async () => {
      let keys = null;
      try {
        keys = await loadKeys(userId);
      } catch {
        keys = null;
      }
      if (disposed) return;

      if (!keys) {
        if (keyCheckDone.current !== userId) {
          keyCheckDone.current = userId;
          router.push('/restore-key');
        }
        return;
      }
      await configureMediaService({myUid: userId, keys});
    })();
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') void runScheduledRetries();
    });
    return () => {
      disposed = true;
      sub.remove();
      disposeMediaService();
    };
  }, [userId, router]);

  // Register this device for FCM. Native call ringing depends on the Blaze-only
  // Cloud Function relay, but message notifications and token rotation work
  // independently of the native CallKit layer.
  useEffect(() => {
    if (!userId) return;
    void initCallKeep();
    void registerPush(userId);
    return subscribePushTokenRefresh(userId);
  }, [userId]);

  // FCM does not show notification payloads while the app is foregrounded.
  // Show a lightweight prompt unless the user is already in that chat.
  useEffect(() => {
    if (!userId) {
      return;
    }
    return subscribeForegroundMessages(data => {
      if (!data.senderId) return;
      if (pathname === `/message/${data.senderId}`) return;
      Alert.alert(
        data.senderName ?? 'New message',
        'New encrypted message',
        [
          {text: 'Dismiss', style: 'cancel'},
          {text: 'Open', onPress: () => openMessageFromPush(data)},
        ],
      );
    });
  }, [userId, pathname, openMessageFromPush]);

  // Tapping a notification opens the sender's chat (both warm and cold start).
  useEffect(() => {
    if (!userId) {
      return;
    }
    return subscribeNotificationOpens(openMessageFromPush);
  }, [userId, openMessageFromPush]);

  // Subscribe to incoming calls
  useEffect(() => {
    if (!userId) return;

    const unsubscribe = subscribeIncomingCalls(async (offer) => {
      try {
        // Ignore offers already handled in this session
        if (seenIncoming.current.has(offer.callId)) return;

        // Already in a call?
        if (callService.getCurrentCall()) return;

        // Already ringing through the native Telecom/CallKit UI.
        if (isCallPresentedNatively(offer.callId)) return;

        // Remove stale offers that were never cleaned up, so they don't
        // re-trigger an incoming call on the next app launch
        if (Date.now() - (offer.timestamp ?? 0) > 45000) {
          await clearCallOffer(offer.callId).catch(() => {});
          return;
        }

        seenIncoming.current.add(offer.callId);

        // Receive the call in callService
        callService.receiveCall(offer.initiatorId, offer.callId, offer.mediaType);

        // Fetch caller's name from Firestore for display
        let callerName = 'Unknown';
        try {
          const { collection, getDocs, getFirestore, query, where } = await import('@react-native-firebase/firestore');
          const db = getFirestore();
          const usersRef = collection(db, 'users');
          const q = query(usersRef, where('userId', '==', offer.initiatorId));
          const snapshot = await getDocs(q);
          if (snapshot.size > 0) {
            const userData = snapshot.docs[0].data();
            callerName = userData.name || userData.displayName || 'Unknown';
          }
        } catch (err) {
          console.warn('Could not fetch caller name:', err);
        }

        // Navigate first. The receiver builds the peer connection after the
        // user answers, so mic/camera permissions and local tracks are ready
        // and the caller cannot leave us with a half-built session.
        router.push({
          pathname: '/call-incoming',
          params: { id: offer.initiatorId, name: callerName, callId: offer.callId },
        });
      } catch (err) {
        console.error('Error handling incoming call:', err);
      }
    });

    return () => unsubscribe();
  }, [userId, router]);

  if (user === undefined) {
    return null;
  }

  if (user === null) {
    return <Redirect href="/sign-in" />;
  }

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: COLORS.primary.blue,
        tabBarInactiveTintColor: COLORS.brand.sub,
        tabBarStyle: {
          backgroundColor: COLORS.secondary.white,
          borderTopWidth: 1,
          borderTopColor: COLORS.brand.inputBack,
        },
      }}>
      <Tabs.Screen
        name="contacts"
        options={{
          href: null,
        }}
      />
      <Tabs.Screen name="profile" options={{href: null}} />
      <Tabs.Screen name="users" options={{href: null}} />
      <Tabs.Screen name="update" options={{href: null}} />
      <Tabs.Screen name="security-keys" options={{href: null}} />
      <Tabs.Screen name="decrypt-message" options={{href: null}} />
      <Tabs.Screen name="contact-us" options={{href: null}} />
      <Tabs.Screen name="recovery-key" options={{href: null}} />
      <Tabs.Screen
        name="restore-key"
        options={{
          href: null,
          tabBarStyle: {display: 'none'},
        }}
      />
      <Tabs.Screen name="encryption/index" options={{href: null}} />
      <Tabs.Screen
        name="message/[id]"
        options={{
          href: null,
          tabBarStyle: {display: 'none'},
        }}
      />
      <Tabs.Screen
        name="call-incoming"
        options={{
          href: null,
          tabBarStyle: {display: 'none'},
        }}
      />
      <Tabs.Screen
        name="call/[id]"
        options={{
          href: null,
          tabBarStyle: {display: 'none'},
        }}
      />
    </Tabs>
  );
}