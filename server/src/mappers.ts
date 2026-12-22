import type {
  Character,
  CharacterExpression,
  CharacterOutfit,
  CharacterRelation,
  CharacterSchedule,
  Conversation,
  EmotionStateRow,
  Message,
  MessageChoice,
  Memory,
  MemoryHitBrief,
  MemoryType,
  Story,
  StoryBranch,
  VoiceMeta,
  VoiceSettings,
  World,
  WorldClock,
  WorldEvent,
} from '@ai-roleplay/shared';
import { emotionStateToValues } from './ai/emotion.js';
import { safeJsonParse } from './util.js';

type Row = Record<string, unknown>;

export function rowToWorld(r: Row): World {
  return {
    id: String(r.id),
    slug: String(r.slug),
    name: String(r.name),
    emoji: String(r.emoji ?? '✨'),
    accent: String(r.accent ?? '#7C5CFF'),
    tagline: String(r.tagline ?? ''),
    description: String(r.description ?? ''),
    isBuiltin: !!r.is_builtin,
    createdBy: r.created_by ? String(r.created_by) : null,
    createdAt: String(r.created_at),
  };
}

export function rowToCharacter(r: Row): Character {
  return {
    id: String(r.id),
    worldId: String(r.world_id),
    ownerId: r.owner_id ? String(r.owner_id) : null,
    name: String(r.name),
    age: String(r.age ?? ''),
    gender: String(r.gender ?? ''),
    appearance: String(r.appearance ?? ''),
    personality: String(r.personality ?? ''),
    speechStyle: String(r.speech_style ?? ''),
    voice: String(r.voice ?? ''),
    occupation: String(r.occupation ?? ''),
    family: String(r.family ?? ''),
    background: String(r.background ?? ''),
    hobbies: String(r.hobbies ?? ''),
    likesDislikes: String(r.likes_dislikes ?? ''),
    worldSetting: String(r.world_setting ?? ''),
    playerRelation: String(r.player_relation ?? ''),
    tagline: String(r.tagline ?? ''),
    tags: safeJsonParse<string[]>(r.tags, []),
    greeting: String(r.greeting ?? ''),
    color: String(r.color ?? '#7C5CFF'),
    imageUrl: r.image_url ? String(r.image_url) : null,
    expressions: safeJsonParse<CharacterExpression[]>(r.expressions, []),
    outfits: safeJsonParse<CharacterOutfit[]>(r.outfits, []),
    voiceSettings: safeJsonParse<VoiceSettings>(r.voice_settings, {
      pitch: '보통',
      speed: '보통',
      timbre: '',
    }),
    popularity: Number(r.popularity ?? 0),
    recommendScore: Number(r.recommend_score ?? 0),
    isPublic: !!r.is_public,
    isFavorite: !!r.is_favorite,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export function rowToMemory(r: Row): Memory {
  return {
    id: String(r.id),
    characterId: String(r.character_id),
    worldId: String(r.world_id),
    conversationId: r.conversation_id ? String(r.conversation_id) : null,
    type: String(r.type) as MemoryType,
    content: String(r.content),
    keywords: safeJsonParse<string[]>(r.keywords, []),
    importance: Number(r.importance ?? 50),
    pinned: !!r.pinned,
    locked: !!r.locked,
    accessScope: String(r.access_scope ?? 'character') as Memory['accessScope'],
    conflictFlag: !!r.conflict_flag,
    sourceMessageId: r.source_message_id ? String(r.source_message_id) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    lastAccessedAt: r.last_accessed_at ? String(r.last_accessed_at) : null,
    accessCount: Number(r.access_count ?? 0),
  };
}

export function memoryToBrief(m: Memory): MemoryHitBrief {
  return {
    id: m.id,
    type: m.type,
    content: m.content,
    importance: m.importance,
    pinned: m.pinned,
    accessScope: m.accessScope,
    score: m.score ?? 0,
  };
}

export function rowToEmotionState(r: Row): EmotionStateRow {
  const values = emotionStateToValues(r);
  const baseline = safeJsonParse<Record<string, number>>(r.baseline, {});
  return {
    characterId: String(r.character_id),
    values,
    baseline: baseline as EmotionStateRow['baseline'],
    lastTrigger: r.last_trigger ? String(r.last_trigger) : null,
    updatedAt: String(r.updated_at),
  };
}

export function rowToRelation(r: Row): CharacterRelation {
  return {
    id: String(r.id),
    worldId: String(r.world_id),
    fromCharacterId: String(r.from_character_id),
    toCharacterId: String(r.to_character_id),
    relationType: String(r.relation_type),
    summary: String(r.summary ?? ''),
    intimacy: Number(r.intimacy ?? 50),
    trust: Number(r.trust ?? 50),
    conflict: Number(r.conflict ?? 0),
    recentEvent: r.recent_event ? String(r.recent_event) : null,
    updatedAt: String(r.updated_at),
  };
}

export function rowToConversation(r: Row): Conversation {
  return {
    id: String(r.id),
    characterId: String(r.character_id),
    worldId: String(r.world_id),
    userId: String(r.user_id),
    title: String(r.title ?? ''),
    unreadCount: Number(r.unread_count ?? 0),
    lastMessageAt: String(r.last_message_at),
    lastUserAt: r.last_user_at ? String(r.last_user_at) : undefined,
    lastProactiveAt: r.last_proactive_at ? String(r.last_proactive_at) : null,
    createdAt: String(r.created_at),
  };
}

export function rowToMessage(r: Row): Message {
  const voice = safeJsonParse<VoiceMeta | null>(r.voice_meta, null);
  return {
    id: String(r.id),
    conversationId: String(r.conversation_id),
    role: String(r.role) as Message['role'],
    content: String(r.content),
    actionText: String(r.action_text ?? ''),
    choices: safeJsonParse<MessageChoice[]>(r.choices, []),
    emotionDelta: safeJsonParse<Message['emotionDelta']>(r.emotion_delta, {}),
    memoriesUsed: safeJsonParse<MemoryHitBrief[]>(r.memories_used, []),
    memoriesExtracted: safeJsonParse<MemoryHitBrief[]>(r.memories_extracted, []),
    voiceMeta: voice && Object.keys(voice).length > 0 ? voice : null,
    proactive: !!r.proactive,
    engine: String(r.engine ?? 'local'),
    createdAt: String(r.created_at),
  };
}

export function rowToEvent(r: Row): WorldEvent {
  return {
    id: String(r.id),
    worldId: String(r.world_id),
    characterId: r.character_id ? String(r.character_id) : null,
    conversationId: r.conversation_id ? String(r.conversation_id) : null,
    type: String(r.type) as WorldEvent['type'],
    title: String(r.title),
    description: String(r.description ?? ''),
    occurredAt: String(r.occurred_at),
    acknowledged: !!r.acknowledged,
  };
}

export function rowToClock(r: Row): WorldClock {
  return {
    worldId: String(r.world_id),
    mode: String(r.mode ?? 'realtime') as WorldClock['mode'],
    timeScale: Number(r.time_scale ?? 1),
    currentTime: String(r.current_time),
    lastTickAt: String(r.last_tick_at),
  };
}

export function rowToSchedule(r: Row): CharacterSchedule {
  return {
    id: String(r.id),
    characterId: String(r.character_id),
    worldId: String(r.world_id),
    timeStart: String(r.time_start),
    timeEnd: String(r.time_end),
    activity: String(r.activity),
    location: String(r.location ?? ''),
    days: String(r.days ?? '매일'),
  };
}

export function rowToStory(r: Row): Story {
  return {
    id: String(r.id),
    worldId: String(r.world_id),
    characterId: String(r.character_id),
    title: String(r.title),
    premise: String(r.premise),
    status: String(r.status ?? 'active') as Story['status'],
    currentChapter: Number(r.current_chapter ?? 1),
    branches: safeJsonParse<StoryBranch[]>(r.branches, []),
    endingState: r.ending_state ? String(r.ending_state) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}
