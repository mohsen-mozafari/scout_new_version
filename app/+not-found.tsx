import { Link, Stack } from 'expo-router';
import { Typography } from 'heroui-native';
import { View } from 'react-native';

export default function NotFoundScreen() {
  return (
    <>
      <Stack.Screen options={{ title: 'Oops!' }} />
      <View>
        <Typography.Paragraph>This screen doesn&apos;t exist.</Typography.Paragraph>

        <Link href="/">
          <Typography.Paragraph>Go to home screen!</Typography.Paragraph>
        </Link>
      </View>
    </>
  );
}
