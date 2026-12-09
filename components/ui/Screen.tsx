import { use, type ReactNode } from 'react';
import { View } from 'react-native';
import { HeaderShownContext } from 'expo-router/react-navigation';

import { SafeAreaView } from '@/components/ui/primitives/SafeAreaView';
import { cn } from '@/lib/utils';

// Insets apply on every side: iPhone Duo reports its status strip as a right inset.
// The inner View is the box absolutely positioned children measure from; on the padded SafeAreaView they would sit under the insets.
export function Screen({ className, children }: { className?: string; children: ReactNode }) {
  const headerShown = use(HeaderShownContext);

  return (
    <SafeAreaView
      className="bg-background flex-1"
      // SafeAreaView pads by its provider's insets, not its own position, so under a header it would add the status bar again.
      edges={headerShown ? ['left', 'right', 'bottom'] : undefined}
    >
      <View className={cn('flex-1', className)}>{children}</View>
    </SafeAreaView>
  );
}
