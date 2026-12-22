/**
 * @ai-roleplay/shared
 * 서버(server/)와 프론트(web/)가 함께 쓰는 도메인 타입 · 상수 정의.
 * 1단계 아키텍처 문서(docs/ARCHITECTURE.md)의 데이터 모델과 1:1로 대응한다.
 */

/* ────────────────────────────────────────────────────────────
 * 7종 기억
 * ──────────────────────────────────────────────────────────── */
export const MEMORY_TYPES = [
  'short_term',
  'long_term',
  'person',
  'event',
  'relation',
  'world',
  'secret',
] as const;
export type MemoryType = (typeof MEMORY_TYPES)[number];

export interface MemoryTypeMeta {
  key: MemoryType;
  label: string;
  emoji: string;
  color: string;
  description: string;
  /** 자동 추출 시 기본 중요도 */
  defaultImportance: number;
  defaultScope: MemoryAccessScope;
}

export const MEMORY_TYPE_META: Record<MemoryType, MemoryTypeMeta> = {
  short_term: {
    key: 'short_term',
    label: '단기 기억',
    emoji: '🕐',
    color: '#38BDF8',
    description: '최근 대화에서 나온 가벼운 사실 · 곧 잊히거나 장기 기억으로 승격',
    defaultImportance: 30,
    defaultScope: 'character',
  },
  long_term: {
    key: 'long_term',
    label: '장기 기억',
    emoji: '🧠',
    color: '#A78BFA',
    description: '캐릭터가 오래 간직하는 핵심 사실 · 취향 · 약속',
    defaultImportance: 70,
    defaultScope: 'character',
  },
  person: {
    key: 'person',
    label: '인물 기억',
    emoji: '👤',
    color: '#F472B6',
    description: '플레이어와 주변 인물의 이름 · 나이 · 정체',
    defaultImportance: 65,
    defaultScope: 'character',
  },
  event: {
    key: 'event',
    label: '사건 기억',
    emoji: '⚡',
    color: '#FBBF24',
    description: '함께 겪은 일 · 약속 · 특정 날짜의 사건',
    defaultImportance: 60,
    defaultScope: 'character',
  },
  relation: {
    key: 'relation',
    label: '관계 기억',
    emoji: '💞',
    color: '#FB7185',
    description: '플레이어 · 다른 캐릭터와의 관계와 감정의 이력',
    defaultImportance: 65,
    defaultScope: 'character',
  },
  world: {
    key: 'world',
    label: '세계관 기억',
    emoji: '🌍',
    color: '#34D399',
    description: '세계의 규칙 · 장소 · 사건사고 (같은 세계관 캐릭터와 공유 가능)',
    defaultImportance: 55,
    defaultScope: 'shared',
  },
  secret: {
    key: 'secret',
    label: '비밀 기억',
    emoji: '🔒',
    color: '#F43F5E',
    description: '캐릭터만 아는 비밀 · 특별한 계기 없이는 꺼내지 않음',
    defaultImportance: 80,
    defaultScope: 'secret',
  },
};

export const MEMORY_ACCESS_SCOPES = ['character', 'shared', 'secret'] as const;
export type MemoryAccessScope = (typeof MEMORY_ACCESS_SCOPES)[number];

export const MEMORY_ACCESS_LABEL: Record<MemoryAccessScope, string> = {
  character: '캐릭터 전용',
  shared: '세계관 공유',
  secret: '비밀',
};

/* ────────────────────────────────────────────────────────────
 * 18종 감정 (0~100 누적)
 * ──────────────────────────────────────────────────────────── */
export const EMOTIONS = [
  'joy',
  'sadness',
  'anger',
  'surprise',
  'affection',
  'jealousy',
  'hurt',
  'loneliness',
  'anxiety',
  'fear',
  'excitement',
  'pride',
  'regret',
  'guilt',
  'trust',
  'disappointment',
  'longing',
  'relief',
] as const;
export type EmotionKey = (typeof EMOTIONS)[number];

export interface EmotionMeta {
  key: EmotionKey;
  label: string;
  emoji: string;
  color: string;
}

export const EMOTION_META: Record<EmotionKey, EmotionMeta> = {
  joy: { key: 'joy', label: '기쁨', emoji: '😊', color: '#FBBF24' },
  sadness: { key: 'sadness', label: '슬픔', emoji: '😢', color: '#60A5FA' },
  anger: { key: 'anger', label: '분노', emoji: '😠', color: '#EF4444' },
  surprise: { key: 'surprise', label: '놀람', emoji: '😲', color: '#FDBA74' },
  affection: { key: 'affection', label: '호감', emoji: '💗', color: '#F472B6' },
  jealousy: { key: 'jealousy', label: '질투', emoji: '😤', color: '#A78BFA' },
  hurt: { key: 'hurt', label: '서운함', emoji: '🥲', color: '#818CF8' },
  loneliness: { key: 'loneliness', label: '외로움', emoji: '🌙', color: '#94A3B8' },
  anxiety: { key: 'anxiety', label: '불안', emoji: '😰', color: '#F59E0B' },
  fear: { key: 'fear', label: '두려움', emoji: '😨', color: '#7C3AED' },
  excitement: { key: 'excitement', label: '설렘', emoji: '✨', color: '#FB7185' },
  pride: { key: 'pride', label: '자존심', emoji: '😌', color: '#C084FC' },
  regret: { key: 'regret', label: '후회', emoji: '😔', color: '#64748B' },
  guilt: { key: 'guilt', label: '죄책감', emoji: '😣', color: '#9F1239' },
  trust: { key: 'trust', label: '신뢰', emoji: '🤝', color: '#34D399' },
  disappointment: { key: 'disappointment', label: '실망', emoji: '😞', color: '#6B7280' },
  longing: { key: 'longing', label: '그리움', emoji: '🫧', color: '#38BDF8' },
  relief: { key: 'relief', label: '안도감', emoji: '😮‍💨', color: '#2DD4BF' },
};

export const EMOTION_LABEL: Record<EmotionKey, string> = Object.fromEntries(
  EMOTIONS.map((k) => [k, EMOTION_META[k].label]),
) as Record<EmotionKey, string>;

/* ────────────────────────────────────────────────────────────
 * 세계관 (10종)
 * ──────────────────────────────────────────────────────────── */
export interface WorldPreset {
  slug: string;
  name: string;
  emoji: string;
  accent: string;
  tagline: string;
  description: string;
}

export const WORLD_PRESETS: WorldPreset[] = [
  { slug: 'modern', name: '현대 현실', emoji: '🏙️', accent: '#7C5CFF', tagline: '지금 이 순간의 서울', description: '평범하지만 특별한 하루. 카페, 지하철, 밤거리의 작은 사건들.' },
  { slug: 'academy', name: '학원물', emoji: '🎒', accent: '#FF6B9D', tagline: '교실 · 축제 · 첫사랑', description: '교실과 축제, 그리고 첫사랑이 공존하는 청춘 캠퍼스.' },
  { slug: 'romance', name: '로맨스', emoji: '💌', accent: '#FF8FA3', tagline: '설렘과 오해가 교차하는', description: '설렘과 오해가 교차하는 감성 멜로. 한밤의 라디오와 카페.' },
  { slug: 'fantasy', name: '판타지', emoji: '⚔️', accent: '#4FD1C5', tagline: '마법과 기사가 숨 쉬는 대륙', description: '마법탑과 기사단, 고대 유적이 숨 쉬는 대륙 아르카디아.' },
  { slug: 'isekai', name: '이세계', emoji: '🌀', accent: '#A78BFA', tagline: '다른 세계로 소환된 자들', description: '이곳은 내가 알던 세계가 아니다. 소환된 자들의 모험.' },
  { slug: 'future', name: '미래 세계', emoji: '🌆', accent: '#38BDF8', tagline: '기억을 거래하는 근미래 도시', description: '신경 접속과 기억 거래가 일상이 된 2090년의 도시.' },
  { slug: 'scifi', name: 'SF', emoji: '🚀', accent: '#60A5FA', tagline: '별 너머의 질문', description: '우주정거장과 인공지능. 별 너머에서 인간을 묻다.' },
  { slug: 'thriller', name: '스릴러', emoji: '🕵️', accent: '#F43F5E', tagline: '비밀이 스며든 밤', description: '비밀과 거짓이 스며든 밤. 진실을 쫓는 자들의 이야기.' },
  { slug: 'history', name: '역사', emoji: '🏯', accent: '#D97706', tagline: '조선의 궁궐과 옛 이야기', description: '조선의 궁궐과 양반가, 옛 사람들의 숨결.' },
  { slug: 'custom', name: '직접 제작', emoji: '✨', accent: '#C084FC', tagline: '나만의 세계관', description: '나만의 세계관을 자유롭게 만들어 보세요.' },
];

/* ────────────────────────────────────────────────────────────
 * 도메인 엔티티
 * ──────────────────────────────────────────────────────────── */
export interface User {
  id: string;
  username: string;
  displayName: string;
  createdAt: string;
}

export interface World {
  id: string;
  slug: string;
  name: string;
  emoji: string;
  accent: string;
  tagline: string;
  description: string;
  isBuiltin: boolean;
  createdBy: string | null;
  createdAt: string;
  characterCount?: number;
}

export type WorldClockMode = 'realtime' | 'fast' | 'paused';

export interface WorldClock {
  worldId: string;
  mode: WorldClockMode;
  timeScale: number;
  currentTime: string;
  lastTickAt: string;
}

export interface WorldEvent {
  id: string;
  worldId: string;
  characterId: string | null;
  conversationId: string | null;
  type: 'proactive_message' | 'offline_event' | 'world_event' | 'schedule' | 'story';
  title: string;
  description: string;
  occurredAt: string;
  acknowledged: boolean;
  characterName?: string;
}

export interface CharacterSchedule {
  id: string;
  characterId: string;
  worldId: string;
  timeStart: string;
  timeEnd: string;
  activity: string;
  location: string;
  days: string;
}

export interface CharacterExpression {
  name: string;
  label: string;
  prompt?: string;
}

export interface CharacterOutfit {
  name: string;
  description: string;
  /** 공통 / 봄 / 여름 / 가을 / 겨울 */
  season?: string;
}

export const SEASON_KEYS = ['spring', 'summer', 'autumn', 'winter'] as const;
export type SeasonKey = (typeof SEASON_KEYS)[number];
export const SEASON_LABEL: Record<SeasonKey, string> = {
  spring: '봄',
  summer: '여름',
  autumn: '가을',
  winter: '겨울',
};

export interface SeasonalOutfits {
  spring: string;
  summer: string;
  autumn: string;
  winter: string;
}

/** 외형 일관성 메타 — 외부 이미지 생성 API(ImageProvider) 확장 대비 슬롯 구조 */
export interface AppearanceMeta {
  hair: string;
  background: string;
  pose: string;
  seasonalOutfits: SeasonalOutfits;
  /** 캐릭터 14필드 + 외형 메타로 조합한 이미지 생성용 일관성 프롬프트 */
  imagePrompt?: string;
}

export interface VoiceSettings {
  pitch: string;
  speed: string;
  timbre: string;
  sampleLine?: string;
  /** 말하는 속도 배율 0.7x ~ 1.4x (Web Speech rate) */
  rate?: number;
  /** 프리셋 id (VOICE_PRESETS) */
  preset?: string;
  /** 기기 Web Speech API 음성 이름 (비어 있으면 한국어 기본 음성) */
  voiceName?: string;
  /** 감정별 음성 변화(속도·음높이 미세 조정) on/off */
  emotionVoice?: boolean;
}

export interface VoicePreset {
  id: string;
  label: string;
  pitchValue: number;
  rateOffset: number;
  timbre: string;
  description: string;
}

export const VOICE_PRESETS: VoicePreset[] = [
  { id: 'clear_soprano', label: '맑은 소프라노', pitchValue: 1.16, rateOffset: 0.04, timbre: '맑은 소프라노', description: '밝고 또렷한 높은 목소리' },
  { id: 'calm_alto', label: '차분한 알토', pitchValue: 1.0, rateOffset: -0.03, timbre: '차분한 알토', description: '중간 높이의 안정적인 목소리' },
  { id: 'deep_baritone', label: '낮은 바리톤', pitchValue: 0.84, rateOffset: -0.05, timbre: '낮은 바리톤', description: '중저음의 깊은 목소리' },
  { id: 'bright_energetic', label: '활기찬 보이스', pitchValue: 1.1, rateOffset: 0.1, timbre: '활기찬 톤', description: '빠르고 생기 넘치는 목소리' },
  { id: 'soft_whisper', label: '속삭이는 소프트', pitchValue: 1.04, rateOffset: -0.08, timbre: '부드러운 속삭임', description: '조용하고 다정한 목소리' },
];

export const EXPRESSION_PRESETS: { name: string; label: string; prompt: string }[] = [
  { name: 'default', label: '무심한 표정', prompt: '' },
  { name: 'smile', label: '살짝 웃는 표정', prompt: '' },
  { name: 'blush', label: '얼굴이 빨개진 표정', prompt: '' },
  { name: 'angry', label: '화난 표정', prompt: '' },
  { name: 'surprised', label: '놀란 표정', prompt: '' },
  { name: 'sad', label: '슬픈 표정', prompt: '' },
  { name: 'wink', label: '윙크하는 표정', prompt: '' },
  { name: 'serious', label: '진지한 표정', prompt: '' },
];

export const OUTFIT_PRESETS: { name: string; description: string; season?: string }[] = [
  { name: '교복', description: '단정한 학교 교복' },
  { name: '사복', description: '편한 오버핏 후드와 청바지' },
  { name: '한복', description: '은은한 빛깔의 한복' },
  { name: '정장', description: '깔끔한 재킷 정장' },
  { name: '트레이닝복', description: '가벼운 운동복' },
  { name: '겨울 코트', description: '따뜻한 울 코트와 목도리', season: '겨울' },
];

export const HAIR_PRESETS = ['흑발 단발', '흑발 장발', '갈색 웨이브', '금발 트윈테일', '은발 숏컷', '청발 장발'];
export const BACKGROUND_PRESETS = ['교실 창가', '도서관 서가', '벚꽃 거리', '별빛 우주정거장', '중세 마탑', '노을 지는 옥상'];
export const POSE_PRESETS = ['자연스럽게 서 있기', '책상에 앉아 있기', '뒤돌아보기', '팔짱을 끼고 서기', '창가에 기대기', '걷는 중']; 

export interface Character {
  id: string;
  worldId: string;
  ownerId: string | null;
  /** 공유 링크/코드용 8자 코드 (모든 캐릭터 발급) */
  shareCode?: string | null;
  /* 직접 제작 14필드 */
  name: string;
  age: string;
  gender: string;
  appearance: string;
  personality: string;
  speechStyle: string;
  voice: string;
  occupation: string;
  family: string;
  background: string;
  hobbies: string;
  likesDislikes: string;
  worldSetting: string;
  playerRelation: string;
  /* 메타데이터 */
  tagline: string;
  tags: string[];
  greeting: string;
  color: string;
  imageUrl: string | null;
  expressions: CharacterExpression[];
  outfits: CharacterOutfit[];
  appearanceMeta: AppearanceMeta;
  voiceSettings: VoiceSettings;
  popularity: number;
  recommendScore: number;
  isPublic: boolean;
  isFavorite: boolean;
  createdAt: string;
  updatedAt: string;
  /* 조회 시 조합되는 확장 정보 */
  world?: Pick<World, 'id' | 'slug' | 'name' | 'emoji' | 'accent' | 'tagline'>;
  memoryCounts?: Record<MemoryType, number> & { total: number };
  topEmotion?: { key: EmotionKey; value: number; label: string; emoji: string; color: string };
}

export type CharacterDraft = Partial<Omit<Character, 'id' | 'worldId' | 'createdAt' | 'updatedAt'>> & {
  worldSlug?: string;
  reasoning?: string;
};

export interface CharacterRelation {
  id: string;
  worldId: string;
  fromCharacterId: string;
  toCharacterId: string;
  relationType: string;
  summary: string;
  intimacy: number;
  trust: number;
  conflict: number;
  recentEvent: string | null;
  updatedAt: string;
  fromName?: string;
  toName?: string;
}

export interface Memory {
  id: string;
  userId: string;
  characterId: string;
  worldId: string;
  conversationId: string | null;
  type: MemoryType;
  content: string;
  keywords: string[];
  importance: number;
  pinned: boolean;
  locked: boolean;
  accessScope: MemoryAccessScope;
  conflictFlag: boolean;
  sourceMessageId: string | null;
  createdAt: string;
  updatedAt: string;
  lastAccessedAt: string | null;
  accessCount: number;
  /* 검색 시 붙는 점수 */
  score?: number;
  scoreBreakdown?: MemoryScoreBreakdown;
}

export interface MemoryScoreBreakdown {
  keyword: number;
  importance: number;
  recency: number;
  frequency: number;
  pinned: number;
}

export type EmotionState = Record<EmotionKey, number> & {
  /* 메타는 별도 필드로 분리해 Record<EmotionKey, number> 를 깨지 않는다 */
};

export interface EmotionStateRow {
  characterId: string;
  values: Record<EmotionKey, number>;
  baseline: Partial<Record<EmotionKey, number>>;
  lastTrigger: string | null;
  updatedAt: string;
}

export interface Conversation {
  id: string;
  characterId: string;
  worldId: string;
  userId: string;
  title: string;
  unreadCount: number;
  lastMessageAt: string;
  lastUserAt?: string;
  lastProactiveAt?: string | null;
  createdAt: string;
  character?: Pick<Character, 'id' | 'name' | 'imageUrl' | 'color' | 'tagline'>;
  world?: World;
  lastMessagePreview?: string;
  lastMessageRole?: 'user' | 'character' | 'system';
  hasProactive?: boolean;
}

export interface MessageChoice {
  id: string;
  label: string;
  text: string;
  tone: string;
  emoji?: string;
}

export interface VoiceMeta {
  tone: string;
  emotion: EmotionKey;
  speed: number;
  pitch: number;
  durationSec: number;
  /** 외부 TTS 미연결 시 브라우저 Web Speech API로 읽을 문장 */
  speakText: string;
}

export interface MemoryHitBrief {
  id: string;
  type: MemoryType;
  content: string;
  importance: number;
  pinned: boolean;
  accessScope: MemoryAccessScope;
  score: number;
}

export interface Message {
  id: string;
  conversationId: string;
  role: 'user' | 'character' | 'system';
  content: string;
  actionText: string;
  choices: MessageChoice[];
  emotionDelta: Partial<Record<EmotionKey, number>>;
  memoriesUsed: MemoryHitBrief[];
  memoriesExtracted: MemoryHitBrief[];
  voiceMeta: VoiceMeta | null;
  proactive: boolean;
  engine: string;
  createdAt: string;
}

export interface StoryBranch {
  chapter: number;
  label: string;
  description: string;
  taken?: boolean;
}

export interface Story {
  id: string;
  worldId: string;
  characterId: string;
  title: string;
  premise: string;
  status: 'active' | 'completed' | 'paused';
  currentChapter: number;
  branches: StoryBranch[];
  endingState: string | null;
  createdAt: string;
  updatedAt: string;
  characterName?: string;
}

/* ────────────────────────────────────────────────────────────
 * AI 어댑터 · 엔진 상태
 * ──────────────────────────────────────────────────────────── */
export type AIEngineKind = 'local' | 'openai' | 'anthropic' | 'gemini';

export interface AIMeta {
  engine: AIEngineKind;
  engineLabel: string;
  externalConnected: boolean;
  model: string | null;
  notice: string;
  limits: string[];
  serverTime: string;
}

export interface HealthResponse {
  ok: boolean;
  db: 'sqlite';
  engine: AIMeta;
}

/* ────────────────────────────────────────────────────────────
 * API 요청 / 응답
 * ──────────────────────────────────────────────────────────── */
export interface CharacterListResponse {
  characters: Character[];
  total: number;
}

export interface CharacterDetailResponse {
  character: Character;
  world: World;
  emotions: EmotionStateRow;
  relations: CharacterRelation[];
  memories: Memory[];
  memoryCounts: Record<MemoryType, number> & { total: number };
  stories: Story[];
  schedules: CharacterSchedule[];
  conversations: Conversation[];
  clock: WorldClock;
}

export interface SendMessageRequest {
  content: string;
  actionText?: string;
}

export interface SendMessageResponse {
  conversation: Conversation;
  userMessage: Message;
  reply: Message;
  emotions: EmotionStateRow;
  extractedMemories: Memory[];
  usedMemories: MemoryHitBrief[];
  conflicts: Memory[];
  clock: WorldClock;
  events: WorldEvent[];
}

export interface MemoryListResponse {
  memories: Memory[];
  counts: Record<MemoryType, number> & { total: number };
}

export interface MemorySearchResponse {
  query: string;
  hits: Memory[];
  pipeline: {
    candidateCount: number;
    weights: MemoryScoreBreakdown | { keyword: number; importance: number; recency: number; frequency: number; pinned: number };
    steps: string[];
  };
}

export interface MemoryCreateRequest {
  type: MemoryType;
  content: string;
  keywords?: string[];
  importance?: number;
  pinned?: boolean;
  locked?: boolean;
  accessScope?: MemoryAccessScope;
  conversationId?: string;
}

export interface MemoryUpdateRequest {
  type?: MemoryType;
  content?: string;
  keywords?: string[];
  importance?: number;
  pinned?: boolean;
  locked?: boolean;
  accessScope?: MemoryAccessScope;
  conflictFlag?: boolean;
}

export interface CharacterCreateRequest {
  worldSlug: string;
  name: string;
  age?: string;
  gender?: string;
  appearance?: string;
  personality?: string;
  speechStyle?: string;
  voice?: string;
  occupation?: string;
  family?: string;
  background?: string;
  hobbies?: string;
  likesDislikes?: string;
  worldSetting?: string;
  playerRelation?: string;
  tagline?: string;
  tags?: string[];
  greeting?: string;
  color?: string;
  imageUrl?: string | null;
  expressions?: CharacterExpression[];
  outfits?: CharacterOutfit[];
  appearanceMeta?: Partial<AppearanceMeta>;
  voiceSettings?: Partial<VoiceSettings>;
  isPublic?: boolean;
}

export interface CharacterDraftRequest {
  description: string;
  worldSlug?: string;
}

export interface ConversationListResponse {
  conversations: Conversation[];
  unreadTotal: number;
}

export interface ConversationDetailResponse {
  conversation: Conversation;
  character: Character;
  world: World;
  messages: Message[];
  emotions: EmotionStateRow;
  clock: WorldClock;
  memories: Memory[];
}

export interface WorldDetailResponse {
  world: World;
  clock: WorldClock;
  characters: Character[];
  events: WorldEvent[];
  schedules: (CharacterSchedule & { characterName: string })[];
  stories: Story[];
}

export interface WorldListResponse {
  worlds: World[];
}

export interface EventListResponse {
  events: WorldEvent[];
}

export interface StoriesResponse {
  stories: Story[];
}

export interface BackupPayload {
  format: 'ai-roleplay-backup';
  version: 1;
  exportedAt: string;
  data: {
    worlds: unknown[];
    characters: unknown[];
    memories: unknown[];
    emotion_states: unknown[];
    character_relations: unknown[];
    conversations: unknown[];
    messages: unknown[];
    world_events: unknown[];
    world_clock: unknown[];
    character_schedules: unknown[];
    stories: unknown[];
  };
}

export interface BackupRestoreResponse {
  ok: boolean;
  restored: Record<string, number>;
}

export interface ApiError {
  error: string;
  detail?: string;
}

export interface AuthRequest {
  username: string;
  password: string;
  displayName?: string;
}

export interface AuthResponse {
  token: string;
  user: User;
}

export interface AuthStats {
  characters: number;
  publicCharacters: number;
  conversations: number;
  memories: number;
  favorites: number;
  worlds: number;
}

export interface AuthMeResponse extends User {
  isGuest: boolean;
  stats: AuthStats;
}

export interface AuthUpdateRequest {
  displayName?: string;
}

export interface PasswordChangeRequest {
  currentPassword: string;
  newPassword: string;
}

export interface ImageUploadRequest {
  dataUrl: string;
  filename?: string;
}

export interface ImageUploadResponse {
  url: string;
  mime: string;
  size: number;
}

export interface CharacterShareResponse {
  characterId: string;
  character: Character;
}

export interface CharacterListQuery {
  world?: string;
  q?: string;
  sort?: 'recommend' | 'popular' | 'recent';
  favorite?: boolean;
  /** public = 공개 탐색 전용, mine = 내 캐릭터 전체(비공개 포함) */
  scope?: 'public' | 'all';
  mine?: boolean;
}

export const MEMORY_SEARCH_WEIGHTS = {
  keyword: 0.45,
  importance: 0.3,
  recency: 0.15,
  frequency: 0.05,
  pinned: 0.05,
} as const;

export const APP_NAME = 'ZETA';
export const APP_TAGLINE = 'AI 캐릭터 · 자유 역할극';
