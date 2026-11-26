import React, { useEffect, useRef } from 'react';
import { Phone, X } from 'lucide-react';

interface Help311ModalProps {
  open: boolean;
  onClose: () => void;
}

export const Help311Modal: React.FC<Help311ModalProps> = ({ open, onClose }) => {
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    closeBtnRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="help-311-title"
      className="fixed inset-0 z-[900] bg-black/60 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl bg-white dark:bg-[#193A5A] text-[#0E2730] dark:text-[#F4F2F1] border border-[#C7D0D4] dark:border-[#1F4480] rounded-lg shadow-xl overflow-hidden"
      >
        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-[#DDE3E6] dark:border-[#1F4480] bg-[#F4F2F1] dark:bg-[#0E2730]">
          <h2 id="help-311-title" className="text-lg font-bold">
            Curbside Parking Guide &amp; 311 Support
          </h2>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close help window"
            className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-md text-[#0E2730] dark:text-[#F4F2F1] hover:bg-[#DDE3E6] dark:hover:bg-[#193A5A] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-base leading-relaxed max-h-[75vh] overflow-y-auto">
          <p>
            This tool shows how many cars can legally park along residential streets (40 km/h and under) in each Edmonton ward, neighbourhood, street, and block.
          </p>

          <div className="space-y-2">
            <h3 className="text-base font-bold">Why We Show Two Car Counts</h3>
            <ul className="list-disc pl-5 space-y-1.5 text-sm leading-relaxed">
              <li>
                <strong>On Paper (7.0 metres per car):</strong> Counts how many cars fit if everyone parks bumper-to-bumper starting right from the edge of an open zone, as if lines were painted.
              </li>
              <li>
                <strong>Everyday Fit (10.5 metres per car):</strong> Shows what really fits on unmarked streets when drivers need space to pull in and leave random gaps between cars.
              </li>
            </ul>
          </div>

          <div className="space-y-2">
            <h3 className="text-base font-bold">Edmonton Street No-Parking Rules</h3>
            <ul className="list-disc pl-5 space-y-1 text-sm leading-relaxed">
              <li><strong>Fire hydrants:</strong> 5.0 metres on both sides (10.0 metres total).</li>
              <li><strong>Driveways and back alleys:</strong> 1.5 metres on both sides where they meet the street.</li>
              <li><strong>Corners and crosswalks:</strong> 5.0 metres back from the corner (Traffic Bylaw 5590).</li>
              <li><strong>ETS bus stops:</strong> 30.0 metres along the curb.</li>
              <li><strong>DATS pickup stops &amp; loading zones:</strong> 10.5 metres along the curb.</li>
              <li><strong>Accessible parking stalls:</strong> 7.0 metres along the curb.</li>
              <li><strong>Winter snowbanks:</strong> Switching to Winter Snow narrows the cleared street (5.0m to 8.5m) because piled snow at corners, hydrants, and driveways takes away extra curb room.</li>
              <li><strong>Back alleys:</strong> No street parking is allowed inside alleys.</li>
            </ul>
          </div>

          <div className="p-4 rounded-md bg-[#ECEFF0] dark:bg-[#0E2730] border border-[#C7D0D4] dark:border-[#1F4480] space-y-2">
            <div className="flex items-center gap-2 font-bold text-base">
              <Phone className="w-4 h-4 text-[#005087] dark:text-[#0098D5]" aria-hidden="true" />
              <span>Need Municipal Parking Assistance? Contact 311</span>
            </div>
            <p className="text-sm leading-relaxed">
              To report a vehicle blocking a fire hydrant, driveway, or alley, or to request a faded parking sign inspection:
            </p>
            <div className="text-sm font-semibold space-y-1">
              <div>Inside Edmonton: Dial <span className="font-mono">311</span> (24 hours a day)</div>
              <div>Outside Edmonton: <span className="font-mono">780-442-5311</span> · Teletypewriter (TTY): <span className="font-mono">711</span></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
