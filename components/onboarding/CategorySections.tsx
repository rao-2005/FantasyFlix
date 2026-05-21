import React, { useEffect, useState } from 'react';
import { StyleSheet, View, Text, ScrollView, TouchableOpacity, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { Theme } from '../../constants/theme';
import { useTheme } from '../../constants/ThemeContext';
import { useAppStore } from '../../store/appStore';
import { fetchGenreThumbnail, getImageUrl } from '../../api/tmdb';

interface SectionProps {
  title: string;
  children: React.ReactNode;
}

const Section = ({ title, children }: SectionProps) => {
  const theme = useTheme();
  const isDarkMode = theme.colors.isDark;
  
  return (
    <View style={styles.sectionContainer}>
      <Text style={[styles.sectionTitle, { color: isDarkMode ? '#FFF' : '#000' }]}>{title}</Text>
      <ScrollView 
        horizontal 
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.horizontalScroll}
      >
        {children}
      </ScrollView>
    </View>
  );
};

const REMOTE_STUDIO_LOGOS: Record<string, string> = {
  netflix: 'https://image.tmdb.org/t/p/original/pbpMk2JmcoNnQwx5JGpXngfoWtp.jpg',
  jiohotstar: 'https://image.tmdb.org/t/p/original/kVqjgpcwvDJOhCupjcLzwwtOp52.jpg',
  prime: 'https://image.tmdb.org/t/p/original/pvske1MyAoymrs5bguRfVqYiM9a.jpg',
  hulu: 'https://image.tmdb.org/t/p/original/bxBlRPEPpMVDc4jMhSrTf2339DW.jpg',
  marvel: 'https://image.tmdb.org/t/p/original/hUzeosd33nzE5MCNsZxCGEKTXaQ.png',
  disney: 'https://image.tmdb.org/t/p/original/97yvRBw1GzX7fXprcF80er19ot.jpg',
  hbo: 'https://image.tmdb.org/t/p/original/jbe4gVSfRlbPTdESXhEKpornsfu.jpg',
  dc: 'https://image.tmdb.org/t/p/original/53WLa6t6HKBpIEUSmsit29kBUOV.png',
};

const REMOTE_LANG_IMAGES: Record<string, string> = {
  hi: 'https://images.unsplash.com/photo-1536440136628-849c177e76a1?q=80&w=600&auto=format&fit=crop',
  en: 'https://images.unsplash.com/photo-1440404653325-ab127d49abc1?q=80&w=600&auto=format&fit=crop',
  ta: 'https://images.unsplash.com/photo-1478720568477-152d9b164e26?q=80&w=600&auto=format&fit=crop',
  te: 'https://images.unsplash.com/photo-1517604931442-7e0c8ed2963c?q=80&w=600&auto=format&fit=crop',
  kn: 'https://images.unsplash.com/photo-1485846234645-a62644f84728?auto=format&fit=crop&q=80&w=600',
  ml: 'https://images.unsplash.com/photo-1542204165-65bf26472b9b?q=80&w=600&auto=format&fit=crop',
};

export const StudioCard = ({ id }: { id: string }) => {
  const router = useRouter();
  const setActivePlatform = useAppStore(state => state.setActivePlatform);
  const setHasOnboarded = useAppStore(state => state.setHasOnboarded);
  const hasOnboarded = useAppStore(state => state.hasOnboarded);
  const logo = REMOTE_STUDIO_LOGOS[id];

  const handlePress = () => {
    setActivePlatform(id);
    setHasOnboarded(true);
    if (Platform.OS !== 'web' && hasOnboarded && router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(main)');
    }
  };

  return (
    <TouchableOpacity 
      activeOpacity={0.8} 
      style={styles.studioCard}
      onPress={handlePress}
    >
      <LinearGradient
        colors={['#2A2A35', '#1A1A22']}
        style={StyleSheet.absoluteFillObject}
      />
      <Image 
        source={{ uri: logo }} 
        style={styles.studioLogo} 
        contentFit="contain"
      />
    </TouchableOpacity>
  );
}

export const LanguageCard = ({ name, nativeName, id }: { name: string, nativeName: string, id: string }) => {
  const theme = useTheme();
  const router = useRouter();
  const setActiveLanguage = useAppStore(state => state.setActiveLanguage);
  const setHasOnboarded = useAppStore(state => state.setHasOnboarded);
  const hasOnboarded = useAppStore(state => state.hasOnboarded);
  const toggleLanguage = useAppStore(state => state.toggleLanguage);
  const isSelected = useAppStore(state => state.selectedLanguageIds.includes(id));
  const hasGenresSelected = useAppStore(state => state.selectedGenreIds.length > 0);
  const image = REMOTE_LANG_IMAGES[id];

  const handlePress = () => {
    if (hasGenresSelected) {
      toggleLanguage(id);
    } else {
      setActiveLanguage(id);
      setHasOnboarded(true);
      if (Platform.OS !== 'web' && hasOnboarded && router.canGoBack()) {
        router.back();
      } else {
        router.replace('/(main)');
      }
    }
  };

  return (
    <TouchableOpacity 
      activeOpacity={0.8} 
      style={[styles.languageCard, hasGenresSelected && isSelected && { borderColor: theme.colors.primary }]}
      onPress={handlePress}
    >
      <Image 
        source={{ uri: image }} 
        style={StyleSheet.absoluteFillObject}
        contentFit="cover"
      />
      <LinearGradient
        colors={['rgba(0,0,0,0.7)', 'rgba(0,0,0,0.2)']}
        start={{ x: 0, y: 0.5 }}
        end={{ x: 1, y: 0.5 }}
        style={StyleSheet.absoluteFillObject}
      />
      <View style={styles.languageTextContainer}>
        <Text style={styles.languageNativeName}>{nativeName}</Text>
        <Text style={styles.languageName}>{name}</Text>
      </View>
      {hasGenresSelected && isSelected && (
        <View style={[styles.checkBadge, { backgroundColor: theme.colors.primary }]}>
          <Ionicons name="checkmark" size={12} color="#FFF" />
        </View>
      )}
    </TouchableOpacity>
  );
};

export const GenreSectionCard = ({ name, id }: { name: string, id: number }) => {
  const theme = useTheme();
  const [image, setImage] = useState<string | null>(null);
  const toggleGenre = useAppStore(state => state.toggleGenre);
  const isSelected = useAppStore(state => state.selectedGenreIds.includes(id));

  useEffect(() => {
    fetchGenreThumbnail(id).then(url => setImage(url));
  }, [id]);

  return (
    <TouchableOpacity 
      activeOpacity={0.8} 
      style={[styles.genreSectionCard, isSelected && { borderColor: theme.colors.primary }]}
      onPress={() => toggleGenre(id)}
    >
      <Image 
        source={image ? { uri: image } : null} 
        style={StyleSheet.absoluteFillObject}
        contentFit="cover"
      />
      <LinearGradient
        colors={['transparent', 'rgba(0,0,0,0.85)']}
        style={StyleSheet.absoluteFillObject}
      />
      <Text style={styles.genreLabel}>{name}</Text>
      {isSelected && (
        <View style={[styles.checkBadge, { backgroundColor: theme.colors.primary }]}>
          <Ionicons name="checkmark" size={12} color="#FFF" />
        </View>
      )}
    </TouchableOpacity>
  );
};

export const CategorySections = () => {
  return (
    <View style={styles.container}>
      <Section title="Studios & Platform">
        <StudioCard id="netflix" />
        <StudioCard id="jiohotstar" />
        <StudioCard id="prime" />
        <StudioCard id="hulu" />
        <StudioCard id="marvel" />
        <StudioCard id="disney" />
        <StudioCard id="hbo" />
        <StudioCard id="dc" />
      </Section>

      <Section title="Popular Languages">
        <LanguageCard id="hi" nativeName="हिन्दी" name="Hindi" />
        <LanguageCard id="en" nativeName="English" name="English" />
        <LanguageCard id="ta" nativeName="தமிழ்" name="Tamil" />
        <LanguageCard id="te" nativeName="తెలుగు" name="Telugu" />
        <LanguageCard id="kn" nativeName="ಕನ್ನಡ" name="Kannada" />
        <LanguageCard id="ml" nativeName="മലയാളം" name="Malayalam" />
      </Section>

      <Section title="Popular Genres">
        <GenreSectionCard id={28} name="Action" />
        <GenreSectionCard id={12} name="Adventure" />
        <GenreSectionCard id={16} name="Animation" />
        <GenreSectionCard id={35} name="Comedy" />
        <GenreSectionCard id={80} name="Crime" />
        <GenreSectionCard id={99} name="Documentary" />
        <GenreSectionCard id={18} name="Drama" />
        <GenreSectionCard id={10751} name="Family" />
        <GenreSectionCard id={10749} name="Romance" />
        <GenreSectionCard id={878} name="Sci-Fi" />
      </Section>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    paddingBottom: 100,
  },
  sectionContainer: {
    marginBottom: 24,
  },
  sectionTitle: {
    fontSize: 18,
    fontFamily: Theme.typography.fontFamily.bold,
    color: '#FFF',
    marginLeft: 20,
    marginBottom: 12,
  },
  horizontalScroll: {
    paddingHorizontal: 20,
    gap: 12,
  },
  studioCard: {
    width: 120,
    height: 80,
    borderRadius: 12,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 15,
  },
  studioLogo: {
    width: '100%',
    height: '100%',
  },
  languageCard: {
    width: 160,
    height: 90,
    borderRadius: 12,
    overflow: 'hidden',
    justifyContent: 'center',
    padding: 15,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  languageTextContainer: {
    zIndex: 2,
  },
  languageNativeName: {
    color: '#FFF',
    fontSize: 18,
    fontFamily: Theme.typography.fontFamily.bold,
  },
  languageName: {
    color: 'rgba(255,255,255,0.7)',
    fontSize: 12,
    fontFamily: Theme.typography.fontFamily.regular,
  },
  genreSectionCard: {
    width: 150,
    height: 90,
    borderRadius: 12,
    overflow: 'hidden',
    justifyContent: 'flex-end',
    padding: 12,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  genreLabel: {
    color: '#FFF',
    fontSize: 16,
    fontFamily: Theme.typography.fontFamily.bold,
    zIndex: 2,
  },
  selectedCard: {
    borderColor: Theme.colors.primary,
  },
  checkBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: Theme.colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 3,
  },
});
