import express, { Request, Response, NextFunction, Express } from 'express';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import fs from 'fs';
import dotenv from 'dotenv';
import {
  initializeApp as initializeAdminApp,
  getApps as getAdminApps,
  cert,
  App as AdminApp,
} from 'firebase-admin/app';
import {
  getFirestore as getAdminFirestore,
  Firestore as AdminFirestore,
} from 'firebase-admin/firestore';
import { getAuth as getAdminAuth, Auth as AdminAuth } from 'firebase-admin/auth';
import {
  findMatchingExistingLearner,
  getConstantDigitalId,
  normalizeDigitalIdLookup,
  areSchoolsSimilar,
  areGradesSimilar,
  isCohortNovDec,
  MatchableCohort,
  MatchableLearner,
} from '../src/utils/learnerMatchUtils';
import {
  filterTimetableEntriesForLearner,
  resolveLearnerLevelAndClass,
  retrieveDayTimetableLesson,
} from '../src/utils/timetableAlignUtils';
import { getCohortTrainingWindow, matchCohortClassForGrade } from '../src/utils/cohortUtils';
import {
  formatCompactTopicTitle,
  getRegisterCoveredTopics,
  normalizeTopicKey,
} from '../src/utils/syllabusCoverageUtils';

dotenv.config();

interface FirebaseWebConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId: string;
  storageBucket?: string;
  messagingSenderId?: string;
}

function getConfigFileCandidates(): string[] {
  const candidates = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(process.cwd(), '..', 'firebase-applet-config.json'),
  ];
  // In CommonJS builds (e.g. Netlify esbuild), __dirname is defined without needing import.meta.url
  if (typeof __dirname === 'string' && __dirname.length > 0) {
    candidates.push(
      path.resolve(__dirname, 'firebase-applet-config.json'),
      path.resolve(__dirname, '..', 'firebase-applet-config.json'),
      path.resolve(__dirname, '..', '..', 'firebase-applet-config.json')
    );
  }
  return Array.from(new Set(candidates));
}

function loadFirebaseConfig(): FirebaseWebConfig {
  const candidates = getConfigFileCandidates();

  let fileConfig: Partial<FirebaseWebConfig> = {};
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        fileConfig = JSON.parse(fs.readFileSync(candidate, 'utf-8'));
        break;
      }
    } catch {
      // Try next path candidate
    }
  }

  return {
    projectId:
      process.env.FIREBASE_PROJECT_ID ||
      process.env.VITE_FIREBASE_PROJECT_ID ||
      fileConfig.projectId ||
      '',
    appId:
      process.env.FIREBASE_APP_ID ||
      process.env.VITE_FIREBASE_APP_ID ||
      fileConfig.appId ||
      '',
    apiKey:
      process.env.FIREBASE_API_KEY ||
      process.env.VITE_FIREBASE_API_KEY ||
      fileConfig.apiKey ||
      '',
    authDomain:
      process.env.FIREBASE_AUTH_DOMAIN ||
      process.env.VITE_FIREBASE_AUTH_DOMAIN ||
      fileConfig.authDomain ||
      '',
    firestoreDatabaseId:
      process.env.FIREBASE_DATABASE_ID ||
      process.env.VITE_FIREBASE_DATABASE_ID ||
      fileConfig.firestoreDatabaseId ||
      '(default)',
    storageBucket:
      process.env.FIREBASE_STORAGE_BUCKET ||
      process.env.VITE_FIREBASE_STORAGE_BUCKET ||
      fileConfig.storageBucket ||
      '',
    messagingSenderId:
      process.env.FIREBASE_MESSAGING_SENDER_ID ||
      process.env.VITE_FIREBASE_MESSAGING_SENDER_ID ||
      fileConfig.messagingSenderId ||
      '',
  };
}

const firebaseConfig = loadFirebaseConfig();

// Session token signing secret (HMAC-SHA256)
// In Netlify production, set SESSION_SECRET (32+ chars) in Site Configuration -> Environment variables.
const IS_PRODUCTION = process.env.NODE_ENV === 'production' || process.env.NETLIFY === 'true';
const ENV_SESSION_SECRET = process.env.SESSION_SECRET?.trim() || '';
const SESSION_SECRET_CONFIGURED = ENV_SESSION_SECRET.length >= 16;

const EPHEMERAL_FALLBACK_SECRET = (() => {
  if (IS_PRODUCTION) {
    console.warn(
      'SDLR Security Alert: SESSION_SECRET env var is missing or under 16 characters in production. Using Firestore-persisted fallback secret when available; configure SESSION_SECRET in Netlify Environment variables.'
    );
    return crypto.randomBytes(32).toString('hex');
  }
  const devSecretFile = path.join(os.tmpdir(), '.sdlr_dev_session_secret');
  try {
    if (fs.existsSync(devSecretFile)) {
      const existing = fs.readFileSync(devSecretFile, 'utf-8').trim();
      if (existing.length >= 32) return existing;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(devSecretFile, generated, { mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
})();

let cachedFirestoreSessionSecret: string | null = null;
let sessionSecretInitPromise: Promise<string> | null = null;

async function getSessionSecret(db: ServerDbAdapter | null): Promise<string> {
  if (SESSION_SECRET_CONFIGURED) {
    return ENV_SESSION_SECRET;
  }
  if (cachedFirestoreSessionSecret) {
    return cachedFirestoreSessionSecret;
  }
  if (!db || db.mode !== 'admin') {
    return EPHEMERAL_FALLBACK_SECRET;
  }
  if (sessionSecretInitPromise) {
    return sessionSecretInitPromise;
  }

  sessionSecretInitPromise = (async () => {
    try {
      // Fast read-first path avoids Firestore transaction write contention under concurrent classroom logins
      const existingSnap = await db.getDoc('counters', '_sdlr_session_secret');
      const preExisting = String(existingSnap.data()?.secret || '').trim();
      if (existingSnap.exists && preExisting.length >= 32) {
        cachedFirestoreSessionSecret = preExisting;
        return preExisting;
      }

      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const secret = await db.runTransaction(async (tx) => {
            const snap = await tx.get('counters', '_sdlr_session_secret');
            const existing = String(snap.data()?.secret || '').trim();
            if (snap.exists && existing.length >= 32) {
              return existing;
            }
            const generated = crypto.randomBytes(32).toString('hex');
            tx.set('counters', '_sdlr_session_secret', {
              secret: generated,
              updatedAt: new Date().toISOString(),
            });
            return generated;
          });
          cachedFirestoreSessionSecret = secret;
          return secret;
        } catch (txErr) {
          if (attempt === 2) throw txErr;
          await new Promise((resolve) => setTimeout(resolve, 60 * (attempt + 1)));
        }
      }
      return EPHEMERAL_FALLBACK_SECRET;
    } catch (err) {
      console.warn('Could not load/persist shared session secret in Firestore:', err);
      return EPHEMERAL_FALLBACK_SECRET;
    } finally {
      sessionSecretInitPromise = null;
    }
  })();

  return sessionSecretInitPromise;
}

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const BOOTSTRAP_ADMIN_EMAILS = new Set([
  'sangururschool10@gmail.com',
  'sangururschool2@gmail.com',
]);
const DEFAULT_INITIAL_PASSWORD = '123456789';
const DEFAULT_TEACHER_UID = 'teacher_default_staff';
const DEFAULT_TEACHER_USERNAME = 'Teacher';

interface SessionPayload {
  sub: string;
  role: 'learner';
  digitalId: string;
  jti?: string;
  iat: number;
  exp: number;
}

interface TeacherSessionPayload {
  sub: string;
  role: 'teacher' | 'admin' | 'super_admin';
  username: string;
  jti?: string;
  iat: number;
  exp: number;
}

interface AuthenticatedLearnerRequest extends Request {
  authLearner?: any;
  reissuedLearnerSession?: { token: string; expiresAt: number };
}

interface AuthenticatedTeacherRequest extends Request {
  authTeacher?: {
    uid: string;
    fullName: string;
    role: 'teacher' | 'admin' | 'super_admin';
    email?: string;
  };
}

// Unified Admin / Client Firestore Adapter
interface DocSnapshotLike {
  exists: boolean;
  id: string;
  data: () => Record<string, any> | undefined;
}

interface ServerDbAdapter {
  mode: 'admin';
  getDoc: (colName: string, docId: string) => Promise<DocSnapshotLike>;
  setDoc: (colName: string, docId: string, data: Record<string, any>) => Promise<void>;
  updateDoc: (colName: string, docId: string, data: Record<string, any>) => Promise<void>;
  deleteDoc: (colName: string, docId: string) => Promise<void>;
  getCollectionDocs: (
    colName: string,
    maxDocs?: number
  ) => Promise<Array<{ id: string; data: () => Record<string, any> }>>;
  queryWhere: (
    colName: string,
    filters: Array<[string, '==' | 'array-contains', any]>,
    maxDocs?: number
  ) => Promise<Array<{ id: string; data: () => Record<string, any> }>>;
  runTransaction: <T>(
    fn: (tx: {
      get: (colName: string, docId: string) => Promise<DocSnapshotLike>;
      set: (colName: string, docId: string, data: Record<string, any>) => void;
    }) => Promise<T>
  ) => Promise<T>;
}

type AdminInitErrorCode =
  | 'NONE'
  | 'MISSING_SERVICE_ACCOUNT_JSON'
  | 'INVALID_SERVICE_ACCOUNT_JSON'
  | 'INVALID_SERVICE_ACCOUNT_CREDENTIALS'
  | 'FIREBASE_ADMIN_INIT_FAILED';

interface AdminInitState {
  ok: boolean;
  errorCode: AdminInitErrorCode;
  errorMessage: string | null;
}

let cachedAdminApp: AdminApp | null = null;
let cachedAdminDb: AdminFirestore | null = null;
let cachedAdminAuth: AdminAuth | null = null;
let lastAdminInitState: AdminInitState = {
  ok: false,
  errorCode: 'MISSING_SERVICE_ACCOUNT_JSON',
  errorMessage: 'Firebase Admin SDK has not been initialized yet.',
};

function parseServiceAccountJson(rawEnv: string): {
  parsed?: Record<string, unknown>;
  errorCode?: AdminInitErrorCode;
  errorMessage?: string;
} {
  let candidate = rawEnv.trim();

  // Strip accidental single wrapping quotes pasted into hosting UI
  if (
    (candidate.startsWith("'") && candidate.endsWith("'")) ||
    (candidate.startsWith('"') && candidate.endsWith('"') && !candidate.startsWith('"{'))
  ) {
    candidate = candidate.slice(1, -1).trim();
  }

  let parsedUnknown: unknown;
  try {
    parsedUnknown = JSON.parse(candidate);
    // Support double-encoded JSON strings (e.g. "\"{...}\"")
    if (typeof parsedUnknown === 'string') {
      parsedUnknown = JSON.parse(parsedUnknown);
    }
  } catch {
    return {
      errorCode: 'INVALID_SERVICE_ACCOUNT_JSON',
      errorMessage:
        'FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON. Paste the complete raw Firebase service account JSON without extra outer quotes or truncation.',
    };
  }

  if (!parsedUnknown || typeof parsedUnknown !== 'object' || Array.isArray(parsedUnknown)) {
    return {
      errorCode: 'INVALID_SERVICE_ACCOUNT_CREDENTIALS',
      errorMessage:
        'FIREBASE_SERVICE_ACCOUNT_JSON must be a JSON object downloaded from Firebase Console -> Project settings -> Service accounts.',
    };
  }

  return { parsed: parsedUnknown as Record<string, unknown> };
}

function initAdminServices(): {
  adminDb: AdminFirestore | null;
  adminAuth: AdminAuth | null;
  initState: AdminInitState;
} {
  if (cachedAdminDb && cachedAdminAuth) {
    return {
      adminDb: cachedAdminDb,
      adminAuth: cachedAdminAuth,
      initState: { ok: true, errorCode: 'NONE', errorMessage: null },
    };
  }

  const rawJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!rawJson) {
    lastAdminInitState = {
      ok: false,
      errorCode: 'MISSING_SERVICE_ACCOUNT_JSON',
      errorMessage:
        'Server-side Firebase Admin SDK is not configured: FIREBASE_SERVICE_ACCOUNT_JSON is missing from Netlify environment variables.',
    };
    return { adminDb: null, adminAuth: null, initState: lastAdminInitState };
  }

  const parseResult = parseServiceAccountJson(rawJson);
  if (!parseResult.parsed) {
    lastAdminInitState = {
      ok: false,
      errorCode: parseResult.errorCode || 'INVALID_SERVICE_ACCOUNT_JSON',
      errorMessage:
        parseResult.errorMessage || 'FIREBASE_SERVICE_ACCOUNT_JSON could not be parsed.',
    };
    console.error(`[SDLR Admin SDK] ${lastAdminInitState.errorCode}: ${lastAdminInitState.errorMessage}`);
    return { adminDb: null, adminAuth: null, initState: lastAdminInitState };
  }

  const parsed = parseResult.parsed;
  if (parsed.type && parsed.type !== 'service_account') {
    lastAdminInitState = {
      ok: false,
      errorCode: 'INVALID_SERVICE_ACCOUNT_CREDENTIALS',
      errorMessage:
        'FIREBASE_SERVICE_ACCOUNT_JSON has an invalid credential type. Expected "service_account" JSON.',
    };
    console.error(`[SDLR Admin SDK] ${lastAdminInitState.errorCode}: ${lastAdminInitState.errorMessage}`);
    return { adminDb: null, adminAuth: null, initState: lastAdminInitState };
  }

  const serviceProjectId = String(parsed.project_id || parsed.projectId || '').trim();
  const clientEmail = String(parsed.client_email || parsed.clientEmail || '').trim();
  const rawPrivateKey = String(parsed.private_key || parsed.privateKey || '');
  const privateKey = rawPrivateKey.replace(/\\n/g, '\n').trim();

  if (!serviceProjectId || !clientEmail || !privateKey) {
    lastAdminInitState = {
      ok: false,
      errorCode: 'INVALID_SERVICE_ACCOUNT_CREDENTIALS',
      errorMessage:
        'FIREBASE_SERVICE_ACCOUNT_JSON is missing required fields (project_id, client_email, or private_key).',
    };
    console.error(`[SDLR Admin SDK] ${lastAdminInitState.errorCode}: ${lastAdminInitState.errorMessage}`);
    return { adminDb: null, adminAuth: null, initState: lastAdminInitState };
  }

  if (!clientEmail.includes('@') || !privateKey.includes('-----BEGIN') || !privateKey.includes('PRIVATE KEY-----')) {
    lastAdminInitState = {
      ok: false,
      errorCode: 'INVALID_SERVICE_ACCOUNT_CREDENTIALS',
      errorMessage:
        'FIREBASE_SERVICE_ACCOUNT_JSON contains a malformed client_email or private_key PEM block.',
    };
    console.error(`[SDLR Admin SDK] ${lastAdminInitState.errorCode}: ${lastAdminInitState.errorMessage}`);
    return { adminDb: null, adminAuth: null, initState: lastAdminInitState };
  }

  const targetProjectId = firebaseConfig.projectId || serviceProjectId;
  if (firebaseConfig.projectId && serviceProjectId !== firebaseConfig.projectId) {
    lastAdminInitState = {
      ok: false,
      errorCode: 'INVALID_SERVICE_ACCOUNT_CREDENTIALS',
      errorMessage: `Service account project_id ("${serviceProjectId}") does not match configured Firebase project ("${firebaseConfig.projectId}"). Generate a service account key for "${firebaseConfig.projectId}".`,
    };
    console.error(`[SDLR Admin SDK] ${lastAdminInitState.errorCode}: ${lastAdminInitState.errorMessage}`);
    return { adminDb: null, adminAuth: null, initState: lastAdminInitState };
  }

  try {
    const existing = getAdminApps().find((a) => a.name === 'SDLR_ADMIN_APP');
    cachedAdminApp =
      existing ||
      initializeAdminApp(
        {
          credential: cert({
            projectId: serviceProjectId,
            clientEmail,
            privateKey,
          }),
          projectId: targetProjectId,
          ...(firebaseConfig.storageBucket ? { storageBucket: firebaseConfig.storageBucket } : {}),
        },
        'SDLR_ADMIN_APP'
      );

    const dbId = firebaseConfig.firestoreDatabaseId?.trim();
    cachedAdminDb =
      dbId && dbId !== '(default)'
        ? getAdminFirestore(cachedAdminApp, dbId)
        : getAdminFirestore(cachedAdminApp);
    cachedAdminAuth = getAdminAuth(cachedAdminApp);

    lastAdminInitState = {
      ok: true,
      errorCode: 'NONE',
      errorMessage: null,
    };
    return {
      adminDb: cachedAdminDb,
      adminAuth: cachedAdminAuth,
      initState: lastAdminInitState,
    };
  } catch (err: any) {
    cachedAdminApp = null;
    cachedAdminDb = null;
    cachedAdminAuth = null;
    const reason = err instanceof Error ? err.message : 'Unknown initialization error';
    console.error(`[SDLR Admin SDK] FIREBASE_ADMIN_INIT_FAILED: ${reason}`);
    lastAdminInitState = {
      ok: false,
      errorCode: 'FIREBASE_ADMIN_INIT_FAILED',
      errorMessage:
        'Firebase Admin SDK failed to initialize with the provided FIREBASE_SERVICE_ACCOUNT_JSON credentials. Verify the service account key is valid and not revoked.',
    };
    return { adminDb: null, adminAuth: null, initState: lastAdminInitState };
  }
}

function stripUndefinedDeep<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (value instanceof Date || Buffer.isBuffer(value)) {
    return value;
  }
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== null && proto !== Object.prototype) {
    return value;
  }
  const cleaned: Record<string, any> = {};
  for (const [k, v] of Object.entries(value as Record<string, any>)) {
    if (v !== undefined) {
      cleaned[k] = stripUndefinedDeep(v);
    }
  }
  return cleaned as T;
}

function getServerDbAdapter(): {
  db: ServerDbAdapter | null;
  adminAuth: AdminAuth | null;
  initState: AdminInitState;
} {
  const { adminDb, adminAuth, initState } = initAdminServices();
  if (!adminDb || !adminAuth) {
    return { db: null, adminAuth: null, initState };
  }

  const adapter: ServerDbAdapter = {
    mode: 'admin',
    async getDoc(colName, docId) {
      const snap = await adminDb.collection(colName).doc(docId).get();
      return {
        exists: snap.exists,
        id: snap.id,
        data: () => snap.data(),
      };
    },
    async setDoc(colName, docId, data) {
      await adminDb.collection(colName).doc(docId).set(stripUndefinedDeep(data));
    },
    async updateDoc(colName, docId, data) {
      await adminDb.collection(colName).doc(docId).update(stripUndefinedDeep(data));
    },
    async deleteDoc(colName, docId) {
      await adminDb.collection(colName).doc(docId).delete();
    },
    async getCollectionDocs(colName, maxDocs = 2500) {
      const snap = await adminDb.collection(colName).limit(maxDocs).get();
      return snap.docs.map((d) => ({ id: d.id, data: () => d.data() }));
    },
    async queryWhere(colName, filters, maxDocs = 2500) {
      let q: FirebaseFirestore.Query = adminDb.collection(colName);
      for (const [field, op, val] of filters) {
        q = q.where(field, op, val);
      }
      const snap = await q.limit(maxDocs).get();
      return snap.docs.map((d) => ({ id: d.id, data: () => d.data() }));
    },
    async runTransaction(fn) {
      return adminDb.runTransaction(async (tx) => {
        const wrappedTx = {
          async get(colName: string, docId: string): Promise<DocSnapshotLike> {
            const snap = await tx.get(adminDb.collection(colName).doc(docId));
            return { exists: snap.exists, id: snap.id, data: () => snap.data() };
          },
          set(colName: string, docId: string, data: Record<string, any>) {
            tx.set(adminDb.collection(colName).doc(docId), stripUndefinedDeep(data));
          },
        };
        return fn(wrappedTx);
      });
    },
  };
  return { db: adapter, adminAuth, initState };
}

function formatServerFirestoreError(
  err: any,
  db: ServerDbAdapter | null,
  fallbackMsg: string
): { status: number; message: string; code?: string } {
  const msg = String(err?.message || err || '');
  const code = String(err?.code || '');

  if (
    msg.includes('UNAUTHENTICATED') ||
    msg.includes('invalid_grant') ||
    msg.includes('DECODER routines') ||
    msg.includes('Invalid JWT Signature')
  ) {
    return {
      status: 503,
      code: 'FIREBASE_ADMIN_AUTH_FAILED',
      message:
        'Firebase Admin SDK credentials were rejected by Google Auth. Ensure FIREBASE_SERVICE_ACCOUNT_JSON contains an active, unrevoked key for project ai-studio-applet-webapp-19cab.',
    };
  }

  if (code === '5' || code === 'not-found' || msg.includes('NOT_FOUND')) {
    return {
      status: 503,
      code: 'FIRESTORE_DATABASE_NOT_FOUND',
      message:
        'Configured Firestore database was not found. Verify FIREBASE_DATABASE_ID matches your Firebase project database ID.',
    };
  }

  if (
    code === '7' ||
    code === 'permission-denied' ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('Missing or insufficient permissions')
  ) {
    if (db?.mode !== 'admin') {
      return {
        status: 503,
        code: 'MISSING_ADMIN_SDK',
        message:
          'Server-side Firebase Admin SDK is not configured. Set FIREBASE_SERVICE_ACCOUNT_JSON in Netlify Environment Variables (or sign in with Google Staff Account).',
      };
    }
    return {
      status: 403,
      code: 'FIRESTORE_PERMISSION_DENIED',
      message:
        'Firebase Admin service account lacks Firestore IAM permissions. Grant Cloud Datastore User or Firebase Admin role in Google Cloud IAM.',
    };
  }

  if (isQuotaExceededError(err)) {
    return {
      status: 429,
      code: 'FIRESTORE_QUOTA_EXCEEDED',
      message:
        'The Firestore database has reached its free daily read limit (50,000 read units/day). Quotas reset automatically tomorrow at midnight Pacific Time, or you can upgrade the database plan in the Firebase Console.',
    };
  }

  return {
    status: 500,
    message: msg || fallbackMsg,
  };
}

function isQuotaExceededError(err: unknown): boolean {
  const anyErr = err as { code?: unknown; message?: unknown } | null;
  const msg = String(anyErr?.message || err || '');
  const code = String(anyErr?.code || '');
  return (
    code === '8' ||
    code === 'resource-exhausted' ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('Quota limit exceeded') ||
    msg.includes('Quota exceeded')
  );
}

function logServerRouteError(context: string, err: unknown): void {
  if (isQuotaExceededError(err)) {
    console.warn(`${context}: Firestore free daily quota exhausted (returning HTTP 429).`);
    return;
  }
  console.error(`${context}:`, err);
}

const SERVER_REF_CACHE_TTL_MS = 60 * 1000;
const SERVER_AUTH_CACHE_TTL_MS = 60 * 1000;
const serverCollectionCache = new Map<
  string,
  { docs: Array<{ id: string; data: () => Record<string, any> }>; fetchedAt: number }
>();
const teacherAuthDocCache = new Map<
  string,
  { exists: boolean; data: Record<string, any> | null; fetchedAt: number }
>();
const teacherCredDocCache = new Map<
  string,
  { exists: boolean; data: Record<string, any> | null; fetchedAt: number }
>();
const revokedSessionCache = new Map<string, { revoked: boolean; checkedAt: number }>();
let cachedSchoolSettingsDoc: { data: Record<string, any>; fetchedAt: number } | null = null;

async function getCachedTeacherDoc(
  db: ServerDbAdapter,
  uid: string
): Promise<{ exists: boolean; data: Record<string, any> | null }> {
  const cached = teacherAuthDocCache.get(uid);
  if (cached && Date.now() - cached.fetchedAt < SERVER_AUTH_CACHE_TTL_MS) {
    return { exists: cached.exists, data: cached.data };
  }
  const snap = await db.getDoc('teachers', uid);
  const entry = {
    exists: snap.exists,
    data: snap.exists ? snap.data() || {} : null,
    fetchedAt: Date.now(),
  };
  teacherAuthDocCache.set(uid, entry);
  return { exists: entry.exists, data: entry.data };
}

async function getCachedTeacherCredDoc(
  db: ServerDbAdapter,
  credDocId: string
): Promise<{ exists: boolean; data: Record<string, any> | null }> {
  const cached = teacherCredDocCache.get(credDocId);
  if (cached && Date.now() - cached.fetchedAt < SERVER_AUTH_CACHE_TTL_MS) {
    return { exists: cached.exists, data: cached.data };
  }
  const snap = await db.getDoc('teacherCredentials', credDocId);
  const entry = {
    exists: snap.exists,
    data: snap.exists ? snap.data() || {} : null,
    fetchedAt: Date.now(),
  };
  teacherCredDocCache.set(credDocId, entry);
  return { exists: entry.exists, data: entry.data };
}

async function getCachedCollectionDocs(
  db: ServerDbAdapter,
  colName: string,
  maxDocs = 1000
): Promise<Array<{ id: string; data: () => Record<string, any> }>> {
  const cached = serverCollectionCache.get(colName);
  if (cached && Date.now() - cached.fetchedAt < SERVER_REF_CACHE_TTL_MS) {
    return cached.docs;
  }
  const docs = await db.getCollectionDocs(colName, maxDocs);
  serverCollectionCache.set(colName, { docs, fetchedAt: Date.now() });
  return docs;
}

function createSessionToken(
  learnerDocId: string,
  digitalId: string,
  secret: string,
  issuedAtMs?: number
): { token: string; expiresAt: number } {
  const now = issuedAtMs ?? Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  const payload: SessionPayload = {
    sub: learnerDocId,
    role: 'learner',
    digitalId,
    jti: crypto.randomBytes(12).toString('hex'),
    iat: now,
    exp: expiresAt,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return { token: `${encoded}.${sig}`, expiresAt };
}

function verifySessionToken(token: string, secret: string): SessionPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expectedBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return null;
    }
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as SessionPayload;
    if (!payload.sub || payload.role !== 'learner' || !payload.exp || Date.now() > payload.exp) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function createTeacherSessionToken(
  teacherUid: string,
  username: string,
  role: 'teacher' | 'admin' | 'super_admin',
  secret: string
): { token: string; expiresAt: number } {
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  const payload: TeacherSessionPayload = {
    sub: teacherUid,
    role,
    username,
    jti: crypto.randomBytes(12).toString('hex'),
    iat: now,
    exp: expiresAt,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
  return { token: `${encoded}.${sig}`, expiresAt };
}

function verifyTeacherSessionToken(token: string, secret: string): TeacherSessionPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expectedBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return null;
    }
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as TeacherSessionPayload;
    if (
      !payload.sub ||
      !['teacher', 'admin', 'super_admin'].includes(payload.role) ||
      !payload.exp ||
      Date.now() > payload.exp
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

async function isSessionTokenRevoked(db: ServerDbAdapter, jti?: string): Promise<boolean> {
  if (!jti) return false;
  const cached = revokedSessionCache.get(jti);
  if (cached && (cached.revoked || Date.now() - cached.checkedAt < SERVER_AUTH_CACHE_TTL_MS)) {
    return cached.revoked;
  }
  try {
    const snap = await db.getDoc('revokedSessions', jti);
    revokedSessionCache.set(jti, { revoked: snap.exists, checkedAt: Date.now() });
    return snap.exists;
  } catch {
    return false;
  }
}

function normalizeDigitalIdKey(raw: string): string {
  const unified = String(raw || '')
    .trim()
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/\s+/g, '')
    .toUpperCase();
  const sglrnMatch = unified.match(/^SG-?LRN-?(\d{4})-?0*(\d+)$/);
  if (sglrnMatch) {
    return `SG-LRN-${sglrnMatch[1]}-${sglrnMatch[2].padStart(3, '0')}`;
  }
  return unified;
}

// Verify Firebase Auth ID tokens server-side (via Admin SDK if available, else Identity Toolkit)
async function verifyFirebaseIdToken(
  idToken: string,
  adminAuth: AdminAuth | null
): Promise<{ uid: string; email: string; emailVerified: boolean; displayName?: string; authTime?: number } | null> {
  if (!idToken) return null;
  if (adminAuth) {
    try {
      const decoded = await adminAuth.verifyIdToken(idToken);
      return {
        uid: decoded.uid,
        email: decoded.email || '',
        emailVerified: Boolean(decoded.email_verified || decoded.firebase?.sign_in_provider === 'custom'),
        displayName: decoded.name,
        authTime: typeof decoded.auth_time === 'number' ? decoded.auth_time * 1000 : undefined,
      };
    } catch (err: any) {
      console.warn('[SDLR Auth] verifyIdToken failed:', err?.code || err?.message || 'unknown');
      return null;
    }
  }

  if (!firebaseConfig.apiKey) return null;
  try {
    const response = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!response.ok) return null;
    const data = (await response.json()) as {
      users?: Array<{
        localId?: string;
        email?: string;
        emailVerified?: boolean;
        displayName?: string;
        disabled?: boolean;
      }>;
    };
    const user = data.users?.[0];
    if (!user || !user.localId || user.disabled) return null;
    return {
      uid: user.localId,
      email: user.email || '',
      emailVerified: Boolean(user.emailVerified),
      displayName: user.displayName,
    };
  } catch {
    return null;
  }
}

function generateSalt(): string {
  return crypto.randomBytes(16).toString('hex');
}

function hashPassword(password: string, salt: string): string {
  return crypto.pbkdf2Sync(password, salt, 1000, 64, 'sha512').toString('hex');
}

function verifyLearnerPassword(rawPassword: string, learnerData: Record<string, any>): boolean {
  const candidates: string[] = [rawPassword];
  const trimmed = rawPassword.trim();
  if (trimmed && trimmed !== rawPassword) {
    candidates.push(trimmed);
  }

  const storedHash = String(learnerData.passwordHash || '').trim().toLowerCase();
  const storedSalt = String(learnerData.salt || '').trim();

  if (storedHash && storedSalt) {
    const storedBuf = Buffer.from(storedHash, 'utf8');
    for (const candidate of candidates) {
      const computedHash = hashPassword(candidate, storedSalt).toLowerCase();
      const computedBuf = Buffer.from(computedHash, 'utf8');
      if (
        computedBuf.length > 0 &&
        computedBuf.length === storedBuf.length &&
        crypto.timingSafeEqual(computedBuf, storedBuf)
      ) {
        return true;
      }
    }
    return false;
  }

  return candidates.some((candidate) => candidate === DEFAULT_INITIAL_PASSWORD);
}

function getNairobiDateString(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());

  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  return `${year}-${month}-${day}`;
}

let defaultTeacherEnsured = false;
let defaultTeacherBootstrapPromise: Promise<void> | null = null;

async function ensureDefaultTeacherAccount(db: ServerDbAdapter | null): Promise<void> {
  if (!db || db.mode !== 'admin' || defaultTeacherEnsured) return;
  if (defaultTeacherBootstrapPromise) return defaultTeacherBootstrapPromise;

  const initialTeacherPassword = process.env.DEFAULT_TEACHER_PASSWORD || 'Sangurur@2026';

  defaultTeacherBootstrapPromise = (async () => {
    try {
      const now = new Date().toISOString();
      const teacherEntry = await getCachedTeacherDoc(db, DEFAULT_TEACHER_UID);
      if (!teacherEntry.exists) {
        const teacherDoc = {
          uid: DEFAULT_TEACHER_UID,
          username: DEFAULT_TEACHER_USERNAME,
          email: 'teacher@sangururschool.edu.ke',
          fullName: 'Sangurur Staff Teacher',
          role: 'teacher',
          active: true,
          createdAt: now,
          updatedAt: now,
        };
        await db.setDoc('teachers', DEFAULT_TEACHER_UID, teacherDoc);
        teacherAuthDocCache.set(DEFAULT_TEACHER_UID, {
          exists: true,
          data: teacherDoc,
          fetchedAt: Date.now(),
        });
      }

      const credEntry = await getCachedTeacherCredDoc(db, DEFAULT_TEACHER_UID);
      if (!credEntry.exists) {
        const salt = generateSalt();
        const passwordHash = hashPassword(initialTeacherPassword, salt);
        const credDoc = {
          id: DEFAULT_TEACHER_UID,
          username: DEFAULT_TEACHER_USERNAME,
          teacherUid: DEFAULT_TEACHER_UID,
          passwordHash,
          salt,
          active: true,
          createdAt: now,
          updatedAt: now,
        };
        await db.setDoc('teacherCredentials', DEFAULT_TEACHER_UID, credDoc);
        teacherCredDocCache.set(DEFAULT_TEACHER_UID, {
          exists: true,
          data: credDoc,
          fetchedAt: Date.now(),
        });
      }
      defaultTeacherEnsured = true;
    } catch (err) {
      logServerRouteError('Default teacher bootstrap notice', err);
      throw err;
    } finally {
      defaultTeacherBootstrapPromise = null;
    }
  })();

  return defaultTeacherBootstrapPromise;
}

async function allocateDigitalIds(db: ServerDbAdapter | null, count: number): Promise<string[]> {
  if (!db) {
    return Array.from({ length: count }, (_, idx) => `SG-LRN-2026-${String(idx + 1).padStart(3, '0')}`);
  }

  let bootstrapMax = 0;
  const counterPreSnap = await db.getDoc('counters', 'learner_digital_id_2026').catch(() => null);
  if (!counterPreSnap?.exists) {
    const learnersDocs = await db.getCollectionDocs('learners', 2500);
    learnersDocs.forEach((d) => {
      const data = d.data();
      const idStr = String(data.digitalId || data.learnerId || data.username || '');
      const match = idStr.match(/^SG-LRN-2026-(\d+)$/i) || idStr.match(/(\d+)$/);
      if (match) {
        const num = parseInt(match[1], 10);
        if (!isNaN(num) && num > bootstrapMax) {
          bootstrapMax = num;
        }
      }
    });
  }

  const startSeq = await db.runTransaction(async (tx) => {
    const counterDoc = await tx.get('counters', 'learner_digital_id_2026');
    const existingData = counterDoc.data();
    const currentSeq = counterDoc.exists
      ? Math.max(Number(existingData?.lastSeq) || 0, bootstrapMax)
      : bootstrapMax;
    const nextLast = currentSeq + count;
    tx.set('counters', 'learner_digital_id_2026', {
      lastSeq: nextLast,
      updatedAt: new Date().toISOString(),
    });
    return currentSeq + 1;
  });

  return Array.from({ length: count }, (_, i) => `SG-LRN-2026-${String(startSeq + i).padStart(3, '0')}`);
}

async function writeAuditLog(
  db: ServerDbAdapter | null,
  entry: {
    actorId: string;
    actorName: string;
    actorRole: string;
    action: string;
    targetEntity: string;
    targetId: string;
    details: string;
  }
) {
  if (!db) return;
  try {
    const logId = `log_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    await db.setDoc('auditLogs', logId, {
      id: logId,
      ...entry,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.warn('Audit log write notice:', err);
  }
}

export function createApiApp(options?: { isServerless?: boolean }): Express {
  const app = express();
  const isServerless = Boolean(options?.isServerless);

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));

  // Normalize incoming Netlify Functions path (/.netlify/functions/api/...) -> /api/...
  // and guarantee req.body is safely parsed even under raw serverless-http payloads
  app.use((req: Request, _res: Response, next: NextFunction) => {
    if (req.url.startsWith('/.netlify/functions/api')) {
      const suffix = req.url.slice('/.netlify/functions/api'.length);
      req.url = suffix ? `/api${suffix.startsWith('/') ? suffix : `/${suffix}`}` : '/api';
    } else if (isServerless && !req.url.startsWith('/api')) {
      req.url = `/api${req.url.startsWith('/') ? req.url : `/${req.url}`}`;
    }

    if (Buffer.isBuffer(req.body)) {
      try {
        const text = req.body.toString('utf-8').trim();
        req.body = text ? JSON.parse(text) : {};
      } catch {
        req.body = {};
      }
    } else if (typeof req.body === 'string') {
      try {
        const text = req.body.trim();
        req.body = text ? JSON.parse(text) : {};
      } catch {
        req.body = {};
      }
    } else if (!req.body || typeof req.body !== 'object') {
      req.body = {};
    }

    next();
  });

  async function isLearnerCohortMember(
    db: ServerDbAdapter,
    authLearner: any,
    cohortId: string,
    cohortData?: Record<string, any> | null
  ): Promise<boolean> {
    const cleanCohortId = String(cohortId || '').trim();
    if (!cleanCohortId) return false;
    const assignedIds: string[] = Array.isArray(authLearner?.assignedCohortIds)
      ? authLearner.assignedCohortIds.map((v: any) => String(v || '').trim()).filter(Boolean)
      : [];

    const normalizedAssigned = new Set(assignedIds.map((v) => v.toLowerCase()));
    if (normalizedAssigned.has(cleanCohortId.toLowerCase())) {
      return true;
    }
    const cohortCode = String(cohortData?.code || '').trim();
    if (cohortCode && normalizedAssigned.has(cohortCode.toLowerCase())) {
      return true;
    }

    try {
      const memSnap = await db.getDoc('cohortMembers', `mem_${cleanCohortId}_${authLearner.id}`);
      if (memSnap.exists && memSnap.data()?.status !== 'removed') {
        return true;
      }
    } catch {
      // ignore and try class check
    }

    const candidateClassIds = Array.from(
      new Set([
        ...(Array.isArray(authLearner?.assignedClassIds) ? authLearner.assignedClassIds : []),
        ...(authLearner?.classId ? [authLearner.classId] : []),
      ].filter(Boolean))
    );
    for (const cid of candidateClassIds) {
      try {
        const clsSnap = await db.getDoc('cohortClasses', String(cid));
        if (clsSnap.exists && clsSnap.data()?.cohortId === cleanCohortId) {
          return true;
        }
      } catch {
        // continue checking other classes
      }
    }
    return false;
  }

  async function requireLearnerAuth(req: AuthenticatedLearnerRequest, res: Response, next: NextFunction) {
    const { db, adminAuth, initState } = getServerDbAdapter();
    try {
      const authHeader = req.headers.authorization || '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!token) {
        return res.status(401).json({ error: 'Authentication required. Please sign in again.' });
      }
      if (!db || db.mode !== 'admin') {
        return res.status(503).json({
          error: initState.errorMessage || 'Server-side Firebase Admin SDK is not configured in this environment.',
          code: initState.errorCode,
        });
      }

      const sessionSecret = await getSessionSecret(db);
      const payload = verifySessionToken(token, sessionSecret);
      let learnerDocId = payload?.sub || '';
      let isFirebaseToken = false;
      let fbAuthTime: number | undefined;

      if (!payload) {
        const fbUser = await verifyFirebaseIdToken(token, adminAuth);
        if (!fbUser || !fbUser.uid) {
          return res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
        }
        learnerDocId = fbUser.uid;
        isFirebaseToken = true;
        fbAuthTime = fbUser.authTime;
      } else if (await isSessionTokenRevoked(db, payload.jti)) {
        return res.status(401).json({ error: 'Session has been logged out. Please sign in again.' });
      }

      const snap = await db.getDoc('learners', learnerDocId);
      if (!snap.exists) {
        return res.status(401).json({ error: 'Learner account no longer exists.' });
      }
      const data = snap.data() || {};
      if (data.status === 'INACTIVE' || data.active === false) {
        return res.status(403).json({ error: 'Learner account is inactive. Please contact your school administrator.' });
      }
      const nowMs = Date.now();
      const revokedTs = Number(data.sessionRevokedAt);
      if (
        !isFirebaseToken &&
        payload &&
        Number.isFinite(revokedTs) &&
        revokedTs > 0 &&
        revokedTs <= nowMs + 60_000 &&
        payload.iat < revokedTs
      ) {
        return res.status(401).json({ error: 'Session has been logged out or reset. Please sign in again.' });
      }
      // Firebase auth_time is truncated to whole seconds; allow tokens minted in the same second as passwordResetAt
      const resetTs = Number(data.passwordResetAt);
      if (
        isFirebaseToken &&
        Number.isFinite(resetTs) &&
        resetTs > 0 &&
        resetTs <= nowMs + 60_000 &&
        fbAuthTime &&
        fbAuthTime + 1000 < resetTs
      ) {
        return res.status(401).json({ error: 'Your password was recently reset. Please sign in again.' });
      }

      const digitalId = data.digitalId || data.learnerId || data.username || snap.id;
      if (isFirebaseToken) {
        req.reissuedLearnerSession = createSessionToken(snap.id, digitalId, sessionSecret);
      }

      req.authLearner = {
        id: snap.id,
        digitalId,
        learnerId: digitalId,
        fullName: data.fullName || 'Learner',
        username: data.username || digitalId,
        assignedCohortIds: Array.isArray(data.assignedCohortIds) ? data.assignedCohortIds : [],
        assignedClassIds: Array.isArray(data.assignedClassIds) ? data.assignedClassIds : [],
        levelId: data.levelId || null,
        levelName: data.levelName || null,
        classId: data.classId || null,
        className: data.className || null,
        mustChangePassword: data.mustChangePassword ?? data.isFirstLogin ?? true,
        isFirstLogin: data.mustChangePassword ?? data.isFirstLogin ?? true,
        status: data.status || 'ACTIVE',
        gender: data.gender ?? null,
        age: data.age ?? null,
        schoolName: data.schoolName || null,
        grade: data.grade || null,
        passwordHash: data.passwordHash,
        salt: data.salt,
      };
      next();
    } catch (err: any) {
      const formatted = formatServerFirestoreError(err, db, 'Session validation error');
      return res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  }

  async function requireTeacherAuth(req: AuthenticatedTeacherRequest, res: Response, next: NextFunction) {
    const { db, adminAuth, initState } = getServerDbAdapter();
    try {
      const authHeader = req.headers.authorization || '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!token) {
        return res.status(401).json({ error: 'Staff authentication required. Please sign in again.' });
      }
      if (!db || db.mode !== 'admin') {
        return res.status(503).json({
          error: initState.errorMessage || 'Server-side Firebase Admin SDK is not configured in this environment.',
          code: initState.errorCode,
        });
      }

      const sessionSecret = await getSessionSecret(db);
      const staffPayload = verifyTeacherSessionToken(token, sessionSecret);
      if (staffPayload) {
        if (await isSessionTokenRevoked(db, staffPayload.jti)) {
          return res.status(401).json({ error: 'Teacher session has been signed out. Please sign in again.' });
        }
        const teacherSnap = await getCachedTeacherDoc(db, staffPayload.sub);
        if (!teacherSnap.exists) {
          return res.status(401).json({ error: 'Teacher account no longer exists.' });
        }
        const teacherData = teacherSnap.data || {};
        if (teacherData.active === false) {
          return res.status(403).json({ error: 'Teacher account is inactive.' });
        }
        const revokedTs = Number(teacherData.sessionRevokedAt);
        if (
          staffPayload.sub !== DEFAULT_TEACHER_UID &&
          Number.isFinite(revokedTs) &&
          revokedTs > 0 &&
          revokedTs <= Date.now() + 60_000 &&
          staffPayload.iat < revokedTs
        ) {
          return res.status(401).json({ error: 'Teacher session has been signed out. Please sign in again.' });
        }
        req.authTeacher = {
          uid: staffPayload.sub,
          fullName: teacherData.fullName || 'Sangurur Staff Teacher',
          role: teacherData.role || 'teacher',
          email: teacherData.email,
        };
        return next();
      }

      const fbUser = await verifyFirebaseIdToken(token, adminAuth);
      if (!fbUser || !fbUser.emailVerified) {
        return res.status(401).json({ error: 'Staff session expired or invalid. Please sign in again.' });
      }

      const teacherSnap = await getCachedTeacherDoc(db, fbUser.uid);
      const isBootstrapAdmin = BOOTSTRAP_ADMIN_EMAILS.has(fbUser.email.toLowerCase());

      if (!teacherSnap.exists && !isBootstrapAdmin) {
        return res.status(403).json({ error: 'Access denied: staff teacher profile not authorized.' });
      }

      const teacherData = teacherSnap.exists ? teacherSnap.data : null;
      if (teacherData && teacherData.active === false) {
        return res.status(403).json({ error: 'Teacher account is inactive. Please contact your school administrator.' });
      }

      req.authTeacher = {
        uid: fbUser.uid,
        fullName: teacherData?.fullName || fbUser.displayName || 'Staff Teacher',
        role: teacherData?.role || (isBootstrapAdmin ? 'admin' : 'teacher'),
        email: fbUser.email,
      };
      return next();
    } catch (err: any) {
      const formatted = formatServerFirestoreError(err, db, 'Staff authorization error');
      return res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  }

  // Health Check
  app.get('/api/health', (_req: Request, res: Response) => {
    const { db, adminAuth, initState } = getServerDbAdapter();
    res.json({
      status: 'ok',
      app: 'Sangurur Digital Learner Register (SDLR)',
      school: 'Sangurur Comprehensive School',
      motto: 'THINK, CODE, CHANGE THE WORLD',
      timezone: 'Africa/Nairobi',
      serverTimeEAT: new Date().toLocaleString('en-KE', { timeZone: 'Africa/Nairobi' }),
      projectId: firebaseConfig.projectId || null,
      firestoreDatabaseId: firebaseConfig.firestoreDatabaseId || null,
      storageBucket: firebaseConfig.storageBucket || null,
      firestoreConfigured: Boolean(db),
      adminSdkActive: Boolean(db && adminAuth),
      adminInitErrorCode: initState.ok ? null : initState.errorCode,
      adminInitErrorMessage: initState.ok ? null : initState.errorMessage,
      sessionSecretConfigured: SESSION_SECRET_CONFIGURED,
      isNetlify: process.env.NETLIFY === 'true',
    });
  });

  // Explicit Stateless Session Revocation on Logout
  app.post('/api/auth/logout', async (req: Request, res: Response) => {
    try {
      const { db } = getServerDbAdapter();
      const authHeader = req.headers.authorization || '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!token || !db) {
        return res.json({ success: true });
      }
      const sessionSecret = await getSessionSecret(db);
      const revokedAt = Date.now();
      const teacherPayload = verifyTeacherSessionToken(token, sessionSecret);
      if (teacherPayload) {
        if (teacherPayload.jti) {
          revokedSessionCache.set(teacherPayload.jti, { revoked: true, checkedAt: Date.now() });
          await db
            .setDoc('revokedSessions', teacherPayload.jti, {
              jti: teacherPayload.jti,
              role: 'teacher',
              sub: teacherPayload.sub,
              revokedAt,
              expiresAt: teacherPayload.exp,
            })
            .catch(() => {});
        } else if (teacherPayload.sub !== DEFAULT_TEACHER_UID) {
          teacherAuthDocCache.delete(teacherPayload.sub);
          await db.updateDoc('teachers', teacherPayload.sub, { sessionRevokedAt: revokedAt }).catch(() => {});
        }
        return res.json({ success: true });
      }
      const learnerPayload = verifySessionToken(token, sessionSecret);
      if (learnerPayload) {
        if (learnerPayload.jti) {
          revokedSessionCache.set(learnerPayload.jti, { revoked: true, checkedAt: Date.now() });
          await db
            .setDoc('revokedSessions', learnerPayload.jti, {
              jti: learnerPayload.jti,
              role: 'learner',
              sub: learnerPayload.sub,
              revokedAt,
              expiresAt: learnerPayload.exp,
            })
            .catch(() => {});
        } else {
          await db.updateDoc('learners', learnerPayload.sub, { sessionRevokedAt: revokedAt }).catch(() => {});
        }
        return res.json({ success: true });
      }
      return res.json({ success: true });
    } catch {
      return res.json({ success: true });
    }
  });

  // Teacher Authentication: Username + Password Login
  app.post('/api/auth/teacher-login', async (req: Request, res: Response) => {
    const { db, adminAuth, initState } = getServerDbAdapter();
    try {
      const { username, password } = req.body || {};
      if (!username || !password) {
        return res.status(400).json({ error: 'Username and password are required.' });
      }

      if (!db || db.mode !== 'admin') {
        return res.status(503).json({
          error:
            initState.errorMessage ||
            'Username/password staff login requires server-side Firebase Admin SDK access. Configure FIREBASE_SERVICE_ACCOUNT_JSON in Netlify or use "Sign In with Google Staff Account".',
          code: initState.errorCode,
        });
      }

      const cleanUsername = String(username).trim();
      const isDefaultTeacherLogin =
        cleanUsername.toLowerCase() === DEFAULT_TEACHER_USERNAME.toLowerCase();

      if (isDefaultTeacherLogin) {
        await ensureDefaultTeacherAccount(db);
      }

      const credDocId = isDefaultTeacherLogin
        ? DEFAULT_TEACHER_UID
        : `teacher_${cleanUsername.toLowerCase().replace(/[^a-z0-9_-]/g, '_')}`;

      const credSnap = await getCachedTeacherCredDoc(db, credDocId);
      if (!credSnap.exists) {
        return res.status(401).json({ error: 'Invalid teacher username or password.' });
      }

      const credData = credSnap.data || {};
      if (credData.active === false) {
        return res.status(403).json({ error: 'Teacher account is inactive. Please contact the school administrator.' });
      }

      const expectedUsername = String(credData.username || DEFAULT_TEACHER_USERNAME);
      if (cleanUsername.toLowerCase() !== expectedUsername.toLowerCase()) {
        return res.status(401).json({ error: 'Invalid teacher username or password.' });
      }

      const computedHash = hashPassword(String(password), String(credData.salt || ''));
      const computedBuf = Buffer.from(computedHash, 'utf8');
      const storedBuf = Buffer.from(String(credData.passwordHash || ''), 'utf8');
      const isPasswordValid =
        computedBuf.length > 0 &&
        computedBuf.length === storedBuf.length &&
        crypto.timingSafeEqual(computedBuf, storedBuf);

      if (!isPasswordValid) {
        return res.status(401).json({ error: 'Invalid teacher username or password.' });
      }

      const teacherUid = String(credData.teacherUid || DEFAULT_TEACHER_UID);
      const teacherSnap = await getCachedTeacherDoc(db, teacherUid);
      const teacherData = teacherSnap.exists ? teacherSnap.data : null;

      if (teacherData && teacherData.active === false) {
        return res.status(403).json({ error: 'Teacher profile is inactive. Please contact the school administrator.' });
      }

      const teacherRole: 'teacher' | 'admin' | 'super_admin' =
        teacherData?.role === 'admin' || teacherData?.role === 'super_admin'
          ? teacherData.role
          : 'teacher';

      const teacherProfile = {
        uid: teacherUid,
        username: expectedUsername,
        email: teacherData?.email || 'teacher@sangururschool.edu.ke',
        fullName: teacherData?.fullName || 'Sangurur Staff Teacher',
        role: teacherRole,
        phone: teacherData?.phone,
        active: teacherData?.active ?? true,
        createdAt: teacherData?.createdAt || new Date().toISOString(),
        updatedAt: teacherData?.updatedAt,
      };

      if (teacherData?.sessionRevokedAt && Number(teacherData.sessionRevokedAt) > Date.now() && teacherUid !== DEFAULT_TEACHER_UID) {
        teacherAuthDocCache.delete(teacherUid);
        await db.updateDoc('teachers', teacherUid, { sessionRevokedAt: Date.now() - 1 }).catch(() => {});
      }

      const sessionSecret = await getSessionSecret(db);
      const { token, expiresAt } = createTeacherSessionToken(
        teacherUid,
        expectedUsername,
        teacherRole,
        sessionSecret
      );

      let firebaseCustomToken: string | undefined;
      if (adminAuth) {
        try {
          firebaseCustomToken = await adminAuth.createCustomToken(teacherUid, {
            role: teacherRole,
            username: expectedUsername,
            email_verified: true,
          });
        } catch (tokenErr) {
          console.warn('Could not mint Firebase custom token for staff teacher:', tokenErr);
        }
      }

      await writeAuditLog(db, {
        actorId: teacherProfile.uid,
        actorName: teacherProfile.fullName,
        actorRole: teacherRole,
        action: 'TEACHER_LOGIN',
        targetEntity: 'teacher',
        targetId: teacherProfile.uid,
        details: `Staff teacher authenticated with username '${expectedUsername}'.`,
      });

      return res.json({
        success: true,
        teacher: teacherProfile,
        token,
        firebaseCustomToken,
        expiresAt,
      });
    } catch (err: any) {
      logServerRouteError('Teacher login error', err);
      const formatted = formatServerFirestoreError(err, db, 'Internal teacher login error');
      return res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  // Validate and refresh active teacher credential session against Firestore
  app.get('/api/auth/teacher-session', async (req: Request, res: Response) => {
    const { db, adminAuth, initState } = getServerDbAdapter();
    try {
      const authHeader = req.headers.authorization || '';
      const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!token) {
        return res.status(401).json({ error: 'Teacher authentication required.' });
      }

      if (!db || db.mode !== 'admin') {
        return res.status(503).json({
          error: initState.errorMessage || 'Server-side Firebase Admin SDK is not configured in this environment.',
          code: initState.errorCode,
        });
      }

      const sessionSecret = await getSessionSecret(db);
      const payload = verifyTeacherSessionToken(token, sessionSecret);
      let teacherUid = payload?.sub || '';
      let authenticatedViaFirebase = false;
      let fbEmail = '';
      let fbDisplayName = '';

      if (payload) {
        if (await isSessionTokenRevoked(db, payload.jti)) {
          return res.status(401).json({ error: 'Teacher session has been signed out. Please sign in again.' });
        }
      } else {
        const fbUser = await verifyFirebaseIdToken(token, adminAuth);
        if (!fbUser || !fbUser.emailVerified) {
          return res.status(401).json({ error: 'Teacher session expired or invalid. Please sign in again.' });
        }
        teacherUid = fbUser.uid;
        authenticatedViaFirebase = true;
        fbEmail = fbUser.email;
        fbDisplayName = fbUser.displayName || '';
      }

      const teacherSnap = await getCachedTeacherDoc(db, teacherUid);
      const isBootstrapAdmin = BOOTSTRAP_ADMIN_EMAILS.has(fbEmail.toLowerCase());
      if (!teacherSnap.exists && !(authenticatedViaFirebase && isBootstrapAdmin)) {
        return res.status(401).json({ error: 'Teacher account no longer exists.' });
      }

      const teacherData = teacherSnap.exists ? teacherSnap.data || {} : {};
      if (teacherData.active === false) {
        return res.status(403).json({ error: 'Teacher account is inactive.' });
      }

      const revokedTs = Number(teacherData.sessionRevokedAt);
      if (
        !authenticatedViaFirebase &&
        payload &&
        payload.sub !== DEFAULT_TEACHER_UID &&
        Number.isFinite(revokedTs) &&
        revokedTs > 0 &&
        revokedTs <= Date.now() + 60_000 &&
        payload.iat < revokedTs
      ) {
        return res.status(401).json({ error: 'Teacher session has been signed out. Please sign in again.' });
      }

      const resolvedRole: 'teacher' | 'admin' | 'super_admin' =
        teacherData.role === 'admin' || teacherData.role === 'super_admin'
          ? teacherData.role
          : isBootstrapAdmin
          ? 'admin'
          : 'teacher';
      const resolvedUsername = teacherData.username || payload?.username || DEFAULT_TEACHER_USERNAME;

      let firebaseCustomToken: string | undefined;
      if (adminAuth && !authenticatedViaFirebase) {
        try {
          firebaseCustomToken = await adminAuth.createCustomToken(teacherUid, {
            role: resolvedRole,
            username: resolvedUsername,
            email_verified: true,
          });
        } catch {
          // ignore
        }
      }

      const reissuedSession = authenticatedViaFirebase
        ? createTeacherSessionToken(teacherUid, resolvedUsername, resolvedRole, sessionSecret)
        : null;

      return res.json({
        success: true,
        ...(reissuedSession ? { token: reissuedSession.token, expiresAt: reissuedSession.expiresAt } : {}),
        firebaseCustomToken,
        teacher: {
          uid: teacherUid,
          username: resolvedUsername,
          email: teacherData.email || fbEmail || 'teacher@sangururschool.edu.ke',
          fullName: teacherData.fullName || fbDisplayName || 'Sangurur Staff Teacher',
          role: resolvedRole,
          phone: teacherData.phone,
          active: teacherData.active ?? true,
          createdAt: teacherData.createdAt || new Date().toISOString(),
          updatedAt: teacherData.updatedAt,
        },
      });
    } catch (err: any) {
      const formatted = formatServerFirestoreError(err, db, 'Teacher session validation error');
      return res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  // Learner Authentication: Digital ID (Username) + Password Login
  app.post('/api/auth/learner-login', async (req: Request, res: Response) => {
    const { db, adminAuth, initState } = getServerDbAdapter();
    try {
      const { username: bodyUsername, digitalId: bodyDigitalId, password } = req.body || {};
      const username = bodyUsername || bodyDigitalId;
      if (!username || password === undefined || password === null || !String(password).trim()) {
        return res.status(400).json({ error: 'Digital ID / Username and password are required' });
      }

      if (!db || db.mode !== 'admin') {
        return res.status(503).json({
          error:
            initState.errorMessage ||
            'Learner Digital ID login requires server-side Firebase Admin SDK access. Configure FIREBASE_SERVICE_ACCOUNT_JSON in Netlify or sign in using "Sign In with Google Staff Account".',
          code: initState.errorCode,
        });
      }

      const cleanUsername = String(username).trim();
      const dashUnified = cleanUsername.replace(/[\u2010-\u2015\u2212]/g, '-');
      const cleanUpper = dashUnified.toUpperCase();
      const cleanLower = dashUnified.toLowerCase();
      const canonicalNormalized = normalizeDigitalIdKey(cleanUsername);
      const candidateMap = new Map<string, { id: string; data: () => Record<string, any> }>();

      // Fast path: 1 targeted query on normalized username first to minimize Firestore reads
      if (canonicalNormalized) {
        const primaryMatches = await db.queryWhere('learners', [['username', '==', canonicalNormalized]], 10);
        primaryMatches.forEach((docItem) => candidateMap.set(docItem.id, docItem));
      }

      if (candidateMap.size === 0) {
        const candidateVariants = Array.from(
          new Set([cleanUsername, dashUnified, cleanUpper, cleanLower, canonicalNormalized].filter(Boolean))
        );
        const queryPromises: Promise<Array<{ id: string; data: () => Record<string, any> }>>[] = [];
        for (const variant of candidateVariants) {
          if (variant !== canonicalNormalized) {
            queryPromises.push(db.queryWhere('learners', [['username', '==', variant]], 10));
          }
          queryPromises.push(db.queryWhere('learners', [['digitalId', '==', variant]], 10));
          queryPromises.push(db.queryWhere('learners', [['learnerId', '==', variant]], 10));
        }

        const queryResults = await Promise.all(queryPromises);
        queryResults.forEach((list) => {
          list.forEach((docItem) => {
            if (!candidateMap.has(docItem.id)) {
              candidateMap.set(docItem.id, docItem);
            }
          });
        });
      }

      const rawPassword = String(password);
      const findMatchingActive = (docsList: Array<{ id: string; data: () => Record<string, any> }>) => {
        const active = docsList.filter((c) => {
          const d = c.data() || {};
          return d.status !== 'INACTIVE' && d.active !== false;
        });
        const matched = active.find((c) => verifyLearnerPassword(rawPassword, c.data() || {}));
        return { active, matched };
      };

      let { active: activeCandidates, matched: learnerDoc } = findMatchingActive(
        Array.from(candidateMap.values())
      );

      // Only fall back to bounded collection scan if no candidate record matched the Digital ID at all
      // (skip scan for wrong passwords on an existing account or canonical SG-LRN-* IDs already queried).
      if (candidateMap.size === 0 && canonicalNormalized && !/^SG-LRN-\d{4}-\d+$/.test(canonicalNormalized)) {
        const allLearnerDocs = await db.getCollectionDocs('learners', 2000);
        allLearnerDocs.forEach((docItem) => {
          const d = docItem.data() || {};
          const keys = [d.digitalId, d.learnerId, d.username]
            .filter(Boolean)
            .map((v) => normalizeDigitalIdKey(String(v)));
          if (keys.includes(canonicalNormalized)) {
            candidateMap.set(docItem.id, docItem);
          }
        });
        const rescan = findMatchingActive(Array.from(candidateMap.values()));
        activeCandidates = rescan.active;
        learnerDoc = rescan.matched;
      }

      if (candidateMap.size === 0) {
        return res.status(401).json({ error: 'Invalid Digital ID or password. Please verify with your teacher.' });
      }

      if (activeCandidates.length === 0) {
        return res.status(403).json({ error: 'Learner account is inactive. Please contact your school administrator.' });
      }

      if (!learnerDoc) {
        return res.status(401).json({ error: 'Invalid Digital ID or password. Please check your access slip.' });
      }

      const learnerData = learnerDoc.data() || {};
      const nowMs = Date.now();
      // Heal skewed future revocation/reset timestamps (e.g., written by a teacher PC with an ahead clock)
      const skewedUpdates: Record<string, any> = {};
      if (learnerData.sessionRevokedAt && Number(learnerData.sessionRevokedAt) > nowMs) {
        skewedUpdates.sessionRevokedAt = nowMs - 1;
      }
      if (learnerData.passwordResetAt && Number(learnerData.passwordResetAt) > nowMs) {
        skewedUpdates.passwordResetAt = nowMs - 1;
      }
      if (Object.keys(skewedUpdates).length > 0) {
        await db.updateDoc('learners', learnerDoc.id, skewedUpdates).catch(() => {});
      }

      const mustChangePassword = learnerData.mustChangePassword ?? learnerData.isFirstLogin ?? true;
      const digitalId = learnerData.digitalId || learnerData.learnerId || learnerData.username || learnerDoc.id;

      const learnerProfile = {
        id: learnerDoc.id,
        digitalId,
        learnerId: digitalId,
        fullName: learnerData.fullName,
        username: learnerData.username || digitalId,
        assignedCohortIds: learnerData.assignedCohortIds || [],
        assignedClassIds: learnerData.assignedClassIds || [],
        levelId: learnerData.levelId || null,
        levelName: learnerData.levelName || null,
        classId: learnerData.classId || null,
        className: learnerData.className || null,
        mustChangePassword,
        isFirstLogin: mustChangePassword,
        status: learnerData.status || 'ACTIVE',
        gender: learnerData.gender,
        age: learnerData.age,
        schoolName: learnerData.schoolName || 'Sangurur Comprehensive School',
        grade: learnerData.grade || null,
      };

      const sessionSecret = await getSessionSecret(db);
      const { token, expiresAt } = createSessionToken(learnerDoc.id, digitalId, sessionSecret, nowMs);

      let firebaseCustomToken: string | undefined;
      if (adminAuth) {
        try {
          firebaseCustomToken = await adminAuth.createCustomToken(learnerDoc.id, {
            role: 'learner',
            digitalId,
            email_verified: true,
          });
        } catch (tokenErr) {
          console.warn('Could not mint Firebase custom token for learner:', tokenErr);
        }
      }

      return res.json({
        success: true,
        learner: learnerProfile,
        mustChangePassword,
        token,
        firebaseCustomToken,
        expiresAt,
      });
    } catch (err: any) {
      logServerRouteError('Login error', err);
      const formatted = formatServerFirestoreError(err, db, 'Internal login error');
      return res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  // Validate and refresh active learner session against Firestore
  app.get('/api/auth/learner-session', requireLearnerAuth, (req: AuthenticatedLearnerRequest, res: Response) => {
    const { passwordHash, salt, ...safeProfile } = req.authLearner;
    return res.json({
      success: true,
      ...(req.reissuedLearnerSession
        ? {
            token: req.reissuedLearnerSession.token,
            expiresAt: req.reissuedLearnerSession.expiresAt,
          }
        : {}),
      learner: safeProfile,
    });
  });

  // Learner Password Change (Mandatory on first login, or voluntary with currentPassword)
  app.post('/api/auth/learner-change-password', requireLearnerAuth, async (req: AuthenticatedLearnerRequest, res: Response) => {
    const { db } = getServerDbAdapter();
    try {
      if (!db) {
        return res.status(503).json({ error: 'Database service unavailable' });
      }
      const authLearner = req.authLearner;
      const { learnerId, currentPassword, newPassword } = req.body;

      if (learnerId && learnerId !== authLearner.id) {
        return res.status(403).json({ error: 'Cannot change password for another learner account.' });
      }

      if (!newPassword || typeof newPassword !== 'string') {
        return res.status(400).json({ error: 'New password is required' });
      }

      const cleanNewPassword = newPassword.trim();
      if (cleanNewPassword === DEFAULT_INITIAL_PASSWORD) {
        return res.status(400).json({
          error: 'Your new password cannot be the default password (123456789). Please choose a private secure password.',
        });
      }

      if (cleanNewPassword.length < 6) {
        return res.status(400).json({ error: 'New password must be at least 6 characters long' });
      }

      if (!authLearner.mustChangePassword) {
        if (!currentPassword) {
          return res.status(400).json({ error: 'Current password is required to update your password.' });
        }
        if (!verifyLearnerPassword(String(currentPassword), authLearner)) {
          return res.status(401).json({ error: 'Current password is incorrect.' });
        }
      }

      const newSalt = generateSalt();
      const newHash = hashPassword(cleanNewPassword, newSalt);
      const nowMs = Date.now();
      const revokedBeforeNew = nowMs - 1;

      await db.updateDoc('learners', authLearner.id, {
        passwordHash: newHash,
        salt: newSalt,
        mustChangePassword: false,
        isFirstLogin: false,
        status: 'ACTIVE',
        sessionRevokedAt: revokedBeforeNew,
        updatedAt: new Date().toISOString(),
      });

      const sessionSecret = await getSessionSecret(db);
      const refreshedSession = createSessionToken(
        authLearner.id,
        authLearner.digitalId || authLearner.learnerId,
        sessionSecret,
        nowMs
      );

      await writeAuditLog(db, {
        actorId: authLearner.id,
        actorName: authLearner.fullName,
        actorRole: 'learner',
        action: 'LEARNER_PASSWORD_CHANGED',
        targetEntity: 'learner',
        targetId: authLearner.id,
        details: `Learner ${authLearner.fullName} (${authLearner.digitalId}) updated their password; default credentials invalidated.`,
      });

      return res.json({
        success: true,
        token: refreshedSession.token,
        expiresAt: refreshedSession.expiresAt,
        message: 'Password changed successfully. Default password is now invalidated.',
      });
    } catch (err: any) {
      logServerRouteError('Password change error', err);
      const formatted = formatServerFirestoreError(err, db, 'Error updating password');
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Scoped Learner Endpoints (Strictly enforces assigned cohorts & classes)
  app.get('/api/learner/cohorts', requireLearnerAuth, async (req: AuthenticatedLearnerRequest, res: Response) => {
    const { db } = getServerDbAdapter();
    try {
      if (!db) {
        return res.status(503).json({ error: 'Database service unavailable' });
      }
      const assignedIds: string[] = Array.isArray(req.authLearner.assignedCohortIds)
        ? req.authLearner.assignedCohortIds
        : [];
      const normalizedAssigned = new Set(
        assignedIds.map((v) => String(v || '').trim().toLowerCase()).filter(Boolean)
      );

      const [docs, levelDocs, classDocs, memberDocs] = await Promise.all([
        getCachedCollectionDocs(db, 'cohorts', 300),
        getCachedCollectionDocs(db, 'cohortLevels', 600),
        getCachedCollectionDocs(db, 'cohortClasses', 800),
        db.queryWhere('cohortMembers', [['learnerId', '==', req.authLearner.id]], 100),
      ]);

      memberDocs.forEach((m) => {
        const mData = m.data();
        if (mData?.cohortId && mData?.status !== 'removed') {
          normalizedAssigned.add(String(mData.cohortId).trim().toLowerCase());
        }
      });

      const classCohortMap = new Map<string, string>();
      classDocs.forEach((d) => {
        const cls = d.data();
        if (cls?.cohortId) classCohortMap.set(d.id, String(cls.cohortId));
      });
      const assignedClassList = Array.from(
        new Set([
          ...(Array.isArray(req.authLearner.assignedClassIds) ? req.authLearner.assignedClassIds : []),
          ...(req.authLearner.classId ? [req.authLearner.classId] : []),
        ].filter(Boolean))
      );
      assignedClassList.forEach((cid) => {
        const cId = classCohortMap.get(String(cid));
        if (cId) normalizedAssigned.add(cId.trim().toLowerCase());
      });

      if (normalizedAssigned.size === 0) {
        return res.json({ success: true, cohorts: [], levels: [], classes: [] });
      }

      const cohorts = docs
        .map((d) => ({ ...d.data(), id: d.id }))
        .filter((c: any) => {
          const idMatch = normalizedAssigned.has(String(c.id || '').trim().toLowerCase());
          const codeMatch = c.code && normalizedAssigned.has(String(c.code).trim().toLowerCase());
          return idMatch || codeMatch;
        });
      const cohortIdSet = new Set(cohorts.map((c: any) => c.id));
      const levels = levelDocs
        .map((d) => ({ ...d.data(), id: d.id }))
        .filter((lvl: any) => cohortIdSet.has(lvl.cohortId));
      const classes = classDocs
        .map((d) => ({ ...d.data(), id: d.id }))
        .filter((cls: any) => cohortIdSet.has(cls.cohortId));

      const memberships = memberDocs
        .map((m) => ({ ...m.data(), id: m.id }))
        .filter((m: any) => m?.cohortId && cohortIdSet.has(m.cohortId) && m?.status !== 'removed');

      return res.json({ success: true, cohorts, levels, classes, memberships });
    } catch (err: any) {
      const formatted = formatServerFirestoreError(err, db, 'Failed to load assigned cohorts');
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.get('/api/learner/registers', requireLearnerAuth, async (req: AuthenticatedLearnerRequest, res: Response) => {
    const { db } = getServerDbAdapter();
    try {
      if (!db) {
        return res.status(503).json({ error: 'Database service unavailable' });
      }
      const cohortId = req.query.cohortId ? String(req.query.cohortId) : undefined;

      if (cohortId) {
        const cohortSnap = await db.getDoc('cohorts', cohortId);
        const cohortData = cohortSnap.exists ? cohortSnap.data() || null : null;
        const isMember = await isLearnerCohortMember(db, req.authLearner, cohortId, cohortData);
        if (!isMember) {
          return res.status(403).json({ error: 'Access denied: you are not assigned to this cohort.' });
        }
      }

      const filters: Array<[string, '==' | 'array-contains', any]> = [
        ['learnerDocId', '==', req.authLearner.id],
      ];
      if (cohortId) {
        filters.push(['cohortId', '==', cohortId]);
      }

      const docs = await db.queryWhere('dailyRegisters', filters);
      const registers = docs
        .map((d) => ({ ...d.data(), id: d.id }))
        .sort((a: any, b: any) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')));
      return res.json({ success: true, registers });
    } catch (err: any) {
      const formatted = formatServerFirestoreError(err, db, 'Failed to load learner registers');
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.get('/api/learner/feedback', requireLearnerAuth, async (req: AuthenticatedLearnerRequest, res: Response) => {
    const { db } = getServerDbAdapter();
    try {
      if (!db) {
        return res.status(503).json({ error: 'Database service unavailable' });
      }
      const docs = await db.queryWhere('teacherFeedback', [['learnerDocId', '==', req.authLearner.id]]);
      const feedback = docs
        .map((d) => ({ ...d.data(), id: d.id }))
        .sort((a: any, b: any) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      return res.json({ success: true, feedback });
    } catch (err: any) {
      const formatted = formatServerFirestoreError(err, db, 'Failed to load teacher feedback');
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.get('/api/learner/timetable', requireLearnerAuth, async (req: AuthenticatedLearnerRequest, res: Response) => {
    const { db } = getServerDbAdapter();
    try {
      if (!db) {
        return res.status(503).json({ error: 'Database service unavailable' });
      }
      const cohortId = req.query.cohortId ? String(req.query.cohortId).trim() : '';
      if (!cohortId) {
        return res.status(400).json({ error: 'Cohort ID is required.' });
      }

      const cohortSnap = await db.getDoc('cohorts', cohortId);
      const cohortData = cohortSnap.exists ? cohortSnap.data() || null : null;
      const isMember = await isLearnerCohortMember(db, req.authLearner, cohortId, cohortData);
      if (!isMember) {
        return res.status(403).json({ error: 'Access denied: you are not assigned to this cohort.' });
      }

      const requestedClassId = req.query.classId ? String(req.query.classId).trim() : '';

      const [docs, levelDocs, classDocs, memSnap] = await Promise.all([
        db.queryWhere('weeklyTimetables', [['cohortId', '==', cohortId]]),
        db.queryWhere('cohortLevels', [['cohortId', '==', cohortId]]).catch(() => []),
        db.queryWhere('cohortClasses', [['cohortId', '==', cohortId]]).catch(() => []),
        db.getDoc('cohortMembers', `mem_${cohortId}_${req.authLearner.id}`).catch(() => null),
      ]);

      const allEntries = docs.map((d) => ({ ...d.data(), id: d.id })) as any[];
      const cohortLevels = levelDocs.map((d) => ({ ...d.data(), id: d.id })) as any[];
      const cohortClasses = classDocs.map((d) => ({ ...d.data(), id: d.id })) as any[];
      const membership = memSnap && memSnap.exists ? (memSnap.data() as any) : null;

      const cohortObj = cohortData
        ? { ...(cohortData as any), id: cohortId }
        : ({ id: cohortId, name: '', code: '', programme: '', description: '', learningLevel: '' } as any);

      const { entries, resolution } = filterTimetableEntriesForLearner({
        entries: allEntries,
        learner: req.authLearner,
        membership,
        cohort: cohortObj,
        levels: cohortLevels,
        classes: cohortClasses,
        preferredClassId: requestedClassId || null,
      });

      const requestedDate =
        req.query.date && /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date).trim())
          ? String(req.query.date).trim()
          : '';
      const dayAlignment = requestedDate
        ? retrieveDayTimetableLesson({ entries, dateYmd: requestedDate })
        : null;

      return res.json({
        success: true,
        entries,
        resolvedClass: resolution.resolvedClass,
        resolvedLevel: resolution.resolvedLevel,
        resolvedLevelLabel: resolution.tierLabel,
        resolvedTierKey: resolution.tierKey,
        matchedBy: resolution.matchedBy,
        ...(dayAlignment ? { dayAlignment } : {}),
      });
    } catch (err: any) {
      const formatted = formatServerFirestoreError(err, db, 'Failed to load weekly timetable');
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.get('/api/learner/settings', requireLearnerAuth, async (_req: AuthenticatedLearnerRequest, res: Response) => {
    const { db } = getServerDbAdapter();
    const defaultSettings = {
      id: 'school_config',
      schoolName: 'Sangurur Comprehensive School',
      schoolMotto: 'THINK, CODE, CHANGE THE WORLD',
      timezone: 'Africa/Nairobi',
      allowLearnerReflections: true,
      lateCutoffTime: '08:30',
      attendanceCutoffTime: '16:30',
      contactEmail: 'sangururschool10@gmail.com',
    };
    try {
      if (!db) return res.json({ success: true, settings: defaultSettings });
      if (cachedSchoolSettingsDoc && Date.now() - cachedSchoolSettingsDoc.fetchedAt < SERVER_REF_CACHE_TTL_MS) {
        return res.json({
          success: true,
          settings: { ...defaultSettings, ...cachedSchoolSettingsDoc.data },
        });
      }
      const snap = await db.getDoc('schoolSettings', 'school_config');
      const resolved = snap.exists ? { ...defaultSettings, ...snap.data() } : defaultSettings;
      cachedSchoolSettingsDoc = { data: resolved, fetchedAt: Date.now() };
      return res.json({
        success: true,
        settings: resolved,
      });
    } catch {
      return res.json({ success: true, settings: cachedSchoolSettingsDoc?.data || defaultSettings });
    }
  });

  // Learner Bootcamp Questionnaire: Get own submitted reactions
  app.get('/api/learner/questionnaire', requireLearnerAuth, async (req: AuthenticatedLearnerRequest, res: Response) => {
    const { db } = getServerDbAdapter();
    try {
      if (!db) {
        return res.status(503).json({ error: 'Database service unavailable' });
      }
      const cohortId = req.query.cohortId ? String(req.query.cohortId).trim() : undefined;
      const filters: Array<[string, '==' | 'array-contains', any]> = [
        ['learnerDocId', '==', req.authLearner.id],
      ];
      if (cohortId) {
        filters.push(['cohortId', '==', cohortId]);
      }

      const docs = await db.queryWhere('studentReactions', filters);
      const reactions = docs
        .map((d) => ({ ...d.data(), id: d.id }))
        .sort((a: any, b: any) =>
          String(b.updatedAt || b.submittedAt || '').localeCompare(String(a.updatedAt || a.submittedAt || ''))
        );
      return res.json({ success: true, reactions });
    } catch (err: any) {
      const formatted = formatServerFirestoreError(err, db, 'Failed to load bootcamp questionnaire');
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Learner Bootcamp Questionnaire: Submit or update reaction
  app.post('/api/learner/questionnaire', requireLearnerAuth, async (req: AuthenticatedLearnerRequest, res: Response) => {
    const { db } = getServerDbAdapter();
    try {
      if (!db) {
        return res.status(503).json({ error: 'Database service unavailable' });
      }
      const authLearner = req.authLearner;
      if (authLearner.mustChangePassword) {
        return res.status(403).json({ error: 'You must complete your mandatory password change before submitting the questionnaire.' });
      }

      const cleanCohortId = String(req.body?.cohortId || '').trim();
      if (!cleanCohortId || cleanCohortId.length > 128 || !/^[a-zA-Z0-9_\-]+$/.test(cleanCohortId)) {
        return res.status(400).json({ error: 'Please select a valid cohort for your questionnaire.' });
      }

      const cohortSnap = await db.getDoc('cohorts', cleanCohortId);
      if (!cohortSnap.exists) {
        return res.status(404).json({ error: 'Selected cohort was not found.' });
      }
      const cohortData = cohortSnap.data() || {};
      const isMember = await isLearnerCohortMember(db, authLearner, cleanCohortId, cohortData);
      if (!isMember) {
        return res.status(403).json({ error: 'Access denied: you are not assigned to this cohort.' });
      }

      const validRatings = new Set(['amazing', 'very_good', 'good', 'fair', 'challenging']);
      const rawRating = String(req.body?.bootcampRating || '').trim();
      if (!validRatings.has(rawRating)) {
        return res.status(400).json({ error: 'Please select how the bootcamp was (overall experience rating).' });
      }

      const howBootcampWas = String(req.body?.howBootcampWas || '').trim().slice(0, 2000);
      if (!howBootcampWas) {
        return res.status(400).json({ error: 'Please share how the bootcamp was for you.' });
      }

      const learnedHighlight = String(req.body?.learnedHighlight || '').trim().slice(0, 1000);
      const rawFeelings = Array.isArray(req.body?.feelingTags) ? req.body.feelingTags : [];
      const feelingTags = Array.from(
        new Set<string>(
          rawFeelings
            .map((v: any) => String(v || '').trim().slice(0, 40))
            .filter(Boolean)
        )
      ).slice(0, 10);

      const howLearnerFelt = String(req.body?.howLearnerFelt || '').trim().slice(0, 2000);
      if (!howLearnerFelt) {
        return res.status(400).json({ error: 'Please share how you felt during the bootcamp.' });
      }

      // End-of-questionnaire student identification details
      const fullName = String(req.body?.fullName || '').trim().slice(0, 128);
      if (!fullName) {
        return res.status(400).json({ error: 'Please enter your full names at the end of the questionnaire.' });
      }
      const grade = String(req.body?.grade || '').trim().slice(0, 64);
      if (!grade) {
        return res.status(400).json({ error: 'Please enter your grade at the end of the questionnaire.' });
      }
      const parsedAge = Number(req.body?.age);
      if (!Number.isFinite(parsedAge) || parsedAge < 3 || parsedAge > 25) {
        return res.status(400).json({ error: 'Please enter a valid age (between 3 and 25) at the end of the questionnaire.' });
      }
      const age = Math.round(parsedAge);
      const schoolName = String(req.body?.schoolName || '').trim().slice(0, 128);
      if (!schoolName) {
        return res.status(400).json({ error: 'Please enter your school name at the end of the questionnaire.' });
      }

      const reactionId = `react_${cleanCohortId}_${authLearner.id}`;
      const existingSnap = await db.getDoc('studentReactions', reactionId).catch(() => null);
      const nowIso = new Date().toISOString();
      const submittedAt =
        existingSnap && existingSnap.exists && existingSnap.data()?.submittedAt
          ? String(existingSnap.data()!.submittedAt)
          : nowIso;

      const constantDigitalId = getConstantDigitalId(authLearner);
      const payload = {
        id: reactionId,
        learnerDocId: authLearner.id,
        learnerId: constantDigitalId,
        cohortId: cleanCohortId,
        cohortCode: String(cohortData.code || '').slice(0, 64),
        cohortName: String(cohortData.name || '').slice(0, 128),
        bootcampRating: rawRating,
        howBootcampWas,
        ...(learnedHighlight ? { learnedHighlight } : { learnedHighlight: null }),
        feelingTags,
        howLearnerFelt,
        fullName,
        grade,
        age,
        schoolName,
        submittedAt,
        updatedAt: nowIso,
      };

      await db.setDoc('studentReactions', reactionId, payload);

      await writeAuditLog(db, {
        actorId: authLearner.id,
        actorName: fullName,
        actorRole: 'learner',
        action: 'LEARNER_SUBMIT_QUESTIONNAIRE',
        targetEntity: 'studentReactions',
        targetId: reactionId,
        details: `${fullName} (${constantDigitalId}, ${grade}, Age ${age}, ${schoolName}) submitted bootcamp questionnaire for ${cohortData.name || cleanCohortId}.`,
      }).catch(() => {});

      return res.json({ success: true, reaction: payload });
    } catch (err: any) {
      const formatted = formatServerFirestoreError(err, db, 'Failed to submit bootcamp questionnaire');
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Teacher / Admin: Fetch Student Bootcamp Reactions scoped to authorized cohorts
  app.get('/api/teacher/student-reactions', requireTeacherAuth, async (req: AuthenticatedTeacherRequest, res: Response) => {
    const { db } = getServerDbAdapter();
    try {
      if (!db) {
        return res.status(503).json({ error: 'Database service unavailable' });
      }
      const authTeacher = req.authTeacher!;
      const hasSchoolWideAccess =
        authTeacher.role === 'admin' ||
        authTeacher.role === 'super_admin' ||
        authTeacher.uid === DEFAULT_TEACHER_UID;

      const requestedCohortId = req.query.cohortId ? String(req.query.cohortId).trim() : '';

      let allowedCohortIds: Set<string> | null = null;
      if (!hasSchoolWideAccess) {
        const teacherCohorts = await db.queryWhere('cohorts', [['teacherId', '==', authTeacher.uid]]);
        allowedCohortIds = new Set(teacherCohorts.map((c) => c.id));
        if (requestedCohortId && !allowedCohortIds.has(requestedCohortId)) {
          return res.status(403).json({ error: 'Access denied: you are not assigned to this cohort.' });
        }
        if (allowedCohortIds.size === 0) {
          return res.json({ success: true, reactions: [] });
        }
      }

      const docs = requestedCohortId
        ? await db.queryWhere('studentReactions', [['cohortId', '==', requestedCohortId]])
        : await db.getCollectionDocs('studentReactions');

      const reactions = docs
        .map((d) => ({ ...d.data(), id: d.id }))
        .filter((r: any) => !allowedCohortIds || allowedCohortIds.has(String(r.cohortId || '')))
        .sort((a: any, b: any) =>
          String(b.updatedAt || b.submittedAt || '').localeCompare(String(a.updatedAt || a.submittedAt || ''))
        );

      return res.json({ success: true, reactions });
    } catch (err: any) {
      const formatted = formatServerFirestoreError(err, db, 'Failed to load student reactions');
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Create or Auto-Enroll Single Learner (Authenticated Teacher Only)
  app.post('/api/learners/create', requireTeacherAuth, async (req: AuthenticatedTeacherRequest, res: Response) => {
    const { db } = getServerDbAdapter();
    try {
      const authTeacher = req.authTeacher!;
      const {
        fullName,
        cohortId,
        levelId,
        levelName,
        classId,
        className,
        gender,
        age,
        schoolName,
        grade,
        guardianContact,
        customDigitalId,
        assignedCohortIds,
      } = req.body;

      if (!fullName || !String(fullName).trim() || !cohortId) {
        return res.status(400).json({ error: 'Full name and cohort assignment are required' });
      }

      if (!db) {
        return res.status(503).json({ error: 'Database service unavailable' });
      }

      const extraCohortIds: string[] = Array.isArray(assignedCohortIds)
        ? assignedCohortIds.map((v: any) => String(v || '').trim()).filter(Boolean)
        : [];
      const targetCohortIds = Array.from(new Set([String(cohortId).trim(), ...extraCohortIds])).slice(0, 20);

      const hasSchoolWideAccess =
        authTeacher.role === 'admin' ||
        authTeacher.role === 'super_admin' ||
        authTeacher.uid === DEFAULT_TEACHER_UID;

      const cohortSnaps = await Promise.all(targetCohortIds.map((cid) => db.getDoc('cohorts', cid)));
      for (let i = 0; i < cohortSnaps.length; i++) {
        if (!cohortSnaps[i].exists) {
          return res.status(404).json({ error: `Selected cohort (${targetCohortIds[i]}) was not found.` });
        }
        if (!hasSchoolWideAccess && cohortSnaps[i].data()?.teacherId !== authTeacher.uid) {
          return res.status(403).json({ error: 'Access denied: you are not assigned to one of the selected cohorts.' });
        }
      }

      let resolvedLevelId = levelId ? String(levelId).trim() : null;
      let resolvedLevelName = levelName ? String(levelName).trim() : null;
      let resolvedClassId = classId ? String(classId).trim() : null;
      let resolvedClassName = className ? String(className).trim() : null;

      if (resolvedClassId) {
        const classSnap = await db.getDoc('cohortClasses', resolvedClassId);
        if (classSnap.exists) {
          const cls = classSnap.data() || {};
          resolvedClassId = classSnap.id;
          resolvedClassName = cls.name || resolvedClassName;
          resolvedLevelId = cls.levelId || resolvedLevelId;
          resolvedLevelName = cls.levelName || resolvedLevelName;
        }
      }

      const cleanFullName = String(fullName).trim();
      const rawCustomId = customDigitalId ? String(customDigitalId).trim() : '';
      const normalizedCustomId = normalizeDigitalIdLookup(rawCustomId);

      const [allCohortDocs, allLearnerDocs, allCohortMemberDocs] = await Promise.all([
        getCachedCollectionDocs(db, 'cohorts', 300),
        db.getCollectionDocs('learners', 2500),
        db.getCollectionDocs('cohortMembers', 3500),
      ]);

      const cohortsList: MatchableCohort[] = allCohortDocs.map((c) => ({
        id: c.id,
        ...(c.data() || {}),
      }));

      const memberCohortsByLearnerId = new Map<string, Set<string>>();
      for (const memDoc of allCohortMemberDocs) {
        const mem = memDoc.data() || {};
        if (mem.status === 'removed') continue;
        const lrId = String(mem.learnerId || '').trim();
        const cId = String(mem.cohortId || '').trim();
        if (!lrId || !cId) continue;
        if (!memberCohortsByLearnerId.has(lrId)) {
          memberCohortsByLearnerId.set(lrId, new Set<string>());
        }
        memberCohortsByLearnerId.get(lrId)!.add(cId);
      }

      const existingLearnersList: Array<MatchableLearner & Record<string, any>> = allLearnerDocs.map((l) => {
        const data = l.data() || {};
        const docCohorts = Array.isArray(data.assignedCohortIds)
          ? data.assignedCohortIds.filter(Boolean).map((c: any) => String(c))
          : [];
        const memCohorts = memberCohortsByLearnerId.get(l.id);
        const mergedCohorts = memCohorts
          ? Array.from(new Set([...docCohorts, ...Array.from(memCohorts)]))
          : docCohorts;
        return {
          id: l.id,
          ...data,
          assignedCohortIds: mergedCohorts,
        };
      }) as any;

      const matchResult = findMatchingExistingLearner({
        incoming: {
          fullName: cleanFullName,
          digitalId: normalizedCustomId || undefined,
          schoolName: schoolName ? String(schoolName).trim() : undefined,
          grade: grade ? String(grade).trim() : undefined,
          guardianContact: guardianContact ? String(guardianContact).trim() : undefined,
        },
        existingLearners: existingLearnersList,
        cohorts: cohortsList,
        targetCohortId: String(cohortId),
      });

      if (normalizedCustomId && matchResult.idConflict && matchResult.matchedLearner) {
        return res.status(409).json({
          error: `Digital ID ${normalizedCustomId} is already assigned to ${matchResult.matchedLearner.fullName}.`,
        });
      }

      const nowIso = new Date().toISOString();
      const validGenders = new Set(['male', 'female', 'other', 'prefer_not_to_say']);
      const parsedAgeNum = age !== undefined && age !== null && String(age).trim() !== '' ? Number(age) : NaN;
      const validAge = Number.isFinite(parsedAgeNum) && parsedAgeNum >= 3 && parsedAgeNum <= 25 ? Math.round(parsedAgeNum) : null;

      const extraCohortIdsToEnroll = targetCohortIds.filter((cid) => cid !== String(cohortId).trim());
      let allClassesForExtraCohorts: any[] = [];
      if (extraCohortIdsToEnroll.length > 0) {
        const clsDocs = await getCachedCollectionDocs(db, 'cohortClasses', 800).catch(() => []);
        allClassesForExtraCohorts = clsDocs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
      }

      if (matchResult.matchedLearner) {
        const existing = matchResult.matchedLearner;
        const constantDigitalId = getConstantDigitalId(existing);
        const existingCohorts: string[] = Array.isArray(existing.assignedCohortIds)
          ? existing.assignedCohortIds.filter(Boolean).map((c: any) => String(c))
          : [];
        const mergedCohortIds = Array.from(new Set([...existingCohorts, ...targetCohortIds])).slice(0, 20);

        const existingClasses: string[] = Array.isArray(existing.assignedClassIds)
          ? existing.assignedClassIds.filter(Boolean).map((c: any) => String(c))
          : [];
        const incomingGradeClean = grade && String(grade).trim() ? String(grade).trim().slice(0, 64) : '';
        const mergedGrade =
          incomingGradeClean && (!existing.grade || !areGradesSimilar(incomingGradeClean, existing.grade))
            ? incomingGradeClean
            : existing.grade || incomingGradeClean || null;

        const extraMatchedClassesByCohort = new Map<string, any>();
        for (const extraCid of extraCohortIdsToEnroll) {
          const classesInCohort = allClassesForExtraCohorts.filter((c) => c.cohortId === extraCid);
          const matched = matchCohortClassForGrade(mergedGrade, classesInCohort);
          if (matched) extraMatchedClassesByCohort.set(extraCid, matched);
        }

        const mergedClassIds = Array.from(
          new Set([
            ...existingClasses,
            ...(resolvedClassId ? [resolvedClassId] : []),
            ...Array.from(extraMatchedClassesByCohort.values()).map((c) => c.id),
          ])
        ).slice(0, 20);

        const incomingSchoolClean = schoolName ? String(schoolName).trim().slice(0, 128) : '';
        const mergedSchool =
          incomingSchoolClean &&
          (!existing.schoolName ||
            (!areSchoolsSimilar(incomingSchoolClean, existing.schoolName) &&
              incomingSchoolClean.toLowerCase() !== 'sangurur comprehensive school'))
            ? incomingSchoolClean
            : existing.schoolName || 'Sangurur Comprehensive School';

        const mergedGender =
          gender && validGenders.has(String(gender).trim())
            ? String(gender).trim()
            : existing.gender || null;
        const mergedAge = validAge !== null ? validAge : existing.age ?? null;
        const mergedGuardian =
          guardianContact && String(guardianContact).trim()
            ? String(guardianContact).trim().slice(0, 64)
            : existing.guardianContact || null;

        const updateFields: Record<string, any> = {
          fullName: existing.fullName || cleanFullName,
          schoolName: mergedSchool,
          grade: mergedGrade,
          gender: mergedGender,
          age: mergedAge,
          guardianContact: mergedGuardian,
          assignedCohortIds: mergedCohortIds,
          assignedClassIds: mergedClassIds,
          levelId: resolvedLevelId || existing.levelId || null,
          levelName: resolvedLevelName || existing.levelName || null,
          classId: resolvedClassId || existing.classId || null,
          className: resolvedClassName || existing.className || null,
          status: existing.status === 'INACTIVE' ? 'ACTIVE' : existing.status || 'ACTIVE',
          active: true,
          updatedAt: nowIso,
        };

        await db.updateDoc('learners', existing.id, updateFields);

        for (const cid of targetCohortIds) {
          const isPrimary = cid === String(cohortId).trim();
          const extraCls = extraMatchedClassesByCohort.get(cid);
          const memLevelId = isPrimary ? updateFields.levelId : extraCls?.levelId || null;
          const memLevelName = isPrimary ? updateFields.levelName : extraCls?.levelName || null;
          const memClassId = isPrimary ? updateFields.classId : extraCls?.id || null;
          const memClassName = isPrimary ? updateFields.className : extraCls?.name || null;

          const memberId = `mem_${cid}_${existing.id}`;
          const existingMem = await db.getDoc('cohortMembers', memberId);
          await db.setDoc('cohortMembers', memberId, {
            id: memberId,
            cohortId: cid,
            learnerId: existing.id,
            learnerName: updateFields.fullName,
            learnerCode: constantDigitalId,
            ...(memLevelId ? { levelId: memLevelId, levelName: memLevelName } : {}),
            ...(memClassId ? { classId: memClassId, className: memClassName } : {}),
            joinedAt: existingMem.exists ? existingMem.data()?.joinedAt || nowIso : nowIso,
            status: 'active',
          });
        }

        await writeAuditLog(db, {
          actorId: authTeacher.uid,
          actorName: authTeacher.fullName,
          actorRole: authTeacher.role,
          action: 'ENROLL_EXISTING_LEARNER',
          targetEntity: 'learner',
          targetId: existing.id,
          details: `Auto-matched returning learner ${updateFields.fullName} with constant Digital ID ${constantDigitalId} into cohort(s) ${targetCohortIds.join(', ')} (${matchResult.matchReason}).`,
        });

        const mergedResponse: Record<string, any> = {
          ...existing,
          ...updateFields,
          id: existing.id,
          digitalId: constantDigitalId,
          learnerId: String(existing.learnerId || constantDigitalId),
          username: String(existing.username || constantDigitalId),
          reusedExisting: true,
          matchReason: matchResult.matchReason,
        };
        delete mergedResponse.passwordHash;
        delete mergedResponse.salt;

        return res.json({
          success: true,
          reusedExisting: true,
          matchReason: matchResult.matchReason,
          learner: mergedResponse,
        });
      }

      let digitalId = '';
      if (normalizedCustomId) {
        digitalId = normalizedCustomId;
      } else {
        [digitalId] = await allocateDigitalIds(db, 1);
      }

      const username = digitalId;
      const learnerId = digitalId;

      const initialPassword = DEFAULT_INITIAL_PASSWORD;
      const salt = generateSalt();
      const passwordHash = hashPassword(initialPassword, salt);

      const normalizedSchool =
        schoolName && String(schoolName).trim()
          ? String(schoolName).trim().slice(0, 128)
          : 'Sangurur Comprehensive School';
      const normalizedGrade =
        grade && String(grade).trim() ? String(grade).trim().slice(0, 64) : null;

      const extraMatchedClassesByCohort = new Map<string, any>();
      for (const extraCid of extraCohortIdsToEnroll) {
        const classesInCohort = allClassesForExtraCohorts.filter((c) => c.cohortId === extraCid);
        const matched = matchCohortClassForGrade(normalizedGrade, classesInCohort);
        if (matched) extraMatchedClassesByCohort.set(extraCid, matched);
      }
      const initialAssignedClassIds = Array.from(
        new Set([
          ...(resolvedClassId ? [resolvedClassId] : []),
          ...Array.from(extraMatchedClassesByCohort.values()).map((c) => c.id),
        ])
      ).slice(0, 20);

      const docId = `learner_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      const newLearner = {
        id: docId,
        fullName: cleanFullName,
        digitalId,
        learnerId,
        username,
        gender: gender && validGenders.has(String(gender).trim()) ? String(gender).trim() : null,
        age: validAge,
        schoolName: normalizedSchool,
        grade: normalizedGrade,
        guardianContact: guardianContact ? String(guardianContact).trim().slice(0, 64) : null,
        assignedCohortIds: targetCohortIds,
        assignedClassIds: initialAssignedClassIds,
        levelId: resolvedLevelId,
        levelName: resolvedLevelName,
        classId: resolvedClassId,
        className: resolvedClassName,
        mustChangePassword: true,
        isFirstLogin: true,
        status: 'ACTIVE',
        active: true,
        passwordHash,
        salt,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      await db.setDoc('learners', docId, newLearner);

      for (const cid of targetCohortIds) {
        const isPrimary = cid === String(cohortId).trim();
        const extraCls = extraMatchedClassesByCohort.get(cid);
        const memLevelId = isPrimary ? resolvedLevelId : extraCls?.levelId || null;
        const memLevelName = isPrimary ? resolvedLevelName : extraCls?.levelName || null;
        const memClassId = isPrimary ? resolvedClassId : extraCls?.id || null;
        const memClassName = isPrimary ? resolvedClassName : extraCls?.name || null;

        const memberId = `mem_${cid}_${docId}`;
        await db.setDoc('cohortMembers', memberId, {
          id: memberId,
          cohortId: cid,
          learnerId: docId,
          learnerName: newLearner.fullName,
          learnerCode: digitalId,
          ...(memLevelId ? { levelId: memLevelId, levelName: memLevelName } : {}),
          ...(memClassId ? { classId: memClassId, className: memClassName } : {}),
          joinedAt: nowIso,
          status: 'active',
        });
      }

      await writeAuditLog(db, {
        actorId: authTeacher.uid,
        actorName: authTeacher.fullName,
        actorRole: authTeacher.role,
        action: 'CREATE_LEARNER',
        targetEntity: 'learner',
        targetId: docId,
        details: `Registered learner ${newLearner.fullName} with Digital ID ${digitalId} in cohort(s) ${targetCohortIds.join(', ')}${resolvedClassName ? ` (${resolvedLevelName || ''} / ${resolvedClassName})` : ''}.`,
      });

      return res.json({
        success: true,
        reusedExisting: false,
        learner: {
          ...newLearner,
          passwordHash: undefined,
          salt: undefined,
          initialPassword: DEFAULT_INITIAL_PASSWORD,
        },
      });
    } catch (err: any) {
      logServerRouteError('Create learner error', err);
      const formatted = formatServerFirestoreError(err, db, 'Error creating learner');
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Bulk Import Learners (Auto-Matches Target / April / August Cohorts to Keep Constant Digital IDs)
  app.post('/api/learners/bulk-import', requireTeacherAuth, async (req: AuthenticatedTeacherRequest, res: Response) => {
    const { db } = getServerDbAdapter();
    try {
      const authTeacher = req.authTeacher!;
      const { cohortId, levelId, levelName, classId, className, learners } = req.body;
      if (!cohortId || !Array.isArray(learners) || learners.length === 0) {
        return res.status(400).json({ error: 'Cohort ID and a list of learners are required' });
      }

      if (!db) {
        return res.status(503).json({ error: 'Database service unavailable' });
      }

      const cohortSnap = await db.getDoc('cohorts', String(cohortId));
      if (!cohortSnap.exists) {
        return res.status(404).json({ error: 'Selected cohort was not found.' });
      }
      const hasSchoolWideAccess =
        authTeacher.role === 'admin' ||
        authTeacher.role === 'super_admin' ||
        authTeacher.uid === DEFAULT_TEACHER_UID;
      if (!hasSchoolWideAccess && cohortSnap.data()?.teacherId !== authTeacher.uid) {
        return res.status(403).json({ error: 'Access denied: you are not assigned to this cohort.' });
      }

      let resolvedLevelId = levelId ? String(levelId).trim() : null;
      let resolvedLevelName = levelName ? String(levelName).trim() : null;
      let resolvedClassId = classId ? String(classId).trim() : null;
      let resolvedClassName = className ? String(className).trim() : null;

      if (resolvedClassId) {
        const classSnap = await db.getDoc('cohortClasses', resolvedClassId);
        if (classSnap.exists) {
          const cls = classSnap.data() || {};
          resolvedClassId = classSnap.id;
          resolvedClassName = cls.name || resolvedClassName;
          resolvedLevelId = cls.levelId || resolvedLevelId;
          resolvedLevelName = cls.levelName || resolvedLevelName;
        }
      }

      const validItems = learners.filter((item: any) => String(item?.fullName || '').trim().length > 0);
      if (validItems.length === 0) {
        return res.status(400).json({ error: 'No valid learner rows found in upload.' });
      }

      const [allCohortDocs, allLearnerDocs, allCohortMemberDocs] = await Promise.all([
        getCachedCollectionDocs(db, 'cohorts', 300),
        db.getCollectionDocs('learners', 2500),
        db.getCollectionDocs('cohortMembers', 3500),
      ]);

      const cohortsList: MatchableCohort[] = allCohortDocs.map((c) => ({
        id: c.id,
        ...(c.data() || {}),
      }));
      const novDecCohort = cohortsList.find((c) => isCohortNovDec(c)) || null;

      // Hydrate active cohortMembers into assignedCohortIds so checks against the
      // Nov/Dec Bootcamp student registry (and April/August) are always complete.
      const memberCohortsByLearnerId = new Map<string, Set<string>>();
      for (const memDoc of allCohortMemberDocs) {
        const mem = memDoc.data() || {};
        if (mem.status === 'removed') continue;
        const lrId = String(mem.learnerId || '').trim();
        const cId = String(mem.cohortId || '').trim();
        if (!lrId || !cId) continue;
        if (!memberCohortsByLearnerId.has(lrId)) {
          memberCohortsByLearnerId.set(lrId, new Set<string>());
        }
        memberCohortsByLearnerId.get(lrId)!.add(cId);
      }

      type WorkingLearner = MatchableLearner & Record<string, any> & { __pendingNewIndex?: number };
      const workingLearners: WorkingLearner[] = allLearnerDocs.map((l) => {
        const data = l.data() || {};
        const docCohorts = Array.isArray(data.assignedCohortIds)
          ? data.assignedCohortIds.filter(Boolean).map((c: any) => String(c))
          : [];
        const memCohorts = memberCohortsByLearnerId.get(l.id);
        const mergedCohorts = memCohorts
          ? Array.from(new Set([...docCohorts, ...Array.from(memCohorts)]))
          : docCohorts;
        return {
          id: l.id,
          ...data,
          assignedCohortIds: mergedCohorts,
        };
      }) as any;

      type PlannedOp =
        | {
            kind: 'update';
            item: any;
            targetLearner: WorkingLearner;
            matchReason: string;
            inNovDecRegistry: boolean;
          }
        | { kind: 'create'; item: any; newIndex: number; placeholder: WorkingLearner };

      const ops: PlannedOp[] = [];
      const errors: string[] = [];
      let newLearnersNeeded = 0;

      for (let i = 0; i < validItems.length; i++) {
        const item = validItems[i];
        const fullName = String(item.fullName).trim();
        const explicitId = normalizeDigitalIdLookup(item.digitalId || item.learnerId || '');
        const match = findMatchingExistingLearner({
          incoming: {
            fullName,
            digitalId: explicitId || undefined,
            username: item.username ? String(item.username).trim() : undefined,
            schoolName: item.schoolName ? String(item.schoolName).trim() : undefined,
            grade: item.grade ? String(item.grade).trim() : undefined,
            guardianContact: item.guardianContact ? String(item.guardianContact).trim() : undefined,
          },
          existingLearners: workingLearners,
          cohorts: cohortsList,
          targetCohortId: String(cohortId),
        });

        if (match.idConflict && match.matchedLearner) {
          errors.push(
            `Skipped '${fullName}': provided Digital ID '${explicitId}' belongs to existing learner '${match.matchedLearner.fullName}'.`
          );
          continue;
        }

        if (match.matchedLearner) {
          const targetLearner = match.matchedLearner;
          const curCohorts = Array.isArray(targetLearner.assignedCohortIds)
            ? targetLearner.assignedCohortIds
            : [];
          if (!curCohorts.includes(String(cohortId))) {
            targetLearner.assignedCohortIds = [...curCohorts, String(cohortId)];
          }
          ops.push({
            kind: 'update',
            item,
            targetLearner,
            matchReason: match.matchReason,
            inNovDecRegistry: match.inNovDecRegistry,
          });
        } else {
          const newIndex = newLearnersNeeded++;
          const docId = `learner_${Date.now()}_${i}_${crypto.randomBytes(3).toString('hex')}`;
          const placeholder: WorkingLearner = {
            id: docId,
            fullName,
            digitalId: explicitId || '',
            learnerId: explicitId || '',
            username: explicitId || '',
            schoolName: item.schoolName ? String(item.schoolName).trim() : 'Sangurur Comprehensive School',
            grade: item.grade ? String(item.grade).trim() : null,
            guardianContact: item.guardianContact ? String(item.guardianContact).trim() : null,
            assignedCohortIds: [String(cohortId)],
            __pendingNewIndex: newIndex,
          };
          workingLearners.push(placeholder);
          ops.push({
            kind: 'create',
            item,
            newIndex,
            placeholder,
          });
        }
      }

      // Only allocate sequential Digital IDs for brand-new unregistered learners without explicit IDs
      const createOpsWithoutExplicitId = ops.filter(
        (op): op is Extract<PlannedOp, { kind: 'create' }> =>
          op.kind === 'create' && !op.placeholder.digitalId
      );
      const allocatedIds =
        createOpsWithoutExplicitId.length > 0
          ? await allocateDigitalIds(db, createOpsWithoutExplicitId.length)
          : [];
      let allocCursor = 0;

      const resultLearners: any[] = [];
      const createdList: any[] = [];
      const updatedList: any[] = [];
      const validGenders = new Set(['male', 'female', 'other', 'prefer_not_to_say']);

      // Deduplicate sequential updates against the same existing learner within one batch
      const updatedSnapshotsById = new Map<string, WorkingLearner>();

      for (const op of ops) {
        const nowIso = new Date().toISOString();
        const item = op.item;
        const itemSchoolClean = item.schoolName ? String(item.schoolName).trim().slice(0, 128) : '';
        const itemGradeClean = item.grade ? String(item.grade).trim().slice(0, 64) : '';
        const itemGenderClean =
          item.gender && validGenders.has(String(item.gender).trim()) ? String(item.gender).trim() : '';
        const parsedAge =
          item.age !== undefined && item.age !== null && String(item.age).trim() !== ''
            ? Number(item.age)
            : NaN;
        const itemValidAge =
          Number.isFinite(parsedAge) && parsedAge >= 3 && parsedAge <= 25 ? Math.round(parsedAge) : null;
        const itemGuardianClean = item.guardianContact
          ? String(item.guardianContact).trim().slice(0, 64)
          : '';

        if (op.kind === 'create') {
          try {
            const fullName = String(item.fullName).trim();
            const digitalId = op.placeholder.digitalId || allocatedIds[allocCursor++];
            op.placeholder.digitalId = digitalId;
            op.placeholder.learnerId = digitalId;
            op.placeholder.username = digitalId;

            const username = digitalId;
            const learnerId = digitalId;
            const docId = op.placeholder.id;

            const salt = generateSalt();
            const passwordHash = hashPassword(DEFAULT_INITIAL_PASSWORD, salt);

            const normalizedSchool = itemSchoolClean || 'Sangurur Comprehensive School';
            const normalizedGrade = itemGradeClean || null;

            const newLearner = {
              id: docId,
              fullName,
              digitalId,
              learnerId,
              username,
              gender: itemGenderClean || null,
              age: itemValidAge,
              schoolName: normalizedSchool,
              grade: normalizedGrade,
              guardianContact: itemGuardianClean || null,
              assignedCohortIds: [String(cohortId)],
              assignedClassIds: resolvedClassId ? [resolvedClassId] : [],
              levelId: resolvedLevelId,
              levelName: resolvedLevelName,
              classId: resolvedClassId,
              className: resolvedClassName,
              mustChangePassword: true,
              isFirstLogin: true,
              status: 'ACTIVE',
              active: true,
              passwordHash,
              salt,
              createdAt: nowIso,
              updatedAt: nowIso,
            };

            await db.setDoc('learners', docId, newLearner);

            const memberId = `mem_${cohortId}_${docId}`;
            await db.setDoc('cohortMembers', memberId, {
              id: memberId,
              cohortId: String(cohortId),
              learnerId: docId,
              learnerName: fullName,
              learnerCode: digitalId,
              ...(resolvedLevelId ? { levelId: resolvedLevelId, levelName: resolvedLevelName } : {}),
              ...(resolvedClassId ? { classId: resolvedClassId, className: resolvedClassName } : {}),
              joinedAt: nowIso,
              status: 'active',
            });

            updatedSnapshotsById.set(docId, { ...newLearner });

            const publicCreated = {
              ...newLearner,
              passwordHash: undefined,
              salt: undefined,
              initialPassword: DEFAULT_INITIAL_PASSWORD,
              importAction: 'created' as const,
            };
            createdList.push(publicCreated);
            resultLearners.push(publicCreated);
          } catch (err: any) {
            errors.push(`Error registering ${item.fullName}: ${err.message}`);
          }
        } else {
          try {
            const baseLearner = updatedSnapshotsById.get(op.targetLearner.id) || op.targetLearner;
            const constantDigitalId = getConstantDigitalId(baseLearner);
            const existingCohorts: string[] = Array.isArray(baseLearner.assignedCohortIds)
              ? baseLearner.assignedCohortIds.filter(Boolean).map((c: any) => String(c))
              : [];
            const alreadyInTargetCohort = existingCohorts.includes(String(cohortId));
            const mergedCohortIds = Array.from(new Set([...existingCohorts, String(cohortId)])).slice(0, 20);

            const existingClasses: string[] = Array.isArray(baseLearner.assignedClassIds)
              ? baseLearner.assignedClassIds.filter(Boolean).map((c: any) => String(c))
              : [];
            const mergedClassIds = resolvedClassId
              ? Array.from(new Set([...existingClasses, resolvedClassId])).slice(0, 20)
              : existingClasses;

            const mergedSchool =
              itemSchoolClean &&
              (!baseLearner.schoolName ||
                (!areSchoolsSimilar(itemSchoolClean, baseLearner.schoolName) &&
                  itemSchoolClean.toLowerCase() !== 'sangurur comprehensive school'))
                ? itemSchoolClean
                : baseLearner.schoolName || 'Sangurur Comprehensive School';

            const mergedGrade =
              itemGradeClean && (!baseLearner.grade || !areGradesSimilar(itemGradeClean, baseLearner.grade))
                ? itemGradeClean
                : baseLearner.grade || itemGradeClean || null;
            const mergedGender = itemGenderClean || baseLearner.gender || null;
            const mergedAge = itemValidAge !== null ? itemValidAge : baseLearner.age ?? null;
            const mergedGuardian = itemGuardianClean || baseLearner.guardianContact || null;

            const updateFields: Record<string, any> = {
              fullName: baseLearner.fullName || String(item.fullName).trim(),
              schoolName: mergedSchool,
              grade: mergedGrade,
              gender: mergedGender,
              age: mergedAge,
              guardianContact: mergedGuardian,
              assignedCohortIds: mergedCohortIds,
              assignedClassIds: mergedClassIds,
              levelId: resolvedLevelId || baseLearner.levelId || null,
              levelName: resolvedLevelName || baseLearner.levelName || null,
              classId: resolvedClassId || baseLearner.classId || null,
              className: resolvedClassName || baseLearner.className || null,
              status: baseLearner.status === 'INACTIVE' ? 'ACTIVE' : baseLearner.status || 'ACTIVE',
              active: true,
              updatedAt: nowIso,
            };

            await db.updateDoc('learners', baseLearner.id, updateFields);

            const memberId = `mem_${cohortId}_${baseLearner.id}`;
            const existingMem = await db.getDoc('cohortMembers', memberId);
            await db.setDoc('cohortMembers', memberId, {
              id: memberId,
              cohortId: String(cohortId),
              learnerId: baseLearner.id,
              learnerName: updateFields.fullName,
              learnerCode: constantDigitalId,
              ...(updateFields.levelId ? { levelId: updateFields.levelId, levelName: updateFields.levelName } : {}),
              ...(updateFields.classId ? { classId: updateFields.classId, className: updateFields.className } : {}),
              joinedAt: existingMem.exists ? existingMem.data()?.joinedAt || nowIso : nowIso,
              status: 'active',
            });

            const mergedSnapshot: WorkingLearner = {
              ...baseLearner,
              ...updateFields,
              id: baseLearner.id,
              digitalId: constantDigitalId,
              learnerId: String(baseLearner.learnerId || constantDigitalId),
              username: String(baseLearner.username || constantDigitalId),
            };
            updatedSnapshotsById.set(baseLearner.id, mergedSnapshot);

            const importAction = alreadyInTargetCohort ? 'updated_cohort' : 'enrolled_existing';
            const publicUpdated = {
              ...mergedSnapshot,
              passwordHash: undefined,
              salt: undefined,
              importAction,
              matchReason: op.matchReason,
              inNovDecRegistry: op.inNovDecRegistry,
            };
            updatedList.push(publicUpdated);
            resultLearners.push(publicUpdated);
          } catch (err: any) {
            errors.push(`Error updating ${item.fullName}: ${err.message}`);
          }
        }
      }

      const novDecMatchedCount = updatedList.filter((u) => Boolean(u.inNovDecRegistry)).length;

      await writeAuditLog(db, {
        actorId: authTeacher.uid,
        actorName: authTeacher.fullName,
        actorRole: authTeacher.role,
        action: 'BULK_IMPORT_LEARNERS',
        targetEntity: 'cohort',
        targetId: String(cohortId),
        details: `Bulk import into cohort ${cohortId}: ${createdList.length} new learners provisioned${allocatedIds.length > 0 ? ` (${allocatedIds[0]} to ${allocatedIds[allocatedIds.length - 1]})` : ''}, ${updatedList.length} returning learners updated with constant Digital IDs (${novDecMatchedCount} matched in Nov/Dec Bootcamp registry).`,
      });

      return res.json({
        success: true,
        createdCount: createdList.length,
        updatedCount: updatedList.length,
        reusedIdCount: updatedList.length,
        novDecMatchedCount,
        novDecCohortName: novDecCohort?.name || null,
        learners: resultLearners,
        updatedLearners: updatedList,
        errors,
      });
    } catch (err: any) {
      logServerRouteError('Bulk import error', err);
      const formatted = formatServerFirestoreError(err, db, 'Error processing bulk import');
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Teacher Resets Learner Password to Default Password (Authenticated Teacher Only)
  app.post('/api/learners/reset-password', requireTeacherAuth, async (req: AuthenticatedTeacherRequest, res: Response) => {
    const { db } = getServerDbAdapter();
    try {
      if (!db) {
        return res.status(503).json({ error: 'Database service unavailable' });
      }
      const authTeacher = req.authTeacher!;
      const { learnerId } = req.body;
      if (!learnerId) return res.status(400).json({ error: 'Learner ID is required' });

      const snap = await db.getDoc('learners', learnerId);

      if (!snap.exists) {
        return res.status(404).json({ error: 'Learner account not found' });
      }

      const learnerData = snap.data() || {};
      const hasSchoolWideAccess =
        authTeacher.role === 'admin' ||
        authTeacher.role === 'super_admin' ||
        authTeacher.uid === DEFAULT_TEACHER_UID;

      if (!hasSchoolWideAccess) {
        const assignedCohortIds: string[] = Array.isArray(learnerData.assignedCohortIds)
          ? learnerData.assignedCohortIds
          : [];
        const teacherCohorts = await db.queryWhere('cohorts', [['teacherId', '==', authTeacher.uid]]);
        const allowedKeys = new Set<string>();
        teacherCohorts.forEach((c) => {
          allowedKeys.add(c.id);
          if (c.data()?.code) allowedKeys.add(c.data()?.code);
        });
        const ownsAnyLearnerCohort = assignedCohortIds.some((cid) => allowedKeys.has(cid));
        if (!ownsAnyLearnerCohort) {
          return res.status(403).json({ error: 'Access denied: learner is not enrolled in any of your cohorts.' });
        }
      }

      const salt = generateSalt();
      const passwordHash = hashPassword(DEFAULT_INITIAL_PASSWORD, salt);

      const resetTimestamp = Date.now();
      await db.updateDoc('learners', learnerId, {
        passwordHash,
        salt,
        mustChangePassword: true,
        isFirstLogin: true,
        status: 'ACTIVE',
        active: true,
        sessionRevokedAt: resetTimestamp,
        passwordResetAt: resetTimestamp,
        updatedAt: new Date().toISOString(),
      });

      await writeAuditLog(db, {
        actorId: authTeacher.uid,
        actorName: authTeacher.fullName,
        actorRole: authTeacher.role,
        action: 'RESET_LEARNER_PASSWORD',
        targetEntity: 'learner',
        targetId: learnerId,
        details: `Authorised password reset to default '123456789' with mustChangePassword=true for ${learnerData.fullName} (Digital ID: ${learnerData.digitalId || learnerData.learnerId})`,
      });

      return res.json({
        success: true,
        digitalId: learnerData.digitalId || learnerData.learnerId,
        learnerName: learnerData.fullName,
        initialPassword: DEFAULT_INITIAL_PASSWORD,
        message: 'Password reset to default 123456789. Audit log entry recorded.',
      });
    } catch (err: any) {
      const formatted = formatServerFirestoreError(err, db, 'Error resetting password');
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Update Student Details (Authenticated Teacher Only)
  app.post('/api/learners/update', requireTeacherAuth, async (req: AuthenticatedTeacherRequest, res: Response) => {
    const { db } = getServerDbAdapter();
    try {
      if (!db) {
        return res.status(503).json({ error: 'Database service unavailable' });
      }
      const authTeacher = req.authTeacher!;
      const {
        learnerId,
        fullName,
        schoolName,
        grade,
        cohortId,
        assignedCohortIds,
        levelId,
        levelName,
        classId,
        className,
        gender,
        age,
        guardianContact,
        status,
      } = req.body || {};

      const cleanDocId = String(learnerId || '').trim();
      if (!cleanDocId || cleanDocId.length > 128 || !/^[a-zA-Z0-9_\-]+$/.test(cleanDocId)) {
        return res.status(400).json({ error: 'Valid learner document ID is required.' });
      }

      const cleanName = String(fullName || '').trim();
      if (!cleanName || cleanName.length > 128) {
        return res.status(400).json({ error: 'Full name is required and must be under 128 characters.' });
      }

      const snap = await db.getDoc('learners', cleanDocId);
      if (!snap.exists) {
        return res.status(404).json({ error: 'Learner account not found.' });
      }
      const existingLearner = snap.data() || {};

      const hasSchoolWideAccess =
        authTeacher.role === 'admin' ||
        authTeacher.role === 'super_admin' ||
        authTeacher.uid === DEFAULT_TEACHER_UID;

      const existingCohorts: string[] = Array.isArray(existingLearner.assignedCohortIds)
        ? existingLearner.assignedCohortIds.filter(Boolean).map((c: any) => String(c))
        : [];

      let allowedKeys = new Set<string>();
      if (!hasSchoolWideAccess) {
        const teacherCohorts = await db.queryWhere('cohorts', [['teacherId', '==', authTeacher.uid]]);
        teacherCohorts.forEach((c) => {
          allowedKeys.add(c.id);
          if (c.data()?.code) allowedKeys.add(String(c.data()?.code));
        });
        const ownsExisting = existingCohorts.some((cid) => allowedKeys.has(cid));
        if (!ownsExisting) {
          return res.status(403).json({ error: 'Access denied: learner is not enrolled in any of your cohorts.' });
        }
      }

      let targetCohortId = cohortId ? String(cohortId).trim() : existingCohorts[0] || '';
      if (targetCohortId) {
        const targetCohortSnap = await db.getDoc('cohorts', targetCohortId);
        if (!targetCohortSnap.exists) {
          return res.status(404).json({ error: 'Selected cohort was not found.' });
        }
        if (!hasSchoolWideAccess && targetCohortSnap.data()?.teacherId !== authTeacher.uid) {
          return res.status(403).json({ error: 'Access denied: you are not assigned to the selected cohort.' });
        }
      }

      let resolvedLevelId: string | null = levelId ? String(levelId).trim().slice(0, 128) : null;
      let resolvedLevelName: string | null = levelName ? String(levelName).trim().slice(0, 128) : null;
      let resolvedClassId: string | null = classId ? String(classId).trim().slice(0, 128) : null;
      let resolvedClassName: string | null = className ? String(className).trim().slice(0, 128) : null;

      if (resolvedClassId) {
        const classSnap = await db.getDoc('cohortClasses', resolvedClassId);
        if (classSnap.exists) {
          const cls = classSnap.data() || {};
          if (!targetCohortId || cls.cohortId === targetCohortId) {
            resolvedClassId = classSnap.id;
            resolvedClassName = cls.name ? String(cls.name).slice(0, 128) : resolvedClassName;
            resolvedLevelId = cls.levelId ? String(cls.levelId).slice(0, 128) : resolvedLevelId;
            resolvedLevelName = cls.levelName ? String(cls.levelName).slice(0, 128) : resolvedLevelName;
          } else {
            resolvedClassId = null;
            resolvedClassName = null;
            resolvedLevelId = null;
            resolvedLevelName = null;
          }
        }
      }

      const validGenders = new Set(['male', 'female', 'other', 'prefer_not_to_say']);
      const normalizedGender =
        gender && validGenders.has(String(gender).trim()) ? String(gender).trim() : null;

      let normalizedAge: number | null = null;
      if (age !== undefined && age !== null && String(age).trim() !== '') {
        const parsedAge = Number(age);
        if (!Number.isFinite(parsedAge) || parsedAge < 3 || parsedAge > 25) {
          return res.status(400).json({ error: 'Age must be a valid number between 3 and 25.' });
        }
        normalizedAge = Math.round(parsedAge);
      }

      const normalizedSchool =
        schoolName && String(schoolName).trim()
          ? String(schoolName).trim().slice(0, 128)
          : 'Sangurur Comprehensive School';
      const normalizedGrade =
        grade && String(grade).trim() ? String(grade).trim().slice(0, 64) : null;
      const normalizedGuardian =
        guardianContact && String(guardianContact).trim()
          ? String(guardianContact).trim().slice(0, 64)
          : null;

      const validStatuses = new Set(['ACTIVE', 'INACTIVE', 'ARCHIVED']);
      const normalizedStatus =
        status && validStatuses.has(String(status).trim().toUpperCase())
          ? (String(status).trim().toUpperCase() as 'ACTIVE' | 'INACTIVE' | 'ARCHIVED')
          : ((existingLearner.status as 'ACTIVE' | 'INACTIVE' | 'ARCHIVED') || 'ACTIVE');

      // Preserve prior cohort history unless explicit assignedCohortIds list is supplied
      const explicitCohortIds: string[] | null = Array.isArray(assignedCohortIds)
        ? Array.from(
            new Set(assignedCohortIds.filter(Boolean).map((c: any) => String(c).trim()).filter(Boolean))
          )
        : null;

      const updatedAssignedCohortIds = explicitCohortIds
        ? Array.from(
            new Set([...(targetCohortId ? [targetCohortId] : []), ...explicitCohortIds])
          ).slice(0, 20)
        : targetCohortId
        ? Array.from(new Set([targetCohortId, ...existingCohorts])).slice(0, 20)
        : existingCohorts;

      const existingClasses: string[] = Array.isArray(existingLearner.assignedClassIds)
        ? existingLearner.assignedClassIds.filter(Boolean).map((c: any) => String(c))
        : [];
      const updatedAssignedClassIds = resolvedClassId
        ? Array.from(new Set([...existingClasses, resolvedClassId])).slice(0, 20)
        : existingClasses;
      const nowIso = new Date().toISOString();

      const updateFields: Record<string, any> = {
        fullName: cleanName,
        schoolName: normalizedSchool,
        grade: normalizedGrade,
        gender: normalizedGender,
        age: normalizedAge,
        guardianContact: normalizedGuardian,
        assignedCohortIds: updatedAssignedCohortIds,
        assignedClassIds: updatedAssignedClassIds,
        levelId: resolvedLevelId,
        levelName: resolvedLevelName,
        classId: resolvedClassId,
        className: resolvedClassName,
        status: normalizedStatus,
        active: normalizedStatus === 'ACTIVE',
        updatedAt: nowIso,
      };

      await db.updateDoc('learners', cleanDocId, updateFields);

      const digitalId = String(existingLearner.digitalId || existingLearner.learnerId || existingLearner.username || '');
      // Remove cohortMembers only for cohorts explicitly removed via assignedCohortIds
      if (explicitCohortIds) {
        const removedCohorts = existingCohorts.filter((cid) => !updatedAssignedCohortIds.includes(cid));
        for (const remId of removedCohorts) {
          await db.deleteDoc('cohortMembers', `mem_${remId}_${cleanDocId}`).catch(() => {});
        }
      }
      for (const cid of updatedAssignedCohortIds) {
        const memberId = `mem_${cid}_${cleanDocId}`;
        const existingMem = await db.getDoc('cohortMembers', memberId);
        const isPrimary = cid === targetCohortId;
        if (isPrimary || !existingMem.exists) {
          await db.setDoc('cohortMembers', memberId, {
            id: memberId,
            cohortId: cid,
            learnerId: cleanDocId,
            learnerName: cleanName,
            learnerCode: digitalId,
            ...(isPrimary && resolvedLevelId ? { levelId: resolvedLevelId, levelName: resolvedLevelName } : {}),
            ...(isPrimary && resolvedClassId ? { classId: resolvedClassId, className: resolvedClassName } : {}),
            joinedAt: existingMem.exists ? existingMem.data()?.joinedAt || nowIso : nowIso,
            status: 'active',
          });
        }
      }

      await writeAuditLog(db, {
        actorId: authTeacher.uid,
        actorName: authTeacher.fullName,
        actorRole: authTeacher.role,
        action: 'UPDATE_LEARNER',
        targetEntity: 'learner',
        targetId: cleanDocId,
        details: `Updated details for ${cleanName} (${existingLearner.digitalId || existingLearner.learnerId || cleanDocId}) — School: ${normalizedSchool}${normalizedGrade ? `, Grade: ${normalizedGrade}` : ''}, Status: ${normalizedStatus}.`,
      });

      const merged: Record<string, any> = {
        ...existingLearner,
        ...updateFields,
        id: cleanDocId,
      };
      delete merged.passwordHash;
      delete merged.salt;

      return res.json({
        success: true,
        learner: merged,
      });
    } catch (err: any) {
      logServerRouteError('Update learner error', err);
      const formatted = formatServerFirestoreError(err, db, 'Error updating student details');
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Assign One or Multiple Learners to One or Various Cohorts (Authenticated Teacher Only)
  app.post('/api/learners/assign-cohorts', requireTeacherAuth, async (req: AuthenticatedTeacherRequest, res: Response) => {
    const { db } = getServerDbAdapter();
    try {
      if (!db) {
        return res.status(503).json({ error: 'Database service unavailable' });
      }
      const authTeacher = req.authTeacher!;
      const rawLearnerIds = Array.isArray(req.body?.learnerIds) ? req.body.learnerIds : [];
      const rawCohortIds = Array.isArray(req.body?.cohortIds) ? req.body.cohortIds : [];
      const mode: 'add' | 'sync' = req.body?.mode === 'sync' ? 'sync' : 'add';
      const explicitClassId = req.body?.classId ? String(req.body.classId).trim() : '';

      const learnerIds: string[] = Array.from(
        new Set<string>(
          rawLearnerIds.map((v: any) => String(v || '').trim()).filter((id: string) => /^[a-zA-Z0-9_\-]+$/.test(id))
        )
      );
      const cohortIds: string[] = Array.from(
        new Set<string>(
          rawCohortIds.map((v: any) => String(v || '').trim()).filter((id: string) => /^[a-zA-Z0-9_\-]+$/.test(id))
        )
      ).slice(0, 20);

      if (learnerIds.length === 0) {
        return res.status(400).json({ error: 'Select at least one learner.' });
      }
      if (mode === 'add' && cohortIds.length === 0) {
        return res.status(400).json({ error: 'Select at least one target cohort.' });
      }
      if (mode === 'sync' && learnerIds.length > 1) {
        return res.status(400).json({ error: 'Sync mode applies to a single learner at a time.' });
      }

      const hasSchoolWideAccess =
        authTeacher.role === 'admin' ||
        authTeacher.role === 'super_admin' ||
        authTeacher.uid === DEFAULT_TEACHER_UID;

      let teacherOwnedCohortIds = new Set<string>();
      if (!hasSchoolWideAccess) {
        const teacherCohorts = await db.queryWhere('cohorts', [['teacherId', '==', authTeacher.uid]]);
        teacherCohorts.forEach((c) => teacherOwnedCohortIds.add(c.id));
      }

      const cohortSnaps = await Promise.all(cohortIds.map((cid) => db.getDoc('cohorts', cid)));
      for (let i = 0; i < cohortSnaps.length; i++) {
        if (!cohortSnaps[i].exists) {
          return res.status(404).json({ error: `Cohort ${cohortIds[i]} was not found.` });
        }
        if (!hasSchoolWideAccess && cohortSnaps[i].data()?.teacherId !== authTeacher.uid) {
          return res.status(403).json({ error: 'Access denied: you are not assigned to one of the selected cohorts.' });
        }
      }

      const allClassDocs = await getCachedCollectionDocs(db, 'cohortClasses', 800).catch(() => []);
      const classesByCohort = new Map<string, any[]>();
      let explicitClassObj: any | null = null;
      for (const clsDoc of allClassDocs) {
        const clsData = { id: clsDoc.id, ...(clsDoc.data() || {}) } as any;
        const cid = String(clsData.cohortId || '').trim();
        if (!cid) continue;
        if (!classesByCohort.has(cid)) classesByCohort.set(cid, []);
        classesByCohort.get(cid)!.push(clsData);
        if (explicitClassId && clsDoc.id === explicitClassId) {
          explicitClassObj = clsData;
        }
      }

      const nowIso = new Date().toISOString();
      let updatedCount = 0;
      const updatedLearners: Record<string, any>[] = [];

      for (const lid of learnerIds) {
        const lSnap = await db.getDoc('learners', lid);
        if (!lSnap.exists) continue;
        const existingLearner = lSnap.data() || {};
        const existingCohorts: string[] = Array.isArray(existingLearner.assignedCohortIds)
          ? existingLearner.assignedCohortIds.filter(Boolean).map((c: any) => String(c))
          : [];
        const existingClasses: string[] = Array.isArray(existingLearner.assignedClassIds)
          ? existingLearner.assignedClassIds.filter(Boolean).map((c: any) => String(c))
          : [];

        const preservedForeignCohorts =
          mode === 'sync' && !hasSchoolWideAccess
            ? existingCohorts.filter((cid) => !teacherOwnedCohortIds.has(cid))
            : [];

        const nextCohortIds =
          mode === 'sync'
            ? Array.from(new Set([...preservedForeignCohorts, ...cohortIds])).slice(0, 20)
            : Array.from(new Set([...existingCohorts, ...cohortIds])).slice(0, 20);

        const digitalId = String(existingLearner.digitalId || existingLearner.learnerId || existingLearner.username || '');
        const learnerName = String(existingLearner.fullName || 'Learner');
        const learnerGrade = existingLearner.grade ? String(existingLearner.grade) : null;

        const nextClassIdSet = new Set<string>(existingClasses);
        let primaryClassUpdate: { levelId?: string; levelName?: string; classId?: string; className?: string } | null = null;

        if (mode === 'sync') {
          const removedCohorts = existingCohorts.filter(
            (cid) => !nextCohortIds.includes(cid) && (hasSchoolWideAccess || teacherOwnedCohortIds.has(cid))
          );
          for (const remCid of removedCohorts) {
            await db.deleteDoc('cohortMembers', `mem_${remCid}_${lid}`).catch(() => {});
            const clsInRemoved = (classesByCohort.get(remCid) || []).map((c) => c.id);
            clsInRemoved.forEach((cidToRemove) => nextClassIdSet.delete(cidToRemove));
          }
        }

        const cohortsToEnsure = mode === 'sync' ? cohortIds : cohortIds;
        for (const cid of cohortsToEnsure) {
          const classesInCohort = classesByCohort.get(cid) || [];
          const preferredClsId = explicitClassObj && explicitClassObj.cohortId === cid ? explicitClassObj.id : null;
          const matchedCls = matchCohortClassForGrade(learnerGrade, classesInCohort, preferredClsId);

          if (matchedCls) {
            nextClassIdSet.add(matchedCls.id);
            if (!primaryClassUpdate || (explicitClassObj && matchedCls.id === explicitClassObj.id)) {
              primaryClassUpdate = {
                levelId: matchedCls.levelId || undefined,
                levelName: matchedCls.levelName || undefined,
                classId: matchedCls.id,
                className: matchedCls.name,
              };
            }
          }

          const memberId = `mem_${cid}_${lid}`;
          const existingMem = await db.getDoc('cohortMembers', memberId);
          const shouldWriteMem =
            !existingMem.exists ||
            Boolean(preferredClsId) ||
            (matchedCls && !existingMem.data()?.classId);
          if (shouldWriteMem) {
            await db.setDoc('cohortMembers', memberId, {
              id: memberId,
              cohortId: cid,
              learnerId: lid,
              learnerName,
              learnerCode: digitalId,
              ...(matchedCls?.levelId ? { levelId: matchedCls.levelId, levelName: matchedCls.levelName } : {}),
              ...(matchedCls?.id ? { classId: matchedCls.id, className: matchedCls.name } : {}),
              joinedAt: existingMem.exists ? existingMem.data()?.joinedAt || nowIso : nowIso,
              status: 'active',
            });
          }
        }

        const nextClassIds = Array.from(nextClassIdSet).slice(0, 20);
        const cohortsChanged =
          nextCohortIds.length !== existingCohorts.length ||
          nextCohortIds.some((c, idx) => existingCohorts[idx] !== c);
        const classesChanged =
          nextClassIds.length !== existingClasses.length ||
          nextClassIds.some((c, idx) => existingClasses[idx] !== c);

        const updatePayload: Record<string, any> = {
          assignedCohortIds: nextCohortIds,
          assignedClassIds: nextClassIds,
          updatedAt: nowIso,
        };
        if (explicitClassObj && cohortsToEnsure.includes(explicitClassObj.cohortId)) {
          updatePayload.levelId = explicitClassObj.levelId || null;
          updatePayload.levelName = explicitClassObj.levelName || null;
          updatePayload.classId = explicitClassObj.id;
          updatePayload.className = explicitClassObj.name;
        } else if (!existingLearner.classId && primaryClassUpdate?.classId) {
          updatePayload.levelId = primaryClassUpdate.levelId || null;
          updatePayload.levelName = primaryClassUpdate.levelName || null;
          updatePayload.classId = primaryClassUpdate.classId;
          updatePayload.className = primaryClassUpdate.className || null;
        }

        if (cohortsChanged || classesChanged || explicitClassObj) {
          await db.updateDoc('learners', lid, updatePayload);
        }

        updatedCount++;
        const sanitized: Record<string, any> = {
          ...existingLearner,
          ...updatePayload,
          id: lid,
        };
        delete sanitized.passwordHash;
        delete sanitized.salt;
        updatedLearners.push(sanitized);
      }

      await writeAuditLog(db, {
        actorId: authTeacher.uid,
        actorName: authTeacher.fullName,
        actorRole: authTeacher.role,
        action: 'ASSIGN_LEARNER_COHORTS',
        targetEntity: 'cohortMembers',
        targetId: cohortIds.join(',').slice(0, 128) || 'sync',
        details: `${mode === 'sync' ? 'Synced' : 'Added'} ${updatedCount} learner(s) across ${cohortIds.length} cohort(s): ${cohortIds.join(', ')}.`,
      });

      return res.json({
        success: true,
        updatedCount,
        updatedLearners,
      });
    } catch (err: any) {
      logServerRouteError('Assign cohorts error', err);
      const formatted = formatServerFirestoreError(err, db, 'Error assigning learner(s) to cohorts');
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Delete Student Record & Associated Enrollment/Register Data (Authenticated Teacher Only)
  app.post('/api/learners/delete', requireTeacherAuth, async (req: AuthenticatedTeacherRequest, res: Response) => {
    const { db } = getServerDbAdapter();
    try {
      if (!db) {
        return res.status(503).json({ error: 'Database service unavailable' });
      }
      const authTeacher = req.authTeacher!;
      const cleanDocId = String(req.body?.learnerId || '').trim();
      if (!cleanDocId || cleanDocId.length > 128 || !/^[a-zA-Z0-9_\-]+$/.test(cleanDocId)) {
        return res.status(400).json({ error: 'Valid learner document ID is required.' });
      }

      const snap = await db.getDoc('learners', cleanDocId);
      if (!snap.exists) {
        return res.status(404).json({ error: 'Learner account not found.' });
      }
      const existingLearner = snap.data() || {};

      const hasSchoolWideAccess =
        authTeacher.role === 'admin' ||
        authTeacher.role === 'super_admin' ||
        authTeacher.uid === DEFAULT_TEACHER_UID;

      if (!hasSchoolWideAccess) {
        const assignedCohortIds: string[] = Array.isArray(existingLearner.assignedCohortIds)
          ? existingLearner.assignedCohortIds.filter(Boolean).map((c: any) => String(c))
          : [];
        const teacherCohorts = await db.queryWhere('cohorts', [['teacherId', '==', authTeacher.uid]]);
        const allowedKeys = new Set<string>();
        teacherCohorts.forEach((c) => {
          allowedKeys.add(c.id);
          if (c.data()?.code) allowedKeys.add(String(c.data()?.code));
        });
        const ownsAnyLearnerCohort = assignedCohortIds.some((cid) => allowedKeys.has(cid));
        if (!ownsAnyLearnerCohort) {
          return res.status(403).json({ error: 'Access denied: learner is not enrolled in any of your cohorts.' });
        }
      }

      // Clean up related records first, then remove the learner document
      const [memberDocs, registerDocs, feedbackDocs, certDocs, reactionDocs] = await Promise.all([
        db.queryWhere('cohortMembers', [['learnerId', '==', cleanDocId]]).catch(() => []),
        db.queryWhere('dailyRegisters', [['learnerDocId', '==', cleanDocId]]).catch(() => []),
        db.queryWhere('teacherFeedback', [['learnerDocId', '==', cleanDocId]]).catch(() => []),
        db.queryWhere('masteryCertifications', [['learnerId', '==', cleanDocId]]).catch(() => []),
        db.queryWhere('studentReactions', [['learnerDocId', '==', cleanDocId]]).catch(() => []),
      ]);

      await Promise.all([
        ...memberDocs.map((d) => db.deleteDoc('cohortMembers', d.id).catch(() => {})),
        ...registerDocs.map((d) => db.deleteDoc('dailyRegisters', d.id).catch(() => {})),
        ...feedbackDocs.map((d) => db.deleteDoc('teacherFeedback', d.id).catch(() => {})),
        ...certDocs.map((d) => db.deleteDoc('masteryCertifications', d.id).catch(() => {})),
        ...reactionDocs.map((d) => db.deleteDoc('studentReactions', d.id).catch(() => {})),
      ]);

      await db.deleteDoc('learners', cleanDocId);

      await writeAuditLog(db, {
        actorId: authTeacher.uid,
        actorName: authTeacher.fullName,
        actorRole: authTeacher.role,
        action: 'DELETE_LEARNER',
        targetEntity: 'learner',
        targetId: cleanDocId,
        details: `Deleted learner ${existingLearner.fullName || cleanDocId} (${existingLearner.digitalId || existingLearner.learnerId || 'No ID'}, School: ${existingLearner.schoolName || 'Sangurur Comprehensive School'}).`,
      });

      return res.json({
        success: true,
        deletedLearnerId: cleanDocId,
      });
    } catch (err: any) {
      logServerRouteError('Delete learner error', err);
      const formatted = formatServerFirestoreError(err, db, 'Error deleting student record');
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Daily Register Submission (Strictly authenticated learner)
  app.post('/api/attendance/submit', requireLearnerAuth, async (req: AuthenticatedLearnerRequest, res: Response) => {
    const { db } = getServerDbAdapter();
    try {
      if (!db) {
        return res.status(503).json({ error: 'Database service unavailable' });
      }
      const authLearner = req.authLearner;
      if (authLearner.mustChangePassword) {
        return res.status(403).json({ error: 'You must complete your mandatory password change before submitting a register.' });
      }

      const {
        cohortId,
        cohortCode,
        levelId,
        levelName,
        classId,
        className,
        learnerDocId,
        date: requestedDate,
        status,
        didStudy = true,
        nonStudyReason,
        topicId,
        topicTitle,
        topicDescription,
        coveredTopics: rawCoveredTopics,
        learningAreaId,
        learningAreaTitle,
        moduleId,
        moduleTitle,
        understandingLevel,
        reflectionLearned,
        reflectionActivity,
        reflectionDifficult,
        reflectionTeacherExplain,
      } = req.body;

      if (!cohortId || !status) {
        return res.status(400).json({ error: 'Cohort and attendance status are required' });
      }

      if (learnerDocId && learnerDocId !== authLearner.id) {
        return res.status(403).json({ error: 'Cannot submit attendance for another learner.' });
      }

      const nairobiToday = getNairobiDateString();
      const targetDate = requestedDate ? String(requestedDate).trim() : '';

      if (!targetDate) {
        return res.status(400).json({
          error: `Today's attendance marking is disabled. Please select a previous session date before ${nairobiToday}.`,
        });
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
        return res.status(400).json({ error: 'Invalid date format. Expected YYYY-MM-DD.' });
      }
      const [yy, mm, dd] = targetDate.split('-').map(Number);
      const calCheck = new Date(Date.UTC(yy, mm - 1, dd));
      if (
        calCheck.getUTCFullYear() !== yy ||
        calCheck.getUTCMonth() !== mm - 1 ||
        calCheck.getUTCDate() !== dd
      ) {
        return res.status(400).json({ error: `Invalid calendar date: ${targetDate}` });
      }
      if (targetDate >= nairobiToday) {
        return res.status(400).json({
          error: `Today's attendance marking (${nairobiToday}) is disabled. Please select a previous session date before ${nairobiToday}.`,
        });
      }
      if (targetDate < '2020-01-01') {
        return res.status(400).json({ error: 'Selected date is out of valid range.' });
      }

      const isPreviousDay = true;

      const cleanCohortId = String(cohortId).trim();
      const cohortSnap = await db.getDoc('cohorts', cleanCohortId);
      if (!cohortSnap.exists) {
        return res.status(404).json({ error: 'Cohort not found.' });
      }
      const cohortData = cohortSnap.data() || {};
      if (cohortData.status !== 'active') {
        return res.status(403).json({ error: 'Attendance cannot be submitted to an archived or inactive cohort.' });
      }

      const cohortWindow = getCohortTrainingWindow(
        { ...(cohortData as any), id: cleanCohortId },
        nairobiToday
      );
      if (targetDate > cohortWindow.maxAllowedRegisterDate) {
        return res.status(400).json({
          error: cohortWindow.hasEnded
            ? `Training for ${cohortData.name || 'this cohort'} ended on ${cohortWindow.endDate}. Learners can only mark previous registers (${cohortWindow.startDate || 'start'} to ${cohortWindow.endDate}).`
            : `Today's attendance marking (${nairobiToday}) is disabled. Learners can only mark previous registers on or before ${cohortWindow.maxAllowedRegisterDate}.`,
        });
      }
      if (cohortWindow.startDate && targetDate < cohortWindow.startDate) {
        return res.status(400).json({
          error: `Selected date (${targetDate}) is before ${cohortData.name || 'this cohort'} started on ${cohortWindow.startDate}.`,
        });
      }

      const isMember = await isLearnerCohortMember(db, authLearner, cleanCohortId, cohortData);
      if (!isMember) {
        return res.status(403).json({ error: 'Access denied: you are not assigned to this cohort.' });
      }

      const normalizedStatus = String(status).trim().toLowerCase();
      if (!['present', 'late'].includes(normalizedStatus)) {
        return res.status(400).json({ error: 'Learners can only submit Present or Late attendance' });
      }

      const studied = didStudy !== false && didStudy !== 'false';
      const cleanNonStudyReason = !studied
        ? String(nonStudyReason || '').trim().slice(0, 256)
        : null;

      if (!studied && !cleanNonStudyReason) {
        return res.status(400).json({
          error: 'Please select or enter a reason explaining why you did not study (e.g., Power blackout).',
        });
      }

      const validUnderstanding = studied
        ? ['excellent', 'good', 'fair', 'needs_support'].includes(String(understandingLevel || ''))
          ? String(understandingLevel)
          : 'good'
        : null;

      let allowReflections = true;
      try {
        const settSnap = await db.getDoc('schoolSettings', 'school_config');
        if (settSnap.exists && settSnap.data()?.allowLearnerReflections === false) {
          allowReflections = false;
        }
      } catch {
        // default true
      }

      const docId = `reg_${cleanCohortId}_${authLearner.id}_${targetDate}`;
      let resolvedLevelId = levelId ? String(levelId).slice(0, 128) : authLearner.levelId || null;
      let resolvedLevelName = levelName ? String(levelName).slice(0, 128) : authLearner.levelName || null;
      let resolvedClassId = classId ? String(classId).slice(0, 128) : authLearner.classId || null;
      let resolvedClassName = className ? String(className).slice(0, 128) : authLearner.className || null;
      let resolvedTopicId = studied && topicId ? String(topicId).slice(0, 128) : null;
      let resolvedTopicTitle = studied && topicTitle ? String(topicTitle).trim().slice(0, 128) || null : null;
      let resolvedTopicDescription = studied && topicDescription ? String(topicDescription).slice(0, 512) : null;
      let resolvedAreaTitle = studied && learningAreaTitle ? String(learningAreaTitle).slice(0, 128) : null;

      if (!resolvedClassId || !resolvedLevelName || (studied && !resolvedTopicTitle)) {
        try {
          const [ttDocs, levelDocs, classDocs, memSnap] = await Promise.all([
            db.queryWhere('weeklyTimetables', [['cohortId', '==', cleanCohortId]]).catch(() => []),
            db.queryWhere('cohortLevels', [['cohortId', '==', cleanCohortId]]).catch(() => []),
            db.queryWhere('cohortClasses', [['cohortId', '==', cleanCohortId]]).catch(() => []),
            db.getDoc('cohortMembers', `mem_${cleanCohortId}_${authLearner.id}`).catch(() => null),
          ]);
          const cohortLevels = levelDocs.map((d) => ({ ...d.data(), id: d.id })) as any[];
          const cohortClasses = classDocs.map((d) => ({ ...d.data(), id: d.id })) as any[];
          const membership = memSnap && memSnap.exists ? (memSnap.data() as any) : null;
          const cohortObj = { ...(cohortData as any), id: cleanCohortId };
          const { entries, resolution } = filterTimetableEntriesForLearner({
            entries: ttDocs.map((d) => ({ ...d.data(), id: d.id })) as any[],
            learner: authLearner,
            membership,
            cohort: cohortObj,
            levels: cohortLevels,
            classes: cohortClasses,
            preferredClassId: resolvedClassId,
          });
          if (!resolvedClassId && resolution.resolvedClass) {
            resolvedClassId = resolution.resolvedClass.id;
            resolvedClassName = resolvedClassName || resolution.resolvedClass.name || null;
          }
          if (!resolvedLevelId && resolution.resolvedLevel) {
            resolvedLevelId = resolution.resolvedLevel.id;
          }
          if (!resolvedLevelName) {
            resolvedLevelName = resolution.resolvedLevel?.name || membership?.levelName || resolution.tierLabel || null;
          }
          if (!resolvedClassName) {
            resolvedClassName = resolution.resolvedClass?.name || membership?.className || null;
          }
          if (studied && !resolvedTopicTitle) {
            const aligned = retrieveDayTimetableLesson({ entries, dateYmd: targetDate });
            if (aligned.primarySlot) {
              resolvedTopicId = resolvedTopicId || aligned.primarySlot.id;
              resolvedTopicTitle = aligned.primarySlot.topicTitle?.slice(0, 128) || null;
              resolvedAreaTitle = resolvedAreaTitle || aligned.primarySlot.learningArea?.slice(0, 128) || null;
              resolvedTopicDescription =
                resolvedTopicDescription || aligned.primarySlot.practicalActivity?.slice(0, 512) || null;
            }
          }
        } catch {
          // Non-blocking fallback
        }
      }

      const resolvedLearnerCode =
        authLearner.digitalId || authLearner.learnerId || authLearner.username || authLearner.id;
      const resolvedLearnerName = authLearner.fullName || 'Learner';

      const sanitizedCoveredTopics =
        studied && Array.isArray(rawCoveredTopics)
          ? rawCoveredTopics
              .filter((t: any) => t && (t.topicId || t.topicTitle))
              .slice(0, 30)
              .map((t: any) => ({
                topicId: String(t.topicId || `topic_${normalizeTopicKey(t.topicTitle).replace(/\s+/g, '_')}`).slice(0, 128),
                topicTitle: String(t.topicTitle || t.topicId || 'Topic').trim().slice(0, 128),
                learningAreaId: t.learningAreaId ? String(t.learningAreaId).slice(0, 128) : undefined,
                learningAreaTitle: t.learningAreaTitle ? String(t.learningAreaTitle).slice(0, 128) : undefined,
                moduleId: t.moduleId ? String(t.moduleId).slice(0, 128) : undefined,
                moduleTitle: t.moduleTitle ? String(t.moduleTitle).slice(0, 128) : undefined,
                topicDescription: t.topicDescription ? String(t.topicDescription).slice(0, 512) : undefined,
                understandingLevel: ['excellent', 'good', 'fair', 'needs_support'].includes(String(t.understandingLevel || ''))
                  ? String(t.understandingLevel)
                  : validUnderstanding,
              }))
          : [];

      if (studied && sanitizedCoveredTopics.length > 0) {
        resolvedTopicId = resolvedTopicId || sanitizedCoveredTopics[0].topicId;
        resolvedTopicTitle =
          formatCompactTopicTitle(sanitizedCoveredTopics.map((t: any) => t.topicTitle)) || resolvedTopicTitle;
        resolvedAreaTitle =
          resolvedAreaTitle || sanitizedCoveredTopics[0].learningAreaTitle || null;
        resolvedTopicDescription =
          resolvedTopicDescription || sanitizedCoveredTopics[0].topicDescription || null;
      }

      const payload: any = {
        id: docId,
        cohortId: cleanCohortId,
        cohortCode: String(cohortCode || cohortData.code || 'COHORT').slice(0, 64),
        levelId: resolvedLevelId,
        levelName: resolvedLevelName,
        classId: resolvedClassId,
        className: resolvedClassName,
        learnerDocId: authLearner.id,
        learnerId: resolvedLearnerCode,
        learnerName: resolvedLearnerName,
        date: targetDate,
        timestamp: new Date().toISOString(),
        status: normalizedStatus,
        didStudy: studied,
        nonStudyReason: cleanNonStudyReason,
        verificationStatus: 'pending_verification',
        learningAreaId: studied && learningAreaId ? String(learningAreaId).slice(0, 128) : null,
        learningAreaTitle: resolvedAreaTitle,
        moduleId: studied && moduleId ? String(moduleId).slice(0, 128) : null,
        moduleTitle: studied && moduleTitle ? String(moduleTitle).slice(0, 128) : null,
        topicId: resolvedTopicId,
        topicTitle: resolvedTopicTitle,
        topicDescription: resolvedTopicDescription,
        ...(studied && sanitizedCoveredTopics.length > 0 ? { coveredTopics: sanitizedCoveredTopics } : {}),
        understandingLevel: validUnderstanding,
        reflectionLearned: allowReflections && reflectionLearned ? String(reflectionLearned).slice(0, 1024) : null,
        reflectionActivity: allowReflections && reflectionActivity ? String(reflectionActivity).slice(0, 1024) : null,
        reflectionDifficult: allowReflections && reflectionDifficult ? String(reflectionDifficult).slice(0, 1024) : null,
        reflectionTeacherExplain:
          allowReflections && reflectionTeacherExplain ? String(reflectionTeacherExplain).slice(0, 1024) : null,
        correctionHistory: [],
      };

      const txResult = await db.runTransaction(async (tx) => {
        const existingSnap = await tx.get('dailyRegisters', docId);
        if (existingSnap.exists) {
          const existingData = existingSnap.data() || {};
          if (!isPreviousDay) {
            return { conflict: existingData, blocked: false, updated: false, saved: null };
          }
          if (['absent', 'excused'].includes(existingData.status)) {
            return { conflict: existingData, blocked: true, updated: false, saved: null };
          }
          const mergedPrevious = stripUndefinedDeep({
            ...existingData,
            id: docId,
            cohortId: cleanCohortId,
            cohortCode: existingData.cohortCode || payload.cohortCode,
            levelId: existingData.levelId ?? payload.levelId,
            levelName: existingData.levelName ?? payload.levelName,
            classId: existingData.classId ?? payload.classId,
            className: existingData.className ?? payload.className,
            learnerDocId: authLearner.id,
            learnerId: existingData.learnerId || payload.learnerId,
            learnerName: existingData.learnerName || payload.learnerName,
            date: targetDate,
            status: existingData.verificationStatus === 'corrected' ? existingData.status : normalizedStatus,
            didStudy: studied,
            nonStudyReason: cleanNonStudyReason,
            learningAreaId: payload.learningAreaId,
            learningAreaTitle: payload.learningAreaTitle,
            moduleId: payload.moduleId,
            moduleTitle: payload.moduleTitle,
            topicId: payload.topicId,
            topicTitle: payload.topicTitle,
            topicDescription: payload.topicDescription,
            ...(studied && sanitizedCoveredTopics.length > 0
              ? { coveredTopics: sanitizedCoveredTopics }
              : {}),
            understandingLevel: validUnderstanding,
            reflectionLearned: payload.reflectionLearned ?? existingData.reflectionLearned ?? null,
            reflectionActivity: payload.reflectionActivity ?? existingData.reflectionActivity ?? null,
            reflectionDifficult: payload.reflectionDifficult ?? existingData.reflectionDifficult ?? null,
            reflectionTeacherExplain:
              payload.reflectionTeacherExplain ?? existingData.reflectionTeacherExplain ?? null,
            timestamp: existingData.timestamp || new Date().toISOString(),
          });
          tx.set('dailyRegisters', docId, mergedPrevious);
          return { conflict: null, blocked: false, updated: true, saved: mergedPrevious };
        }

        tx.set('dailyRegisters', docId, payload);
        return { conflict: null, blocked: false, updated: false, saved: payload };
      });

      if (txResult.blocked) {
        return res.status(403).json({
          error: `A teacher marked you ${String(txResult.conflict?.status || '').toUpperCase()} on ${targetDate}. Please contact your teacher to correct attendance.`,
        });
      }

      if (isPreviousDay) {
        await writeAuditLog(db, {
          actorId: authLearner.id,
          actorName: resolvedLearnerName,
          actorRole: 'learner',
          action: txResult.updated ? 'LEARNER_UPDATE_PREVIOUS_DAY_REGISTER' : 'LEARNER_SUBMIT_PREVIOUS_DAY_REGISTER',
          targetEntity: 'dailyRegister',
          targetId: docId,
          details: `${txResult.updated ? 'Updated' : 'Submitted'} register for ${targetDate}: status=${txResult.saved.status}, didStudy=${studied}${
            cleanNonStudyReason
              ? `, reason=${cleanNonStudyReason}`
              : `, area=${payload.learningAreaTitle || 'General'}, topic=${payload.topicTitle || 'N/A'}, understanding=${validUnderstanding}`
          }.`,
        });
      }

      return res.json({
        success: true,
        updated: txResult.updated,
        message: txResult.updated
          ? `Previous day (${targetDate}) learning record updated successfully!`
          : `Previous day (${targetDate}) register submitted successfully!`,
        register: txResult.saved,
      });
    } catch (err: any) {
      logServerRouteError('Attendance submit error', err);
      const formatted = formatServerFirestoreError(err, db, 'Failed to submit daily register');
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Learner Syllabus Coverage Check & Update (mark uncovered topics as covered & update register + understanding level)
  app.post('/api/learner/syllabus-coverage', requireLearnerAuth, async (req: AuthenticatedLearnerRequest, res: Response) => {
    const { db } = getServerDbAdapter();
    try {
      if (!db) {
        return res.status(503).json({ error: 'Database service unavailable' });
      }
      const authLearner = req.authLearner;
      if (authLearner.mustChangePassword) {
        return res.status(403).json({ error: 'You must complete your mandatory password change before updating syllabus coverage.' });
      }

      const {
        cohortId,
        date: requestedDate,
        status: requestedStatus = 'present',
        understandingLevel,
        topics: rawTopics,
      } = req.body || {};

      if (!cohortId) {
        return res.status(400).json({ error: 'Cohort ID is required.' });
      }
      if (!Array.isArray(rawTopics) || rawTopics.length === 0) {
        return res.status(400).json({ error: 'Select at least one topic to save as covered.' });
      }
      if (rawTopics.length > 30) {
        return res.status(400).json({ error: 'You can save at most 30 topics per register update.' });
      }

      const validLevels = ['excellent', 'good', 'fair', 'needs_support'];
      const resolvedUnderstanding = validLevels.includes(String(understandingLevel || '').trim())
        ? (String(understandingLevel).trim() as 'excellent' | 'good' | 'fair' | 'needs_support')
        : null;
      if (!resolvedUnderstanding) {
        return res.status(400).json({ error: 'Please select a valid level of understanding (Excellent, Good, Fair, or Needs Support).' });
      }

      const normalizedStatus = ['present', 'late'].includes(String(requestedStatus || '').trim().toLowerCase())
        ? String(requestedStatus).trim().toLowerCase()
        : 'present';

      const nairobiToday = getNairobiDateString();
      const targetDate = requestedDate ? String(requestedDate).trim() : '';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
        return res.status(400).json({ error: 'Please select a valid register date (YYYY-MM-DD).' });
      }
      const [yy, mm, dd] = targetDate.split('-').map(Number);
      const calCheck = new Date(Date.UTC(yy, mm - 1, dd));
      if (
        calCheck.getUTCFullYear() !== yy ||
        calCheck.getUTCMonth() !== mm - 1 ||
        calCheck.getUTCDate() !== dd
      ) {
        return res.status(400).json({ error: `Invalid calendar date: ${targetDate}` });
      }
      if (targetDate >= nairobiToday || targetDate < '2020-01-01') {
        return res.status(400).json({
          error: `Today's attendance marking (${nairobiToday}) is disabled. Please select a previous register date before ${nairobiToday}.`,
        });
      }

      const cleanCohortId = String(cohortId).trim();
      const cohortSnap = await db.getDoc('cohorts', cleanCohortId);
      if (!cohortSnap.exists) {
        return res.status(404).json({ error: 'Cohort not found.' });
      }
      const cohortData = cohortSnap.data() || {};
      if (cohortData.status !== 'active') {
        return res.status(403).json({ error: 'Syllabus coverage cannot be updated on an archived or inactive cohort.' });
      }

      const cohortWindow = getCohortTrainingWindow(
        { ...(cohortData as any), id: cleanCohortId },
        nairobiToday
      );
      if (targetDate > cohortWindow.maxAllowedRegisterDate) {
        return res.status(400).json({
          error: cohortWindow.hasEnded
            ? `Training for ${cohortData.name || 'this cohort'} ended on ${cohortWindow.endDate}. Please choose a register date within the training window (${cohortWindow.startDate || 'start'} to ${cohortWindow.endDate}).`
            : `Today's attendance marking (${nairobiToday}) is disabled. Please choose a register date on or before ${cohortWindow.maxAllowedRegisterDate}.`,
        });
      }
      if (cohortWindow.startDate && targetDate < cohortWindow.startDate) {
        return res.status(400).json({
          error: `Selected date (${targetDate}) is before ${cohortData.name || 'this cohort'} started on ${cohortWindow.startDate}.`,
        });
      }

      const isMember = await isLearnerCohortMember(db, authLearner, cleanCohortId, cohortData);
      if (!isMember) {
        return res.status(403).json({ error: 'Access denied: you are not assigned to this cohort.' });
      }

      const incomingTopics = rawTopics
        .filter((t: any) => t && (t.topicId || t.topicTitle))
        .slice(0, 30)
        .map((t: any) => {
          const cleanTitle = String(t.topicTitle || t.topicId || 'Topic').trim().slice(0, 128);
          const cleanId = String(t.topicId || `topic_${normalizeTopicKey(cleanTitle).replace(/\s+/g, '_')}`).trim().slice(0, 128);
          const itemLevel = validLevels.includes(String(t.understandingLevel || '').trim())
            ? (String(t.understandingLevel).trim() as 'excellent' | 'good' | 'fair' | 'needs_support')
            : resolvedUnderstanding;
          return {
            topicId: cleanId,
            topicTitle: cleanTitle,
            ...(t.learningAreaId ? { learningAreaId: String(t.learningAreaId).slice(0, 128) } : {}),
            ...(t.learningAreaTitle ? { learningAreaTitle: String(t.learningAreaTitle).slice(0, 128) } : {}),
            ...(t.moduleId ? { moduleId: String(t.moduleId).slice(0, 128) } : {}),
            ...(t.moduleTitle ? { moduleTitle: String(t.moduleTitle).slice(0, 128) } : {}),
            ...(t.topicDescription ? { topicDescription: String(t.topicDescription).slice(0, 512) } : {}),
            understandingLevel: itemLevel,
          };
        });

      if (incomingTopics.length === 0) {
        return res.status(400).json({ error: 'Select at least one valid topic to save as covered.' });
      }

      let resolvedLevelId = authLearner.levelId ? String(authLearner.levelId).slice(0, 128) : null;
      let resolvedLevelName = authLearner.levelName ? String(authLearner.levelName).slice(0, 128) : null;
      let resolvedClassId = authLearner.classId ? String(authLearner.classId).slice(0, 128) : null;
      let resolvedClassName = authLearner.className ? String(authLearner.className).slice(0, 128) : null;

      try {
        const [ttDocs, levelDocs, classDocs, memSnap] = await Promise.all([
          db.queryWhere('weeklyTimetables', [['cohortId', '==', cleanCohortId]]).catch(() => []),
          db.queryWhere('cohortLevels', [['cohortId', '==', cleanCohortId]]).catch(() => []),
          db.queryWhere('cohortClasses', [['cohortId', '==', cleanCohortId]]).catch(() => []),
          db.getDoc('cohortMembers', `mem_${cleanCohortId}_${authLearner.id}`).catch(() => null),
        ]);
        const cohortLevels = levelDocs.map((d) => ({ ...d.data(), id: d.id })) as any[];
        const cohortClasses = classDocs.map((d) => ({ ...d.data(), id: d.id })) as any[];
        const membership = memSnap && memSnap.exists ? (memSnap.data() as any) : null;
        const cohortObj = { ...(cohortData as any), id: cleanCohortId };
        const { resolution } = filterTimetableEntriesForLearner({
          entries: ttDocs.map((d) => ({ ...d.data(), id: d.id })) as any[],
          learner: authLearner,
          membership,
          cohort: cohortObj,
          levels: cohortLevels,
          classes: cohortClasses,
          preferredClassId: resolvedClassId,
        });
        if (!resolvedClassId && resolution.resolvedClass) {
          resolvedClassId = resolution.resolvedClass.id;
          resolvedClassName = resolvedClassName || resolution.resolvedClass.name || null;
        }
        if (!resolvedLevelId && resolution.resolvedLevel) {
          resolvedLevelId = resolution.resolvedLevel.id;
        }
        if (!resolvedLevelName) {
          resolvedLevelName = resolution.resolvedLevel?.name || membership?.levelName || resolution.tierLabel || null;
        }
        if (!resolvedClassName) {
          resolvedClassName = resolution.resolvedClass?.name || membership?.className || null;
        }
      } catch {
        // Non-blocking fallback
      }

      const docId = `reg_${cleanCohortId}_${authLearner.id}_${targetDate}`;
      const resolvedLearnerCode =
        authLearner.digitalId || authLearner.learnerId || authLearner.username || authLearner.id;
      const resolvedLearnerName = authLearner.fullName || 'Learner';
      const cohortCodeStr = String(cohortData.code || 'COHORT').slice(0, 64);

      const txResult = await db.runTransaction(async (tx) => {
        const existingSnap = await tx.get('dailyRegisters', docId);
        if (existingSnap.exists) {
          const existingData = (existingSnap.data() || {}) as any;
          if (['absent', 'excused'].includes(existingData.status)) {
            return { blocked: true, updated: false, saved: existingData };
          }

          const existingEntries = getRegisterCoveredTopics({ ...existingData, id: docId });
          const mergedMap = new Map<string, any>();

          for (const ex of existingEntries) {
            const key = ex.topicId ? `id:${ex.topicId}` : `title:${normalizeTopicKey(ex.topicTitle)}`;
            mergedMap.set(key, ex);
          }

          for (const inc of incomingTopics) {
            const idKey = `id:${inc.topicId}`;
            const titleKey = `title:${normalizeTopicKey(inc.topicTitle)}`;
            let existingKey: string | null = null;
            if (mergedMap.has(idKey)) existingKey = idKey;
            else {
              for (const [k, v] of mergedMap.entries()) {
                if (k === titleKey || normalizeTopicKey(v.topicTitle) === normalizeTopicKey(inc.topicTitle)) {
                  existingKey = k;
                  break;
                }
              }
            }
            if (existingKey) {
              const prev = mergedMap.get(existingKey);
              mergedMap.set(existingKey, {
                ...prev,
                ...inc,
                understandingLevel: inc.understandingLevel,
              });
            } else if (mergedMap.size < 30) {
              mergedMap.set(idKey, inc);
            }
          }

          const mergedList = Array.from(mergedMap.values()).slice(0, 30);
          const primaryTopic = incomingTopics[0] || mergedList[0];
          const distinctAreas = Array.from(
            new Set(
              mergedList
                .map((t: any) => String(t.learningAreaTitle || '').trim())
                .filter(Boolean)
            )
          );
          const compactAreaTitle =
            distinctAreas.length === 0
              ? existingData.learningAreaTitle || null
              : distinctAreas.join(', ').slice(0, 128);

          const updatedDoc = stripUndefinedDeep({
            ...existingData,
            id: docId,
            cohortId: cleanCohortId,
            cohortCode: existingData.cohortCode || cohortCodeStr,
            levelId: existingData.levelId ?? resolvedLevelId,
            levelName: existingData.levelName ?? resolvedLevelName,
            classId: existingData.classId ?? resolvedClassId,
            className: existingData.className ?? resolvedClassName,
            learnerDocId: authLearner.id,
            learnerId: existingData.learnerId || resolvedLearnerCode,
            learnerName: existingData.learnerName || resolvedLearnerName,
            date: targetDate,
            status: ['present', 'late'].includes(existingData.status) ? existingData.status : normalizedStatus,
            didStudy: true,
            nonStudyReason: null,
            learningAreaId: existingData.learningAreaId || primaryTopic.learningAreaId || null,
            learningAreaTitle: compactAreaTitle,
            moduleId: existingData.moduleId || primaryTopic.moduleId || null,
            moduleTitle: existingData.moduleTitle || primaryTopic.moduleTitle || null,
            topicId: primaryTopic.topicId,
            topicTitle: formatCompactTopicTitle(mergedList.map((t: any) => t.topicTitle)),
            topicDescription: primaryTopic.topicDescription || existingData.topicDescription || null,
            coveredTopics: mergedList,
            understandingLevel: resolvedUnderstanding,
            timestamp: existingData.timestamp || new Date().toISOString(),
          });

          tx.set('dailyRegisters', docId, updatedDoc);
          return { blocked: false, updated: true, saved: updatedDoc };
        }

        const primaryTopic = incomingTopics[0];
        const distinctAreas = Array.from(
          new Set(
            incomingTopics
              .map((t: any) => String(t.learningAreaTitle || '').trim())
              .filter(Boolean)
          )
        );
        const newDoc = stripUndefinedDeep({
          id: docId,
          cohortId: cleanCohortId,
          cohortCode: cohortCodeStr,
          levelId: resolvedLevelId,
          levelName: resolvedLevelName,
          classId: resolvedClassId,
          className: resolvedClassName,
          learnerDocId: authLearner.id,
          learnerId: resolvedLearnerCode,
          learnerName: resolvedLearnerName,
          date: targetDate,
          timestamp: new Date().toISOString(),
          status: normalizedStatus,
          didStudy: true,
          nonStudyReason: null,
          verificationStatus: 'pending_verification',
          learningAreaId: primaryTopic.learningAreaId || null,
          learningAreaTitle: distinctAreas.length > 0 ? distinctAreas.join(', ').slice(0, 128) : null,
          moduleId: primaryTopic.moduleId || null,
          moduleTitle: primaryTopic.moduleTitle || null,
          topicId: primaryTopic.topicId,
          topicTitle: formatCompactTopicTitle(incomingTopics.map((t: any) => t.topicTitle)),
          topicDescription: primaryTopic.topicDescription || null,
          coveredTopics: incomingTopics,
          understandingLevel: resolvedUnderstanding,
          reflectionLearned: null,
          reflectionActivity: null,
          reflectionDifficult: null,
          reflectionTeacherExplain: null,
          correctionHistory: [],
        });

        tx.set('dailyRegisters', docId, newDoc);
        return { blocked: false, updated: false, saved: newDoc };
      });

      if (txResult.blocked) {
        return res.status(403).json({
          error: `A teacher marked you ${String(txResult.saved?.status || '').toUpperCase()} on ${targetDate}. Contact your teacher to unlock that date before updating syllabus coverage.`,
        });
      }

      await writeAuditLog(db, {
        actorId: authLearner.id,
        actorName: resolvedLearnerName,
        actorRole: 'learner',
        action: 'LEARNER_UPDATE_SYLLABUS_COVERAGE',
        targetEntity: 'dailyRegister',
        targetId: docId,
        details: `${txResult.updated ? 'Updated' : 'Created'} ${targetDate} register with ${incomingTopics.length} covered topic(s) (${incomingTopics
          .map((t: any) => t.topicTitle)
          .slice(0, 5)
          .join(', ')}) and understanding=${resolvedUnderstanding}.`,
      });

      return res.json({
        success: true,
        updated: txResult.updated,
        message: txResult.updated
          ? `Saved ${incomingTopics.length} topic(s) as covered and updated your ${targetDate} register!`
          : `Saved ${incomingTopics.length} topic(s) as covered and created your ${targetDate} register!`,
        register: txResult.saved,
      });
    } catch (err: any) {
      logServerRouteError('Learner syllabus coverage update error', err);
      const formatted = formatServerFirestoreError(err, db, 'Failed to update syllabus coverage');
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Bulk Upload Historical / Previous Dates Attendance Register (Authenticated Teacher Only)
  app.post('/api/attendance/bulk-upload', requireTeacherAuth, async (req: AuthenticatedTeacherRequest, res: Response) => {
    const { db } = getServerDbAdapter();
    try {
      const authTeacher = req.authTeacher!;
      const {
        cohortId,
        entries,
        conflictMode = 'skip',
        sessionLabel,
      } = req.body;

      if (!Array.isArray(entries) || entries.length === 0) {
        return res.status(400).json({ error: 'At least one attendance entry is required for upload.' });
      }

      if (!db) {
        return res.status(503).json({ error: 'Database service unavailable' });
      }

      const [cohortsDocs, learnersDocs] = await Promise.all([
        getCachedCollectionDocs(db, 'cohorts', 300),
        db.getCollectionDocs('learners', 2500),
      ]);

      const cohortsById = new Map<string, any>();
      const cohortsByCode = new Map<string, any>();
      cohortsDocs.forEach((d) => {
        const c: Record<string, any> = { ...d.data(), id: d.id };
        cohortsById.set(d.id, c);
        if (c.code) cohortsByCode.set(String(c.code).trim().toUpperCase(), c);
      });

      const hasSchoolWideAccess =
        authTeacher.role === 'admin' ||
        authTeacher.role === 'super_admin' ||
        authTeacher.uid === DEFAULT_TEACHER_UID;

      const defaultCohort = cohortId ? cohortsById.get(String(cohortId)) : null;
      if (cohortId && !defaultCohort) {
        return res.status(404).json({ error: 'Selected target cohort was not found.' });
      }
      if (defaultCohort && !hasSchoolWideAccess && defaultCohort.teacherId !== authTeacher.uid) {
        return res.status(403).json({ error: 'Access denied: you are not assigned to this cohort.' });
      }

      const learnersList = learnersDocs.map((d) => ({ ...d.data(), id: d.id }));
      const learnersByDigitalId = new Map<string, any>();
      learnersList.forEach((l: any) => {
        const keys = [l.digitalId, l.learnerId, l.username, l.id].filter(Boolean);
        keys.forEach((k) => learnersByDigitalId.set(String(k).trim().toUpperCase(), l));
      });

      const nairobiToday = getNairobiDateString();
      const cleanSessionLabel = sessionLabel ? String(sessionLabel).trim().slice(0, 120) : '';
      const mode: 'skip' | 'overwrite' = conflictMode === 'overwrite' ? 'overwrite' : 'skip';

      let createdCount = 0;
      let updatedCount = 0;
      let skippedCount = 0;
      const errors: string[] = [];
      const skipped: string[] = [];
      const uploadedDates = new Set<string>();

      for (let i = 0; i < entries.length; i++) {
        const item = entries[i];
        const rowNum = item?.rowNumber || i + 1;

        const dateStr = String(item?.date || '').trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
          errors.push(`Row ${rowNum}: Invalid date "${dateStr}". Expected YYYY-MM-DD.`);
          continue;
        }

        const [yy, mm, dd] = dateStr.split('-').map(Number);
        const checkDate = new Date(Date.UTC(yy, mm - 1, dd));
        if (
          checkDate.getUTCFullYear() !== yy ||
          checkDate.getUTCMonth() !== mm - 1 ||
          checkDate.getUTCDate() !== dd
        ) {
          errors.push(`Row ${rowNum}: Non-existent calendar date "${dateStr}".`);
          continue;
        }

        if (dateStr >= nairobiToday) {
          errors.push(`Row ${rowNum}: Today (${nairobiToday}) and future dates are disabled. Only previous session dates before ${nairobiToday} can be uploaded.`);
          continue;
        }

        const status = String(item?.status || '').trim().toLowerCase();
        if (!['present', 'late', 'absent', 'excused'].includes(status)) {
          errors.push(`Row ${rowNum}: Invalid status "${item?.status}".`);
          continue;
        }

        let targetCohort = defaultCohort;
        if (item?.cohortCode) {
          const byCode = cohortsByCode.get(String(item.cohortCode).trim().toUpperCase());
          if (byCode) {
            targetCohort = byCode;
          } else if (!targetCohort) {
            errors.push(`Row ${rowNum}: Cohort code "${item.cohortCode}" was not found.`);
            continue;
          }
        }
        if (!targetCohort) {
          errors.push(`Row ${rowNum}: No target cohort specified.`);
          continue;
        }
        if (!hasSchoolWideAccess && targetCohort.teacherId !== authTeacher.uid) {
          errors.push(`Row ${rowNum}: Access denied for cohort "${targetCohort.code}".`);
          continue;
        }

        const rawId = item?.learnerId ? String(item.learnerId).trim().toUpperCase() : '';
        const rawName = item?.learnerName ? String(item.learnerName).trim().toLowerCase() : '';

        let matchedLearner = rawId ? learnersByDigitalId.get(rawId) : undefined;
        if (!matchedLearner && rawName) {
          matchedLearner =
            learnersList.find(
              (l: any) =>
                String(l.fullName || '').trim().toLowerCase() === rawName &&
                Array.isArray(l.assignedCohortIds) &&
                (l.assignedCohortIds.includes(targetCohort.id) || l.assignedCohortIds.includes(targetCohort.code))
            ) ||
            learnersList.find((l: any) => String(l.fullName || '').trim().toLowerCase() === rawName);
        }

        if (!matchedLearner) {
          errors.push(
            `Row ${rowNum}: Learner "${item?.learnerId || item?.learnerName || 'Unknown'}" was not found in registered learners.`
          );
          continue;
        }

        const docId = `reg_${targetCohort.id}_${matchedLearner.id}_${dateStr}`;
        const existingSnap = await db.getDoc('dailyRegisters', docId);

        const learnerDigitalId = matchedLearner.digitalId || matchedLearner.learnerId;
        const validUnderstanding = ['excellent', 'good', 'fair', 'needs_support'].includes(
          String(item?.understandingLevel || '').trim()
        )
          ? String(item.understandingLevel).trim()
          : null;
        const noteText = item?.teacherNote
          ? String(item.teacherNote).trim().slice(0, 1024)
          : cleanSessionLabel
          ? `Historical Excel Upload (${cleanSessionLabel})`
          : 'Historical Excel Register Upload';
        const topicText = item?.topicTitle
          ? String(item.topicTitle).trim().slice(0, 128)
          : cleanSessionLabel || null;

        if (existingSnap.exists) {
          if (mode === 'skip') {
            skippedCount++;
            skipped.push(`Row ${rowNum}: ${matchedLearner.fullName} (${dateStr}) already exists`);
            continue;
          }

          const existingData = existingSnap.data() || {};
          const prevHistory = Array.isArray(existingData.correctionHistory) ? existingData.correctionHistory : [];
          const correctionEntry = {
            correctedBy: authTeacher.uid,
            correctedByName: authTeacher.fullName,
            timestamp: new Date().toISOString(),
            previousStatus: existingData.status,
            newStatus: status,
            reason: noteText,
          };

          await db.updateDoc('dailyRegisters', docId, {
            cohortId: targetCohort.id,
            cohortCode: targetCohort.code || 'COHORT',
            learnerDocId: matchedLearner.id,
            learnerId: learnerDigitalId,
            learnerName: matchedLearner.fullName,
            date: dateStr,
            status,
            verificationStatus: 'corrected',
            topicTitle: topicText ?? existingData.topicTitle ?? null,
            understandingLevel: validUnderstanding ?? existingData.understandingLevel ?? null,
            teacherNote: noteText,
            reviewedBy: authTeacher.uid,
            reviewedAt: new Date().toISOString(),
            correctionHistory: [...prevHistory, correctionEntry],
          });

          updatedCount++;
          uploadedDates.add(dateStr);
        } else {
          await db.setDoc('dailyRegisters', docId, {
            id: docId,
            cohortId: targetCohort.id,
            cohortCode: targetCohort.code || 'COHORT',
            learnerDocId: matchedLearner.id,
            learnerId: learnerDigitalId,
            learnerName: matchedLearner.fullName,
            date: dateStr,
            timestamp: `${dateStr}T08:00:00+03:00`,
            status,
            verificationStatus: 'verified',
            topicTitle: topicText,
            understandingLevel: validUnderstanding,
            teacherNote: noteText,
            reviewedBy: authTeacher.uid,
            reviewedAt: new Date().toISOString(),
            correctionHistory: [],
          });

          createdCount++;
          uploadedDates.add(dateStr);
        }
      }

      const sortedDates = Array.from(uploadedDates).sort();
      const dateSpan =
        sortedDates.length > 0
          ? sortedDates.length === 1
            ? sortedDates[0]
            : `${sortedDates[0]} to ${sortedDates[sortedDates.length - 1]}`
          : 'none';

      if (createdCount > 0 || updatedCount > 0) {
        await writeAuditLog(db, {
          actorId: authTeacher.uid,
          actorName: authTeacher.fullName,
          actorRole: authTeacher.role,
          action: 'BULK_UPLOAD_HISTORICAL_REGISTER',
          targetEntity: 'dailyRegister',
          targetId: defaultCohort?.id || 'multi_cohort',
          details: `Uploaded previous dates Excel register${cleanSessionLabel ? ` (${cleanSessionLabel})` : ''}: ${createdCount} created, ${updatedCount} updated, ${skippedCount} skipped. Dates: ${dateSpan}.`,
        });
      }

      return res.json({
        success: true,
        createdCount,
        updatedCount,
        skippedCount,
        failedCount: errors.length,
        errors,
        skipped,
        uploadedDates: sortedDates,
      });
    } catch (err: any) {
      logServerRouteError('Historical attendance upload error', err);
      const formatted = formatServerFirestoreError(err, db, 'Failed to upload historical attendance register');
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Verify Student Daily Register (Authenticated Teacher / Admin Only)
  app.post('/api/attendance/verify', requireTeacherAuth, async (req: AuthenticatedTeacherRequest, res: Response) => {
    const { db } = getServerDbAdapter();
    try {
      if (!db) {
        return res.status(503).json({ error: 'Database service unavailable' });
      }
      const authTeacher = req.authTeacher!;
      const registerId = String(req.body?.registerId || '').trim();
      if (!registerId) {
        return res.status(400).json({ error: 'Register ID is required.' });
      }

      const regSnap = await db.getDoc('dailyRegisters', registerId);
      if (!regSnap.exists) {
        return res.status(404).json({ error: 'Daily register entry was not found.' });
      }

      const existingData = regSnap.data() || {};
      const hasSchoolWideAccess =
        authTeacher.role === 'admin' ||
        authTeacher.role === 'super_admin' ||
        authTeacher.uid === DEFAULT_TEACHER_UID;

      if (!hasSchoolWideAccess && existingData.cohortId) {
        const cohortSnap = await db.getDoc('cohorts', String(existingData.cohortId));
        if (!cohortSnap.exists || cohortSnap.data()?.teacherId !== authTeacher.uid) {
          return res.status(403).json({ error: 'Access denied: you are not assigned to this cohort.' });
        }
      }

      const reviewedAt = new Date().toISOString();
      await db.updateDoc('dailyRegisters', registerId, {
        verificationStatus: 'verified',
        reviewedBy: authTeacher.uid,
        reviewedAt,
      });

      await writeAuditLog(db, {
        actorId: authTeacher.uid,
        actorName: authTeacher.fullName,
        actorRole: authTeacher.role,
        action: 'VERIFY_ATTENDANCE',
        targetEntity: 'dailyRegister',
        targetId: registerId,
        details: `Verified daily register for ${existingData.learnerName || existingData.learnerId || registerId} (${existingData.date || ''}).`,
      });

      return res.json({
        success: true,
        register: {
          ...existingData,
          id: registerId,
          verificationStatus: 'verified',
          reviewedBy: authTeacher.uid,
          reviewedAt,
        },
      });
    } catch (err: any) {
      logServerRouteError('Verify register error', err);
      const formatted = formatServerFirestoreError(err, db, 'Failed to verify student register');
      return res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  // Correct Student Daily Register with Audit Trail (Authenticated Teacher / Admin Only)
  app.post('/api/attendance/correct', requireTeacherAuth, async (req: AuthenticatedTeacherRequest, res: Response) => {
    const { db } = getServerDbAdapter();
    try {
      if (!db) {
        return res.status(503).json({ error: 'Database service unavailable' });
      }
      const authTeacher = req.authTeacher!;
      const registerId = String(req.body?.registerId || '').trim();
      const newStatus = String(req.body?.newStatus || '').trim().toLowerCase();
      const reason = String(req.body?.reason || '').trim().slice(0, 1024);
      const hasDidStudyParam = req.body?.didStudy !== undefined;
      const didStudyValue = req.body?.didStudy === false || req.body?.didStudy === 'false' ? false : true;
      const rawNonStudyReason = req.body?.nonStudyReason !== undefined && req.body?.nonStudyReason !== null
        ? String(req.body.nonStudyReason).trim().slice(0, 256)
        : '';

      if (!registerId || !reason) {
        return res.status(400).json({ error: 'Register ID and correction reason are required.' });
      }
      if (!['present', 'late', 'absent', 'excused'].includes(newStatus)) {
        return res.status(400).json({ error: 'Invalid attendance status.' });
      }
      if (hasDidStudyParam && !didStudyValue && !rawNonStudyReason) {
        return res.status(400).json({ error: 'Please state the reason why the learner did not study.' });
      }

      const regSnap = await db.getDoc('dailyRegisters', registerId);
      if (!regSnap.exists) {
        return res.status(404).json({ error: 'Daily register entry was not found.' });
      }

      const existingData = regSnap.data() || {};
      const hasSchoolWideAccess =
        authTeacher.role === 'admin' ||
        authTeacher.role === 'super_admin' ||
        authTeacher.uid === DEFAULT_TEACHER_UID;

      if (!hasSchoolWideAccess && existingData.cohortId) {
        const cohortSnap = await db.getDoc('cohorts', String(existingData.cohortId));
        if (!cohortSnap.exists || cohortSnap.data()?.teacherId !== authTeacher.uid) {
          return res.status(403).json({ error: 'Access denied: you are not assigned to this cohort.' });
        }
      }

      const reviewedAt = new Date().toISOString();
      const prevHistory = Array.isArray(existingData.correctionHistory) ? existingData.correctionHistory : [];
      const correctionEntry = {
        correctedBy: authTeacher.uid,
        correctedByName: authTeacher.fullName,
        timestamp: reviewedAt,
        previousStatus: existingData.status || 'present',
        newStatus,
        reason,
      };
      const nextHistory = [...prevHistory, correctionEntry];

      const updatePayload: Record<string, any> = {
        status: newStatus,
        verificationStatus: 'corrected',
        teacherNote: reason,
        reviewedBy: authTeacher.uid,
        reviewedAt,
        correctionHistory: nextHistory,
      };

      if (hasDidStudyParam) {
        if (newStatus === 'absent' || newStatus === 'excused') {
          updatePayload.didStudy = null;
          updatePayload.nonStudyReason = null;
        } else {
          updatePayload.didStudy = didStudyValue;
          updatePayload.nonStudyReason = didStudyValue ? null : rawNonStudyReason;
        }
      }

      await db.updateDoc('dailyRegisters', registerId, updatePayload);

      await writeAuditLog(db, {
        actorId: authTeacher.uid,
        actorName: authTeacher.fullName,
        actorRole: authTeacher.role,
        action: 'CORRECT_ATTENDANCE',
        targetEntity: 'dailyRegister',
        targetId: registerId,
        details: `Corrected status for ${existingData.learnerName || registerId} on ${existingData.date || ''} from ${existingData.status} to ${newStatus}${
          hasDidStudyParam && !didStudyValue ? ` (Did Not Study: ${rawNonStudyReason})` : ''
        }. Reason: ${reason}`,
      });

      return res.json({
        success: true,
        register: {
          ...existingData,
          id: registerId,
          ...updatePayload,
        },
      });
    } catch (err: any) {
      logServerRouteError('Correct attendance error', err);
      const formatted = formatServerFirestoreError(err, db, 'Failed to correct student register');
      return res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  // Mark Single Learner Attendance (Absent, Excused, or Present — Did Not Study) (Authenticated Teacher / Admin Only)
  app.post('/api/attendance/mark', requireTeacherAuth, async (req: AuthenticatedTeacherRequest, res: Response) => {
    const { db } = getServerDbAdapter();
    try {
      if (!db) {
        return res.status(503).json({ error: 'Database service unavailable' });
      }
      const authTeacher = req.authTeacher!;
      const {
        cohortId,
        cohortCode,
        learnerDocId,
        learnerId,
        learnerName,
        date,
        status,
        didStudy,
        nonStudyReason,
        understandingLevel,
        reason,
      } = req.body || {};

      const cleanCohortId = String(cohortId || '').trim();
      const cleanLearnerDocId = String(learnerDocId || '').trim();
      const cleanDate = String(date || '').trim();
      const cleanStatus = String(status || '').trim().toLowerCase();
      const isNonStudy = didStudy === false || didStudy === 'false';
      const cleanNonStudyReason = isNonStudy
        ? String(nonStudyReason || reason || '').trim().slice(0, 256)
        : null;
      const rawUnderstanding = String(understandingLevel || '').trim();
      const validUnderstanding = ['excellent', 'good', 'fair', 'needs_support'].includes(rawUnderstanding)
        ? rawUnderstanding
        : null;

      if (!cleanCohortId || !cleanLearnerDocId || !cleanDate || !['present', 'late', 'absent', 'excused'].includes(cleanStatus)) {
        return res.status(400).json({ error: 'Cohort, learner, date, and valid status are required.' });
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
        return res.status(400).json({ error: 'Invalid date format. Expected YYYY-MM-DD.' });
      }
      const nairobiTodayMark = getNairobiDateString();
      if (cleanDate >= nairobiTodayMark) {
        return res.status(400).json({ error: `Today's attendance marking (${nairobiTodayMark}) is disabled. Choose a previous date before ${nairobiTodayMark}.` });
      }
      if (isNonStudy && !cleanNonStudyReason) {
        return res.status(400).json({ error: 'Please state the reason why the learner did not study (e.g., Power blackout or other reason).' });
      }

      const cohortSnap = await db.getDoc('cohorts', cleanCohortId);
      if (!cohortSnap.exists) {
        return res.status(404).json({ error: 'Selected cohort was not found.' });
      }
      const hasSchoolWideAccess =
        authTeacher.role === 'admin' ||
        authTeacher.role === 'super_admin' ||
        authTeacher.uid === DEFAULT_TEACHER_UID;
      if (!hasSchoolWideAccess && cohortSnap.data()?.teacherId !== authTeacher.uid) {
        return res.status(403).json({ error: 'Access denied: you are not assigned to this cohort.' });
      }

      const docId = `reg_${cleanCohortId}_${cleanLearnerDocId}_${cleanDate}`;
      const existingSnap = await db.getDoc('dailyRegisters', docId);
      if (existingSnap.exists) {
        return res.status(409).json({
          error: `An attendance entry for ${learnerName || cleanLearnerDocId} on ${cleanDate} already exists (${existingSnap.data()?.status}). Use "Correct" to modify it with an audit trail.`,
        });
      }

      const reviewedAt = new Date().toISOString();
      const noteText = reason
        ? String(reason).trim().slice(0, 1024)
        : isNonStudy
        ? `Present — Did not study (${cleanNonStudyReason})`
        : `Marked ${cleanStatus} by teacher`;

      const record: Record<string, any> = {
        id: docId,
        cohortId: cleanCohortId,
        cohortCode: String(cohortCode || cohortSnap.data()?.code || 'COHORT').slice(0, 64),
        learnerDocId: cleanLearnerDocId,
        learnerId: String(learnerId || cleanLearnerDocId).slice(0, 64),
        learnerName: String(learnerName || 'Learner').slice(0, 128),
        date: cleanDate,
        timestamp: `${cleanDate}T08:00:00+03:00`,
        status: cleanStatus,
        verificationStatus: 'verified',
        teacherNote: noteText,
        reviewedBy: authTeacher.uid,
        reviewedAt,
        correctionHistory: [],
      };

      const isStudyStatus = cleanStatus === 'present' || cleanStatus === 'late';
      if (isStudyStatus) {
        record.didStudy = !isNonStudy;
        if (isNonStudy) {
          record.nonStudyReason = cleanNonStudyReason;
        } else if (validUnderstanding) {
          record.understandingLevel = validUnderstanding;
        }
      }

      // Auto-align education level, class, and day's timetable lesson for this learner
      try {
        const [learnerSnap, memSnap, ttDocs, levelDocs, classDocs] = await Promise.all([
          db.getDoc('learners', cleanLearnerDocId).catch(() => null),
          db.getDoc('cohortMembers', `mem_${cleanCohortId}_${cleanLearnerDocId}`).catch(() => null),
          isStudyStatus && !isNonStudy
            ? db.queryWhere('weeklyTimetables', [['cohortId', '==', cleanCohortId]]).catch(() => [])
            : Promise.resolve([]),
          db.queryWhere('cohortLevels', [['cohortId', '==', cleanCohortId]]).catch(() => []),
          db.queryWhere('cohortClasses', [['cohortId', '==', cleanCohortId]]).catch(() => []),
        ]);
        const learnerData = learnerSnap && learnerSnap.exists ? { ...(learnerSnap.data() || {}), id: cleanLearnerDocId } : null;
        const membership = memSnap && memSnap.exists ? (memSnap.data() as any) : null;
        if (learnerData) {
          const cohortObj = { ...(cohortSnap.data() || {}), id: cleanCohortId } as any;
          const cohortLevels = levelDocs.map((d) => ({ ...d.data(), id: d.id })) as any[];
          const cohortClasses = classDocs.map((d) => ({ ...d.data(), id: d.id })) as any[];
          const { entries, resolution } = filterTimetableEntriesForLearner({
            entries: ttDocs.map((d) => ({ ...d.data(), id: d.id })) as any[],
            learner: learnerData as any,
            membership,
            cohort: cohortObj,
            levels: cohortLevels,
            classes: cohortClasses,
          });
          record.levelId = resolution.resolvedLevel?.id || membership?.levelId || (learnerData as any).levelId || null;
          record.levelName =
            resolution.resolvedLevel?.name || membership?.levelName || (learnerData as any).levelName || resolution.tierLabel || null;
          record.classId = resolution.resolvedClass?.id || membership?.classId || (learnerData as any).classId || null;
          record.className =
            resolution.resolvedClass?.name || membership?.className || (learnerData as any).className || resolution.tierLabel || null;

          if (isStudyStatus && !isNonStudy) {
            const aligned = retrieveDayTimetableLesson({ entries, dateYmd: cleanDate });
            if (aligned.primarySlot) {
              const slotTopicId = String(aligned.primarySlot.curriculumTopicId || aligned.primarySlot.id || '').slice(0, 128) || null;
              const slotTopicTitle = aligned.primarySlot.topicTitle?.slice(0, 128) || null;
              const slotAreaTitle = aligned.primarySlot.learningArea?.slice(0, 128) || null;
              const slotDesc = aligned.primarySlot.practicalActivity?.slice(0, 512) || null;
              record.topicId = slotTopicId;
              record.topicTitle = slotTopicTitle;
              record.learningAreaTitle = slotAreaTitle;
              record.topicDescription = slotDesc;
              if (aligned.matchedWeek) {
                record.moduleId = aligned.matchedWeek.id;
                record.moduleTitle = `Week ${aligned.matchedWeek.weekNumber || 1}: ${aligned.primarySlot.dayOfWeek || aligned.weekday}${
                  aligned.primarySlot.timeSlot ? ` (${aligned.primarySlot.timeSlot})` : ''
                }`.slice(0, 128);
              }
              if (slotTopicId && slotTopicTitle) {
                record.coveredTopics = [
                  {
                    topicId: slotTopicId,
                    topicTitle: slotTopicTitle,
                    learningAreaTitle: slotAreaTitle,
                    moduleId: record.moduleId || null,
                    moduleTitle: record.moduleTitle || null,
                    topicDescription: slotDesc,
                    understandingLevel: validUnderstanding,
                  },
                ];
              }
            }
          }
        }
      } catch {
        // Non-blocking auto-alignment fallback
      }

      await db.setDoc('dailyRegisters', docId, record);

      await writeAuditLog(db, {
        actorId: authTeacher.uid,
        actorName: authTeacher.fullName,
        actorRole: authTeacher.role,
        action: 'TEACHER_MARK_ATTENDANCE',
        targetEntity: 'dailyRegister',
        targetId: docId,
        details: `Teacher marked ${record.learnerName} (${record.learnerId}) as ${cleanStatus}${
          isNonStudy ? ` (Did Not Study: ${cleanNonStudyReason})` : ''
        } for ${cleanDate}. Note: ${noteText}`,
      });

      return res.json({ success: true, register: record });
    } catch (err: any) {
      logServerRouteError('Mark attendance error', err);
      const formatted = formatServerFirestoreError(err, db, 'Failed to record teacher attendance entry');
      return res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  // Mark Whole Cohort Register at Once (Authenticated Teacher / Admin Only)
  app.post('/api/attendance/mark-batch', requireTeacherAuth, async (req: AuthenticatedTeacherRequest, res: Response) => {
    const { db } = getServerDbAdapter();
    try {
      if (!db) {
        return res.status(503).json({ error: 'Database service unavailable' });
      }
      const authTeacher = req.authTeacher!;
      const { cohortId, date, topicTitle, conflictMode, defaultNonStudyReason, entries } = req.body || {};

      const cleanCohortId = String(cohortId || '').trim();
      const cleanDate = String(date || '').trim();
      const cleanTopic = topicTitle ? String(topicTitle).trim().slice(0, 128) : null;
      const cleanDefaultNonStudyReason = defaultNonStudyReason
        ? String(defaultNonStudyReason).trim().slice(0, 256)
        : '';
      const mode: 'skip' | 'overwrite' = conflictMode === 'overwrite' ? 'overwrite' : 'skip';

      if (!cleanCohortId || !cleanDate || !Array.isArray(entries) || entries.length === 0) {
        return res.status(400).json({ error: 'Cohort, date, and at least one learner entry are required.' });
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
        return res.status(400).json({ error: 'Invalid date format. Expected YYYY-MM-DD.' });
      }
      const nairobiToday = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Africa/Nairobi',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());
      if (cleanDate >= nairobiToday) {
        return res.status(400).json({ error: `Today's attendance marking (${nairobiToday}) is disabled. Choose a previous session date before ${nairobiToday}.` });
      }
      if (entries.length > 500) {
        return res.status(400).json({ error: 'Batch register limit is 500 learners per submission.' });
      }

      const cohortSnap = await db.getDoc('cohorts', cleanCohortId);
      if (!cohortSnap.exists) {
        return res.status(404).json({ error: 'Selected cohort was not found.' });
      }
      const cohortData = cohortSnap.data() || {};
      const hasSchoolWideAccess =
        authTeacher.role === 'admin' ||
        authTeacher.role === 'super_admin' ||
        authTeacher.uid === DEFAULT_TEACHER_UID;
      if (!hasSchoolWideAccess && cohortData.teacherId !== authTeacher.uid) {
        return res.status(403).json({ error: 'Access denied: you are not assigned to this cohort.' });
      }

      const [learnersDocs, memberDocs, ttDocs, levelDocs, classDocs, existingRegDocs] = await Promise.all([
        db.queryWhere('learners', [['assignedCohortIds', 'array-contains', cleanCohortId]], 2000),
        db.queryWhere('cohortMembers', [['cohortId', '==', cleanCohortId]], 2000).catch(() => []),
        db.queryWhere('weeklyTimetables', [['cohortId', '==', cleanCohortId]], 500).catch(() => []),
        db.queryWhere('cohortLevels', [['cohortId', '==', cleanCohortId]], 100).catch(() => []),
        db.queryWhere('cohortClasses', [['cohortId', '==', cleanCohortId]], 150).catch(() => []),
        db.queryWhere('dailyRegisters', [['cohortId', '==', cleanCohortId], ['date', '==', cleanDate]], 2000).catch(() => []),
      ]);
      const existingByDocId = new Map<string, any>();
      const existingByLearnerId = new Map<string, { id: string; data: any }>();
      existingRegDocs.forEach((d) => {
        const data = d.data() || {};
        existingByDocId.set(d.id, data);
        if (data.learnerDocId) {
          existingByLearnerId.set(String(data.learnerDocId), { id: d.id, data });
        }
      });
      const learnersById = new Map<string, any>();
      learnersDocs.forEach((d) => {
        learnersById.set(d.id, { ...d.data(), id: d.id });
      });
      // Fetch any targeted entry learner who was linked via cohortMembers without assignedCohortIds
      const missingIds = Array.from(
        new Set(entries.map((e: any) => String(e?.learnerDocId || '').trim()).filter((id: string) => id && !learnersById.has(id)))
      );
      if (missingIds.length > 0) {
        const extraSnaps = await Promise.all(missingIds.map((id) => db.getDoc('learners', id).catch(() => null)));
        extraSnaps.forEach((s) => {
          if (s?.exists) learnersById.set(s.id, { ...(s.data() || {}), id: s.id });
        });
      }
      const memberByLearnerId = new Map<string, any>();
      memberDocs.forEach((d) => {
        const md = d.data() || {};
        if (md.learnerId && md.status !== 'removed') {
          memberByLearnerId.set(String(md.learnerId), md);
        }
      });
      const allCohortTimetables = ttDocs.map((d) => ({ ...d.data(), id: d.id })) as any[];
      const cohortLevels = levelDocs.map((d) => ({ ...d.data(), id: d.id })) as any[];
      const cohortClasses = classDocs.map((d) => ({ ...d.data(), id: d.id })) as any[];
      const cohortObj = { ...(cohortData as any), id: cleanCohortId };

      const cohortCode = String(cohortData.code || 'COHORT').slice(0, 64);
      let createdCount = 0;
      let updatedCount = 0;
      let skippedCount = 0;
      let nonStudyCount = 0;
      const understandingCounts: Record<string, number> = {
        excellent: 0,
        good: 0,
        fair: 0,
        needs_support: 0,
      };
      const errors: string[] = [];
      const nowIso = new Date().toISOString();
      const pendingWrites: Array<{ mode: 'set' | 'update'; docId: string; data: Record<string, any> }> = [];

      for (let i = 0; i < entries.length; i++) {
        const item = entries[i];
        const learnerDocId = String(item?.learnerDocId || '').trim();
        const status = String(item?.status || '').trim().toLowerCase();

        if (!learnerDocId || !['present', 'late', 'absent', 'excused'].includes(status)) {
          errors.push(`Entry ${i + 1}: Invalid learner ID or attendance status.`);
          continue;
        }

        const entryDidStudy =
          status === 'absent' || status === 'excused'
            ? true
            : !(item?.didStudy === false || item?.didStudy === 'false');
        const entryNonStudyReason = !entryDidStudy
          ? String(item?.nonStudyReason || cleanDefaultNonStudyReason || '').trim().slice(0, 256)
          : null;
        const rawUnderstanding = String(item?.understandingLevel || '').trim();
        const validUnderstanding = ['excellent', 'good', 'fair', 'needs_support'].includes(rawUnderstanding)
          ? rawUnderstanding
          : null;

        if (!entryDidStudy && !entryNonStudyReason) {
          errors.push(`Entry ${i + 1}: Please state the reason why the learner did not study.`);
          continue;
        }

        const learner = learnersById.get(learnerDocId);
        if (!learner) {
          errors.push(`Entry ${i + 1}: Learner record "${learnerDocId}" was not found.`);
          continue;
        }

        const learnerDigitalId = String(learner.digitalId || learner.learnerId || learnerDocId).slice(0, 64);
        const learnerName = String(learner.fullName || 'Learner').slice(0, 128);
        const noteText = item?.teacherNote
          ? String(item.teacherNote).trim().slice(0, 1024)
          : !entryDidStudy
          ? `Teacher marked ${status} — Did not study (${entryNonStudyReason})`
          : `Teacher marked ${status} (Batch Roll Call)`;

        // Automatically detect this learner's cohort level, class, & day's timetable lesson
        const membership = memberByLearnerId.get(learnerDocId) || null;
        const { entries: learnerTtEntries, resolution } = filterTimetableEntriesForLearner({
          entries: allCohortTimetables,
          learner,
          membership,
          cohort: cohortObj,
          levels: cohortLevels,
          classes: cohortClasses,
        });
        const alignedDay = retrieveDayTimetableLesson({
          entries: learnerTtEntries,
          dateYmd: cleanDate,
        });
        const autoSlot = alignedDay.primarySlot;
        const resolvedLevelId = resolution.resolvedLevel?.id || membership?.levelId || learner.levelId || null;
        const resolvedLevelName =
          resolution.resolvedLevel?.name || membership?.levelName || learner.levelName || resolution.tierLabel || null;
        const resolvedClassId = resolution.resolvedClass?.id || membership?.classId || learner.classId || null;
        const resolvedClassName =
          resolution.resolvedClass?.name || membership?.className || learner.className || resolution.tierLabel || null;

        const defaultDocId = `reg_${cleanCohortId}_${learnerDocId}_${cleanDate}`;
        const existingMatch = existingByDocId.has(defaultDocId)
          ? { id: defaultDocId, data: existingByDocId.get(defaultDocId) }
          : existingByLearnerId.get(learnerDocId) || null;

        if (existingMatch) {
          if (mode === 'skip') {
            skippedCount++;
            continue;
          }
          const docId = existingMatch.id;
          const existingData = existingMatch.data || {};
          const prevHistory = Array.isArray(existingData.correctionHistory) ? existingData.correctionHistory : [];
          const correctionEntry = {
            correctedBy: authTeacher.uid,
            correctedByName: authTeacher.fullName,
            timestamp: nowIso,
            previousStatus: existingData.status,
            newStatus: status,
            reason: noteText,
          };

          const isStudyStatus = status === 'present' || status === 'late';
          const useAutoSlot = isStudyStatus && entryDidStudy && !cleanTopic && Boolean(autoSlot);
          const slotTopicId = useAutoSlot ? String(autoSlot!.curriculumTopicId || autoSlot!.id || '').slice(0, 128) || null : null;
          const slotTopicTitle = useAutoSlot ? autoSlot!.topicTitle?.slice(0, 128) || null : null;
          const slotAreaTitle = useAutoSlot ? autoSlot!.learningArea?.slice(0, 128) || null : null;
          const slotDesc = useAutoSlot ? autoSlot!.practicalActivity?.slice(0, 512) || null : null;
          const slotModuleId = useAutoSlot && alignedDay.matchedWeek ? alignedDay.matchedWeek.id : null;
          const slotModuleTitle =
            useAutoSlot && alignedDay.matchedWeek
              ? `Week ${alignedDay.matchedWeek.weekNumber || 1}: ${autoSlot!.dayOfWeek || alignedDay.weekday}${
                  autoSlot!.timeSlot ? ` (${autoSlot!.timeSlot})` : ''
                }`.slice(0, 128)
              : null;

          const effectiveTopicId =
            !isStudyStatus || !entryDidStudy ? null : existingData.topicId ?? slotTopicId;
          const effectiveTopicTitle =
            !isStudyStatus || !entryDidStudy ? null : cleanTopic ?? existingData.topicTitle ?? slotTopicTitle;
          const effectiveAreaTitle =
            !isStudyStatus || !entryDidStudy ? null : existingData.learningAreaTitle ?? slotAreaTitle;
          const effectiveTopicDesc =
            !isStudyStatus || !entryDidStudy ? null : existingData.topicDescription ?? slotDesc;

          const resolvedUnderstanding =
            isStudyStatus && entryDidStudy
              ? validUnderstanding ?? existingData.understandingLevel ?? null
              : null;

          const effectiveCoveredTopics =
            !isStudyStatus || !entryDidStudy
              ? null
              : Array.isArray(existingData.coveredTopics) && existingData.coveredTopics.length > 0
              ? existingData.coveredTopics
              : effectiveTopicId && effectiveTopicTitle
              ? [
                  {
                    topicId: String(effectiveTopicId).slice(0, 128),
                    topicTitle: String(effectiveTopicTitle).slice(0, 128),
                    learningAreaTitle: effectiveAreaTitle,
                    moduleId: existingData.moduleId ?? slotModuleId,
                    moduleTitle: existingData.moduleTitle ?? slotModuleTitle,
                    topicDescription: effectiveTopicDesc,
                    understandingLevel: resolvedUnderstanding,
                  },
                ]
              : null;

          pendingWrites.push({
            mode: 'update',
            docId,
            data: {
              cohortId: cleanCohortId,
              cohortCode,
              levelId: existingData.levelId ?? resolvedLevelId,
              levelName: existingData.levelName ?? resolvedLevelName,
              classId: existingData.classId ?? resolvedClassId,
              className: existingData.className ?? resolvedClassName,
              learnerDocId,
              learnerId: learnerDigitalId,
              learnerName,
              date: cleanDate,
              status,
              didStudy: isStudyStatus ? entryDidStudy : null,
              nonStudyReason: isStudyStatus && !entryDidStudy ? entryNonStudyReason : null,
              verificationStatus: 'corrected',
              topicId: effectiveTopicId,
              topicTitle: effectiveTopicTitle,
              learningAreaTitle: effectiveAreaTitle,
              topicDescription: effectiveTopicDesc,
              coveredTopics: effectiveCoveredTopics,
              understandingLevel: resolvedUnderstanding,
              teacherNote: noteText,
              reviewedBy: authTeacher.uid,
              reviewedAt: nowIso,
              correctionHistory: [...prevHistory, correctionEntry],
            },
          });
          updatedCount++;
          if (!entryDidStudy) nonStudyCount++;
          if (isStudyStatus && entryDidStudy && validUnderstanding) {
            understandingCounts[validUnderstanding] += 1;
          }
        } else {
          const docId = defaultDocId;
          const isStudyStatus = status === 'present' || status === 'late';
          const useAutoSlot = isStudyStatus && entryDidStudy && !cleanTopic && Boolean(autoSlot);
          const resolvedUnderstanding = isStudyStatus && entryDidStudy ? validUnderstanding : null;
          const slotTopicId = useAutoSlot ? String(autoSlot!.curriculumTopicId || autoSlot!.id || '').slice(0, 128) || null : null;
          const slotTopicTitle = useAutoSlot ? autoSlot!.topicTitle?.slice(0, 128) || null : null;
          const slotAreaTitle = useAutoSlot ? autoSlot!.learningArea?.slice(0, 128) || null : null;
          const slotDesc = useAutoSlot ? autoSlot!.practicalActivity?.slice(0, 512) || null : null;
          const slotModuleId = useAutoSlot && alignedDay.matchedWeek ? alignedDay.matchedWeek.id : null;
          const slotModuleTitle =
            useAutoSlot && alignedDay.matchedWeek
              ? `Week ${alignedDay.matchedWeek.weekNumber || 1}: ${autoSlot!.dayOfWeek || alignedDay.weekday}${
                  autoSlot!.timeSlot ? ` (${autoSlot!.timeSlot})` : ''
                }`.slice(0, 128)
              : null;

          const newRecord: Record<string, any> = {
            id: docId,
            cohortId: cleanCohortId,
            cohortCode,
            levelId: resolvedLevelId,
            levelName: resolvedLevelName,
            classId: resolvedClassId,
            className: resolvedClassName,
            learnerDocId,
            learnerId: learnerDigitalId,
            learnerName,
            date: cleanDate,
            timestamp: cleanDate === nairobiToday ? nowIso : `${cleanDate}T08:00:00+03:00`,
            status,
            verificationStatus: 'verified',
            topicId: slotTopicId,
            topicTitle: !isStudyStatus || !entryDidStudy ? null : cleanTopic || slotTopicTitle,
            learningAreaTitle: slotAreaTitle,
            topicDescription: slotDesc,
            understandingLevel: resolvedUnderstanding,
            teacherNote: noteText,
            reviewedBy: authTeacher.uid,
            reviewedAt: nowIso,
            correctionHistory: [],
          };
          if (slotModuleId) {
            newRecord.moduleId = slotModuleId;
            newRecord.moduleTitle = slotModuleTitle;
          }
          if (useAutoSlot && slotTopicId && slotTopicTitle) {
            newRecord.coveredTopics = [
              {
                topicId: slotTopicId,
                topicTitle: slotTopicTitle,
                learningAreaTitle: slotAreaTitle,
                moduleId: slotModuleId,
                moduleTitle: slotModuleTitle,
                topicDescription: slotDesc,
                understandingLevel: resolvedUnderstanding,
              },
            ];
          }
          if (isStudyStatus) {
            newRecord.didStudy = entryDidStudy;
            if (!entryDidStudy) {
              newRecord.nonStudyReason = entryNonStudyReason;
            }
          }
          pendingWrites.push({ mode: 'set', docId, data: newRecord });
          createdCount++;
          if (!entryDidStudy) nonStudyCount++;
          if (isStudyStatus && entryDidStudy && validUnderstanding) {
            understandingCounts[validUnderstanding] += 1;
          }
        }
      }

      // Execute Firestore writes in parallel chunks of 25
      for (let w = 0; w < pendingWrites.length; w += 25) {
        const chunk = pendingWrites.slice(w, w + 25);
        await Promise.all(
          chunk.map((op) =>
            op.mode === 'set'
              ? db.setDoc('dailyRegisters', op.docId, op.data)
              : db.updateDoc('dailyRegisters', op.docId, op.data)
          )
        );
      }

      const understandingTotal =
        understandingCounts.excellent +
        understandingCounts.good +
        understandingCounts.fair +
        understandingCounts.needs_support;
      const understandingLogSuffix =
        understandingTotal > 0
          ? `, understanding (Exc: ${understandingCounts.excellent}, Good: ${understandingCounts.good}, Fair: ${understandingCounts.fair}, Support: ${understandingCounts.needs_support})`
          : '';

      if (createdCount > 0 || updatedCount > 0) {
        await writeAuditLog(db, {
          actorId: authTeacher.uid,
          actorName: authTeacher.fullName,
          actorRole: authTeacher.role,
          action: 'TEACHER_MARK_BATCH_ATTENDANCE',
          targetEntity: 'dailyRegister',
          targetId: cleanCohortId,
          details: `Teacher marked whole register for ${cohortData.name || cohortCode} on ${cleanDate}: ${createdCount} created, ${updatedCount} updated, ${skippedCount} skipped${
            nonStudyCount > 0 ? `, ${nonStudyCount} present-did-not-study` : ''
          }${understandingLogSuffix}.`,
        });
      }

      return res.json({
        success: true,
        createdCount,
        updatedCount,
        skippedCount,
        failedCount: errors.length,
        errors,
      });
    } catch (err: any) {
      logServerRouteError('Batch mark attendance error', err);
      const formatted = formatServerFirestoreError(err, db, 'Failed to save whole cohort register');
      return res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  // Delete a Single Daily Register Entry (Authenticated Teacher / Admin Only)
  app.post('/api/attendance/delete', requireTeacherAuth, async (req: AuthenticatedTeacherRequest, res: Response) => {
    const { db } = getServerDbAdapter();
    try {
      if (!db) {
        return res.status(503).json({ error: 'Database service unavailable' });
      }
      const authTeacher = req.authTeacher!;
      const registerId = String(req.body?.registerId || '').trim();
      if (!registerId || registerId.length > 200 || !/^[a-zA-Z0-9_\-]+$/.test(registerId)) {
        return res.status(400).json({ error: 'Valid register ID is required.' });
      }

      const snap = await db.getDoc('dailyRegisters', registerId);
      if (!snap.exists) {
        return res.status(404).json({ error: 'Attendance register entry not found.' });
      }
      const regData = snap.data() || {};

      const hasSchoolWideAccess =
        authTeacher.role === 'admin' ||
        authTeacher.role === 'super_admin' ||
        authTeacher.uid === DEFAULT_TEACHER_UID;

      if (!hasSchoolWideAccess) {
        const cohortSnap = regData.cohortId ? await db.getDoc('cohorts', String(regData.cohortId)) : null;
        if (!cohortSnap?.exists || cohortSnap.data()?.teacherId !== authTeacher.uid) {
          return res.status(403).json({ error: 'Access denied: you are not assigned to this cohort.' });
        }
      }

      await db.deleteDoc('dailyRegisters', registerId);

      await writeAuditLog(db, {
        actorId: authTeacher.uid,
        actorName: authTeacher.fullName,
        actorRole: authTeacher.role,
        action: 'DELETE_ATTENDANCE_ENTRY',
        targetEntity: 'dailyRegister',
        targetId: registerId,
        details: `Deleted register entry for ${regData.learnerName || regData.learnerId || 'Learner'} (${regData.cohortCode || regData.cohortId || 'Cohort'}) on ${regData.date || 'unknown date'}.`,
      });

      return res.json({ success: true, deletedRegisterId: registerId });
    } catch (err: any) {
      logServerRouteError('Delete attendance entry error', err);
      const formatted = formatServerFirestoreError(err, db, 'Failed to delete register entry');
      return res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  // Delete / Clear Cohort Attendance Registry (Entire Cohort or Specific Date)
  app.post('/api/attendance/clear-cohort', requireTeacherAuth, async (req: AuthenticatedTeacherRequest, res: Response) => {
    const { db } = getServerDbAdapter();
    try {
      if (!db) {
        return res.status(503).json({ error: 'Database service unavailable' });
      }
      const authTeacher = req.authTeacher!;
      const cleanCohortId = String(req.body?.cohortId || '').trim();
      const cleanDate = req.body?.date ? String(req.body.date).trim() : '';

      if (!cleanCohortId) {
        return res.status(400).json({ error: 'Cohort ID is required.' });
      }
      if (cleanDate && !/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
        return res.status(400).json({ error: 'Invalid date format. Expected YYYY-MM-DD.' });
      }

      const cohortSnap = await db.getDoc('cohorts', cleanCohortId);
      if (!cohortSnap.exists) {
        return res.status(404).json({ error: 'Cohort not found.' });
      }
      const cohortData = cohortSnap.data() || {};

      const hasSchoolWideAccess =
        authTeacher.role === 'admin' ||
        authTeacher.role === 'super_admin' ||
        authTeacher.uid === DEFAULT_TEACHER_UID;

      if (!hasSchoolWideAccess && cohortData.teacherId !== authTeacher.uid) {
        return res.status(403).json({ error: 'Access denied: you are not assigned to this cohort.' });
      }

      const [byIdDocs, byCodeDocs] = await Promise.all([
        db.queryWhere('dailyRegisters', [['cohortId', '==', cleanCohortId]]).catch(() => []),
        cohortData.code
          ? db.queryWhere('dailyRegisters', [['cohortCode', '==', String(cohortData.code)]]).catch(() => [])
          : Promise.resolve([]),
      ]);

      const docsMap = new Map<string, any>();
      [...byIdDocs, ...byCodeDocs].forEach((d) => {
        const data = d.data() || {};
        if (!cleanDate || data.date === cleanDate) {
          docsMap.set(d.id, d);
        }
      });

      const targetIds = Array.from(docsMap.keys());
      await Promise.all(targetIds.map((id) => db.deleteDoc('dailyRegisters', id)));

      await writeAuditLog(db, {
        actorId: authTeacher.uid,
        actorName: authTeacher.fullName,
        actorRole: authTeacher.role,
        action: 'DELETE_COHORT_REGISTER',
        targetEntity: 'dailyRegister',
        targetId: cleanCohortId,
        details: `Cleared ${targetIds.length} attendance register ${targetIds.length === 1 ? 'entry' : 'entries'} from ${cohortData.name || cohortData.code || cleanCohortId}${cleanDate ? ` for date ${cleanDate}` : ' (entire registry)'}.`,
      });

      return res.json({
        success: true,
        deletedCount: targetIds.length,
        cohortId: cleanCohortId,
        date: cleanDate || null,
      });
    } catch (err: any) {
      logServerRouteError('Clear cohort register error', err);
      const formatted = formatServerFirestoreError(err, db, 'Failed to clear cohort attendance register');
      return res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  // Remove or Permanently Delete Selected / All Learners Inside a Cohort
  app.post('/api/learners/remove-from-cohort', requireTeacherAuth, async (req: AuthenticatedTeacherRequest, res: Response) => {
    const { db } = getServerDbAdapter();
    try {
      if (!db) {
        return res.status(503).json({ error: 'Database service unavailable' });
      }
      const authTeacher = req.authTeacher!;
      const cleanCohortId = String(req.body?.cohortId || '').trim();
      const rawIds = Array.isArray(req.body?.learnerIds) ? req.body.learnerIds : [];
      const learnerIds: string[] = Array.from(
        new Set<string>(rawIds.map((v: any) => String(v || '').trim()).filter((v: string) => /^[a-zA-Z0-9_\-]+$/.test(v)))
      );
      const deletePermanently = Boolean(req.body?.deletePermanently);

      if (!cleanCohortId || learnerIds.length === 0) {
        return res.status(400).json({ error: 'Cohort ID and at least one learner ID are required.' });
      }
      if (learnerIds.length > 500) {
        return res.status(400).json({ error: 'Limit is 500 learners per action.' });
      }

      const cohortSnap = await db.getDoc('cohorts', cleanCohortId);
      if (!cohortSnap.exists) {
        return res.status(404).json({ error: 'Cohort not found.' });
      }
      const cohortData = cohortSnap.data() || {};
      const cohortCode = String(cohortData.code || '').trim();
      const cohortName = String(cohortData.name || '').trim();

      const hasSchoolWideAccess =
        authTeacher.role === 'admin' ||
        authTeacher.role === 'super_admin' ||
        authTeacher.uid === DEFAULT_TEACHER_UID;

      if (!hasSchoolWideAccess && cohortData.teacherId !== authTeacher.uid) {
        return res.status(403).json({ error: 'Access denied: you are not assigned to this cohort.' });
      }

      const [classDocs, levelDocs] = await Promise.all([
        db.queryWhere('cohortClasses', [['cohortId', '==', cleanCohortId]]).catch(() => []),
        db.queryWhere('cohortLevels', [['cohortId', '==', cleanCohortId]]).catch(() => []),
      ]);
      const cohortClassIds = new Set(classDocs.map((c) => c.id));
      const cohortLevelIds = new Set(levelDocs.map((l) => l.id));

      const cohortIdentifiersToStrip = new Set(
        [cleanCohortId, cohortCode, cohortName].filter(Boolean).map((v) => v.toLowerCase())
      );

      let processedCount = 0;
      const nowIso = new Date().toISOString();

      for (const lid of learnerIds) {
        const lSnap = await db.getDoc('learners', lid);
        if (!lSnap.exists) continue;
        const lData = lSnap.data() || {};

        if (deletePermanently) {
          const [memberDocs, registerDocs, feedbackDocs, certDocs, reactionDocs] = await Promise.all([
            db.queryWhere('cohortMembers', [['learnerId', '==', lid]]).catch(() => []),
            db.queryWhere('dailyRegisters', [['learnerDocId', '==', lid]]).catch(() => []),
            db.queryWhere('teacherFeedback', [['learnerDocId', '==', lid]]).catch(() => []),
            db.queryWhere('masteryCertifications', [['learnerId', '==', lid]]).catch(() => []),
            db.queryWhere('studentReactions', [['learnerDocId', '==', lid]]).catch(() => []),
          ]);

          await Promise.all([
            ...memberDocs.map((d) => db.deleteDoc('cohortMembers', d.id).catch(() => {})),
            ...registerDocs.map((d) => db.deleteDoc('dailyRegisters', d.id).catch(() => {})),
            ...feedbackDocs.map((d) => db.deleteDoc('teacherFeedback', d.id).catch(() => {})),
            ...certDocs.map((d) => db.deleteDoc('masteryCertifications', d.id).catch(() => {})),
            ...reactionDocs.map((d) => db.deleteDoc('studentReactions', d.id).catch(() => {})),
          ]);
          await db.deleteDoc('learners', lid);
          processedCount++;
        } else {
          // Remove only from this cohort while preserving constant Digital ID and other cohort memberships
          await db.deleteDoc('cohortMembers', `mem_${cleanCohortId}_${lid}`).catch(() => {});
          const extraMem = await db
            .queryWhere('cohortMembers', [
              ['cohortId', '==', cleanCohortId],
              ['learnerId', '==', lid],
            ])
            .catch(() => []);
          await Promise.all(extraMem.map((m) => db.deleteDoc('cohortMembers', m.id).catch(() => {})));

          const nextCohorts = (Array.isArray(lData.assignedCohortIds) ? lData.assignedCohortIds : []).filter(
            (cid: any) => !cohortIdentifiersToStrip.has(String(cid || '').trim().toLowerCase())
          );
          const nextClasses = (Array.isArray(lData.assignedClassIds) ? lData.assignedClassIds : []).filter(
            (clsId: any) => !cohortClassIds.has(String(clsId || ''))
          );
          const clearClass = Boolean(lData.classId && cohortClassIds.has(String(lData.classId)));
          const clearLevel = Boolean(lData.levelId && cohortLevelIds.has(String(lData.levelId)));

          await db.updateDoc('learners', lid, {
            assignedCohortIds: nextCohorts,
            assignedClassIds: nextClasses,
            ...(clearClass ? { classId: null, className: null } : {}),
            ...(clearLevel ? { levelId: null, levelName: null } : {}),
            updatedAt: nowIso,
          });
          processedCount++;
        }
      }

      await writeAuditLog(db, {
        actorId: authTeacher.uid,
        actorName: authTeacher.fullName,
        actorRole: authTeacher.role,
        action: deletePermanently ? 'BULK_DELETE_LEARNERS' : 'REMOVE_LEARNERS_FROM_COHORT',
        targetEntity: deletePermanently ? 'learner' : 'cohortMembers',
        targetId: cleanCohortId,
        details: deletePermanently
          ? `Permanently deleted ${processedCount} learner record(s) from ${cohortName || cohortCode || cleanCohortId}.`
          : `Removed ${processedCount} learner(s) from cohort ${cohortName || cohortCode || cleanCohortId} while preserving their Digital IDs and other cohorts.`,
      });

      return res.json({
        success: true,
        processedCount,
        mode: deletePermanently ? 'deleted' : 'removed_from_cohort',
      });
    } catch (err: any) {
      logServerRouteError('Remove/delete learners in cohort error', err);
      const formatted = formatServerFirestoreError(err, db, 'Failed to remove or delete learners');
      return res.status(formatted.status).json({ error: formatted.message, code: formatted.code });
    }
  });

  return app;
}
