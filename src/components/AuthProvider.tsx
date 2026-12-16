"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from "firebase/auth";
import {
  getFirebaseAuth,
  googleProvider,
  initFirebaseAnalytics,
  isFirebaseConfigured,
} from "@/lib/firebase";

interface AuthContextValue {
  user: User | null;
  loading: boolean;
  guestMode: boolean;
  firebaseReady: boolean;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (name: string, email: string, password: string) => Promise<void>;
  signOutUser: () => Promise<void>;
  continueAsGuest: () => void;
  exitGuestMode: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [guestMode, setGuestMode] = useState(false);
  const firebaseReady = isFirebaseConfigured();

  useEffect(() => {
    try {
      if (sessionStorage.getItem("findurdr_guest") === "1") {
        setGuestMode(true);
      }
    } catch {
      // ignore storage issues
    }

    const auth = getFirebaseAuth();
    if (!auth) {
      setLoading(false);
      return;
    }

    initFirebaseAnalytics();

    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      if (u) {
        setGuestMode(false);
        try {
          sessionStorage.removeItem("findurdr_guest");
        } catch {
          // ignore
        }
      }
      setLoading(false);
    });

    return () => unsub();
  }, []);

  const signInWithGoogle = useCallback(async () => {
    const auth = getFirebaseAuth();
    if (!auth) throw new Error("Firebase is not configured.");
    await signInWithPopup(auth, googleProvider);
  }, []);

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    const auth = getFirebaseAuth();
    if (!auth) throw new Error("Firebase is not configured.");
    await signInWithEmailAndPassword(auth, email.trim(), password);
  }, []);

  const signUpWithEmail = useCallback(
    async (name: string, email: string, password: string) => {
      const auth = getFirebaseAuth();
      if (!auth) throw new Error("Firebase is not configured.");
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      if (name.trim()) {
        await updateProfile(cred.user, { displayName: name.trim() });
      }
    },
    []
  );

  const signOutUser = useCallback(async () => {
    const auth = getFirebaseAuth();
    if (auth) {
      await signOut(auth);
    }
    setGuestMode(false);
    try {
      sessionStorage.removeItem("findurdr_guest");
    } catch {
      // ignore
    }
  }, []);

  const continueAsGuest = useCallback(() => {
    setGuestMode(true);
    try {
      sessionStorage.setItem("findurdr_guest", "1");
    } catch {
      // ignore
    }
  }, []);

  const exitGuestMode = useCallback(() => {
    setGuestMode(false);
    try {
      sessionStorage.removeItem("findurdr_guest");
    } catch {
      // ignore
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        guestMode,
        firebaseReady,
        signInWithGoogle,
        signInWithEmail,
        signUpWithEmail,
        signOutUser,
        continueAsGuest,
        exitGuestMode,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside <AuthProvider>");
  }
  return ctx;
}
