"use client";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { User } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/client";

type AuthContextValue = {
  user: User | null;
  loading: boolean;
};

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

type AuthProviderProps = {
  children: ReactNode;
  initialUser?: User | null;
};

// The same signed-in user, even as a new object from another fetch.
function isSameUser(current: User | null, next: User | null) {
  return (current?.id ?? null) === (next?.id ?? null);
}

export function AuthProvider({ children, initialUser }: AuthProviderProps) {
  const [supabase] = useState(() => createClient());
  const [user, setUser] = useState<User | null>(initialUser ?? null);
  // The root layout passes the user it already checked on the server (null
  // when signed out), so there is nothing left to load unless it passed none.
  const [loading, setLoading] = useState(initialUser === undefined);

  useEffect(() => {
    let isMounted = true;

    // Change the context value only when the user actually changes. A new
    // value right after hydration makes React re-render, in the browser, every
    // loading.tsx boundary still streaming from the server, discarding the
    // server's HTML for it.
    const settle = (next: User | null) => {
      setUser((current) => (isSameUser(current, next) ? current : next));
      setLoading(false);
    };

    void supabase.auth.getUser().then(({ data }) => {
      if (!isMounted) {
        return;
      }

      settle(data.user ?? null);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      settle(session?.user ?? null);
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, [supabase]);

  const value = useMemo(
    () => ({
      user,
      loading,
    }),
    [loading, user],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useUser() {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error("useUser must be used within an AuthProvider.");
  }

  return context;
}
