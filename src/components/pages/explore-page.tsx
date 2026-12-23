"use client";

import { useState, useCallback, useMemo, useEffect } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { MapLayout } from "@/components/map/map-layout";
import {
  ExploreSidebar,
  type ExploreView,
  type CollectionTab,
} from "@/components/sidebars/explore-sidebar";
import type { SearchLocation, SearchPickedPlace } from "@/components/panels/search-panel";
import { apiRequest } from "@/lib/query-client";
import { useUserLocation } from "@/hooks/use-user-location";
import { useMapSettings } from "@/hooks/use-map-settings";

interface UserData {
  id: string;
  email: string | null;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  profileImageUrl: string | null;
}

interface Place {
  id: string;
  googlePlaceId: string;
  name: string;
  formattedAddress: string;
  lat: number;
  lng: number;
  primaryType: string | null;
  types: string[] | null;
  priceLevel: string | null;
  photoRefs: string[] | null;
  neighborhood: string | null;
  locality: string | null;
  topTags?: Array<{ id: string; slug: string; displayName: string; categorySlug: string }>;
}

interface SavedPlace {
  id: string;
  userId: string | null;
  placeId: string;
  hasBeen: boolean;
  rating: number | null;
  emoji?: string | null;
  visitedAt: string | null;
  createdAt: string;
  saveCount?: number;
  trendingCount?: number;
  place: Place;
  savedBy?: {
    id: string;
    username: string | null;
    firstName: string | null;
    lastName: string | null;
    profileImageUrl: string | null;
  } | null;
}

// Optional collection overlays — null means default "Nearby"
const COLLECTION_TABS: CollectionTab[] = [
  { id: "trending", label: "Trending" },
  { id: "for-you", label: "For You" },
  { id: "following", label: "Following" },
];

export function ExplorePage({ user }: { user: UserData }) {
  useEffect(() => {
    localStorage.removeItem("twnsq-map-view");
  }, []);

  const { location: gpsLocation } = useUserLocation();
  const { radius, setRadius } = useMapSettings();

  // null = Nearby (default); one of the collection IDs = overlay
  const [activeTab, setActiveTab] = useState<string | null>(null);
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [currentView, setCurrentView] = useState<ExploreView>("list");
  const [viewingPlaceId, setViewingPlaceId] = useState<string | null>(null);
  const [activeFilters, setActiveFilters] = useState<{
    tags: string[];
    price: string | null;
    sort: string;
  }>({ tags: [], price: null, sort: "default" });

  // Search state — lives here so SearchBar can reflect current state when panel is closed
  const [searchQuery, setSearchQuery] = useState("");
  const [searchLocation, setSearchLocation] = useState<SearchLocation | null>(null);
  const [locationPickerOpen, setLocationPickerOpen] = useState(false);

  // The location used for API queries: custom takes precedence over GPS
  const activeLocation = searchLocation ?? gpsLocation;

  // Listen for radius changes from map-controls settings
  const [currentRadius, setCurrentRadius] = useState(radius);
  useEffect(() => {
    setCurrentRadius(radius);
  }, [radius]);
  useEffect(() => {
    const handler = (e: Event) => setCurrentRadius((e as CustomEvent).detail);
    window.addEventListener("map-radius-change", handler);
    return () => window.removeEventListener("map-radius-change", handler);
  }, []);

  const handleRadiusChange = useCallback(
    (r: number) => {
      setCurrentRadius(r);
      setRadius(r);
    },
    [setRadius]
  );

  const queryParams = useMemo(() => {
    const collection = activeTab ?? "nearby";
    const params = new URLSearchParams({ collection });
    if (activeLocation) {
      params.set("lat", String(activeLocation.lat));
      params.set("lng", String(activeLocation.lng));
      params.set("radius", String(currentRadius));
    }
    for (const tag of activeFilters.tags) params.append("tag", tag);
    if (activeFilters.price) params.set("price", activeFilters.price);
    return params.toString();
  }, [activeTab, activeLocation, currentRadius, activeFilters]);

  const {
    data: infiniteData,
    isLoading,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery<{
    places: SavedPlace[];
    currentUserPlaceData?: Record<
      string,
      {
        savedPlaceId: string | null;
        hasBeen: boolean;
        rating: number | null;
        emoji: string | null;
        lists: Array<{ id: string; name: string }>;
      }
    >;
    hasMore: boolean;
    nextCursor: string | null;
    reason?: string;
  }>({
    queryKey: ["collections", queryParams],
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams(queryParams);
      if (pageParam) params.set("cursor", pageParam as string);
      return apiRequest(`/api/collections?${params.toString()}`);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    // Nearby needs location; other collections can load without it
    enabled: activeTab !== null || !!activeLocation,
  });

  const rawPlaces = useMemo(
    () => infiniteData?.pages.flatMap((p) => p.places) || [],
    [infiniteData]
  );

  const currentUserPlaceData = useMemo(() => {
    if (!infiniteData) return null;
    const merged: Record<string, unknown> = {};
    for (const page of infiniteData.pages) {
      if (page.currentUserPlaceData) Object.assign(merged, page.currentUserPlaceData);
    }
    return Object.keys(merged).length > 0 ? (merged as Record<string, { savedPlaceId: string | null; hasBeen: boolean; rating: number | null; lists: Array<{ id: string; name: string }> }>) : null;
  }, [infiniteData]);

  const forYouReason = useMemo(
    () => infiniteData?.pages[0]?.reason || null,
    [infiniteData]
  );

  // A place opened from search joins the list and the map, so its panel has
  // something to show and the map has a pin to move to.
  const [pickedPlace, setPickedPlace] = useState<SavedPlace | null>(null);

  const places = useMemo(
    () =>
      pickedPlace
        ? [
            pickedPlace,
            ...rawPlaces.filter(
              (p) => p.place.googlePlaceId !== pickedPlace.place.googlePlaceId
            ),
          ]
        : rawPlaces,
    [pickedPlace, rawPlaces]
  );
  const mapPlaces =
    activeTab === "following"
      ? places
      : places.map(({ savedBy: _savedBy, ...rest }) => rest);

  // Toggle tab: clicking the active tab deselects it (back to nearby)
  const handleTabChange = useCallback((tabId: string) => {
    setActiveTab((prev) => (prev === tabId ? null : tabId));
    setSelectedPlaceId(null);
    setCurrentView("list");
    setViewingPlaceId(null);
    setActiveFilters({ tags: [], price: null, sort: "default" });
  }, []);

  const handlePlaceSelect = useCallback((savedPlaceId: string) => {
    setSelectedPlaceId(savedPlaceId);
    setCurrentView("detail");
    setViewingPlaceId(savedPlaceId);
  }, []);

  const handleOpenSearchPlace = useCallback((p: SearchPickedPlace) => {
    const id = `search-${p.googlePlaceId}`;
    setPickedPlace({
      id,
      userId: null,
      placeId: p.id ?? "",
      hasBeen: false,
      rating: null,
      visitedAt: null,
      createdAt: new Date().toISOString(),
      place: {
        id: p.id ?? "",
        googlePlaceId: p.googlePlaceId,
        name: p.name,
        formattedAddress: p.formattedAddress,
        lat: p.lat,
        lng: p.lng,
        primaryType: p.primaryType,
        types: null,
        priceLevel: p.priceLevel,
        photoRefs: p.photoRefs,
        neighborhood: p.neighborhood,
        locality: null,
      },
    });
    setSelectedPlaceId(id);
    setViewingPlaceId(id);
    setCurrentView("detail");
  }, []);

  const handleNavigate = useCallback((view: ExploreView, placeId?: string | null) => {
    if (view === "detail" && placeId) {
      setCurrentView(view);
      setViewingPlaceId(placeId);
      setSelectedPlaceId(placeId);
      return;
    }
    // Back from a place opened from search returns to the results.
    if (view !== "search") setLocationPickerOpen(false);
    const backToResults =
      view === "list" &&
      currentView === "detail" &&
      !!pickedPlace &&
      viewingPlaceId === pickedPlace.id &&
      !!searchQuery.trim();
    setCurrentView(backToResults ? "search" : view);
    if (view === "list") {
      setViewingPlaceId(null);
      if (pickedPlace && viewingPlaceId === pickedPlace.id) {
        setPickedPlace(null);
        setSelectedPlaceId(null);
      }
    }
  }, [currentView, pickedPlace, viewingPlaceId, searchQuery]);

  const locationLabel = searchLocation?.label ?? "Nearby";
  const isCustomLocation = !!searchLocation;

  const sidebar = (
    <ExploreSidebar
      tabs={COLLECTION_TABS}
      activeTab={activeTab}
      onTabChange={handleTabChange}
      places={places}
      isLoading={isLoading}
      currentView={currentView}
      viewingPlaceId={viewingPlaceId}
      onNavigate={handleNavigate}
      currentUserPlaceData={currentUserPlaceData}
      hasMore={!!hasNextPage}
      onLoadMore={() => fetchNextPage()}
      isLoadingMore={isFetchingNextPage}
      activeFilters={activeFilters}
      onFiltersChange={setActiveFilters}
      forYouReason={forYouReason}
      searchQuery={searchQuery}
      onSearchQueryChange={setSearchQuery}
      searchLocation={searchLocation}
      onSearchLocationChange={setSearchLocation}
      radius={currentRadius}
      onRadiusChange={handleRadiusChange}
      userGpsLocation={gpsLocation}
      onOpenSearchPlace={handleOpenSearchPlace}
      locationPickerOpen={locationPickerOpen}
      onLocationPickerOpenChange={setLocationPickerOpen}
    />
  );

  return (
    <MapLayout
      user={user}
      places={mapPlaces}
      selectedPlaceId={selectedPlaceId}
      onPlaceSelect={handlePlaceSelect}
      showSearch={true}
      searchQuery={searchQuery}
      onSearchQueryChange={(q) => {
        setSearchQuery(q);
        setLocationPickerOpen(false);
        if (q && currentView !== "search") handleNavigate("search");
      }}
      locationLabel={locationLabel}
      isCustomLocation={isCustomLocation}
      onOpenSearch={() => handleNavigate("search")}
      onOpenLocation={() => {
        const opening = !(currentView === "search" && locationPickerOpen);
        handleNavigate("search");
        setLocationPickerOpen(opening);
      }}
      onOverlayClick={currentView === "search" ? () => handleNavigate("list") : undefined}
      onClearSearch={() => setSearchQuery("")}
      onClearLocation={() => setSearchLocation(null)}
      showAvatars={activeTab === "following"}
      disableFitToPlaces={true}
      searchCenter={searchLocation ?? undefined}
      isSearchOpen={currentView === "search"}
    >
      {sidebar}
    </MapLayout>
  );
}
