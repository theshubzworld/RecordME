import React from 'react';

export const BrandMark: React.FC<{ size?: number; className?: string }> = ({ size = 28, className = '' }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 64 64"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
  >
    <defs>
      <linearGradient id="rmTileBg" x1="4" y1="4" x2="60" y2="60" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#241E46" />
        <stop offset="55%" stopColor="#131222" />
        <stop offset="100%" stopColor="#0B0B11" />
      </linearGradient>
      <linearGradient id="rmLensStroke" x1="12" y1="14" x2="52" y2="50" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#DDD6FE" />
        <stop offset="50%" stopColor="#8B6EFF" />
        <stop offset="100%" stopColor="#6D4AFF" />
      </linearGradient>
    </defs>
    <rect x="3" y="3" width="58" height="58" rx="16" fill="url(#rmTileBg)" stroke="rgba(167,139,250,0.45)" strokeWidth="1.6" />
    <rect x="13" y="17" width="38" height="30" rx="8.5" fill="#0F0E1B" stroke="url(#rmLensStroke)" strokeWidth="2.5" />
    <circle cx="32" cy="32" r="9" fill="#181530" stroke="rgba(167,139,250,0.6)" strokeWidth="1.5" />
    <path
      d="M29.4 27.6C29.4 26.6 30.5 26 31.3 26.5L37.8 30.4C38.6 30.9 38.6 32.1 37.8 32.6L31.3 36.5C30.5 37 29.4 36.4 29.4 35.4V27.6Z"
      fill="#EDE9FE"
    />
    <circle cx="44" cy="23" r="2.3" fill="#EF4444" />
  </svg>
);

export const BrandWordmark: React.FC<{ compact?: boolean }> = ({ compact = false }) => (
  <div className="flex items-center gap-2.5 select-none">
    <BrandMark size={compact ? 25 : 30} />
    <div className="flex flex-col leading-none">
      <span className={`${compact ? 'text-sm' : 'text-[15px]'} font-extrabold tracking-tight text-slate-50`}>
        Record<span className="text-ambercore-500">me</span>
      </span>
      {!compact && <span className="text-[10px] text-slate-500 font-medium mt-0.5">Screen studio</span>}
    </div>
  </div>
);
