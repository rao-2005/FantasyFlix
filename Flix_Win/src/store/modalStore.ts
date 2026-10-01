import { create } from 'zustand';

export type ActiveModal = 'none' | 'watchparty' | 'linkdevices';

interface ModalState {
  activeModal: ActiveModal;
  openWatchParty: () => void;
  openLinkDevices: () => void;
  closeModal: () => void;
}

export const useModalStore = create<ModalState>((set) => ({
  activeModal: 'none',
  openWatchParty: () => set({ activeModal: 'watchparty' }),
  openLinkDevices: () => set({ activeModal: 'linkdevices' }),
  closeModal: () => set({ activeModal: 'none' }),
}));
