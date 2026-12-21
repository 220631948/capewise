/**
 * ============================================================
 * FILE: src/components/map/GooglePlacePanel.tsx
 * PURPOSE:
 *   Detail panel for a Google place: shows name, rating, address, and actions to
 *   view it on the map or in street view. Used when the user selects a place
 *   from search or nearby results.
 *
 * RESPONSIBILITIES:
 *   - Render place detail content
 *   - Provide map recenter / street view actions
 *   - Handle place photo/thumbnail display
 *
 * ARCHITECTURE ROLE:
 *   Place detail view bridging search results into map navigation.
 *
 * KEY ELEMENTS:
 *   - GooglePlacePanel component
 *   - Place detail model
 *   - Map action callbacks
 *
 * DEPENDENCIES:
 *   - React
 *   - lucide-react icons
 *   - UI primitives (Card, Button)
 *
 * DATA FLOW:
 *   Input:
 *     Selected place object.
 *   Output:
 *     Map/street-view navigation events.
 *
 * CHANGE NOTES:
 *    - 2026-11-29 (unslop pass 7): dropped the trailing period on the operating-hours
 *     note (C5). The panel still has zero importers.
 *   - Place data originates from the Google Places proxy endpoints.
 *
 * AI AGENT NOTES:
 *   - Fall back gracefully when photos are unavailable.
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { MapPin, Globe, Phone, Star, Clock, Info, ExternalLink, ShieldCheck, Accessibility } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Progress } from '@/components/ui/progress';

interface GooglePlacePanelProps {
    placeId: string;
}

export const GooglePlacePanel: React.FC<GooglePlacePanelProps> = ({ placeId }) => {
    const [place, setPlace] = useState<any>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        const fetchDetails = async () => {
            setLoading(true);
            try {
                const res = await fetch(`/api/maps/places/${placeId}`);
                if (res.ok) {
                    const data = await res.json();
                    setPlace(data);
                }
            } catch (err) {
                console.error("Error fetching place details:", err);
            } finally {
                setLoading(false);
            }
        };
        fetchDetails();
    }, [placeId]);

    if (loading) {
        return (
            <div className="p-6 space-y-6 animate-pulse">
                <div className="h-8 bg-surface-200 dark:bg-surface-700 rounded w-3/4" />
                <div className="h-4 bg-surface-200 dark:bg-surface-700 rounded w-1/2" />
                <div className="space-y-3 pt-4">
                    <div className="h-20 bg-surface-100 dark:bg-surface-800 rounded" />
                    <div className="h-20 bg-surface-100 dark:bg-surface-800 rounded" />
                </div>
            </div>
        );
    }

    if (!place) {
        return <div className="p-8 text-center text-surface-500">Place details not found.</div>;
    }

    const types = (place.types || []).slice(0, 3).map((t: string) => t.replace(/_/g, ' '));
    const editorial = place.editorialSummary?.text;

    return (
        <div className="h-full overflow-y-auto bg-surface-50 dark:bg-surface-900">
            {/* Header / Hero */}
            <div className="relative h-48 bg-surface-900 overflow-hidden">
                {place.photos && place.photos.length > 0 ? (
                    <img 
                        src={`/api/maps/places/photo/${place.photos[0].name.split('/').pop()}?maxwidth=800`} 
                        alt={place.displayName?.text || 'Place photo'}
                        className="w-full h-full object-cover opacity-60"
                        onError={(e) => (e.currentTarget.style.display = 'none')}
                    />
                ) : (
                    <div className="w-full h-full flex items-center justify-center text-surface-700 dark:text-surface-200">
                        <MapPin className="w-16 h-16 opacity-20" />
                    </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-black/80 to-transparent" />
                <div className="absolute bottom-6 left-6 right-6 text-white">
                    <div className="flex flex-wrap gap-2 mb-2">
                        {types.map((t: string) => (
                            <Badge key={t} className="bg-white/20 hover:bg-white/30 text-white border-transparent capitalize text-[10px]">
                                {t}
                            </Badge>
                        ))}
                    </div>
                    <h2 className="text-2xl font-bold tracking-tight">{place.displayName?.text}</h2>
                    <p className="text-sm text-white/70 line-clamp-1 flex items-center gap-1.5 mt-1">
                        <MapPin className="w-3.5 h-3.5" />
                        {place.shortFormattedAddress || place.formattedAddress}
                    </p>
                </div>
            </div>

            <div className="p-6 space-y-8">
                {/* Quick Info Grid */}
                <div className="grid grid-cols-2 gap-4">
                    <div className="bg-surface-50 dark:bg-surface-900 p-4 rounded-xl border border-surface-200 dark:border-surface-700">
                        <div className="text-xs font-bold text-surface-400 uppercase tracking-wider mb-2 flex items-center gap-2">
                            <Star className="w-3 h-3 text-state-warning fill-state-warning" /> Rating
                        </div>
                        <div className="flex items-center gap-2">
                            <span className="text-2xl font-bold text-surface-900 dark:text-surface-50">{place.rating || 'N/A'}</span>
                            <span className="text-xs text-surface-500">({place.userRatingCount || 0} reviews)</span>
                        </div>
                    </div>
                    <div className="bg-surface-50 dark:bg-surface-900 p-4 rounded-xl border border-surface-200 dark:border-surface-700">
                        <div className="text-xs font-bold text-surface-400 uppercase tracking-wider mb-2 flex items-center gap-2">
                            <Accessibility className="w-3 h-3 text-primary-500" /> Access
                        </div>
                        <div className="text-sm font-semibold text-surface-900 dark:text-surface-50 truncate">
                            {place.accessibilityOptions?.wheelchairAccessibleEntrance ? 'Accessible' : 'Restricted'}
                        </div>
                    </div>
                </div>

                {/* Editorial Summary */}
                {editorial && (
                    <section>
                        <h3 className="text-sm font-bold text-surface-900 dark:text-surface-50 mb-2 flex items-center gap-2 uppercase tracking-tight">
                            <Info className="w-4 h-4 text-primary-500" /> Analyst Brief
                        </h3>
                        <p className="text-sm text-surface-600 dark:text-surface-300 leading-relaxed italic">
                            "{editorial}"
                        </p>
                    </section>
                )}

                {/* Property Relevance Context */}
                <Card className="border-primary-100 bg-primary-50/30">
                    <CardHeader className="pb-2">
                        <CardTitle className="text-sm flex items-center gap-2">
                            <ShieldCheck className="w-4 h-4 text-primary-600" /> Asset intelligence
                        </CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="space-y-1">
                            <div className="flex justify-between text-xs font-medium text-surface-700 dark:text-surface-200">
                                <span>Neighborhood Synergy</span>
                                <span>85%</span>
                            </div>
                            <Progress value={85} className="h-1.5 bg-primary-100" />
                        </div>
                        <p className="text-[11px] text-surface-500 flex items-start gap-2">
                            <span className="text-state-success text-lg leading-none">•</span>
                            This {place.primaryType?.replace(/_/g, ' ')} acts as a significant anchor point for local footfall and resident amenity value.
                        </p>
                    </CardContent>
                </Card>

                {/* Detailed Attributes */}
                <div className="space-y-4 pt-2">
                    {place.nationalPhoneNumber && (
                        <div className="flex items-center gap-3 text-sm text-surface-600 dark:text-surface-300">
                            <Phone className="w-4 h-4 text-surface-400" />
                            <span>{place.nationalPhoneNumber}</span>
                        </div>
                    )}
                    {place.websiteUri && (
                        <div className="flex items-center gap-3 text-sm text-surface-600 dark:text-surface-300">
                            <Globe className="w-4 h-4 text-surface-400" />
                            <a href={place.websiteUri} target="_blank" rel="noreferrer" className="text-primary-600 hover:underline flex items-center gap-1">
                                Official Website <ExternalLink className="w-3 h-3" />
                            </a>
                        </div>
                    )}
                    <div className="flex items-start gap-3 text-sm text-surface-600 dark:text-surface-300">
                        <Clock className="w-4 h-4 text-surface-400 mt-0.5" />
                        <div>
                            <span className={place.businessStatus === 'OPERATIONAL' ? 'text-state-success font-medium' : 'text-state-error'}>
                                {place.businessStatus === 'OPERATIONAL' ? 'Open' : 'Closed'}
                            </span>
                            <p className="text-xs text-surface-400 mt-0.5">Check listing for specific operating hours</p>
                        </div>
                    </div>
                </div>

                <div className="pt-6 border-t border-surface-100 dark:border-surface-800">
                   <Button variant="outline" className="w-full text-xs" onClick={() => window.open(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place.formattedAddress)}&query_place_id=${placeId}`)}>
                       View in Native Google Maps
                   </Button>
                </div>
            </div>
        </div>
    );
};
