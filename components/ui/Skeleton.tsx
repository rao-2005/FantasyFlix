import React from 'react';
import { ViewStyle } from 'react-native';
import { SkeletonLoader } from './SkeletonLoader';

interface SkeletonProps {
  width?: number | string;
  height?: number | string;
  borderRadius?: number;
  style?: ViewStyle;
}

export const Skeleton: React.FC<SkeletonProps> = ({ width, height, borderRadius = 8, style }) => {
  return (
    <SkeletonLoader
      width={width}
      height={height}
      borderRadius={borderRadius}
      // Apply style container safely
      children={undefined}
    />
  );
};
