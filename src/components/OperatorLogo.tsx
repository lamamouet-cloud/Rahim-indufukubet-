import { MobileMoneyProvider } from '../types/game';

interface OperatorLogoProps {
  operator: MobileMoneyProvider | string;
  size?: 'sm' | 'md' | 'lg';
  showLabel?: boolean;
}

export function OperatorLogo({
  operator,
  size = 'md',
  showLabel = false,
}: OperatorLogoProps) {
  const dim =
    size === 'sm' ? 'w-7 h-7' : size === 'lg' ? 'w-11 h-11' : 'w-9 h-9';
  const name = String(operator || '');

  const renderSvg = () => {
    if (name === 'Wave') {
      return (
        <svg
          viewBox="0 0 40 40"
          className={`${dim} rounded-xl shrink-0`}
          aria-label="Logo Wave"
        >
          <rect width="40" height="40" rx="10" fill="#1DC4FF" />
          <circle cx="20" cy="19" r="9.5" fill="#111827" />
          <path
            d="M16.5 16.5 C18 15, 22 15, 23.5 16.5"
            stroke="#FFFFFF"
            strokeWidth="2"
            strokeLinecap="round"
            fill="none"
          />
          <circle cx="17.5" cy="20.5" r="1.4" fill="#FFFFFF" />
          <circle cx="22.5" cy="20.5" r="1.4" fill="#FFFFFF" />
          <path
            d="M27.5 15 L31 11.5 M29 19.5 L33 19.5 M27.5 24 L31 27.5"
            stroke="#FFFFFF"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        </svg>
      );
    }

    if (name === 'Orange Money') {
      return (
        <svg
          viewBox="0 0 40 40"
          className={`${dim} rounded-xl shrink-0`}
          aria-label="Logo Orange Money"
        >
          <rect width="40" height="40" rx="10" fill="#FF7900" />
          <rect x="6" y="29" width="28" height="4.5" rx="2" fill="#111827" />
          <path
            d="M11 19 L20 11 L20 15.5 L29 15.5 L29 22.5 L20 22.5 L20 27 Z"
            fill="#FFFFFF"
          />
          <circle cx="26.5" cy="11.5" r="3" fill="#111827" />
        </svg>
      );
    }

    if (name === 'MTN Mobile Money') {
      return (
        <svg
          viewBox="0 0 40 40"
          className={`${dim} rounded-xl shrink-0`}
          aria-label="Logo MTN Mobile Money"
        >
          <rect width="40" height="40" rx="10" fill="#FFCC00" />
          <ellipse cx="20" cy="20" rx="15" ry="9.5" fill="#0F172A" />
          <text
            x="20"
            y="23"
            textAnchor="middle"
            fill="#FFCC00"
            fontSize="9.5"
            fontWeight="900"
            fontFamily="system-ui, sans-serif"
          >
            MTN
          </text>
        </svg>
      );
    }

    if (name === 'Moov Money') {
      return (
        <svg
          viewBox="0 0 40 40"
          className={`${dim} rounded-xl shrink-0`}
          aria-label="Logo Moov Money"
        >
          <rect width="40" height="40" rx="10" fill="#0066B3" />
          <circle cx="20" cy="20" r="13" fill="#FF6600" />
          <path
            d="M12.5 24 L15 15.5 L20 21.5 L25 15.5 L27.5 24"
            stroke="#FFFFFF"
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
        </svg>
      );
    }

    return (
      <svg
        viewBox="0 0 40 40"
        className={`${dim} rounded-xl shrink-0`}
        aria-label={name}
      >
        <rect width="40" height="40" rx="10" fill="#111827" />
        <text
          x="20"
          y="24"
          textAnchor="middle"
          fill="#FFFFFF"
          fontSize="12"
          fontWeight="800"
          fontFamily="system-ui, sans-serif"
        >
          {name.slice(0, 2).toUpperCase() || 'MM'}
        </text>
      </svg>
    );
  };

  if (!showLabel) return renderSvg();

  return (
    <span className="inline-flex items-center gap-2">
      {renderSvg()}
      <span className="font-bold text-xs sm:text-sm">{name}</span>
    </span>
  );
}
