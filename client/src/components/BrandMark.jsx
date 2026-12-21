import OrbinetraEmblem from './OrbinetraEmblem.jsx';

export default function BrandMark({ showTagline = false, size = 'md', onDark = false, symbolOnly = false }) {
  const iconSize = size === 'xl' ? 88 : size === 'lg' ? 44 : size === 'sm' ? 36 : 40;
  const variant = size === 'lg' ? 'footer' : 'header';

  return (
    <span className={`brand-lockup brand-lockup-${size}${onDark ? ' on-dark' : ''}`}>
      <OrbinetraEmblem size={iconSize} variant={variant} />
      {!symbolOnly && (
        <span className="brand-wordmark-stack">
          <span className="brand-wordmark">
            ORBI<span className="brand-accent">NETRA</span>
          </span>
          {showTagline && <span className="brand-tagline">THE WORLD. UNFILTERED.</span>}
        </span>
      )}
    </span>
  );
}
