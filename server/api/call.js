'use strict';

const admin = require('firebase-admin');

const MAX_CALL_AGE_MS = 45_000;

if (!admin.apps.length) {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64
    ? globalThis.Buffer.from(
        process.env.FIREBASE_SERVICE_ACCOUNT_BASE64,
        'base64',
      ).toString('utf8')
    : process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) {
    throw new Error(
      'FIREBASE_SERVICE_ACCOUNT (or FIREBASE_SERVICE_ACCOUNT_BASE64) is required',
    );
  }
  admin.initializeApp({
    credential: admin.credential.cert(JSON.parse(raw)),
  });
}

const db = admin.firestore();

function readBody(req) {
  if (!req.body) return {};
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }
  return req.body;
}

function deviceTokens(user) {
  const entries = Array.isArray(user && user.pushTokens) ? user.pushTokens : [];
  const seen = new Set();
  const tokens = [];
  for (const entry of entries) {
    if (!entry || typeof entry.token !== 'string' || !entry.token) continue;
    if (seen.has(entry.token)) continue;
    seen.add(entry.token);
    tokens.push(entry.token);
  }
  return tokens;
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({error: 'method_not_allowed'});
  }

  const authorization = req.headers.authorization || '';
  const idToken = authorization.startsWith('Bearer ')
    ? authorization.slice('Bearer '.length)
    : '';
  if (!idToken) {
    return res.status(401).json({error: 'missing_auth'});
  }

  try {
    const decoded = await admin.auth().verifyIdToken(idToken);
    const body = readBody(req);
    const callId = typeof body.callId === 'string' ? body.callId : '';
    if (!callId) {
      return res.status(400).json({error: 'bad_request'});
    }

    const offerSnap = await db.doc(`callOffers/${callId}`).get();
    if (!offerSnap.exists) {
      return res.status(404).json({error: 'call_not_found'});
    }

    const offer = offerSnap.data() || {};
    if (offer.initiatorId !== decoded.uid) {
      return res.status(403).json({error: 'not_caller'});
    }

    const receiverId = offer.receiverId;
    if (typeof receiverId !== 'string' || !receiverId || receiverId === decoded.uid) {
      return res.status(400).json({error: 'bad_receiver'});
    }

    const ageMs = Date.now() - (offer.timestamp || 0);
    if (ageMs > MAX_CALL_AGE_MS) {
      return res.status(200).json({ok: true, skipped: 'stale'});
    }

    const [callerSnap, receiverSnap] = await Promise.all([
      db.doc(`users/${decoded.uid}`).get(),
      db.doc(`users/${receiverId}`).get(),
    ]);
    if (!receiverSnap.exists) {
      return res.status(404).json({error: 'receiver_not_found'});
    }

    const caller = callerSnap.exists ? callerSnap.data() : {};
    const receiver = receiverSnap.data() || {};
    const tokens = deviceTokens(receiver);
    if (tokens.length === 0) {
      return res.status(200).json({ok: true, delivered: 0});
    }

    // One native-call push per call even if the caller retries.
    const pushLog = db.doc(`pushLogs/call_${callId}`);
    try {
      await pushLog.create({
        kind: 'call',
        senderId: decoded.uid,
        receiverId,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    } catch (err) {
      if (err && (err.code === 6 || err.code === 'already-exists')) {
        return res.status(200).json({ok: true, duplicate: true});
      }
      throw err;
    }

    const callerName = String(
      caller.name || caller.displayName || 'Tkirda user',
    );

    const payload = {
      data: {
        type: 'incoming_call',
        callId: String(callId),
        initiatorId: String(decoded.uid),
        callerName,
        mediaType: String(offer.mediaType || 'audio'),
        timestamp: String(offer.timestamp || Date.now()),
      },
      android: {
        priority: 'high',
      },
      apns: {
        headers: {'apns-priority': '10', 'apns-push-type': 'background'},
        payload: {aps: {'content-available': 1}},
      },
    };

    const results = await Promise.allSettled(
      tokens.map(token => admin.messaging().send({...payload, token})),
    );

    let delivered = 0;
    const invalidTokens = [];
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') {
        delivered += 1;
        return;
      }
      const code = result.reason && result.reason.code;
      if (
        code === 'messaging/registration-token-not-registered' ||
        code === 'messaging/invalid-registration-token'
      ) {
        invalidTokens.push(tokens[index]);
      }
    });

    if (invalidTokens.length > 0) {
      const nextTokens = (receiver.pushTokens || []).filter(
        entry => entry && !invalidTokens.includes(entry.token),
      );
      await db
        .doc(`users/${receiverId}`)
        .update({pushTokens: nextTokens})
        .catch(() => {});
    }

    if (delivered === 0) {
      await pushLog.delete().catch(() => {});
      return res.status(502).json({error: 'delivery_failed'});
    }

    return res.status(200).json({ok: true, delivered});
  } catch (err) {
    console.error('call notify failed', err);
    return res.status(500).json({error: 'notify_failed'});
  }
};
