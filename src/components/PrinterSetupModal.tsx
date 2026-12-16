import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X } from 'lucide-react';
import { usePosStore } from '../store/posStore';
import { PrinterManagerPanel } from './PrinterManagerPanel';

interface PrinterSetupModalProps {
  onClose: () => void;
}

export const PrinterSetupModal: React.FC<PrinterSetupModalProps> = ({ onClose }) => {
  const { multiPrinterState } = usePosStore();
  const [hasOpenSubModal, setHasOpenSubModal] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !hasOpenSubModal) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, hasOpenSubModal]);

  const modalContent = (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Printer Setup"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-stone-100 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-orange-50 text-[#C2410C]">
              <Printer className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-sm font-extrabold text-zinc-900">
                Printers &amp; Counter Routing
              </h2>
              <p className="text-xs text-stone-500">
                {multiPrinterState.anyConnected
                  ? `${multiPrinterState.profiles.filter((p) => p.connected).length} connected · ${multiPrinterState.profiles.length} configured`
                  : multiPrinterState.anySaved
                  ? `${multiPrinterState.profiles.length} saved printer(s) · auto-connects on print`
                  : 'Connect one or more USB / Bluetooth thermal printers'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-stone-200 bg-white text-stone-500 transition hover:bg-stone-100 hover:text-zinc-900"
            aria-label="Close printer setup"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5">
          <PrinterManagerPanel onSubModalChange={setHasOpenSubModal} />
        </div>

        {/* Footer with explicit Close button */}
        <div className="flex items-center justify-end border-t border-stone-100 bg-stone-50/70 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] rounded-xl bg-zinc-900 px-5 text-xs font-bold text-white transition hover:bg-zinc-800"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return modalContent;
  return createPortal(modalContent, document.body);
};
