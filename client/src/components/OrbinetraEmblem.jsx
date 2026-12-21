import { useState } from 'react';

/**
 * Official ORBINETRA 3D graphical emblem ONLY (zero text, letters, or slogans inside the logo).
 * Uses optimized transparent WebP with PNG fallback and GPU-accelerated orbital light sweep,
 * emerald glow halo, intro entrance sequence, subtle idle motion, and reduced-motion fallback.
 */
export default function OrbinetraEmblem({
  size = 38,
  variant = 'header',
  animated = true,
  className = ''
}) {
  const [fallbackPng, setFallbackPng] = useState(false);

  const isHero = variant === 'intro' || variant === 'splash' || variant === 'hero';
  const webpSrc = isHero
    ? '/brand/orbinetra-emblem-transparent.webp'
    : '/brand/orbinetra-emblem-header.webp';
  const pngSrc = isHero
    ? '/brand/orbinetra-emblem-512.png'
    : '/brand/orbinetra-emblem-header.png';

  return (
    <span
      className={`orbinetra-emblem orbinetra-emblem-${variant}${animated ? ' is-animated' : ''} ${className}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {/* Subtle emerald/cyan ambient glow */}
      <span className="emblem-halo" />

      {/* Travelling orbital light ring */}
      <span className="emblem-orbit-trace" />

      {/* Official transparent 3D emblem artwork */}
      <span className="emblem-3d-tilt">
        <picture className="emblem-picture">
          {!fallbackPng && <source srcSet={webpSrc} type="image/webp" />}
          <img
            src={pngSrc}
            alt=""
            width={size}
            height={size}
            decoding="async"
            loading={variant === 'footer' ? 'lazy' : 'eager'}
            className="emblem-img"
            onError={() => {
              if (!fallbackPng) setFallbackPng(true);
            }}
          />
        </picture>
        {/* Subtle hover specular light sweep */}
        <span className="emblem-sheen" />
      </span>
    </span>
  );
}
