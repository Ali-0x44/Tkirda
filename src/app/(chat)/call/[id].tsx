import Ionicons from '@expo/vector-icons/Ionicons';
import {setAudioModeAsync} from 'expo-audio';
import {useFocusEffect, useLocalSearchParams, useRouter} from 'expo-router';
import {useCallback, useEffect, useRef, useState} from 'react';
import {
  Alert,
  BackHandler,
  Dimensions,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {RTCView} from 'react-native-webrtc';

import COLORS from '@/AUTH/styles/colors';
import FONTFAMILY from '@/AUTH/styles/fonts';
import Avatar from '@/CHAT/components/Avatar';
import {callManager} from '@/P2P/callManager';
import {subscribeCallEnded} from '@/P2P/callSignaling';
import {hasTurnServer} from '@/P2P/config';
import {callService, type Call} from '@/services/callService';
import {performEndCall} from '@/services/callKeepService';

const {width, height} = Dimensions.get('window');

type ActiveCallRouteParams = { id: string; name: string; callId?: string };

export default function ActiveCallScreen() {
  const params = useLocalSearchParams<ActiveCallRouteParams>();

  // Tabs keep screens mounted. Keying by callId gives every call fresh state
  // (duration, streams, mute/speaker) instead of reusing the previous call's.
  return (
    <ActiveCallContent
      key={params.callId ?? 'active-call'}
      callId={params.callId ?? ''}
      contactName={params.name || 'Unknown'}
    />
  );
}

function ActiveCallContent({
  callId,
  contactName,
}: {
  callId: string;
  contactName: string;
}) {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const [call, setCall] = useState<Call | null>(null);
  const [duration, setDuration] = useState(0);
  const [micEnabled, setMicEnabled] = useState(true);
  const [speakerEnabled, setSpeakerEnabled] = useState(true);
  const [remoteStream, setRemoteStream] = useState<any>(null);
  const [localStream, setLocalStream] = useState<any>(null);
  const speakerEnabledRef = useRef(speakerEnabled);
  const failureAlertShown = useRef(false);

  useEffect(() => {
    speakerEnabledRef.current = speakerEnabled;
  }, [speakerEnabled]);

  const applyCallAudioRoute = useCallback((speaker: boolean) => {
    void setAudioModeAsync({
      allowsRecording: true,
      playsInSilentMode: true,
      shouldRouteThroughEarpiece: !speaker,
      interruptionMode: 'doNotMix',
    }).catch(() => {});
  }, []);

  const leaveCallScreen = useCallback(() => {
    try {
      if (router.canGoBack()) router.back();
      else router.replace('/contacts');
    } catch {
      // Navigation is not ready; nothing else to do.
    }
  }, [router]);

  useEffect(() => {
    let hadCall = false;
    const unsub = callService.subscribe(c => {
      setCall(c);
      if (c) {
        hadCall = true;
      } else if (hadCall) {
        // The call ended (in-app button, remote end, or native UI) — leave.
        leaveCallScreen();
      }
    });
    return unsub;
  }, [leaveCallScreen]);

  // A very fast rejection can remove the call before this screen finishes
  // mounting. Don't leave a blank call screen behind in that case.
  useEffect(() => {
    const timer = setTimeout(() => {
      if (!callService.getCurrentCall()) leaveCallScreen();
    }, 1500);
    return () => clearTimeout(timer);
  }, [leaveCallScreen]);

  // Remote hang-up: the offer document is removed by the other device.
  useEffect(() => {
    if (!callId) return;
    return subscribeCallEnded(callId, () => {
      const current = callService.getCurrentCall();
      if (!current || current.id !== callId) return;
      callService.endCall();
      void callManager.closeConnection(callId).catch(() => {});
    });
  }, [callId]);

  // Mark the call active when the peer connection actually connects. The
  // answer document carries the shared start timestamp, but this is a fallback
  // for devices whose connection-state event is delayed.
  useEffect(() => {
    if (!callId) return;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const unsub = callManager.subscribeConnectionState(callId, state => {
      if (state === 'connected' || state === 'completed') {
        callService.startCallAt(Date.now());
        // WebRTC can reset the audio route when it connects; apply the user's
        // speaker choice again after the connection is live, and once more
        // after its internal audio setup settles.
        applyCallAudioRoute(speakerEnabledRef.current);
        if (retryTimer) clearTimeout(retryTimer);
        retryTimer = setTimeout(() => {
          applyCallAudioRoute(speakerEnabledRef.current);
        }, 1000);
      } else if (state === 'failed') {
        if (!failureAlertShown.current) {
          failureAlertShown.current = true;
          Alert.alert(
            'Call failed',
            hasTurnServer()
              ? 'Could not establish the media connection. Try another network or check the TURN server.'
              : 'A TURN relay is required on most mobile networks (4G/CGNAT). Set EXPO_PUBLIC_TURN_URL, EXPO_PUBLIC_TURN_USERNAME and EXPO_PUBLIC_TURN_CREDENTIAL, then rebuild the app.',
          );
        }
        void performEndCall(callId).catch(() => {});
      }
    });

    return () => {
      if (retryTimer) clearTimeout(retryTimer);
      unsub();
    };
  }, [callId, applyCallAudioRoute]);

  useEffect(() => {
    if (call?.state !== 'active' || !call.startedAt) return;
    const startedAt = call.startedAt;
    const updateDuration = () => {
      setDuration(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    };
    updateDuration();
    const interval = setInterval(updateDuration, 1000);
    return () => clearInterval(interval);
  }, [call?.state, call?.startedAt]);

  useEffect(() => {
    if (!callId) return;

    const unsub = callManager.subscribeStreams((id, stream) => {
      if (id === callId) {
        setRemoteStream(stream);
      }
    });

    const applyStreams = () => {
      const local = callManager.getLocalStream(callId);
      if (local) setLocalStream(local);
      const remote = callManager.getRemoteStream(callId);
      if (remote) setRemoteStream(remote);
    };

    applyStreams();
    // Local/remote tracks can arrive after the first render; poll briefly.
    const interval = setInterval(applyStreams, 500);

    return () => {
      clearInterval(interval);
      unsub();
    };
  }, [callId]);

  // Route call audio to the earpiece or loudspeaker as the user toggles, and
  // re-apply it when the call state changes (WebRTC can grab the route).
  useEffect(() => {
    applyCallAudioRoute(speakerEnabled);
  }, [applyCallAudioRoute, speakerEnabled, call?.state]);

  // Remote media can arrive slightly after the connection event; re-apply the
  // route once audio is actually flowing.
  useEffect(() => {
    if (remoteStream) applyCallAudioRoute(speakerEnabledRef.current);
  }, [applyCallAudioRoute, remoteStream]);

  useEffect(() => {
    return () => {
      void setAudioModeAsync({
        allowsRecording: false,
        shouldRouteThroughEarpiece: false,
        interruptionMode: 'doNotMix',
      }).catch(() => {});
    };
  }, []);

  const onToggleMic = () => {
    const local = callManager.getLocalStream(callId);
    if (!local) return;
    const next = !micEnabled;
    local.getAudioTracks().forEach((track: any) => {
      track.enabled = next;
    });
    setMicEnabled(next);
  };

  const onToggleSpeaker = () => {
    setSpeakerEnabled(prev => !prev);
  };

  const onEndCall = useCallback(async () => {
    // Clear local call state first so the screen closes immediately even if
    // Firestore/WebRTC cleanup takes a while or fails.
    if (callService.getCurrentCall()?.id === callId) {
      callService.endCall();
    }
    try {
      // Teardown everywhere (app state, WebRTC, Firestore, native telecom UI).
      await performEndCall(callId);
    } catch (err) {
      console.error('End call error:', err);
    }
  }, [callId]);

  // Android hardware back should hang up, not silently leave the call running.
  // useFocusEffect keeps this from intercepting back on screens above the call.
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        void onEndCall();
        return true;
      });
      return () => sub.remove();
    }, [onEndCall]),
  );

  const formatDuration = (seconds: number): string => {
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    return `${hrs > 0 ? hrs + ':' : ''}${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const hasVideo = call?.mediaType === 'audio-video' || call?.mediaType === 'video';

  return (
    <View style={[styles.container, {paddingTop: insets.top, paddingBottom: insets.bottom}]}>
      {hasVideo && remoteStream ? (
        <RTCView
          streamURL={remoteStream.toURL()}
          style={styles.remoteVideo}
          objectFit="cover"
          mirror={false}
        />
      ) : (
        <View style={styles.remoteVideoPlaceholder}>
          <Avatar name={contactName} size={100} />
        </View>
      )}

      {hasVideo && localStream && (
        <RTCView
          streamURL={localStream.toURL()}
          style={styles.localVideo}
          objectFit="cover"
          mirror={true}
        />
      )}

      <View style={styles.header}>
        <Text style={styles.name}>{contactName}</Text>
        {call && call.state !== 'active' ? (
          <Text style={styles.status}>
            {call.state === 'connecting' ? 'Connecting…' : 'Ringing…'}
          </Text>
        ) : (
          <Text style={styles.duration}>{formatDuration(duration)}</Text>
        )}
      </View>

      <View style={styles.controls}>
        <TouchableOpacity
          style={[styles.controlBtn, !micEnabled && styles.controlBtnActive]}
          onPress={onToggleMic}
          accessibilityLabel={micEnabled ? 'Mute' : 'Unmute'}>
          <Ionicons
            name={micEnabled ? 'mic' : 'mic-off'}
            size={24}
            color={COLORS.secondary.white}
          />
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.controlBtn, speakerEnabled && styles.controlBtnActive]}
          onPress={onToggleSpeaker}
          accessibilityLabel="Speaker">
          <Ionicons
            name={speakerEnabled ? 'volume-high' : 'volume-off'}
            size={24}
            color={COLORS.secondary.white}
          />
        </TouchableOpacity>

        <TouchableOpacity
          style={[styles.controlBtn, styles.endCallBtn]}
          onPress={onEndCall}
          accessibilityLabel="End call">
          <Ionicons name="close" size={28} color={COLORS.secondary.white} />
        </TouchableOpacity>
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
  },
  remoteVideo: {
    position: 'absolute',
    top: 0,
    left: 0,
    width,
    height,
  },
  remoteVideoPlaceholder: {
    position: 'absolute',
    top: 0,
    left: 0,
    width,
    height,
    backgroundColor: COLORS.primary.blue,
    alignItems: 'center',
    justifyContent: 'center',
  },
  localVideo: {
    position: 'absolute',
    top: 80,
    right: 16,
    width: 120,
    height: 160,
    borderRadius: 12,
    backgroundColor: COLORS.primary.blue,
    borderWidth: 3,
    borderColor: COLORS.secondary.white,
  },
  header: {
    position: 'absolute',
    top: 60,
    left: 16,
    zIndex: 10,
  },
  name: {
    ...FONTFAMILY.MONTSERRAT.reg.pt18,
    color: COLORS.secondary.white,
  },
  duration: {
    ...FONTFAMILY.POPPINS.reg.pt14,
    color: 'rgba(255,255,255,0.9)',
    marginTop: 4,
  },
  status: {
    ...FONTFAMILY.POPPINS.reg.pt14,
    color: 'rgba(255,255,255,0.9)',
    marginTop: 4,
  },
  controls: {
    position: 'absolute',
    bottom: 40,
    flexDirection: 'row',
    gap: 24,
    alignItems: 'center',
    zIndex: 10,
  },
  controlBtn: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.3)',
  },
  controlBtnActive: {
    backgroundColor: 'rgba(255,255,255,0.4)',
    borderColor: 'rgba(255,255,255,0.6)',
  },
  endCallBtn: {
    backgroundColor: COLORS.brand.danger,
    borderColor: COLORS.brand.danger,
  },
});
