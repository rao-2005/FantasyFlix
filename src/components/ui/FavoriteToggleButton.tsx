import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Plus, Check } from 'lucide-react';
import { useFavoritesStore } from '../../store/favoritesStore';
import { buttonPressProps } from '../../utils/animations';

interface FavoriteToggleButtonProps {
  item: any;
  showText?: boolean;
  className?: string;
  style?: React.CSSProperties;
  size?: 'normal' | 'large' | 'compact';
}

export function FavoriteToggleButton({
  item,
  className = '',
  style,
  size = 'normal',
}: FavoriteToggleButtonProps) {
  const isFavorite = useFavoritesStore((s) => s.isFavorite(item?.id));
  const toggleFavorite = useFavoritesStore((s) => s.toggleFavorite);

  const handleClick = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!item) return;
    toggleFavorite(item);
  };

  const isLarge = size === 'large';
  const isCompact = size === 'compact';
  const iconDim = isLarge ? 48 : isCompact ? 36 : 44;

  return (
    <motion.button
      {...buttonPressProps}
      type="button"
      onClick={handleClick}
      className={`fav-toggle-btn ${isFavorite ? 'is-active' : ''} ${className}`}
      title={isFavorite ? 'Remove from Favourites' : 'Add to Favourites'}
      aria-label={isFavorite ? 'In Favourites' : 'Add to Favourites'}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: iconDim,
        height: iconDim,
        padding: 0,
        borderRadius: isCompact ? 10 : 14,
        cursor: 'pointer',
        transition: 'all 0.25s cubic-bezier(0.22, 1, 0.36, 1)',
        position: 'relative',
        overflow: 'hidden',
        userSelect: 'none',
        flexShrink: 0,
        ...style,
      }}
    >
      <AnimatePresence mode="wait" initial={false}>
        {isFavorite ? (
          <motion.div
            key="check-state"
            initial={{ scale: 0.35, rotate: -45, opacity: 0 }}
            animate={{ scale: 1, rotate: 0, opacity: 1 }}
            exit={{ scale: 0.35, rotate: 45, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
          >
            <Check
              size={isLarge ? 21 : isCompact ? 16 : 19}
              strokeWidth={2.8}
              className="fav-toggle-icon"
              style={{ color: '#34d399' }}
            />
          </motion.div>
        ) : (
          <motion.div
            key="plus-state"
            initial={{ scale: 0.35, rotate: 45, opacity: 0 }}
            animate={{ scale: 1, rotate: 0, opacity: 1 }}
            exit={{ scale: 0.35, rotate: -45, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
          >
            <Plus
              size={isLarge ? 21 : isCompact ? 16 : 19}
              strokeWidth={2.5}
              className="fav-toggle-icon"
            />
          </motion.div>
        )}
      </AnimatePresence>
    </motion.button>
  );
}
