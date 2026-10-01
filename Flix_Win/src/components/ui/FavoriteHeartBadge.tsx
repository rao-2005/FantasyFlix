import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Heart } from 'lucide-react';

interface FavoriteHeartBadgeProps {
  isFavorite: boolean;
  size?: number;
  className?: string;
  style?: React.CSSProperties;
  onClick?: (e: React.MouseEvent) => void;
  showTooltip?: boolean;
}

export function FavoriteHeartBadge({
  isFavorite,
  size = 14,
  className = '',
  style,
  onClick,
  showTooltip = true,
}: FavoriteHeartBadgeProps) {
  if (!isFavorite) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ scale: 0.4, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        exit={{ scale: 0.4, opacity: 0 }}
        transition={{ type: 'spring', stiffness: 500, damping: 28 }}
        className={`fav-heart-badge ${className}`}
        style={style}
        title={showTooltip ? 'Saved in Favourites' : undefined}
        onClick={onClick}
      >
        <Heart
          size={size}
          fill="#ec4899"
          color="#ec4899"
          style={{ filter: 'drop-shadow(0 0 6px rgba(236, 72, 153, 0.65))' }}
        />
      </motion.div>
    </AnimatePresence>
  );
}
