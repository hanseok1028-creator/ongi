import type {
  AppearanceMeta,
  Character,
  CharacterExpression,
  CharacterOutfit,
  CharacterRelation,
  CharacterSchedule,
  ChatMode,
  Conversation,
  ConversationSummary,
  ConversationSummaryHighlights,
  EmotionStateRow,
  FormalityMode,
  MemoryConflict,
  MemoryConflictStatus,
  ReplyLength,
  Message,
  MessageChoice,
  Memory,
  MemoryHitBrief,
  MemoryType,
  RelationEvent,
  RelationEventKind,
  SecretRevealLog,
  Story,
  StoryBranch,
  StoryProgress,
  StoryEndingRecord,
  StoryEndingType,
  UsageLog,
  SafetyLog,
  SafetyCategory,
  SafetyAction,
  CharacterReport,
  BlockedCharacter,
  EmotionKey,
  User,
  VoiceMeta,
  VoiceSettings,
  World,
  WorldClock,
  WorldEvent,
  GroupConversation,
  GroupMessage,
  GroupMember,
} from '@ai-roleplay/shared';
import { EMOTIONS, EMOTION_VOICE_PROFILES, REPORT_REASONS, SAFETY_CATEGORY_META } from '@ai-roleplay/shared';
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

export function rowToUser(r: Row): User & { isGuest: boolean } {
  return {
    id: String(r.id),
    username: String(r.username),
    displayName: String(r.display_name),
    createdAt: String(r.created_at),
    isGuest: !!r.is_guest || String(r.id) === 'local-user',
  };
}

export const EMPTY_APPEARANCE_META: AppearanceMeta = {
  hair: '',
  background: '',
  pose: '',
  seasonalOutfits: { spring: '', summer: '', autumn: '', winter: '' },
  imagePrompt: '',
};

export function normalizeAppearanceMeta(input: unknown): AppearanceMeta {
  const v = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const s = v.seasonalOutfits && typeof v.seasonalOutfits === 'object' ? (v.seasonalOutfits as Record<string, unknown>) : {};
  return {
    hair: String(v.hair ?? '').slice(0, 80),
    background: String(v.background ?? '').slice(0, 120),
    pose: String(v.pose ?? '').slice(0, 80),
    seasonalOutfits: {
      spring: String(s.spring ?? '').slice(0, 120),
      summer: String(s.summer ?? '').slice(0, 120),
      autumn: String(s.autumn ?? '').slice(0, 120),
      winter: String(s.winter ?? '').slice(0, 120),
    },
    imagePrompt: String(v.imagePrompt ?? '').slice(0, 1200),
  };
}

export function normalizeVoiceSettings(input: unknown): VoiceSettings {
  const v = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const rawRate = typeof v.rate === 'number' && Number.isFinite(v.rate) ? v.rate : 1;
  const rate = Math.max(0.7, Math.min(1.4, Math.round(rawRate * 100) / 100));
  /* 9단계: 감정별 음성 프로필 — 기본 EMOTION_VOICE_PROFILES 위에 저장된 override 를 병합 */
  const rawProfiles = v.emotionProfiles && typeof v.emotionProfiles === 'object' ? (v.emotionProfiles as Record<string, unknown>) : {};
  const emotionProfiles: NonNullable<VoiceSettings['emotionProfiles']> = {};
  for (const k of EMOTIONS) {
    const base = EMOTION_VOICE_PROFILES[k as EmotionKey];
    const o = rawProfiles[k];
    const ov = o && typeof o === 'object' ? (o as Record<string, unknown>) : {};
    const rateMul = typeof ov.rateMul === 'number' && Number.isFinite(ov.rateMul) ? Math.max(0.6, Math.min(1.5, Math.round(ov.rateMul * 100) / 100)) : base.rateMul;
    const pitchMul = typeof ov.pitchMul === 'number' && Number.isFinite(ov.pitchMul) ? Math.max(0.6, Math.min(1.5, Math.round(ov.pitchMul * 100) / 100)) : base.pitchMul;
    emotionProfiles[k as EmotionKey] = { rateMul, pitchMul };
  }
  return {
    pitch: String(v.pitch ?? '보통').slice(0, 12),
    speed: String(v.speed ?? (rate >= 1.1 ? '빠름' : rate <= 0.9 ? '느림' : '보통')).slice(0, 12),
    timbre: String(v.timbre ?? '').slice(0, 80),
    sampleLine: String(v.sampleLine ?? '').slice(0, 300),
    rate,
    preset: String(v.preset ?? '').slice(0, 40),
    voiceName: String(v.voiceName ?? '').slice(0, 120),
    emotionVoice: v.emotionVoice !== false,
    emotionProfiles,
  };
}

export function normalizeExpressions(input: unknown): CharacterExpression[] {
  if (!Array.isArray(input)) return [];
  return input
    .filter((x) => x && typeof x === 'object')
    .slice(0, 12)
    .map((x, i) => {
      const e = x as Record<string, unknown>;
      const label = String(e.label ?? '').trim().slice(0, 40);
      const name = String(e.name ?? `expr_${i + 1}`).trim().slice(0, 30) || `expr_${i + 1}`;
      return { name, label: label || name, prompt: String(e.prompt ?? '').slice(0, 300) };
    })
    .filter((e) => e.label);
}

export function normalizeOutfits(input: unknown): CharacterOutfit[] {
  if (!Array.isArray(input)) return [];
  return input
    .filter((x) => x && typeof x === 'object')
    .slice(0, 12)
    .map((x, i) => {
      const o = x as Record<string, unknown>;
      const name = String(o.name ?? '').trim().slice(0, 40);
      return {
        name: name || `의상 ${i + 1}`,
        description: String(o.description ?? '').slice(0, 300),
        ...(o.season ? { season: String(o.season).slice(0, 12) } : {}),
      };
    })
    .filter((o) => o.name);
}

export function rowToCharacter(r: Row, isFavorite?: boolean): Character {
  return {
    id: String(r.id),
    worldId: String(r.world_id),
    ownerId: r.owner_id ? String(r.owner_id) : null,
    shareCode: r.share_code ? String(r.share_code) : null,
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
    appearanceMeta: normalizeAppearanceMeta(safeJsonParse<Record<string, unknown>>(r.appearance_meta, {})),
    voiceSettings: normalizeVoiceSettings(
      safeJsonParse<VoiceSettings>(r.voice_settings, { pitch: '보통', speed: '보통', timbre: '' }),
    ),
    popularity: Number(r.popularity ?? 0),
    recommendScore: Number(r.recommend_score ?? 0),
    isPublic: !!r.is_public,
    /* 즐겨찾기는 사용자별 favorites 테이블 기준 (row.is_favorite 레거시 값은 사용하지 않음) */
    isFavorite: isFavorite ?? false,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export function rowToMemory(r: Row): Memory {
  return {
    id: String(r.id),
    userId: String(r.user_id ?? 'local-user'),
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
    sharedWith: safeJsonParse<string[]>(r.shared_with, []).filter((x) => typeof x === 'string'),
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
    userId: r.user_id ? String(r.user_id) : null,
    isOverride: !!r.is_override,
    baseRelationId: r.base_relation_id ? String(r.base_relation_id) : null,
  };
}

export function rowToRelationEvent(r: Row): RelationEvent {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    worldId: String(r.world_id),
    relationId: r.relation_id ? String(r.relation_id) : null,
    fromCharacterId: String(r.from_character_id),
    toCharacterId: String(r.to_character_id),
    kind: String(r.kind ?? 'mention') as RelationEventKind,
    summary: String(r.summary ?? ''),
    deltaIntimacy: Number(r.delta_intimacy ?? 0),
    deltaTrust: Number(r.delta_trust ?? 0),
    deltaConflict: Number(r.delta_conflict ?? 0),
    source: String(r.source ?? 'conversation') as RelationEvent['source'],
    createdAt: String(r.created_at),
    fromName: r.from_name ? String(r.from_name) : undefined,
    toName: r.to_name ? String(r.to_name) : undefined,
  };
}

export function rowToSecretReveal(r: Row): SecretRevealLog {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    worldId: String(r.world_id),
    memoryId: String(r.memory_id),
    ownerCharacterId: String(r.owner_character_id),
    revealedToCharacterId: r.revealed_to_character_id ? String(r.revealed_to_character_id) : null,
    conversationId: r.conversation_id ? String(r.conversation_id) : null,
    conditionType: String(r.condition_type ?? 'direct_question') as SecretRevealLog['conditionType'],
    conditionDetail: String(r.condition_detail ?? ''),
    messageExcerpt: String(r.message_excerpt ?? ''),
    createdAt: String(r.created_at),
    ownerName: r.owner_name ? String(r.owner_name) : undefined,
    revealedToName: r.revealed_to_name ? String(r.revealed_to_name) : null,
    memoryContent: r.memory_content ? String(r.memory_content) : undefined,
  };
}

export function rowToGroup(r: Row): GroupConversation {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    worldId: String(r.world_id),
    title: String(r.title),
    mode: (['free', 'story', 'roleplay'].includes(String(r.mode)) ? String(r.mode) : 'free') as GroupConversation['mode'],
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    lastMessageAt: String(r.last_message_at),
    members: [],
  };
}

export function rowToGroupMember(r: Row): GroupMember {
  return {
    characterId: String(r.character_id ?? r.id),
    name: String(r.name ?? ''),
    imageUrl: r.image_url ? String(r.image_url) : null,
    color: String(r.color ?? '#7C5CFF'),
    tagline: String(r.tagline ?? ''),
    sortOrder: Number(r.sort_order ?? 0),
  };
}

export function rowToGroupMessage(r: Row): GroupMessage {
  return {
    id: String(r.id),
    groupId: String(r.group_id),
    role: String(r.role) as GroupMessage['role'],
    characterId: r.character_id ? String(r.character_id) : null,
    characterName: String(r.character_name ?? ''),
    content: String(r.content),
    actionText: String(r.action_text ?? ''),
    thought: String(r.thought_text ?? ''),
    emotionDelta: safeJsonParse<GroupMessage['emotionDelta']>(r.emotion_delta, {}),
    memoriesUsed: safeJsonParse<GroupMessage['memoriesUsed']>(r.memories_used, []),
    secretReveal: !!r.secret_reveal,
    createdAt: String(r.created_at),
  };
}

export function rowToConversation(r: Row): Conversation {
  const mode = String(r.mode ?? 'free');
  const replyLength = String(r.reply_length ?? 'normal');
  const formalityMode = String(r.formality_mode ?? 'auto');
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
    mode: (['free', 'story', 'roleplay'].includes(mode) ? mode : 'free') as ChatMode,
    replyLength: (['short', 'normal', 'long'].includes(replyLength) ? replyLength : 'normal') as ReplyLength,
    formalityMode: (['auto', 'polite', 'casual'].includes(formalityMode) ? formalityMode : 'auto') as FormalityMode,
    pinned: !!r.pinned,
    archived: !!r.archived,
    summaryCoveredCount: Number(r.summary_covered_count ?? 0),
    lastSummaryAt: r.last_summary_at ? String(r.last_summary_at) : null,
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
    thought: String(r.thought_text ?? ''),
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

export function rowToSummary(r: Row): ConversationSummary {
  const rawHighlights = safeJsonParse<Partial<ConversationSummaryHighlights>>(r.highlights, {});
  return {
    id: String(r.id),
    userId: String(r.user_id),
    conversationId: String(r.conversation_id),
    characterId: String(r.character_id),
    worldId: String(r.world_id),
    characterName: r.character_name ? String(r.character_name) : undefined,
    content: String(r.content),
    highlights: {
      events: Array.isArray(rawHighlights.events) ? rawHighlights.events.map(String) : [],
      promises: Array.isArray(rawHighlights.promises) ? rawHighlights.promises.map(String) : [],
      relationChanges: Array.isArray(rawHighlights.relationChanges) ? rawHighlights.relationChanges.map(String) : [],
      keyFacts: Array.isArray(rawHighlights.keyFacts) ? rawHighlights.keyFacts.map(String) : [],
    },
    messageCount: Number(r.message_count ?? 0),
    fromMessageCount: Number(r.from_message_count ?? 0),
    createdMemoryIds: safeJsonParse<string[]>(r.created_memory_ids, []),
    createdAt: String(r.created_at),
  };
}

export function rowToConflict(r: Row): MemoryConflict {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    characterId: String(r.character_id),
    characterName: r.character_name ? String(r.character_name) : undefined,
    oldMemoryId: String(r.old_memory_id),
    newMemoryId: String(r.new_memory_id),
    status: String(r.status ?? 'open') as MemoryConflictStatus,
    createdAt: String(r.created_at),
    resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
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
    userId: r.user_id ? String(r.user_id) : null,
  };
}

export function rowToClock(r: Row): WorldClock {
  return {
    worldId: String(r.world_id),
    userId: r.user_id ? String(r.user_id) : undefined,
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

/* ── 9~11단계 행 매퍼 ─────────────────────────────────────── */
export function rowToStoryProgress(r: Row): StoryProgress {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    storyId: String(r.story_id),
    characterId: String(r.character_id),
    worldId: String(r.world_id),
    conversationId: r.conversation_id ? String(r.conversation_id) : null,
    currentChapter: Number(r.current_chapter ?? 1),
    totalChapters: Number(r.total_chapters ?? 3),
    progress: Number(r.progress ?? 0),
    chosenBranches: safeJsonParse<StoryProgress['chosenBranches']>(r.chosen_branches, []),
    status: String(r.status ?? 'active') === 'completed' ? 'completed' : 'active',
    endingKey: r.ending_key ? (String(r.ending_key) as StoryProgress['endingKey']) : null,
    startedAt: String(r.started_at),
    updatedAt: String(r.updated_at),
    completedAt: r.completed_at ? String(r.completed_at) : null,
  };
}

export function rowToStoryEnding(r: Row): StoryEndingRecord {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    storyId: String(r.story_id),
    characterId: String(r.character_id),
    worldId: String(r.world_id),
    endingKey: String(r.ending_key) as StoryEndingType,
    endingLabel: String(r.ending_label),
    endingType: String(r.ending_type) as StoryEndingType,
    endingSummary: String(r.ending_summary ?? ''),
    chapterPath: safeJsonParse<StoryEndingRecord['chapterPath']>(r.chapter_path, []),
    achievedAt: String(r.achieved_at),
  };
}

export function rowToUsageLog(r: Row): UsageLog {
  const usd = Number(r.estimated_cost_usd ?? 0);
  return {
    id: String(r.id),
    userId: String(r.user_id),
    conversationId: r.conversation_id ? String(r.conversation_id) : null,
    characterId: r.character_id ? String(r.character_id) : null,
    groupId: r.group_id ? String(r.group_id) : null,
    kind: String(r.kind ?? 'reply') as UsageLog['kind'],
    engine: String(r.engine ?? 'local') as UsageLog['engine'],
    model: r.model ? String(r.model) : null,
    promptTokens: Number(r.prompt_tokens ?? 0),
    completionTokens: Number(r.completion_tokens ?? 0),
    totalTokens: Number(r.total_tokens ?? 0),
    estimatedCostUsd: usd,
    estimatedCostKrw: Math.round(usd * KRW_PER_USD),
    latencyMs: Number(r.latency_ms ?? 0),
    createdAt: String(r.created_at),
  };
}

export function rowToSafetyLog(r: Row, characterName?: string | null): SafetyLog {
  const key = String(r.category ?? 'dangerous') as SafetyCategory;
  const meta = SAFETY_CATEGORY_META[key] ?? SAFETY_CATEGORY_META.dangerous;
  return {
    id: String(r.id),
    userId: String(r.user_id),
    characterId: r.character_id ? String(r.character_id) : null,
    characterName: characterName ?? (r.character_name ? String(r.character_name) : undefined),
    conversationId: r.conversation_id ? String(r.conversation_id) : null,
    category: key,
    categoryLabel: meta.label,
    severity: String(r.severity ?? 'high'),
    matchedKeyword: String(r.matched_keyword ?? ''),
    action: String(r.action ?? 'blocked') as SafetyAction,
    excerpt: String(r.excerpt ?? ''),
    createdAt: String(r.created_at),
  };
}

export function rowToReport(r: Row): CharacterReport {
  const reason = String(r.reason ?? 'other');
  const meta = REPORT_REASONS.find((x) => x.key === reason);
  return {
    id: String(r.id),
    userId: String(r.user_id),
    characterId: String(r.character_id),
    characterName: r.character_name ? String(r.character_name) : undefined,
    reason,
    reasonLabel: meta?.label ?? '기타',
    detail: String(r.detail ?? ''),
    status: String(r.status ?? 'open'),
    createdAt: String(r.created_at),
  };
}

export function rowToBlocked(r: Row): BlockedCharacter {
  return {
    userId: String(r.user_id),
    characterId: String(r.character_id),
    name: String(r.name ?? ''),
    imageUrl: r.image_url ? String(r.image_url) : null,
    color: String(r.color ?? '#7C5CFF'),
    worldId: String(r.world_id ?? ''),
    worldName: r.world_name ? String(r.world_name) : null,
    blockedAt: String(r.created_at),
  };
}

export const KRW_PER_USD = 1400;
