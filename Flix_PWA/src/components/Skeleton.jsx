import { useTheme } from '../hooks/useTheme';

export function Skeleton({ width, height, borderRadius = 12, style = {} }) {
  const theme = useTheme();
  const isDark = theme.id !== 'light';

  return (
    <div
      className={isDark ? 'skeleton' : 'skeleton-light'}
      style={{ width, height, borderRadius, ...style }}
    />
  );
}
