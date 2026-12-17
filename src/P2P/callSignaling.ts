import {
    collection,
    deleteDoc,
    doc,
    getFirestore,
    onSnapshot,
    query,
    setDoc,
    where,
} from '@react-native-firebase/firestore';
import { getCurrentUser } from '../services/authService';
import type { MediaType } from '../services/callService';

export interface IceCandidateData {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
}

interface CallOffer {
  initiatorId: string;
  receiverId: string;
  callId: string;
  mediaType: MediaType;
  offer: string;
  candidates: IceCandidateData[];
  timestamp: number;
}

interface CallAnswer {
  answer: string;
  candidates: IceCandidateData[];
  timestamp: number;
  answeredAt: number;
}

const CALL_OFFERS_COLLECTION = 'callOffers';
const CALL_ANSWERS_COLLECTION = 'callAnswers';
const CALL_ENDS_COLLECTION = 'callEnds';

export async function publishCallOffer(
  receiverId: string,
  callId: string,
  offerSDP: string,
  mediaType: MediaType,
  candidates: IceCandidateData[] = []
): Promise<void> {
  const me = getCurrentUser();
  if (!me) throw new Error('Not authenticated');

  const db = getFirestore();
  const offerDoc: CallOffer = {
    initiatorId: me.uid,
    receiverId,
    callId,
    mediaType,
    offer: offerSDP,
    candidates,
    timestamp: Date.now(),
  };

  const callRef = doc(db, CALL_OFFERS_COLLECTION, callId);
  await setDoc(callRef, offerDoc);
}

export async function publishCallAnswer(
  callId: string,
  answerSDP: string,
  candidates: IceCandidateData[] = [],
  answeredAt: number = Date.now()
): Promise<void> {
  const db = getFirestore();
  const answerData: CallAnswer = {
    answer: answerSDP,
    candidates,
    timestamp: Date.now(),
    answeredAt,
  };

  const answerRef = doc(db, CALL_ANSWERS_COLLECTION, callId);
  await setDoc(answerRef, answerData);
}

export function subscribeIncomingCalls(
  onCall: (offer: CallOffer) => void
): () => void {
  const me = getCurrentUser();
  if (!me) {
    console.warn('Not authenticated for incoming calls');
    return () => {};
  }

  const db = getFirestore();
  const offersRef = query(
    collection(db, CALL_OFFERS_COLLECTION),
    where('receiverId', '==', me.uid),
  );

  const unsubscribe = onSnapshot(offersRef, snapshot => {
    for (const change of snapshot.docChanges()) {
      if (change.type !== 'added') continue;
      const offer = change.doc.data() as CallOffer;
      if (!offer || offer.receiverId !== me.uid) continue;
      // Ignore our own offer (e.g. same account signed in on this device).
      if (offer.initiatorId === me.uid) continue;
      // Reject offers that are too old to still be valid
      if (Date.now() - (offer.timestamp ?? 0) > 60000) continue;
      onCall(offer);
    }
  });

  return unsubscribe;
}

export function subscribeCallAnswer(
  callId: string,
  onAnswer: (
    answer: string,
    candidates: IceCandidateData[],
    answeredAt: number,
  ) => void
): () => void {
  const db = getFirestore();
  const answerRef = doc(db, CALL_ANSWERS_COLLECTION, callId);

  const unsubscribe = onSnapshot(answerRef, snapshot => {
    if (snapshot.exists()) {
      const data = snapshot.data() as CallAnswer;
      onAnswer(
        data.answer,
        data.candidates ?? [],
        data.answeredAt ?? Date.now(),
      );
    }
  });

  return unsubscribe;
}

/**
 * Fires when either participant creates the call's end marker. Using an
 * explicit document avoids mistaking an initial missing/null offer snapshot
 * for a hang-up (which made calls stop as soon as they reached the receiver).
 */
export function subscribeCallEnded(
  callId: string,
  onEnded: () => void,
  onError?: (error: Error) => void,
): () => void {
  const db = getFirestore();
  let ended = false;
  const handleError =
    onError ??
    ((error: Error) => {
      console.warn('Call end listener failed:', error);
    });

  const finish = () => {
    if (ended) return;
    ended = true;
    onEnded();
  };

  // Primary signal: an explicit end marker written by either participant.
  const endUnsub = onSnapshot(
    doc(db, CALL_ENDS_COLLECTION, callId),
    snapshot => {
      if (snapshot?.exists()) finish();
    },
    handleError,
  );

  // Fallback: the offer is deleted by `endCall`. Only treat deletion as an end
  // after we have actually seen the offer document, so an initial null/cache
  // miss doesn't hang up a freshly started call.
  let sawOffer = false;
  const offerUnsub = onSnapshot(
    doc(db, CALL_OFFERS_COLLECTION, callId),
    snapshot => {
      if (!snapshot) {
        if (sawOffer) finish();
        return;
      }
      if (snapshot.exists()) {
        sawOffer = true;
        return;
      }
      if (sawOffer) finish();
    },
    handleError,
  );

  return () => {
    endUnsub();
    offerUnsub();
  };
}

export async function rejectCall(callId: string): Promise<void> {
  await endCall(callId, 'rejected');
}

export async function clearCallOffer(callId: string): Promise<void> {
  await endCall(callId, 'cancelled');
}

export async function endCall(
  callId: string,
  reason: 'ended' | 'rejected' | 'cancelled' | 'missed' = 'ended',
): Promise<void> {
  const db = getFirestore();
  const me = getCurrentUser();

  // Explicit end marker first: this is what the other device listens to.
  try {
    await setDoc(doc(db, CALL_ENDS_COLLECTION, callId), {
      endedBy: me?.uid ?? '',
      reason,
      endedAt: Date.now(),
    });
  } catch (err) {
    console.warn('Could not publish call end marker:', err);
  }

  // Delete the answer first so a late answer listener cannot apply an SDP to a
  // call that has already ended.
  try {
    const answerRef = doc(db, CALL_ANSWERS_COLLECTION, callId);
    await deleteDoc(answerRef);
  } catch {}
  try {
    const offerRef = doc(db, CALL_OFFERS_COLLECTION, callId);
    await deleteDoc(offerRef);
  } catch {}
}