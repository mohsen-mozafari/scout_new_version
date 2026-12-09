import { createContext, use, useEffect, useRef, type ReactNode } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  BottomSheetModal,
  BottomSheetScrollView,
  BottomSheetView,
} from '@expo/ui/community/bottom-sheet';
import { CloseButton, Typography, useThemeColor } from 'heroui-native';

import { fittedSheetBottomClass, scrollingSheetModifiers } from '@/components/ui/sheetPlatform';
import { cn } from '@/lib/utils';

export interface SheetProps {
  isPresented: boolean;
  onDismiss: () => void;
  /** Leave out to size the sheet to its content. */
  snapPoints?: ('half' | 'full')[];
  children: ReactNode;
}

interface SheetPartProps {
  className?: string;
  children: ReactNode;
}

const DismissContext = createContext<() => void>(() => {});

// Inputs inside a sheet need variant="secondary": the default field color matches the sheet background.
function SheetRoot({ isPresented, onDismiss, snapPoints, children }: SheetProps) {
  const sheetRef = useRef<BottomSheetModal>(null);
  const shownRef = useRef(false);
  const overlay = useThemeColor('overlay');
  const insets = useSafeAreaInsets();
  const scrolls = Boolean(snapPoints);

  useEffect(() => {
    if (isPresented === shownRef.current) return;
    shownRef.current = isPresented;
    if (isPresented) sheetRef.current?.present();
    else sheetRef.current?.dismiss();
  }, [isPresented]);

  return (
    <BottomSheetModal
      ref={sheetRef}
      snapPoints={snapPoints?.map((point) => (point === 'half' ? '50%' : '100%'))}
      enablePanDownToClose
      backgroundStyle={{ backgroundColor: overlay }}
      modifiers={scrolls ? scrollingSheetModifiers : undefined}
      contentWindowInsets={scrolls ? { top: insets.top } : undefined}
      onDismiss={() => {
        shownRef.current = false;
        onDismiss();
      }}
    >
      <DismissContext value={onDismiss}>
        <BottomSheetView style={scrolls ? { flex: 1 } : undefined}>
          <View className={scrolls ? 'flex-1 gap-4' : cn('gap-4', fittedSheetBottomClass)}>
            {children}
          </View>
        </BottomSheetView>
      </DismissContext>
    </BottomSheetModal>
  );
}

function SheetHeader({
  title,
  description,
  className,
}: {
  title: string;
  description?: string;
  className?: string;
}) {
  const dismiss = use(DismissContext);

  return (
    <View className={cn('gap-1 px-5', className)}>
      <View className="flex-row items-center justify-between gap-3">
        <Typography.Heading type="h4" className="flex-1">
          {title}
        </Typography.Heading>
        <CloseButton onPress={dismiss} />
      </View>
      {description ? (
        <Typography.Paragraph color="muted">{description}</Typography.Paragraph>
      ) : null}
    </View>
  );
}

function SheetBody({
  children,
  className,
  contentContainerClassName,
  scroll,
}: SheetPartProps & { scroll?: boolean; contentContainerClassName?: string }) {
  if (!scroll) return <View className={cn('gap-3 px-5', className)}>{children}</View>;
  return (
    <BottomSheetScrollView
      className={cn('flex-1', className)}
      contentContainerClassName={cn('pb-safe-offset-4 gap-3 px-5', contentContainerClassName)}
    >
      {children}
    </BottomSheetScrollView>
  );
}

function SheetFooter({ children, className }: SheetPartProps) {
  return <View className={cn('gap-2 px-5', className)}>{children}</View>;
}

export const Sheet = Object.assign(SheetRoot, {
  Header: SheetHeader,
  Body: SheetBody,
  Footer: SheetFooter,
});
