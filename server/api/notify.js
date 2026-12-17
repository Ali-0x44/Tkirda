'use strict';

const admin = require('firebase-admin');

const MAX_MESSAGE_AGE_MS = 5 * 60 * 1000;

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

function buildPayload({thread, messageId, senderId, senderName, senderPublicKey}) {
  return {
    notification: {
      title: senderName,
      body: 'New encrypted message',
    },
    data: {
      type: 'message',
      threadId: thread,
      messageId,
      senderId,
      senderName,
      senderPublicKey,
    },
    android: {
      priority: 'high',
      notification: {
        sound: 'default',
        tag: thread,
      },
    },
    apns: {
      headers: {'apns-priority': '10', 'apns-push-type': 'alert'},
      payload: {aps: {sound: 'default', badge: 1}},
    },
  };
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
    const toUid = typeof body.toUid === 'string' ? body.toUid : '';
    const messageId = typeof body.messageId === 'string' ? body.messageId : '';
    if (!toUid || !messageId) {
      return res.status(400).json({error: 'bad_request'});
    }
    if (toUid === decoded.uid) {
      return res.status(400).json({error: 'self_notify'});
    }

    // The receiver's copy of the asymmetric thread.
    const thread = `${toUid}_${decoded.uid}`;
    const messageSnap = await db
      .doc(`chats/${thread}/messages/${messageId}`)
      .get();
    if (!messageSnap.exists) {
      return res.status(404).json({error: 'message_not_found'});
    }

    const message = messageSnap.data() || {};
    if (!message.user || message.user._id !== decoded.uid) {
      return res.status(403).json({error: 'not_sender'});
    }

    const createdAt = message.createdAt;
    if (createdAt && typeof createdAt.toMillis === 'function') {
      if (Date.now() - createdAt.toMillis() > MAX_MESSAGE_AGE_MS) {
        return res.status(200).json({ok: true, skipped: 'stale'});
      }
    }

    const [senderSnap, receiverSnap] = await Promise.all([
      db.doc(`users/${decoded.uid}`).get(),
      db.doc(`users/${toUid}`).get(),
    ]);
    if (!receiverSnap.exists) {
      return res.status(404).json({error: 'receiver_not_found'});
    }

    const sender = senderSnap.exists ? senderSnap.data() : {};
    const receiver = receiverSnap.data() || {};
    const tokens = deviceTokens(receiver);
    if (tokens.length === 0) {
      return res.status(200).json({ok: true, delivered: 0});
    }

    // Idempotency: one notification per message, even if the client retries.
    const pushLog = db.doc(`pushLogs/${messageId}`);
    try {
      await pushLog.create({
        senderId: decoded.uid,
        receiverId: toUid,
        thread,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
      });
    } catch (err) {
      if (err && (err.code === 6 || err.code === 'already-exists')) {
        return res.status(200).json({ok: true, duplicate: true});
      }
      throw err;
    }

    const senderName = String(
      sender.name || sender.displayName || 'Tkirda user',
    );
    const senderPublicKey = String(sender.publicKey || '');
    const payload = buildPayload({
      thread,
      messageId,
      senderId: decoded.uid,
      senderName,
      senderPublicKey,
    });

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
        .doc(`users/${toUid}`)
        .update({pushTokens: nextTokens})
        .catch(() => {});
    }

    if (delivered === 0) {
      // Allow the message to be retried later.
      await pushLog.delete().catch(() => {});
      return res.status(502).json({error: 'delivery_failed'});
    }

    return res.status(200).json({ok: true, delivered});
  } catch (err) {
    console.error('notify failed', err);
    return res.status(500).json({error: 'notify_failed'});
  }
};
