import { createContext, lazy, Suspense, useContext, useState, type ReactNode } from 'react';

const LoginDialog = lazy(() => import('./LoginDialog'));
const SignIn = createContext(() => {});
export const useSignIn = () => useContext(SignIn);

export function LoginProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <SignIn.Provider value={() => setOpen(true)}>
      {children}
      {open && <Suspense fallback={null}><LoginDialog close={() => setOpen(false)} /></Suspense>}
    </SignIn.Provider>
  );
}
