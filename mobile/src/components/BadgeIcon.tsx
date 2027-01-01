import React from 'react';
import { Coffee, Compass, Mountain, Sun, Sunset, Trees, Users } from 'lucide-react-native';
import { theme } from '@/theme/tokens';

interface BadgeIconProps {
  name: string;
  size?: number;
  color?: string;
}

export const BadgeIcon = React.memo(function BadgeIcon({
  name,
  size = 20,
  color = theme.colors.textPrimary,
}: BadgeIconProps): React.ReactElement {
  switch (name) {
    case 'mountain':
      return <Mountain size={size} color={color} strokeWidth={2} />;
    case 'trees':
      return <Trees size={size} color={color} strokeWidth={2} />;
    case 'coffee':
      return <Coffee size={size} color={color} strokeWidth={2} />;
    case 'sunset':
      return <Sunset size={size} color={color} strokeWidth={2} />;
    case 'sun':
      return <Sun size={size} color={color} strokeWidth={2} />;
    case 'users':
      return <Users size={size} color={color} strokeWidth={2} />;
    default:
      return <Compass size={size} color={color} strokeWidth={2} />;
  }
});
