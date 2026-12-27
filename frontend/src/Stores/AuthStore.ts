import { create } from "zustand";

interface AuthState {
  /** True when the backend rejected a request with 401 and requires a Bearer token. */
  authRequired: boolean;
  /** True when the user explicitly opened the server connection / token dialog. */
  dialogOpen: boolean;
  /** Incremented after saving/clearing connection settings so pages reload cleanly. */
  sessionGeneration: number;
  requireAuth: () => void;
  openDialog: () => void;
  closeDialog: () => void;
  markAuthenticated: () => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  authRequired: false,
  dialogOpen: false,
  sessionGeneration: 0,
  requireAuth: () => set({ authRequired: true }),
  openDialog: () => set({ dialogOpen: true }),
  closeDialog: () => set({ dialogOpen: false }),
  markAuthenticated: () =>
    set((state) => ({
      authRequired: false,
      dialogOpen: false,
      sessionGeneration: state.sessionGeneration + 1,
    })),
}));
