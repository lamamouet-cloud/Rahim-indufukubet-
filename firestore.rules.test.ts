/**
 * Adversarial "Dirty Dozen" Security Rules Test Suite
 * Validates that every exploit vector against INDUFUKUBET Firestore collections
 * fails with PERMISSION_DENIED under @firebase/rules-unit-testing.
 */

export interface DirtyDozenCase {
  id: number;
  name: string;
  actorUid: string | null;
  actorEmail?: string;
  emailVerified?: boolean;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  payload?: Record<string, unknown>;
  expectedOutcome: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_PAYLOADS: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unauthenticated public profile write',
    actorUid: null,
    operation: 'create',
    path: 'users/user_1/public/info',
    payload: { ownerId: 'user_1', username: 'Anon', preferredTheme: 'classique' },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Email spoof attack with unverified admin email',
    actorUid: 'attacker_uid',
    actorEmail: 'lamamouet@gmail.com',
    emailVerified: false,
    operation: 'get',
    path: 'users/victim_uid/private/profile',
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Cross-user ownerId spoofing on contact creation',
    actorUid: 'user_1',
    actorEmail: 'user1@example.com',
    emailVerified: true,
    operation: 'create',
    path: 'users/user_1/contacts/contact_1',
    payload: {
      ownerId: 'user_2',
      resourceName: 'people/1',
      displayName: 'Alice',
      email: 'alice@example.com',
      phone: '+22507000000',
      organization: '',
      invited: false,
    },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Shadow / ghost field injection on profile update',
    actorUid: 'user_1',
    actorEmail: 'user1@example.com',
    emailVerified: true,
    operation: 'update',
    path: 'users/user_1/public/info',
    payload: {
      username: 'User1',
      isAdmin: true,
      role: 'superadmin',
    },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Self-assigned privilege escalation into /admins collection',
    actorUid: 'user_1',
    actorEmail: 'user1@example.com',
    emailVerified: true,
    operation: 'create',
    path: 'admins/user_1',
    payload: { active: true },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'PII blanket read attempt across user private profiles',
    actorUid: 'user_2',
    actorEmail: 'user2@example.com',
    emailVerified: true,
    operation: 'get',
    path: 'users/user_1/private/profile',
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Unauthorized list scraping on another user contacts subcollection',
    actorUid: 'user_2',
    actorEmail: 'user2@example.com',
    emailVerified: true,
    operation: 'list',
    path: 'users/user_1/contacts',
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Client-forged backdated createdAt timestamp',
    actorUid: 'user_1',
    actorEmail: 'user1@example.com',
    emailVerified: true,
    operation: 'create',
    path: 'users/user_1/public/info',
    payload: {
      ownerId: 'user_1',
      username: 'User1',
      preferredTheme: 'classique',
      createdAt: '2020-01-01T00:00:00Z',
      updatedAt: '2020-01-01T00:00:00Z',
    },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Immutable createdAt / ownerId tampering on update',
    actorUid: 'user_1',
    actorEmail: 'user1@example.com',
    emailVerified: true,
    operation: 'update',
    path: 'users/user_1/public/info',
    payload: {
      ownerId: 'user_2',
      createdAt: '2021-01-01T00:00:00Z',
      username: 'Changed',
    },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Document ID poisoning with oversized invalid characters',
    actorUid: 'user_1',
    actorEmail: 'user1@example.com',
    emailVerified: true,
    operation: 'create',
    path: `users/user_1/contacts/${'poison$'.repeat(30)}`,
    payload: {
      ownerId: 'user_1',
      resourceName: 'people/9',
      displayName: 'Bob',
      email: '',
      phone: '',
      organization: '',
      invited: false,
    },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Value poisoning exceeding maxLength on username',
    actorUid: 'user_1',
    actorEmail: 'user1@example.com',
    emailVerified: true,
    operation: 'update',
    path: 'users/user_1/public/info',
    payload: {
      username: 'A'.repeat(250),
    },
    expectedOutcome: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Client automatic or manual deletion of private user profile',
    actorUid: 'user_1',
    actorEmail: 'user1@example.com',
    emailVerified: true,
    operation: 'delete',
    path: 'users/user_1/private/profile',
    expectedOutcome: 'PERMISSION_DENIED',
  },
];
