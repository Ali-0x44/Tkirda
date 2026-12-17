import Ionicons from '@expo/vector-icons/Ionicons';
import {useFocusEffect, useLocalSearchParams, useRouter} from 'expo-router';
import {useCallback, useEffect, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';

import COLORS from '@/AUTH/styles/colors';
import FONTFAMILY from '@/AUTH/styles/fonts';
import Avatar from '@/CHAT/components/Avatar';
import {callManager} from '@/P2P/callManager';
import {rejectCall, subscribeCallEnded} from '@/P2P/callSignaling';
import {callService, type Call} from '@/services/callService';
import {navigateToActiveCall, performAnswer} from '@/services/callKeepService';
import {
  prepareCallAudio,
  startRingtone,
  stopRingtone,
} from '@/services/ringtoneService';

const RING_TIMEOUT_MS = 45_000;

type IncomingRouteParams = { id: string; name: string; callId?: string };

export default function IncomingCallScreen() {
  const params = useLocalSearchParams<IncomingRouteParams>();

  // Tabs keep screens mounted. Keying by callId guarantees that a second call
  // starts with fresh state instead of inheriting the previous call's
  // "Answering..." flags.
  return (
    <IncomingCallContent
      key={params.callId ?? params.id ?? 'incoming'}
      contactId={params.id}
      contactName={params.name || 'Unknown'}
    />
  );
}

function IncomingCallContent({
  contactId,
  contactName,
}: {
  contactId: string;
  contactName: string;
}) {
  const router = useRouter();

  const [call, setCall] = useState<Call | null>(null);
  const [answering, setAnswering] = useState(false);
  const closingRef = useRef(false);
  const answeringRef = useRef(false);
  const activeCallId = call?.id;

  useEffect(() => {
    const unsub = callService.subscribe(setCall);
    return unsub;
  }, []);

  // Ring only while this incoming-call screen is focused. useFocusEffect also
  // stops it if the screen stays mounted underneath the active call screen.
  useFocusEffect(
    useCallback(() => {
      if (!activeCallId) return;
      void startRingtone();
      return () => stopRingtone();
    }, [activeCallId]),
  );

  // The caller may cancel or reject at any time; dismiss this screen when the
  // offer document disappears.
  useEffect(() => {
    if (!activeCallId) return;
    return subscribeCallEnded(activeCallId, () => {
      if (closingRef.current) return;
      closingRef.current = true;
      stopRingtone();
      if (callService.getCurrentCall()?.id === activeCallId) {
        callService.endCall();
      }
      if (router.canGoBack()) router.back();
      else router.replace('/contacts');
    });
  }, [activeCallId, router]);

  // Don't ring forever if the offer is never answered.
  useEffect(() => {
    if (!activeCallId) return;
    const timer = setTimeout(() => {
      if (closingRef.current || answeringRef.current) return;
      if (callService.getCurrentCall()?.id !== activeCallId) return;
      closingRef.current = true;
      stopRingtone();
      void rejectCall(activeCallId).catch(() => {});
      callService.missedCall();
      if (router.canGoBack()) router.back();
      else router.replace('/contacts');
    }, RING_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [activeCallId, router]);

  const onAnswer = async () => {
    if (!call || !contactId || closingRef.current || answeringRef.current) return;
    answeringRef.current = true;
    stopRingtone();
    setAnswering(true);
    await prepareCallAudio();

    // The call may have ended or been replaced while audio mode was updating.
    if (closingRef.current || callService.getCurrentCall()?.id !== call.id) {
      return;
    }

    try {
      const granted = await callManager.ensureCallPermissions(call.mediaType);
      if (!granted) {
        Alert.alert(
          'Permission needed',
          'Allow the microphone to answer the call.',
        );
        answeringRef.current = false;
        setAnswering(false);
        if (callService.getCurrentCall()?.id === call.id) {
          void startRingtone();
        }
        return;
      }

      // Caller cancelled while the permission dialog was open.
      if (closingRef.current) return;
      if (callService.getCurrentCall()?.id !== call.id) return;

      // The offer usually arrives before the receiver grants mic/camera
      // permission, so the eager peer connection may have no local tracks.
      // Rebuild it now that permissions are available.
      const existing = callManager.getConnection(call.id);
      if (existing && !existing.localStream) {
        await callManager.closeConnection(call.id);
      }

      const hadConnection = !!callManager.getConnection(call.id);
      const info = await performAnswer(call.id);

      // The caller may have cancelled, or a newer call may have replaced this
      // one while we were answering. Never navigate to a stale call screen.
      if (closingRef.current) return;
      if (callService.getCurrentCall()?.id !== call.id) return;

      if (!info && !hadConnection) {
        // Caller cancelled and the offer is gone.
        closingRef.current = true;
        Alert.alert('Call ended', 'This call is no longer available.');
        callService.endCall();
        if (router.canGoBack()) router.back();
        else router.replace('/contacts');
        return;
      }

      closingRef.current = true;

      // Replace the incoming screen so it is not left underneath the call.
      await navigateToActiveCall(
        info ?? {id: contactId, name: contactName, callId: call.id},
      );
    } catch (err) {
      Alert.alert('Error', 'Failed to answer call');
      console.error('Answer call error:', err);
      answeringRef.current = false;
      setAnswering(false);
      if (callService.getCurrentCall()?.id === call.id) {
        void startRingtone();
      }
    }
  };

  const onReject = useCallback(() => {
    if (!call || closingRef.current) return;
    closingRef.current = true;
    stopRingtone();

    // Close this screen immediately; don't wait for Firestore. The caller is
    // notified in the background by the end marker / offer deletion.
    callService.rejectCall();
    if (router.canGoBack()) router.back();
    else router.replace('/contacts');

    void rejectCall(call.id).catch(err => {
      console.error('Reject call error:', err);
    });
  }, [call, router]);

  // Hardware back should reject the call instead of leaving it ringing.
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        if (answeringRef.current) return true;
        void onReject();
        return true;
      });
      return () => sub.remove();
    }, [onReject]),
  );

  if (!call) {
    return null;
  }

  return (
    <View style={styles.container}>
      <View style={styles.content}>
        <Avatar name={contactName} size={120} />
        <Text style={styles.name}>{contactName}</Text>
        <Text style={styles.label}>
          {answering
            ? 'Answering…'
            : `Incoming ${call.mediaType.replace('-', ' ')} call`}
        </Text>
        {answering ? (
          <ActivityIndicator
            style={styles.answering}
            color={COLORS.secondary.white}
          />
        ) : (
          <View style={styles.pulseContainer}>
            <View style={[styles.pulse, styles.pulse1]} />
            <View style={[styles.pulse, styles.pulse2]} />
            <View style={[styles.pulse, styles.pulse3]} />
          </View>
        )}
      </View>

      <View style={styles.actions}>
        <TouchableOpacity
          style={[styles.button, styles.rejectButton]}
          onPress={onReject}
          accessibilityLabel={answering ? 'Cancel answering' : 'Reject call'}>
          <Ionicons name="close" size={32} color={COLORS.secondary.white} />
        </TouchableOpacity>
        {!answering && (
          <TouchableOpacity
            style={[styles.button, styles.answerButton]}
            onPress={onAnswer}
            accessibilityLabel="Answer call">
            <Ionicons name="call" size={32} color={COLORS.secondary.white} />
          </TouchableOpacity>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.primary.blue,
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 40,
  },
  content: {
    alignItems: 'center',
    gap: 16,
  },
  name: {
    ...FONTFAMILY.MONTSERRAT.reg.pt24,
    color: COLORS.secondary.white,
  },
  label: {
    ...FONTFAMILY.POPPINS.reg.pt14,
    color: 'rgba(255,255,255,0.8)',
    textTransform: 'capitalize',
  },
  answering: {
    marginTop: 24,
  },
  pulseContainer: {
    marginTop: 24,
    position: 'relative',
    width: 100,
    height: 100,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pulse: {
    position: 'absolute',
    borderRadius: 50,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.5)',
  },
  pulse1: {
    width: 100,
    height: 100,
  },
  pulse2: {
    width: 140,
    height: 140,
  },
  pulse3: {
    width: 180,
    height: 180,
  },
  actions: {
    flexDirection: 'row',
    gap: 40,
    paddingBottom: 20,
  },
  button: {
    width: 70,
    height: 70,
    borderRadius: 35,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 10,
    shadowOffset: {width: 0, height: 4},
    elevation: 8,
  },
  rejectButton: {
    backgroundColor: COLORS.brand.danger,
  },
  answerButton: {
    backgroundColor: '#10b981',
  },
});
