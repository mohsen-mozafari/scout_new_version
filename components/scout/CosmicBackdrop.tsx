import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Line, Path } from 'react-native-svg';
import { useResearch } from '@/lib/scout/research-store';
import { ink } from '@/lib/scout/theme';

const COSMIC_SKY_ASSET = require('../../assets/images/cosmic-backdrop.png');

export const CosmicBackdrop = memo(function CosmicBackdrop() {
  const themeMode = useResearch((s) => s.themeMode);

  if (themeMode === 'obsidian') {
    return (
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: ink.bgObsidian }]}
      />
    );
  }

  return (
    <View
      pointerEvents="none"
      renderToHardwareTextureAndroid
      style={[StyleSheet.absoluteFill, styles.base]}
    >
      {/* Minimal abstract deep-space atmospheric zenith — smooth dithered dark tones, non-photographic */}
      <Image
        source={COSMIC_SKY_ASSET}
        contentFit="cover"
        contentPosition="top"
        cachePolicy="memory"
        transition={0}
        style={styles.skyImage}
      />

      {/* Crisp native-DPI minimal observatory geometry */}
      <Svg
        viewBox="0 0 400 280"
        preserveAspectRatio="xMidYMin slice"
        style={styles.orbitalSvg}
      >
        {/* Primary clean orbital arc */}
        <Path
          d="M -40 168 Q 195 22 440 116"
          fill="none"
          stroke="rgba(125, 224, 255, 0.13)"
          strokeWidth={0.85}
        />
        {/* Secondary delicate dashed trajectory */}
        <Path
          d="M -20 206 Q 210 74 430 162"
          fill="none"
          stroke="rgba(168, 180, 255, 0.085)"
          strokeWidth={0.7}
          strokeDasharray="2.5 6.5"
        />
        {/* Minimal zenith meridian curve */}
        <Path
          d="M 226 -18 Q 294 94 422 178"
          fill="none"
          stroke="rgba(216, 236, 255, 0.055)"
          strokeWidth={0.6}
        />

        {/* Quiet orbital node */}
        <Circle cx={314} cy={78} r={6} fill="rgba(125, 224, 255, 0.09)" />
        <Circle cx={314} cy={78} r={1.9} fill="rgba(125, 224, 255, 0.65)" />

        {/* Subtle geometric starfield pinpoints (vector-sharp on any DPI) */}
        <Circle cx={46} cy={38} r={0.9} fill="rgba(235, 245, 255, 0.42)" />
        <Circle cx={118} cy={62} r={0.7} fill="rgba(200, 226, 255, 0.3)" />
        <Circle cx={248} cy={34} r={1.0} fill="rgba(235, 248, 255, 0.48)" />
        <Circle cx={356} cy={46} r={0.8} fill="rgba(180, 232, 255, 0.35)" />
        <Circle cx={88} cy={124} r={0.65} fill="rgba(210, 230, 255, 0.24)" />

        {/* Minimal observatory reticle */}
        <Line x1={158} y1={28} x2={166} y2={28} stroke="rgba(220, 242, 255, 0.24)" strokeWidth={0.55} />
        <Line x1={162} y1={24} x2={162} y2={32} stroke="rgba(220, 242, 255, 0.24)" strokeWidth={0.55} />
      </Svg>

      {/* Seamless dissolve into pure AMOLED black */}
      <LinearGradient
        colors={['transparent', 'rgba(0, 0, 0, 0.48)', '#000000']}
        locations={[0, 0.58, 1]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={styles.amoledDissolve}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  base: {
    backgroundColor: '#000000',
  },
  skyImage: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: '100%',
    height: '100%',
  },
  orbitalSvg: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    width: '100%',
    height: 260,
  },
  amoledDissolve: {
    position: 'absolute',
    top: 220,
    left: 0,
    right: 0,
    height: 190,
  },
});
