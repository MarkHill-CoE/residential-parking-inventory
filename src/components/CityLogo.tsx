import React from 'react';

/**
 * Official City of Edmonton Primary Square Logo (Visual Identity Standards Edition 1.4, May 2025)
 * - Light surfaces: Solid Edmonton Blue (#005087) square with white Edmonton wordmark.
 * - Dark surfaces (#193A5A / #0E2730): Reverse White keyline square with white Edmonton wordmark.
 * - Minimum digital dimensions: 48px x 48px on compact mobile headers; 72px x 72px on desktop headers.
 */
// Renders the official City of Edmonton Primary Square Logo vector mark on light (#005087) and dark (Reverse White keyline) surfaces
export const CityLogo: React.FC = () => {
  return (
    <div
      aria-hidden="true"
      className="w-12 h-12 md:w-[72px] md:h-[72px] shrink-0 bg-[#005087] dark:bg-transparent dark:border-2 dark:border-white flex items-center justify-center select-none overflow-hidden"
    >
      <img
        src="/assets/aistudio/coe-logo_1c177a8c.svg"
        alt=""
        className="w-full h-full object-contain block"
      />
    </div>
  );
};
