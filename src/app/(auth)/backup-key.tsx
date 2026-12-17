import {useEffect, useState} from 'react';
import {ActivityIndicator, Alert, StyleSheet, Text, TouchableOpacity, View} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import {Redirect, useRouter} from 'expo-router';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import COLORS from '@/AUTH/styles/colors';
import FONTFAMILY from '@/AUTH/styles/fonts';
import RecoveryKeyCard from '@/components/RecoveryKeyCard';
import {loadKeys} from '@/Security/keyStore';
import type {RSAPair} from '@/Security/RSA';
import {getCurrentUser} from '@/services/authService';
import {clearRecoveryPending, readRecoveryPending} from '@/services/sessionService';

export default function BackupKeyScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [uid, setUid] = useState('');
  const [keys, setKeys] = useState<RSAPair | null>(null);
  const [ready, setReady] = useState(false);
  const [skipToContacts, setSkipToContacts] = useState(false);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const current = getCurrentUser();
        const pending = await readRecoveryPending();
        if (!current || !pending) {
          if (mounted) setSkipToContacts(true);
          return;
        }
        let stored: RSAPair | null = null;
        try {
          stored = await loadKeys(current.uid);
        } catch {
          stored = null;
        }
        if (!mounted) return;
        setUid(current.uid);
        setKeys(stored);
        setReady(true);
      } catch {
        if (mounted) {
          setKeys(null);
          setReady(true);
        }
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const continueToContacts = async () => {
    await clearRecoveryPending();
    router.replace('/contacts');
  };

  const skipWithoutBackup = () => {
    Alert.alert(
      'Continue without a backup?',
      'If you lose this device, your encrypted messages cannot be recovered without the QR code.',
      [
        {text: 'Go back', style: 'cancel'},
        {
          text: 'Continue',
          style: 'destructive',
          onPress: () => {
            void continueToContacts();
          },
        },
      ],
    );
  };

  if (skipToContacts) {
    return <Redirect href="/contacts" />;
  }

  if (!ready) {
    return (
      <View style={[styles.loading, {paddingTop: insets.top}]}>
        <ActivityIndicator size="large" color={COLORS.brand.teal} />
      </View>
    );
  }

  if (!keys) {
    return (
      <View style={[styles.root, {paddingTop: insets.top}]}>
        <View style={styles.center}>
          <View style={styles.icon}>
            <Ionicons name="alert-circle-outline" size={36} color={COLORS.brand.danger} />
          </View>
          <Text style={styles.title}>Private key not found</Text>
          <Text style={styles.body}>
            This account has no local private key. Scan your saved recovery QR code to restore
            access, or continue and restore it later from Security Keys.
          </Text>
          <TouchableOpacity
            style={styles.primary}
            onPress={() => router.push('/restore-key')}>
            <Ionicons name="scan-outline" size={20} color={COLORS.secondary.white} />
            <Text style={styles.primaryText}>Restore from QR</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.secondary} onPress={skipWithoutBackup}>
            <Text style={styles.secondaryText}>Continue without backup</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.root, {paddingTop: insets.top}]}>
      <RecoveryKeyCard
        uid={uid}
        publicKey={keys.public}
        privateKey={keys.private}
        title="Save your recovery key"
        description="Your account is ready. Save this QR code so you can restore your private key if you change or lose this device."
        onDone={() => {
          void continueToContacts();
        }}
        doneLabel="I saved it"
        requireSaved
      />
      <TouchableOpacity style={styles.skip} onPress={skipWithoutBackup}>
        <Text style={styles.skipText}>Skip for now</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: COLORS.brand.inputBack,
  },
  loading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.brand.inputBack,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
    gap: 14,
  },
  icon: {
    width: 68,
    height: 68,
    borderRadius: 34,
    backgroundColor: COLORS.secondary.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    ...FONTFAMILY.MONTSERRAT.sb.pt20,
    color: COLORS.brand.ink,
    textAlign: 'center',
  },
  body: {
    ...FONTFAMILY.MONTSERRAT.reg.pt14,
    color: COLORS.brand.sub,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 6,
  },
  primary: {
    minHeight: 52,
    width: '100%',
    borderRadius: 26,
    backgroundColor: COLORS.brand.teal,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryText: {
    ...FONTFAMILY.MONTSERRAT.sb.pt16,
    color: COLORS.secondary.white,
  },
  secondary: {
    paddingVertical: 14,
  },
  secondaryText: {
    ...FONTFAMILY.MONTSERRAT.sb.pt14,
    color: COLORS.brand.sub,
  },
  skip: {
    paddingVertical: 14,
    alignItems: 'center',
  },
  skipText: {
    ...FONTFAMILY.MONTSERRAT.sb.pt14,
    color: COLORS.brand.sub,
  },
});
