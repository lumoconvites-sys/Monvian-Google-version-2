import React from 'react';
import { Camera, Mountain } from 'lucide-react';

interface SpotPhotoPlaceholderProps {
  className?: string;
  variant?: 'hero' | 'card' | 'thumb' | 'compact';
  dark?: boolean;
  label?: string;
  showSublabel?: boolean;
}

export const SpotPhotoPlaceholder: React.FC<SpotPhotoPlaceholderProps> = ({
  className = '',
  variant = 'card',
  dark = false,
  label = 'Fotografia real pendente',
  showSublabel = false,
}) => {
  const isThumb = variant === 'thumb' || variant === 'compact';
  const isHero = variant === 'hero';

  return (
    <div
      role="img"
      aria-label={label}
      className={`relative flex flex-col items-center justify-center overflow-hidden select-none ${
        dark
          ? 'bg-gradient-to-br from-neutral-900 via-neutral-950 to-black text-neutral-400 border border-neutral-800/80'
          : 'bg-gradient-to-br from-slate-100 via-slate-50 to-stone-100 text-slate-500'
      } ${className}`}
    >
      <div
        className={`pointer-events-none absolute inset-0 opacity-40 ${
          dark
            ? 'bg-[radial-gradient(circle_at_30%_20%,rgba(255,255,255,0.06),transparent_60%)]'
            : 'bg-[radial-gradient(circle_at_30%_20%,rgba(15,23,42,0.06),transparent_60%)]'
        }`}
      />

      <div
        className={`relative z-10 flex items-center justify-center rounded-2xl ${
          dark ? 'bg-white/5 border border-white/10 text-neutral-300' : 'bg-white/80 border border-slate-200/80 text-slate-400 shadow-xs'
        } ${
          isThumb
            ? 'w-8 h-8 rounded-xl'
            : isHero
              ? 'w-14 h-14 mb-3'
              : 'w-11 h-11 mb-2'
        }`}
      >
        {isThumb ? (
          <Mountain className="w-4 h-4" strokeWidth={1.75} />
        ) : (
          <Camera className={isHero ? 'w-6 h-6' : 'w-5 h-5'} strokeWidth={1.75} />
        )}
      </div>

      {!isThumb && (
        <span
          className={`relative z-10 font-semibold tracking-tight text-center px-3 ${
            dark ? 'text-neutral-300' : 'text-slate-600'
          } ${isHero ? 'text-sm' : 'text-xs'}`}
        >
          {label}
        </span>
      )}

      {showSublabel && !isThumb && (
        <span
          className={`relative z-10 text-[11px] mt-1 text-center px-4 max-w-[260px] leading-snug ${
            dark ? 'text-neutral-500' : 'text-slate-400'
          }`}
        >
          Espaço reservado para foto oficial validada da atração
        </span>
      )}
    </div>
  );
};
