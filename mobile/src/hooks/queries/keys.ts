export const queryKeys = {
  board: {
    all: ['board'] as const,
    me: (userId: string | null) => ['board', 'me', userId] as const,
  },
  badges: {
    all: ['badges'] as const,
    me: (userId: string | null) => ['badges', 'me', userId] as const,
  },
  quests: {
    all: ['quests'] as const,
    nearby: (userId: string | null) => ['quests', 'nearby', userId] as const,
  },
  feed: {
    all: ['feed'] as const,
    pulse: (userId: string | null) => ['feed', 'pulse', userId] as const,
    stories: (userId: string | null) => ['feed', 'stories', userId] as const,
    trips: (scope: 'discover' | 'following' = 'discover', userId: string | null = null) =>
      ['feed', 'trips', scope, userId] as const,
  },
  parties: {
    all: ['parties'] as const,
    list: (userId: string | null) => ['parties', 'list', userId] as const,
  },
  notifications: {
    all: ['notifications'] as const,
    list: (userId: string | null) => ['notifications', 'list', userId] as const,
    unreadCount: (userId: string | null) => ['notifications', 'unreadCount', userId] as const,
  },
  comments: {
    all: ['comments'] as const,
    pulse: (postId: string | null) => ['comments', 'pulse', postId] as const,
    trip: (tripId: string | null) => ['comments', 'trip', tripId] as const,
  },
} as const;
