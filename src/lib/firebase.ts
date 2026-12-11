import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export const GOOGLE_CONTACT_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/contacts',
  'https://www.googleapis.com/auth/contacts.other.readonly',
  'https://www.googleapis.com/auth/contacts.readonly',
  'https://www.googleapis.com/auth/directory.readonly',
  'https://www.googleapis.com/auth/user.addresses.read',
  'https://www.googleapis.com/auth/user.birthday.read',
  'https://www.googleapis.com/auth/user.emails.read',
  'https://www.googleapis.com/auth/user.gender.read',
  'https://www.googleapis.com/auth/user.organization.read',
  'https://www.googleapis.com/auth/user.phonenumbers.read',
] as const;

export const googleProvider = new GoogleAuthProvider();
for (const scope of GOOGLE_CONTACT_SCOPES) {
  googleProvider.addScope(scope);
}
googleProvider.setCustomParameters({ prompt: 'consent select_account' });

// Strict memory-only OAuth access token cache (never persisted to Web Storage)
let cachedGoogleAccessToken: string | null = null;

onAuthStateChanged(auth, (user) => {
  if (!user) {
    cachedGoogleAccessToken = null;
  }
});

export function getGoogleAccessToken(): string | null {
  return cachedGoogleAccessToken;
}

export async function googleSignIn(): Promise<{
  user: User;
  idToken: string;
  accessToken: string | null;
}> {
  const result = await signInWithPopup(auth, googleProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  cachedGoogleAccessToken = credential?.accessToken ?? null;
  const idToken = await result.user.getIdToken();
  return {
    user: result.user,
    idToken,
    accessToken: cachedGoogleAccessToken,
  };
}

export async function firebaseSignOut(): Promise<void> {
  cachedGoogleAccessToken = null;
  await signOut(auth);
}

export async function authFetch(
  url: string,
  options: RequestInit = {}
): Promise<Response> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Connexion Google Firebase requise.');
  }
  const token = await currentUser.getIdToken();
  return fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...options.headers,
      Authorization: `Bearer ${token}`,
    },
  });
}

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
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes('the client is offline')
    ) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export interface FirestoreSyncedContact {
  id: string;
  ownerId: string;
  resourceName: string;
  displayName: string;
  email: string;
  phone: string;
  organization: string;
  invited: boolean;
}

export async function syncFirebaseUserProfile(params: {
  uid: string;
  username: string;
  email: string;
  phone: string;
  preferredTheme: string;
}): Promise<void> {
  if (!auth.currentUser || auth.currentUser.uid !== params.uid) return;
  if (!auth.currentUser.emailVerified) return;

  const publicPath = `users/${params.uid}/public/info`;
  const publicRef = doc(db, 'users', params.uid, 'public', 'info');
  const safeUsername = (params.username || 'Joueur').slice(0, 60);
  const safeTheme = (params.preferredTheme || 'classique').slice(0, 32);

  try {
    const snap = await getDoc(publicRef);
    if (!snap.exists()) {
      await setDoc(publicRef, {
        ownerId: params.uid,
        username: safeUsername,
        preferredTheme: safeTheme,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(publicRef, {
        username: safeUsername,
        preferredTheme: safeTheme,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, publicPath);
  }

  const privatePath = `users/${params.uid}/private/profile`;
  const privateRef = doc(db, 'users', params.uid, 'private', 'profile');
  const safeEmail = (params.email || '').slice(0, 180);
  const safePhone = (params.phone || '').slice(0, 40);

  try {
    const snap = await getDoc(privateRef);
    if (!snap.exists()) {
      await setDoc(privateRef, {
        ownerId: params.uid,
        email: safeEmail,
        phone: safePhone,
        profileProtected: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(privateRef, {
        email: safeEmail,
        phone: safePhone,
        profileProtected: true,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, privatePath);
  }
}

function sanitizeDocId(raw: string, fallbackIdx: number): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100);
  return cleaned || `contact_${fallbackIdx}`;
}

export async function saveContactsToFirestore(
  uid: string,
  contacts: Array<{
    resourceName: string;
    displayName: string;
    email?: string;
    phone?: string;
    organization?: string;
    invited?: boolean;
  }>
): Promise<void> {
  if (!auth.currentUser || auth.currentUser.uid !== uid) return;
  if (!auth.currentUser.emailVerified) return;

  const basePath = `users/${uid}/contacts`;
  const bounded = contacts.slice(0, 50);

  try {
    const existingSnap = await getDocs(
      query(collection(db, 'users', uid, 'contacts'), limit(100))
    );
    const existingIds = new Set(existingSnap.docs.map((d) => d.id));

    const batch = writeBatch(db);
    bounded.forEach((c, idx) => {
      const contactId = sanitizeDocId(c.resourceName, idx);
      const ref = doc(db, 'users', uid, 'contacts', contactId);
      const payload = {
        resourceName: String(c.resourceName || contactId).slice(0, 180),
        displayName: String(c.displayName || 'Contact').slice(0, 180),
        email: String(c.email ?? '').slice(0, 180),
        phone: String(c.phone ?? '').slice(0, 60),
        organization: String(c.organization ?? '').slice(0, 180),
        invited: Boolean(c.invited),
      };
      if (existingIds.has(contactId)) {
        batch.update(ref, {
          ...payload,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(ref, {
          ownerId: uid,
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, basePath);
  }
}

export async function loadContactsFromFirestore(
  uid: string
): Promise<FirestoreSyncedContact[]> {
  if (!auth.currentUser || auth.currentUser.uid !== uid) return [];
  const path = `users/${uid}/contacts`;
  try {
    const q = query(collection(db, 'users', uid, 'contacts'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        ownerId: String(data.ownerId ?? uid),
        resourceName: String(data.resourceName ?? d.id),
        displayName: String(data.displayName ?? 'Contact'),
        email: String(data.email ?? ''),
        phone: String(data.phone ?? ''),
        organization: String(data.organization ?? ''),
        invited: Boolean(data.invited),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
