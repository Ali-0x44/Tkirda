import {useEffect, useState} from 'react';
import {ActivityIndicator, StyleSheet, Text, TouchableOpacity, View} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import {useRouter} from 'expo-router';

import COLORS from '@/AUTH/styles/colors';
import FONTFAMILY from '@/AUTH/styles/fonts';
import CustomHeader from '@/CHAT/components/CustomHeader';
import RecoveryKeyCard from '@/components/RecoveryKeyCard';
import {loadKeys} from '@/Security/keyStore';
import type {RSAPair} from '@/Security/RSA';
import {getCurrentUser} from '@/services/authService';

export default function RecoveryKeyScreen() {
  const router = useRouter();
  const [uid, setUid] = useState('');
  const [keys, setKeys] = useState<RSAPair | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const current = getCurrentUser();
        if (!current) return;
        const stored = await loadKeys(current.uid);
        if (!mounted) return;
        setUid(current.uid);
        setKeys(stored);
      } catch {
        if (mounted) setKeys(null);
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  return (
    <View style={styles.root}>
      <CustomHeader title="Recovery Key" onClick={() => router.back()} />
      {loading ? (
        <View style={styles.loading}>
          <ActivityIndicator size="large" color={COLORS.brand.teal} />
        </View>
      ) : keys ? (
        <RecoveryKeyCard
          uid={uid}
          publicKey={keys.public}
          privateKey={keys.private}
          title="Your recovery key"
          description="Save or share this QR code again. It contains your private key, so treat it like a password."
          onDone={() => router.back()}
          doneLabel="Done"
        />
      ) : (
        <View style={styles.empty}>
          <Ionicons name="key-outline" size={42} color={COLORS.brand.sub} />
          <Text style={styles.emptyTitle}>No private key on this device</Text>
          <Text style={styles.emptyBody}>
            Restore it from the QR code you saved when you created your account.
          </Text>
          <TouchableOpacity style={styles.restore} onPress={() => router.push('/restore-key')}>
            <Ionicons name="scan-outline" size={20} color={COLORS.secondary.white} />
            <Text style={styles.restoreText}>Restore from QR</Text>
          </TouchableOpacity>
        </View>
      )}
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
  },
  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 30,
    gap: 12,
  },
  emptyTitle: {
    ...FONTFAMILY.MONTSERRAT.sb.pt18,
    color: COLORS.brand.ink,
    textAlign: 'center',
  },
  emptyBody: {
    ...FONTFAMILY.MONTSERRAT.reg.pt14,
    color: COLORS.brand.sub,
    textAlign: 'center',
    lineHeight: 20,
  },
  restore: {
    marginTop: 8,
    minHeight: 52,
    paddingHorizontal: 24,
    borderRadius: 26,
    backgroundColor: COLORS.brand.teal,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  restoreText: {
    ...FONTFAMILY.MONTSERRAT.sb.pt16,
    color: COLORS.secondary.white,
  },
});
