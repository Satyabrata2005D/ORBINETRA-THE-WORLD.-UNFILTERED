import { useEffect } from 'react';

function setMetaTag(selector, attrName, attrVal, content) {
  let tag = document.querySelector(selector);
  if (!tag) {
    tag = document.createElement('meta');
    tag.setAttribute(attrName, attrVal);
    document.head.appendChild(tag);
  }
  tag.setAttribute('content', content);
}

export function useDocumentTitle(title, description, options = {}) {
  const {
    type = 'website',
    image = '',
    robots = 'index, follow',
    structuredData = null
  } = options;
  const structuredJson = structuredData ? JSON.stringify(structuredData) : '';

  useEffect(() => {
    const fullTitle = title ? `${title} · ORBINETRA` : 'ORBINETRA — THE WORLD. UNFILTERED.';
    document.title = fullTitle;

    setMetaTag('meta[property="og:title"]', 'property', 'og:title', fullTitle);
    setMetaTag('meta[name="twitter:title"]', 'name', 'twitter:title', fullTitle);
    setMetaTag('meta[property="og:type"]', 'property', 'og:type', type);
    setMetaTag('meta[name="robots"]', 'name', 'robots', robots);

    if (description) {
      setMetaTag('meta[name="description"]', 'name', 'description', description);
      setMetaTag('meta[property="og:description"]', 'property', 'og:description', description);
      setMetaTag('meta[name="twitter:description"]', 'name', 'twitter:description', description);
    }

    const origin = typeof window !== 'undefined' && window.location ? window.location.origin : '';
    const pathname = typeof window !== 'undefined' && window.location ? window.location.pathname : '/';
    const canonicalHref = origin ? `${origin}${pathname}` : '';
    if (canonicalHref) {
      let canonical = document.querySelector('link[rel="canonical"]');
      if (!canonical) {
        canonical = document.createElement('link');
        canonical.setAttribute('rel', 'canonical');
        document.head.appendChild(canonical);
      }
      canonical.setAttribute('href', canonicalHref);
      setMetaTag('meta[property="og:url"]', 'property', 'og:url', canonicalHref);
    }

    const resolvedImg = /^https?:\/\//i.test(image)
      ? image
      : (origin ? `${origin}/brand/orbinetra-emblem-512.png` : '/brand/orbinetra-emblem-512.png');
    setMetaTag('meta[property="og:image"]', 'property', 'og:image', resolvedImg);
    setMetaTag('meta[name="twitter:image"]', 'name', 'twitter:image', resolvedImg);

    const existingJsonLd = document.getElementById('orbinetra-jsonld');
    if (structuredJson) {
      const script = existingJsonLd || document.createElement('script');
      script.id = 'orbinetra-jsonld';
      script.type = 'application/ld+json';
      script.textContent = structuredJson;
      if (!existingJsonLd) document.head.appendChild(script);
    } else if (existingJsonLd) {
      existingJsonLd.remove();
    }
  }, [title, description, type, image, robots, structuredJson]);
}
