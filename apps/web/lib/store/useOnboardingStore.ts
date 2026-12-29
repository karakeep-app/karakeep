import { create } from "zustand";

interface OnboardingState {
  open: boolean;
  setOpen: (open: boolean) => void;
}

export const useOnboardingStore = create<OnboardingState>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));
