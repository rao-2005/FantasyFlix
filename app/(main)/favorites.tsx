import React, { useState } from 'react';
import { StyleSheet, View, Text, ScrollView, TouchableOpacity, Modal, Pressable, Platform, useWindowDimensions } from 'react-native';
import Animated, { 
  FadeInDown, 
  LinearTransition, 
  withTiming, 
  withSequence, 
  withSpring,
  Easing,
  runOnJS,
  FadeIn,
  FadeOut,
  SlideInDown,
  SlideOutDown,
  ZoomIn,
  ZoomOut,
  useAnimatedScrollHandler
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { BlurView } from 'expo-blur';
import { useScrollContext } from '../../constants/ScrollContext';

import { useTheme } from '../../constants/ThemeContext';
import { useAppStore } from '../../store/appStore';
import { Theme } from '../../constants/theme';
import { MovieCard } from '../../components/movies/MovieCard';
import { CinematicBackground } from '../../components/ui/CinematicBackground';
import { LinearGradient } from 'expo-linear-gradient';

// Custom Dissolve Exit Animation
const dissolveExit = (values: any) => {
  'worklet';
  const duration = 250; 
  const animations = {
    opacity: withTiming(0, { duration }),
    transform: [
      { scale: withTiming(0.8, { duration, easing: Easing.out(Easing.quad) }) },
      { translateY: withTiming(-15, { duration, easing: Easing.out(Easing.quad) }) },
    ],
  };
  const initialValues = {
    opacity: 1,
    transform: [
      { scale: 1 },
      { translateY: 0 },
    ],
  };
  return { initialValues, animations };
};

export default function FavoritesScreen() {
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const favoriteMovies = useAppStore(state => state.favoriteMovies);
  const toggleFavorite = useAppStore(state => state.toggleFavorite);
  
  type SortOption = 'dateAdded' | 'releaseDate' | 'nameAsc' | 'nameDesc';
  const [sortOption, setSortOption] = useState<SortOption>('dateAdded');
  const [isSortModalVisible, setIsSortModalVisible] = useState(false);
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [isDeleteModalVisible, setIsDeleteModalVisible] = useState(false);
  const { scrollY } = useScrollContext();

  const onScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      scrollY.value = event.contentOffset.y;
    },
  });

  const { width } = useWindowDimensions();
  const GRID_PADDING = 20;
  const numColumns = width > 1100 ? 5 : width > 800 ? 4 : width > 600 ? 3 : 2;
  // Subtract padding from both sides, divide evenly; -6 gives natural breathing room
  const cardWidth = Math.floor((width - GRID_PADDING * 2) / numColumns) - 6;
  const cardHeight = Math.floor(cardWidth * 1.5);

  const handleSelectionToggle = (id: number) => {
    if (!isSelectionMode) {
      setIsSelectionMode(true);
      setSelectedIds([id]);
    } else {
      setSelectedIds(prev => 
        prev.includes(id) ? prev.filter(i => i !== id) : [...prev, id]
      );
    }
  };

  const cancelSelection = () => {
    setIsSelectionMode(false);
    setSelectedIds([]);
  };

  const confirmDelete = () => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    selectedIds.forEach(id => {
      const movie = favoriteMovies.find(m => m.id === id);
      if (movie) toggleFavorite(movie);
    });
    setIsSelectionMode(false);
    setSelectedIds([]);
    setIsDeleteModalVisible(false);
  };

  const sortedMovies = [...favoriteMovies].sort((a, b) => {
    switch (sortOption) {
      case 'nameAsc':
        return (a.title || a.name || '').localeCompare(b.title || b.name || '');
      case 'nameDesc':
        return (b.title || b.name || '').localeCompare(a.title || a.name || '');
      case 'releaseDate':
        const dateA = new Date(a.release_date || a.first_air_date || 0).getTime();
        const dateB = new Date(b.release_date || b.first_air_date || 0).getTime();
        return dateB - dateA;
      case 'dateAdded':
      default:
        // Since newest added is at the end, B - A makes newest appear first
        return (b.addedAt || 0) - (a.addedAt || 0); 
    }
  });

  return (
    <CinematicBackground>
      <View style={[styles.root, { paddingTop: insets.top }]}>
        <View style={styles.headerContainer}>
          <View style={styles.header}>
            <View style={styles.headerTop}>
              <Text style={[styles.title, { color: theme.colors.text }]}>My Collection</Text>
              {favoriteMovies.length > 0 && (
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  {!isSelectionMode && (
                    <TouchableOpacity 
                      onPress={() => setIsSortModalVisible(true)}
                      style={[styles.selectBtn, { backgroundColor: `${theme.colors.primary}22`, paddingHorizontal: 12 }]}
                    >
                      <Ionicons name="swap-vertical" size={20} color={theme.colors.primary} />
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity 
                    onPress={isSelectionMode ? cancelSelection : () => setIsSelectionMode(true)}
                    style={[styles.selectBtn, { 
                      backgroundColor: isSelectionMode ? 'rgba(255,255,255,0.1)' : `${theme.colors.primary}22`,
                      paddingHorizontal: 12
                    }]}
                  >
                    <Ionicons 
                      name={isSelectionMode ? "close" : "checkbox-outline"} 
                      size={22} 
                      color={isSelectionMode ? theme.colors.text : theme.colors.primary} 
                    />
                  </TouchableOpacity>
                </View>
              )}
            </View>
          </View>
        </View>

        <Animated.ScrollView 
          contentContainerStyle={styles.scrollContent} 
          showsVerticalScrollIndicator={false}
          onScroll={onScroll}
          scrollEventThrottle={16}
        >
          <View style={styles.grid}>
              {sortedMovies.map((movie, index) => (
                <Animated.View
                  key={movie.id}
                  entering={FadeInDown.delay(index * 50).springify()}
                  exiting={dissolveExit}
                  layout={LinearTransition.springify()}
                  style={{ width: cardWidth, marginBottom: 16 }}
                >
                  <MovieCard
                    movie={movie}
                    width={cardWidth}
                    height={cardHeight}
                    showTitle
                    containerStyle={{ marginRight: 0 }}
                    isSelectionMode={isSelectionMode}
                    isSelected={selectedIds.includes(movie.id)}
                    onSelectionToggle={handleSelectionToggle}
                  />
                </Animated.View>
              ))}
              {favoriteMovies.length === 0 && (
                <Text style={[styles.emptyText, { color: theme.colors.textSecondary }]}>
                  You haven't saved anything yet.
                </Text>
              )}
            </View>
        </Animated.ScrollView>

        {isSelectionMode && selectedIds.length > 0 && (
          <Animated.View 
            entering={FadeInDown} 
            exiting={FadeOut}
            style={[styles.deleteActionContainer, { bottom: insets.bottom + 85 }]}
          >
            <TouchableOpacity 
              style={[styles.deleteFab, Platform.OS === 'web' && { maxWidth: 400, alignSelf: 'center', width: '100%' }]} 
              onPress={() => setIsDeleteModalVisible(true)}
              activeOpacity={0.8}
            >
                <LinearGradient
                  colors={[theme.colors.primary, theme.colors.accent]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={styles.deleteFabGradient}
                >
                  <Ionicons name="trash" size={24} color="white" />
                  <Text style={styles.deleteFabText}>Remove ({selectedIds.length})</Text>
                </LinearGradient>
              </TouchableOpacity>
          </Animated.View>
        )}

        <Modal
          visible={isDeleteModalVisible}
          transparent
          animationType="none"
          onRequestClose={() => setIsDeleteModalVisible(false)}
        >
          <View style={styles.modalOverlay}>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => setIsDeleteModalVisible(false)}>
              <BlurView intensity={20} tint="dark" style={StyleSheet.absoluteFill} />
            </Pressable>
            
            <Animated.View 
              entering={ZoomIn.duration(300).easing(Easing.out(Easing.quad))} 
              exiting={ZoomOut.duration(200)}
              style={[styles.modalContent, { backgroundColor: theme.colors.surface }]}
            >
              <View style={[styles.modalIconContainer, { backgroundColor: `${Theme.colors.primary}22` }]}>
                <Ionicons name="trash" size={32} color={Theme.colors.primary} />
              </View>
              
              <Text style={[styles.modalTitle, { color: theme.colors.text }]}>Remove Items?</Text>
              <Text style={[styles.modalSubtitle, { color: theme.colors.textSecondary }]}>
                Are you sure you want to remove {selectedIds.length} items from your collection? This action cannot be undone.
              </Text>
              
              <View style={styles.modalButtons}>
                <TouchableOpacity 
                  style={[styles.modalButton, { backgroundColor: theme.colors.surfaceHighlight }]} 
                  onPress={() => setIsDeleteModalVisible(false)}
                >
                  <Text style={[styles.modalButtonText, { color: theme.colors.textSecondary }]}>Cancel</Text>
                </TouchableOpacity>
                
                <TouchableOpacity 
                  style={[styles.modalButton, { backgroundColor: Theme.colors.primary }]} 
                  onPress={confirmDelete}
                >
                  <Text style={[styles.modalButtonText, { color: 'white' }]}>Remove</Text>
                </TouchableOpacity>
              </View>
            </Animated.View>
          </View>
        </Modal>
        <Modal
          visible={isSortModalVisible}
          transparent
          animationType="none"
          onRequestClose={() => setIsSortModalVisible(false)}
        >
          <View style={styles.modalOverlay}>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => setIsSortModalVisible(false)}>
              <BlurView intensity={20} tint="dark" style={StyleSheet.absoluteFill} />
            </Pressable>
            
            <Animated.View 
              entering={ZoomIn.duration(250).easing(Easing.out(Easing.quad))} 
              exiting={ZoomOut.duration(200)}
              style={[styles.modalContent, { backgroundColor: theme.colors.surface }]}
            >
              <Text style={[styles.modalTitle, { color: theme.colors.text, marginBottom: 20 }]}>Sort By</Text>
              
              {[
                { id: 'dateAdded', label: 'Date Added', icon: 'time-outline' as const },
                { id: 'releaseDate', label: 'Release Date', icon: 'calendar-outline' as const },
                { id: 'nameAsc', label: 'A-Z', icon: 'text-outline' as const },
                { id: 'nameDesc', label: 'Z-A', icon: 'text-outline' as const },
              ].map((opt) => (
                <TouchableOpacity
                  key={opt.id}
                  style={[
                    styles.sortOption,
                    sortOption === opt.id && { backgroundColor: `${theme.colors.primary}22`, borderColor: theme.colors.primary }
                  ]}
                  onPress={() => {
                    setSortOption(opt.id as SortOption);
                    setIsSortModalVisible(false);
                    Haptics.selectionAsync();
                  }}
                >
                  <Ionicons name={opt.icon} size={20} color={sortOption === opt.id ? theme.colors.primary : theme.colors.textSecondary} />
                  <Text style={[
                     styles.sortOptionText, 
                     { color: sortOption === opt.id ? theme.colors.primary : theme.colors.text }
                  ]}>{opt.label}</Text>
                  {sortOption === opt.id && (
                    <Ionicons name="checkmark" size={20} color={theme.colors.primary} style={{ marginLeft: 'auto' }} />
                  )}
                </TouchableOpacity>
              ))}
            </Animated.View>
          </View>
        </Modal>
      </View>
    </CinematicBackground>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  headerContainer: {
    width: '100%',
    maxWidth: 1200,
    alignSelf: 'center',
    paddingTop: 20,
  },
  contentContainer: {
    width: '100%',
    maxWidth: 1200,
    alignSelf: 'center',
  },
  header: {
    paddingHorizontal: 20,
    paddingBottom: 20,
    zIndex: 10,
  },
  headerTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  title: {
    fontSize: Theme.typography.sizes.h1,
    fontFamily: Theme.typography.fontFamily.heavy,
  },
  selectBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 12,
  },
  selectBtnText: {
    fontSize: Theme.typography.sizes.small,
    fontFamily: Theme.typography.fontFamily.bold,
  },
  scrollContent: {
    paddingBottom: 150,
  },
  // No alignSelf/maxWidth on grid — those break Android flex inside ScrollView
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 20,
    justifyContent: 'space-between',
  },
  cardWrapper: {
    marginBottom: 20,
    position: 'relative',
  },
  emptyText: {
    fontSize: Theme.typography.sizes.body,
    textAlign: 'center',
    width: '100%',
    marginTop: 40,
    fontFamily: Theme.typography.fontFamily.regular,
  },
  deleteActionContainer: {
    position: 'absolute',
    left: 20,
    right: 20,
    zIndex: 100,
    alignItems: 'center',
  },
  deleteFab: {
    width: '100%',
    height: 56,
    borderRadius: 28,
    overflow: 'hidden',
    shadowColor:Theme.colors.primary,
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.5,
    shadowRadius: 15,
    elevation: 10,
  },
  deleteFabGradient: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  deleteFabText: {
    color: 'white',
    fontSize: Theme.typography.sizes.body,
    fontFamily: Theme.typography.fontFamily.bold,
  },
  modalOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
    backgroundColor: 'rgba(0,0,0,0.4)',
  },
  modalContent: {
    width: '100%',
    maxWidth: 400,
    borderRadius: 32,
    padding: 24,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  modalIconContainer: {
    width: 64,
    height: 64,
    borderRadius: 32,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 20,
  },
  modalTitle: {
    fontSize: Theme.typography.sizes.h3,
    fontFamily: Theme.typography.fontFamily.bold,
    marginBottom: 12,
    textAlign: 'center',
  },
  modalSubtitle: {
    fontSize: Theme.typography.sizes.body,
    fontFamily: Theme.typography.fontFamily.regular,
    textAlign: 'center',
    marginBottom: 32,
    lineHeight: 22,
    paddingHorizontal: 10,
  },
  modalButtons: {
    flexDirection: 'row',
    gap: 12,
    width: '100%',
  },
  modalButton: {
    flex: 1,
    height: 54,
    borderRadius: 18,
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalButtonText: {
    fontSize: Theme.typography.sizes.body,
    fontFamily: Theme.typography.fontFamily.bold,
  },
  sortOption: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: 16,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: 'transparent',
    gap: 12,
  },
  sortOptionText: {
    fontSize: Theme.typography.sizes.body,
    fontFamily: Theme.typography.fontFamily.medium,
  },
});
