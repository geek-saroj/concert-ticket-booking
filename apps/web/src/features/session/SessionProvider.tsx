import { createContext, type ReactNode, useContext, useMemo, useState } from 'react';
import { DEFAULT_USER, MOCK_USERS, type MockUser } from './mock-users.ts';

const STORAGE_KEY = 'encore.mock-user-id';

interface Session {
  user: MockUser;
  users: readonly MockUser[];
  switchUser: (userId: string) => void;
}

const SessionContext = createContext<Session | null>(null);

function rememberedUser(): MockUser {
  const rememberedId = window.localStorage.getItem(STORAGE_KEY);
  return MOCK_USERS.find((user) => user.id === rememberedId) ?? DEFAULT_USER;
}

/** Holds the mock user the visitor is acting as, remembered across reloads. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState(rememberedUser);

  const session = useMemo<Session>(
    () => ({
      user,
      users: MOCK_USERS,
      switchUser: (userId) => {
        const next = MOCK_USERS.find((candidate) => candidate.id === userId);
        if (next) {
          window.localStorage.setItem(STORAGE_KEY, next.id);
          setUser(next);
        }
      },
    }),
    [user],
  );

  return <SessionContext value={session}>{children}</SessionContext>;
}

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) {
    throw new Error('useSession must be used inside a SessionProvider');
  }
  return session;
}
