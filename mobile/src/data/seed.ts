import { PartyQuestModel, PulsePostModel } from '@/types/domain';

export const AVATAR_PRESETS = [
  { id: 'pine_compass', label: 'Pine Compass', icon: 'compass', color: '#5848CC' },
  { id: 'amber_summit', label: 'Amber Summit', icon: 'mountain', color: '#E08A1E' },
  { id: 'midnight_lantern', label: 'Lantern', icon: 'sun', color: '#8B7BEA' },
  { id: 'ridge_owl', label: 'Ridge Crest', icon: 'trees', color: '#5848CC' },
  { id: 'fjord_wave', label: 'Golden Coast', icon: 'sunset', color: '#D6453D' },
  { id: 'sunset_cairn', label: 'Trail Brew', icon: 'coffee', color: '#E08A1E' },
] as const;

export const MACRO_REGIONS = [
  'Himachal Pradesh, IN',
  'Kolkata, IN',
  'Mumbai Metropolitan, IN',
  'Bengaluru, IN',
  'Lisbon, PT',
  'Kyoto, JP',
  'Pacific Northwest, US',
  'Alps, CH',
  'Global / Traveling',
] as const;

export const SEED_PULSE: PulsePostModel[] = [];
export const SEED_PARTIES: PartyQuestModel[] = [];
