import type { components } from '@/types/api.generated';

export type ApiSchemas = components['schemas'];
export type ApiEnvelopeDto<T = unknown> = Omit<ApiSchemas['ApiEnvelope'], 'data'> & {
  data?: T | null;
};

export type TerrainPref = ApiSchemas['OnboardingRequest']['terrain_pref'];
export type PulseVisibility = ApiSchemas['OnboardingRequest']['pulse_visibility'];
export type PartyMode = ApiSchemas['CreatePartyRequest']['mode'];
export type QuestTrack = 'expedition' | 'city_micro' | 'seasonal' | 'anywhere';
export type TabKey = 'pulse' | 'quests' | 'parties' | 'board';

export type OnboardingRequestDto = ApiSchemas['OnboardingRequest'];
export type CreatePartyRequestDto = ApiSchemas['CreatePartyRequest'];
export type CheckInIntentRequestDto = ApiSchemas['CheckInIntentRequest'];
export type CompleteCheckInRequestDto = ApiSchemas['CompleteCheckInRequest'];
export type SignupRequestDto = ApiSchemas['SignupRequest'];
export type LoginRequestDto = ApiSchemas['LoginRequest'];
export type EmailOtpSendRequestDto = ApiSchemas['EmailOtpSendRequest'];
export type EmailOtpVerifyRequestDto = ApiSchemas['EmailOtpVerifyRequest'];
export type OAuthLoginRequestDto = ApiSchemas['OAuthLoginRequest'];
export type RefreshTokenRequestDto = ApiSchemas['RefreshTokenRequest'];

export type BadgeTier = 'bronze' | 'silver' | 'gold' | 'obsidian';
export type QuestDifficulty = 'easy' | 'moderate' | 'hard' | 'extreme';

export interface BadgeModel {
  id: string;
  slug?: string;
  quest_id?: string | null;
  name: string;
  subtitle: string;
  description?: string;
  icon: string;
  rarity: 'common' | 'rare' | 'summit' | 'seasonal';
  tier?: BadgeTier;
  emblem_key?: string;
  asset_key?: string | null;
  design_metadata_json?: Record<string, unknown>;
  accent_color: string;
  track: QuestTrack;
}

export interface SpotModel {
  id: string;
  slug?: string;
  name: string;
  region: string;
  lat?: number;
  lng?: number;
  radius_meters: number;
  order_index?: number;
  requires_photo?: boolean;
  elevation_meters: number;
  points: number;
  access_type: string;
  recommended_hours: string;
  safety_note: string;
  cleared: boolean;
  badge: BadgeModel;
}

export interface QuestModel {
  id: string;
  slug?: string;
  title: string;
  subtitle: string;
  description?: string;
  region: string;
  track: QuestTrack;
  difficulty: QuestDifficulty | 'Easy' | 'Moderate' | 'Challenging';
  min_waypoints_required?: number;
  is_ordered?: boolean;
  is_active?: boolean;
  xp_reward?: number;
  allow_coop?: boolean;
  estimated_time: string;
  accent_color: string;
  badge: BadgeModel;
  cleared_spots: number;
  total_spots: number;
  bookmarked: boolean;
  distance_km?: number | null;
  spots: SpotModel[];
}

export interface PaginatedQuestsResponse {
  items: QuestModel[];
  total: number;
  page: number;
  page_size: number;
  has_next: boolean;
}

export interface ProfilePublic {
  id: string;
  handle: string | null;
  display_name: string;
  avatar_preset_id: string;
  avatar_data_url: string | null;
  bio: string;
  macro_region: string;
  terrain_pref: TerrainPref;
  pulse_visibility: PulseVisibility;
  show_exact_gps: false;
  total_points: number;
  explorer_level: number;
  current_streak_weeks: number;
  member_since_bucket: string;
}

export interface UserBadgeModel {
  id: string;
  user_id: string;
  badge: BadgeModel;
  quest_id: string;
  spot_id: string;
  earned_at_bucket: string;
  points_awarded: number;
  earned_via_trip_id?: string | null;
}

export interface GallerySnapModel {
  id: string;
  user_id: string;
  quest_id: string;
  quest_title: string;
  spot_id: string;
  spot_name: string;
  badge_icon: string;
  badge_name: string;
  image_data_url: string;
  exif_stripped: boolean;
  captured_at_bucket: string;
}

export interface PulsePostModel {
  id: string;
  author_handle: string;
  author_name: string;
  author_avatar_preset: string;
  quest_id: string;
  quest_title: string;
  spot_name: string;
  region: string;
  badge_icon: string;
  badge_name: string;
  points_awarded: number;
  elevation_label: string;
  quest_progress: string;
  visited_spots?: string[];
  quest_completed?: boolean;
  caption: string;
  image_url: string | null;
  route_points?: [number, number][];
  feed_scope: 'global' | 'following' | 'near_you';
  kudos_count: number;
  liked_by_me: boolean;
  bookmarked_by_me: boolean;
  posted_bucket: string;
}

export interface PartyQuestModel {
  id: string;
  title: string;
  quest_id: string;
  region: string;
  mode: 'async_relay' | 'together';
  members: string[];
  cleared_spots: number;
  total_spots: number;
  invite_code: string;
}

export interface ActivityItemModel {
  id: string;
  kind: 'check_in' | 'badge' | 'quest_complete' | 'profile' | 'streak';
  title: string;
  subtitle: string;
  points_delta: number;
  time_bucket: string;
}

export interface CommentModel {
  id: string;
  post_id: string;
  author_handle: string;
  author_name: string;
  body: string;
  time_bucket: string;
}

export interface NotificationModel {
  id: string;
  kind: 'kudos' | 'comment' | 'follow' | 'badge' | 'squad_invite';
  title: string;
  entity_id: string | null;
  read: boolean;
  time_bucket: string;
}

export type TripVisibility = 'private' | 'public' | 'followers';
export type TripStatus = 'recording' | 'completed' | 'published';

export interface CreateTripRequestDto {
  title: string;
  description?: string | null;
  visibility?: TripVisibility;
}

export interface TripPointInputDto {
  seq: number;
  recorded_at: string;
  lat: number;
  lng: number;
  elevation_m?: number;
  accuracy_m?: number | null;
  speed_mps?: number | null;
}

export interface TripPointBatchRequestDto {
  client_batch_id: string;
  points: TripPointInputDto[];
}

export interface TripPointBatchResponseDto {
  trip_id: string;
  client_batch_id: string;
  inserted_count: number;
  duplicate: boolean;
  total_points: number;
}

export interface TripDetailDto {
  id: string;
  author_handle?: string | null;
  author_name: string;
  author_avatar_preset: string;
  title: string;
  description?: string | null;
  visibility: TripVisibility;
  status: TripStatus;
  detail_polyline?: string | null;
  feed_polyline?: string | null;
  distance_m: number;
  elevation_gain_m: number;
  like_count: number;
  comment_count: number;
  started_bucket: string;
  ended_bucket?: string | null;
}

export interface TripCompleteResponseDto {
  trip: TripDetailDto;
  already_published: boolean;
  newly_completed_quest_ids: string[];
  newly_awarded_badges: BadgeModel[];
  xp_earned: number;
}
