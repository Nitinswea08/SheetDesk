import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import { classifyGoogleAuthError, GoogleAuthPopupError } from './utils/authErrors.ts';

export { GoogleAuthPopupError, classifyGoogleAuthError };

// Single Firebase App instance shared across Firestore and Google Workspace OAuth
const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

// Minimal required Google Workspace scope for SheetDesk live sheet sync
export const GOOGLE_SHEETS_SCOPES = ['https://www.googleapis.com/auth/spreadsheets'];

// Basic Google Sign-In provider (non-sensitive profile/email scopes only)
const basicProvider = new GoogleAuthProvider();
basicProvider.setCustomParameters({ prompt: 'select_account' });

// Incremental Sheets provider (requests sensitive Google Sheets scope only when connecting Sheets)
const sheetsProvider = new GoogleAuthProvider();
for (const scope of GOOGLE_SHEETS_SCOPES) {
  sheetsProvider.addScope(scope);
}
sheetsProvider.setCustomParameters({ prompt: 'select_account' });

// Strict in-memory caching for OAuth access token (never localStorage or sessionStorage)
let isSigningIn = false;
let cachedGoogleAccessToken: string | null = null;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((p) => ({
          providerId: p.providerId,
          email: p.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Startup Firestore connectivity validation
async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined') {
  void testConnection();
}

export const initGoogleAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) => {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedGoogleAccessToken) {
        onAuthSuccess?.(user, cachedGoogleAccessToken);
      } else if (!isSigningIn) {
        cachedGoogleAccessToken = null;
        onAuthFailure?.();
      }
    } else {
      cachedGoogleAccessToken = null;
      onAuthFailure?.();
    }
  });
};

/**
 * Signs in with basic Google profile/email scopes (incremental auth) so
 * login does not trigger sensitive Google Sheets verification prompts upfront.
 */
export const googleSignInBasic = async (): Promise<{
  user: User;
  accessToken: string;
} | null> => {
  if (isSigningIn) {
    return null;
  }
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, basicProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Failed to obtain Google account token from sign-in.');
    }
    return { user: result.user, accessToken: credential.accessToken };
  } catch (error) {
    const classified = classifyGoogleAuthError(error);
    if (classified.code === 'popup-cancelled') {
      return null;
    }
    if (!classified.isCancellation) {
      console.warn('Google Sign-In warning:', classified.rawCode || classified.code, classified.message);
    }
    throw new GoogleAuthPopupError(classified);
  } finally {
    isSigningIn = false;
  }
};

export const googleSignInForSheets = async (): Promise<{
  user: User;
  accessToken: string;
} | null> => {
  if (isSigningIn) {
    return null;
  }
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, sheetsProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Failed to obtain Google Sheets access token from sign-in.');
    }
    cachedGoogleAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedGoogleAccessToken };
  } catch (error) {
    const classified = classifyGoogleAuthError(error);
    if (classified.code === 'popup-cancelled') {
      return null;
    }
    if (!classified.isCancellation) {
      console.warn('Google Sign-In warning:', classified.rawCode || classified.code, classified.message);
    }
    throw new GoogleAuthPopupError(classified);
  } finally {
    isSigningIn = false;
  }
};

export const getGoogleAccessToken = (): string | null => cachedGoogleAccessToken;

export const googleSignOut = async (): Promise<void> => {
  cachedGoogleAccessToken = null;
  try {
    await auth.signOut();
  } catch {
    // ignore signout error if not signed into Firebase Auth
  }
};

/**
 * Mirrors authenticated Firebase user profile metadata into Firestore using blueprint-compliant fields.
 * Safe no-op when user is signed in only via managed server session without Firebase Auth.
 */
export async function syncFirebaseUserProfile(role: 'admin' | 'user' = 'user'): Promise<void> {
  const current = auth.currentUser;
  if (!current || !current.email || !current.emailVerified) return;
  const userPath = `users/${current.uid}`;
  try {
    await setDoc(
      doc(db, 'users', current.uid),
      {
        uid: current.uid,
        name: (current.displayName || current.email.split('@')[0] || 'User').slice(0, 120),
        email: current.email.slice(0, 254),
        role,
        status: 'active',
        mustChangePassword: false,
        lastActiveAt: new Date().toISOString(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch (error) {
    // Only log diagnostic info if permissions fail on mirror; primary workspace remains functional
    try {
      handleFirestoreError(error, OperationType.WRITE, userPath);
    } catch {
      // swallow secondary mirror error cleanly
    }
  }
}
