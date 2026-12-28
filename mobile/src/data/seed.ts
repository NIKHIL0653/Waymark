import { BadgeModel, PartyQuestModel, PulsePostModel, QuestModel } from '@/types/domain';

export const AVATAR_PRESETS = [
  { id: 'pine_compass', label: 'Pine Compass', icon: 'compass', color: '#5B4BD5' },
  { id: 'amber_summit', label: 'Amber Summit', icon: 'mountain', color: '#E08A1E' },
  { id: 'midnight_lantern', label: 'Lantern', icon: 'sun', color: '#8B7BEA' },
  { id: 'ridge_owl', label: 'Ridge Crest', icon: 'trees', color: '#5B4BD5' },
  { id: 'fjord_wave', label: 'Golden Coast', icon: 'sunset', color: '#D6453D' },
  { id: 'sunset_cairn', label: 'Trail Brew', icon: 'coffee', color: '#E08A1E' },
] as const;

export const MACRO_REGIONS = [
  'Picnic Garden, Kolkata, IN',
  'Mumbai Metropolitan, IN',
  'Bengaluru, IN',
  'Himachal Pradesh, IN',
  'Lisbon, PT',
  'Kyoto, JP',
  'Pacific Northwest, US',
  'Alps, CH',
  'Global / Traveling',
] as const;

export const SEED_BADGES: Record<string, BadgeModel> = {
  bdg_neighbourhood: {
    id: 'bdg_neighbourhood',
    name: 'Neighbourhood Explorer',
    subtitle: 'Local Quest Verified',
    icon: 'map-pin',
    rarity: 'rare',
    accent_color: '#5B4BD5',
    track: 'city_micro',
  },
  bdg_kirana: {
    id: 'bdg_kirana',
    name: 'Kirana Regular',
    subtitle: 'Sanjay Kirana Store Check-in',
    icon: 'compass',
    rarity: 'common',
    accent_color: '#8B7BEA',
    track: 'city_micro',
  },
  bdg_sminka: {
    id: 'bdg_sminka',
    name: 'Fresh Cut',
    subtitle: 'Sminka Salon Check-in',
    icon: 'sparkles',
    rarity: 'common',
    accent_color: '#5B4BD5',
    track: 'city_micro',
  },
};

export const SEED_QUESTS: QuestModel[] = [
  {
    id: 'q_neighbourhood',
    title: 'Neighbourhood Quest',
    subtitle: 'Visit Sanjay Kirana Store and Sminka on Picnic Garden Rd. Add photos for +15% bonus points.',
    region: 'Picnic Garden, Kolkata, IN',
    track: 'city_micro',
    difficulty: 'Easy',
    estimated_time: '15–30 mins',
    accent_color: '#5B4BD5',
    badge: SEED_BADGES.bdg_neighbourhood,
    cleared_spots: 0,
    total_spots: 2,
    bookmarked: false,
    spots: [
      {
        id: 'sp_sanjay_kirana',
        name: 'Sanjay Kirana Store',
        region: 'Picnic Garden, Kolkata, IN',
        lat: 22.527571,
        lng: 88.388681,
        radius_meters: 15,
        elevation_meters: 9,
        points: 100,
        access_type: 'Public Outdoor',
        recommended_hours: '07:00–22:00',
        safety_note: 'Public storefront on Picnic Garden Rd, opposite Sugam Habitat.',
        cleared: false,
        badge: SEED_BADGES.bdg_kirana,
      },
      {
        id: 'sp_sminka',
        name: 'Sminka',
        region: 'Picnic Garden, Kolkata, IN',
        lat: 22.52762,
        lng: 88.38848,
        radius_meters: 15,
        elevation_meters: 9,
        points: 100,
        access_type: 'Public Indoor',
        recommended_hours: '09:00–21:00',
        safety_note: 'Sminka Family Salon right beside Sanjay Kirana Store.',
        cleared: false,
        badge: SEED_BADGES.bdg_sminka,
      },
    ],
  },
];

export const SEED_PULSE: PulsePostModel[] = [];
export const SEED_PARTIES: PartyQuestModel[] = [];
