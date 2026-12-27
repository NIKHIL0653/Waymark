import React from 'react';
import { Coffee, Compass, Mountain, Sun, Sunset, Trees, Users } from 'lucide-react-native';

interface BadgeIconProps {
  name: string;
  size?: number;
  color?: string;
}

export function BadgeIcon({ name, size = 20, color = '#F4F7F5' }: BadgeIconProps): React.ReactElement {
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
}
