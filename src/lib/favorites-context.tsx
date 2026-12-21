import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import {
  readFavorites,
  readRecentlyViewed,
  toggleFavoriteProduct,
  upsertRecentProduct,
  writeFavorites,
  writeRecentlyViewed,
  type SavedProductSnapshot,
} from "./shopper-memory";

interface FavoritesContextValue {
  favorites: SavedProductSnapshot[];
  recentlyViewed: SavedProductSnapshot[];
  favoritesOpen: boolean;
  openFavorites: () => void;
  closeFavorites: () => void;
  isFavorite: (id: string) => boolean;
  toggleFavorite: (product: SavedProductSnapshot) => void;
  removeFavorite: (id: string) => void;
  clearFavorites: () => void;
  trackRecentProduct: (product: SavedProductSnapshot) => void;
}

const FavoritesContext = createContext<FavoritesContextValue | null>(null);

export function FavoritesProvider({ children }: { children: ReactNode }) {
  const [favorites, setFavorites] = useState<SavedProductSnapshot[]>([]);
  const [recentlyViewed, setRecentlyViewed] = useState<SavedProductSnapshot[]>([]);
  const [favoritesOpen, setFavoritesOpen] = useState(false);

  useEffect(() => {
    setFavorites(readFavorites());
    setRecentlyViewed(readRecentlyViewed());
  }, []);

  const openFavorites = useCallback(() => setFavoritesOpen(true), []);
  const closeFavorites = useCallback(() => setFavoritesOpen(false), []);

  const isFavorite = useCallback(
    (id: string) => favorites.some((item) => item.id === id),
    [favorites],
  );

  const toggleFavorite = useCallback((product: SavedProductSnapshot) => {
    setFavorites((prev) => {
      const next = toggleFavoriteProduct(prev, product);
      writeFavorites(next);
      return next;
    });
  }, []);

  const removeFavorite = useCallback((id: string) => {
    setFavorites((prev) => {
      const next = prev.filter((item) => item.id !== id);
      writeFavorites(next);
      return next;
    });
  }, []);

  const clearFavorites = useCallback(() => {
    setFavorites([]);
    writeFavorites([]);
  }, []);

  const trackRecentProduct = useCallback((product: SavedProductSnapshot) => {
    setRecentlyViewed((prev) => {
      const next = upsertRecentProduct(prev, product);
      writeRecentlyViewed(next);
      return next;
    });
  }, []);

  return (
    <FavoritesContext.Provider
      value={{
        favorites,
        recentlyViewed,
        favoritesOpen,
        openFavorites,
        closeFavorites,
        isFavorite,
        toggleFavorite,
        removeFavorite,
        clearFavorites,
        trackRecentProduct,
      }}
    >
      {children}
    </FavoritesContext.Provider>
  );
}

export function useFavorites() {
  const ctx = useContext(FavoritesContext);
  if (!ctx) throw new Error("useFavorites deve ser usado dentro de <FavoritesProvider>");
  return ctx;
}
