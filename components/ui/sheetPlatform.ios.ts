import { ignoreSafeArea } from '@expo/ui/swift-ui/modifiers';

export const scrollingSheetModifiers = [ignoreSafeArea({ regions: 'container', edges: 'bottom' })];

export const fittedSheetBottomClass = '';
