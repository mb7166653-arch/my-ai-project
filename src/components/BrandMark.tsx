import { useState } from 'react';

interface BrandMarkProps {
  size?: number;
  className?: string;
}

const MARK_SRC = '/src/assets/images/pyari_ai_mark_1797928869404.jpg';

export function BrandMark({ size = 40, className = '' }: BrandMarkProps) {
  const [imgFailed, setImgFailed] = useState(false);

  if (imgFailed) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 128 128"
        fill="none"
        aria-label="Pyari AI logo"
        className={className}
      >
        <path
          d="M64 16C37.5 16 16 36.1 16 61c0 11.1 4.3 21.2 11.5 29.1L22 108l20.7-7.1C49.2 104.1 56.4 106 64 106c26.5 0 48-20.1 48-45S90.5 16 64 16z"
          stroke="#0d0d0d"
          strokeWidth="8"
          strokeLinejoin="round"
        />
        <path
          d="M64 36c6.5 7 9.5 16.2 9.5 26 0 5.5-3.4 10.6-9.5 14-6.1-3.4-9.5-8.5-9.5-14 0-9.8 3-19 9.5-26z"
          stroke="#0d0d0d"
          strokeWidth="6"
          strokeLinejoin="round"
        />
        <path
          d="M44 45c10 2.5 16.8 10.8 19.6 21.8-7.4-.5-14.2-4.6-17.8-11.2-1.4-2.7-2-6.5-1.8-10.6zM84 45c-10 2.5-16.8 10.8-19.6 21.8 7.4-.5 14.2-4.6 17.8-11.2 1.4-2.7 2-6.5 1.8-10.6z"
          stroke="#0d0d0d"
          strokeWidth="5.5"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  return (
    <img
      src={MARK_SRC}
      alt="Pyari AI"
      width={size}
      height={size}
      referrerPolicy="no-referrer"
      onError={() => setImgFailed(true)}
      className={`object-contain select-none mix-blend-multiply ${className}`}
      style={{ width: size, height: size }}
    />
  );
}
