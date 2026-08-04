import { useState, useEffect } from 'react';

export type GoogleMapType = 'satellite' | 'roadmap' | 'terrain' | 'hybrid';

export function useGoogleMapTiles(mapType: GoogleMapType = 'satellite') {
  const [session, setSession] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    const controller = new AbortController();

    const fetchSession = async () => {
      try {
        const apiMapType = mapType;
        const res = await fetch('/api/maps/session', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mapType: apiMapType }),
            signal: controller.signal
        });
        if (!res.ok) {
            console.warn("Google Maps Tile Session API returned status:", res.status);
            return;
        }
        const contentType = res.headers.get('content-type');
        if (contentType && contentType.includes('application/json')) {
            const data = await res.json();
            if (isMounted && data.session) {
                setSession(data.session);
            }
        } else {
            console.error("Expected JSON response for tile session but got:", await res.text());
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return; // Expected cleanup
        }
        if (isMounted) {
          console.error("Failed to fetch Google Maps Tile Session", err);
        }
      }
    };
    fetchSession();
    return () => {
      isMounted = false;
      controller.abort();
    };
  }, [mapType]);

  return session;
}
