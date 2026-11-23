import React, { useEffect, useState } from 'react';
import { Image, ImageProps, ImageSource } from 'expo-image';
import { getAuthenticatedImageSource, isR2MediaUrl } from '@/services/media-api-client';

export interface RocketPostImageProps extends Omit<ImageProps, 'source'> {
  sourceUrl?: string | null;
  fallbackSource?: ImageSource;
}

/**
 * Hook to resolve an image source for posts.
 * If the image is stored in R2, it dynamically acquires a fresh Firebase ID token
 * and sends it via the HTTP Authorization header (never exposing tokens in URLs).
 * If the image is stored in Cloudinary, it resolves synchronously without extra network requests.
 */
export function usePostImageSource(sourceUrl?: string | null): ImageSource | null {
  const [authenticatedSource, setAuthenticatedSource] = useState<{
    url: string;
    source: ImageSource;
  } | null>(null);

  useEffect(() => {
    let isMounted = true;
    if (!sourceUrl || !isR2MediaUrl(sourceUrl)) return;

    getAuthenticatedImageSource(sourceUrl)
      .then((authSource) => {
        if (isMounted) {
          setAuthenticatedSource({ url: sourceUrl, source: authSource });
        }
      })
      .catch((err) => {
        console.warn('[Rocket media] Failed to obtain image auth headers:', err);
      });

    return () => {
      isMounted = false;
    };
  }, [sourceUrl]);

  if (!sourceUrl) return null;
  if (!isR2MediaUrl(sourceUrl)) return { uri: sourceUrl };
  return authenticatedSource?.url === sourceUrl ? authenticatedSource.source : null;
}

/**
 * Secure image component for rendering post media.
 * Automatically handles Cloudinary (synchronous public CDN) and R2 (authenticated private storage).
 */
export function RocketPostImage({
  sourceUrl,
  fallbackSource,
  ...props
}: RocketPostImageProps) {
  const resolvedSource = usePostImageSource(sourceUrl);

  if (!resolvedSource) {
    if (fallbackSource) {
      return <Image source={fallbackSource} {...props} />;
    }
    return null;
  }

  return <Image source={resolvedSource} {...props} />;
}
