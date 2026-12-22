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
  /** 8단계: 사용자별 격리 시계의 소유자 */
  userId?: string;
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
  type:
    | 'proactive_message'
    | 'offline_event'
    | 'world_event'
    | 'schedule'
    | 'story'
    | 'autonomous_event'
    | 'secret_reveal';
  title: string;
  description: string;
  occurredAt: string;
  acknowledged: boolean;
  characterName?: string;
  userId?: string | null;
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
  /** 7단계: 사용자별 오버라이드 행이면 userId, 시드 기본값이면 null */
  userId?: string | null;
  /** 7단계: 사용자가 직접 편집/대화로 갱신한 사용자별 오버라이드 여부 */
  isOverride?: boolean;
  /** 7단계: 오버라이드가 감싸는 시드 기본 관계 id */
  baseRelationId?: string | null;
  /** 7단계: 상태 배지 (절친/라이벌/어색/연인 후보 …) */
  badge?: RelationBadge;
  /** 7단계: 이 관계의 최근 공동 사건/변화 로그 */
  recentEvents?: RelationEvent[];
  /** 7단계: 원본 시드 기본값 (오버라이드 시 비교·복원용) */
  base?: Pick<CharacterRelation, 'intimacy' | 'trust' | 'conflict' | 'relationType' | 'summary' | 'recentEvent'> | null;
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
  /** 7단계: 비밀을 공유해도 되는 다른 캐릭터 id 허용 목록 (기본 []) */
  sharedWith: string[];
  conflictFlag: boolean;
  sourceMessageId: string | null;
  createdAt: string;
  updatedAt: string;
  lastAccessedAt: string | null;
  accessCount: number;
  /* 검색 시 붙는 점수 */
  score?: number;
  scoreBreakdown?: MemoryScoreBreakdown;
  /* 검색 API 응답에서 snake_case 별칭도 함께 제공 (6단계) */
  score_breakdown?: MemoryScoreBreakdown;
}

export interface MemoryScoreBreakdown {
  keyword: number;
  importance: number;
  recency: number;
  frequency: number;
  pinned: number;
  /** 6단계 하이브리드 검색: BM25 어휘 가중치 기여분 */
  bm25?: number;
  /** 6단계 하이브리드 검색: 로컬 해시/n-gram 임베딩 코사인 유사도 기여분 */
  embedding?: number;
}

/* ────────────────────────────────────────────────────────────
 * 5단계: 대화 모드 · 응답 스타일 · 검색 모드
 * ──────────────────────────────────────────────────────────── */
export const CHAT_MODES = ['free', 'story', 'roleplay'] as const;
export type ChatMode = (typeof CHAT_MODES)[number];

export interface ChatModeMeta {
  key: ChatMode;
  label: string;
  emoji: string;
  description: string;
  /** 외부 LLM 시스템 프롬프트에 들어가는 모드 지시문 */
  promptDirective: string;
}

export const CHAT_MODE_META: Record<ChatMode, ChatModeMeta> = {
  free: {
    key: 'free',
    label: '자유 대화',
    emoji: '💬',
    description: '편하게 일상 대화를 나누는 기본 모드',
    promptDirective: '자유 대화 모드: 편안한 일상 대화처럼 짧고 자연스럽게 주고받으세요.',
  },
  story: {
    key: 'story',
    label: '스토리 모드',
    emoji: '📖',
    description: '장면 묘사와 사건 전개로 이야기를 이끄는 서사 모드',
    promptDirective:
      '스토리 모드: 장면 묘사와 사건 전개를 풍부하게 넣어 이야기를 한 단계씩 진행하세요. 선택지는 다음 장면으로 나아가는 행동이 되게 구성하세요.',
  },
  roleplay: {
    key: 'roleplay',
    label: '자유 역할극',
    emoji: '🎭',
    description: '캐릭터에 완전히 몰입해 행동·대사·속마음을 자유롭게 연기',
    promptDirective:
      '자유 역할극 모드: 캐릭터에 완전히 몰입해 행동 묘사(*...*), 대사, 속마음(...)을 적극적으로 활용하고 절대 캐릭터를 벗어나지 마세요.',
  },
};

export const REPLY_LENGTHS = ['short', 'normal', 'long'] as const;
export type ReplyLength = (typeof REPLY_LENGTHS)[number];
export const REPLY_LENGTH_META: Record<ReplyLength, { label: string; description: string; maxSentences: number }> = {
  short: { label: '짧게', description: '한 문장 중심의 간결한 응답', maxSentences: 1 },
  normal: { label: '보통', description: '1~3문장의 기본 응답', maxSentences: 3 },
  long: { label: '길게', description: '묘사와 감정을 더한 풍부한 응답', maxSentences: 5 },
};

export const FORMALITY_MODES = ['auto', 'polite', 'casual'] as const;
export type FormalityMode = (typeof FORMALITY_MODES)[number];
export const FORMALITY_MODE_META: Record<FormalityMode, { label: string; description: string }> = {
  auto: { label: '캐릭터에 맞춤', description: '캐릭터 말투 설정을 그대로 유지' },
  polite: { label: '존댓말 유지', description: '존댓말로 말투를 고정' },
  casual: { label: '반말 유지', description: '반말로 말투를 고정' },
};

export const RETRIEVAL_MODES = ['hybrid', 'keyword', 'embedding'] as const;
export type RetrievalMode = (typeof RETRIEVAL_MODES)[number];
export const RETRIEVAL_MODE_META: Record<RetrievalMode, { label: string; description: string }> = {
  hybrid: { label: '하이브리드', description: '키워드 + BM25 + 로컬 임베딩 코사인 유사도' },
  keyword: { label: '키워드', description: '기존 조사 제거 + 2-gram 겹침 방식' },
  embedding: { label: '로컬 임베딩', description: '해시/n-gram 벡터 코사인 유사도 중심' },
};

/** 대화 중 캐릭터의 현재 표정 · 장소 · 기분 슬롯 */
export interface StageState {
  expressionName: string;
  expressionLabel: string;
  expressionEmoji: string;
  location: string;
  mood: string;
  moodLabel: string;
  /** 8단계: 세계 시각 기준 시간대 · 현재 일정 활동 · 시간대 기분 */
  timeOfDay: 'morning' | 'afternoon' | 'evening' | 'night';
  timeOfDayLabel: string;
  timeMoodLabel: string;
  activity: string;
  scheduleLocation?: string | null;
  nextSchedule?: { timeStart: string; timeEnd: string; activity: string; location: string } | null;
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
  /* 5~6단계: 대화 모드 · 응답 스타일 · 핀/아카이브 · 요약 커버리지 */
  mode: ChatMode;
  replyLength: ReplyLength;
  formalityMode: FormalityMode;
  pinned: boolean;
  archived: boolean;
  summaryCoveredCount: number;
  lastSummaryAt: string | null;
  character?: Pick<Character, 'id' | 'name' | 'imageUrl' | 'color' | 'tagline'>;
  world?: World;
  lastMessagePreview?: string;
  lastMessageRole?: 'user' | 'character' | 'system';
  hasProactive?: boolean;
  messageCount?: number;
  summaryCount?: number;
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
  /** 5단계: (속마음) — 괄호로 감싼 독백 */
  thought: string;
  choices: MessageChoice[];
  emotionDelta: Partial<Record<EmotionKey, number>>;
  memoriesUsed: MemoryHitBrief[];
  memoriesExtracted: MemoryHitBrief[];
  voiceMeta: VoiceMeta | null;
  proactive: boolean;
  engine: string;
  createdAt: string;
}

/* ────────────────────────────────────────────────────────────
 * 6단계: 요약 · 충돌 해결 · 타임라인 · 내보내기
 * ──────────────────────────────────────────────────────────── */
export interface ConversationSummaryHighlights {
  events: string[];
  promises: string[];
  relationChanges: string[];
  keyFacts: string[];
}

export interface ConversationSummary {
  id: string;
  userId: string;
  conversationId: string;
  characterId: string;
  worldId: string;
  characterName?: string;
  content: string;
  highlights: ConversationSummaryHighlights;
  messageCount: number;
  fromMessageCount: number;
  createdMemoryIds: string[];
  createdAt: string;
}

export type MemoryConflictStatus = 'open' | 'kept_old' | 'replaced' | 'merged';
export type MemoryConflictAction = 'keep_old' | 'replace' | 'merge';

export interface MemoryConflict {
  id: string;
  userId: string;
  characterId: string;
  characterName?: string;
  oldMemoryId: string;
  newMemoryId: string;
  status: MemoryConflictStatus;
  createdAt: string;
  resolvedAt: string | null;
  oldMemory?: Memory | null;
  newMemory?: Memory | null;
}

export interface MemoryConflictListResponse {
  conflicts: MemoryConflict[];
  openCount: number;
  resolvedCount: number;
}

export interface MemoryConflictResolveResponse {
  ok: boolean;
  conflict: MemoryConflict;
  memory: Memory | null;
}

export interface MemoryTimelineItem {
  id: string;
  kind: 'memory' | 'summary';
  type: MemoryType;
  content: string;
  importance: number;
  pinned: boolean;
  locked: boolean;
  conflictFlag: boolean;
  createdAt: string;
  conversationId: string | null;
  sourceMessageId: string | null;
  characterId: string;
  isSummary?: boolean;
}

export interface MemoryTimelineGroup {
  /** KST 기준 YYYY-MM-DD */
  date: string;
  label: string;
  items: MemoryTimelineItem[];
}

export interface MemoryTimelineResponse {
  characterId: string;
  characterName?: string;
  total: number;
  groups: MemoryTimelineGroup[];
}

export interface MemoryExportPayload {
  format: 'zeta-memory-export';
  version: 1;
  exportedAt: string;
  userId: string;
  counts: Record<MemoryType, number> & { total: number };
  memories: (Memory & { characterName?: string })[];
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
  /** 5단계: 응답 시점의 표정 · 장소 · 기분 슬롯 */
  stage: StageState;
  /** 6단계: 이번 턴에 자동 요약이 생성되었으면 포함 */
  summary?: ConversationSummary | null;
  summaryMemories?: Memory[];
  /** 7단계: 대화 중 다른 캐릭터 언급/칭찬/험담/약속으로 갱신된 관계 변화 */
  relationUpdates?: RelationUpdateNotice[];
  /** 7단계: 비밀 공개 조건을 충족해 드러난 비밀 ("비밀이 드러났어요!") */
  secretReveals?: SecretRevealNotice[];
  /** 7단계: 이번 턴 비밀 접근 제어 요약 */
  secretGate?: { lockedCount: number; revealedCount: number; blockedOtherCount: number };
}

export interface RegenerateResponse {
  conversation: Conversation;
  userMessage: Message;
  reply: Message;
  emotions: EmotionStateRow;
  usedMemories: MemoryHitBrief[];
  clock: WorldClock;
  stage: StageState;
}

export interface ConversationUpdateRequest {
  title?: string;
  mode?: ChatMode;
  replyLength?: ReplyLength;
  formalityMode?: FormalityMode;
  pinned?: boolean;
  archived?: boolean;
}

export interface ConversationCreateRequest {
  characterId: string;
  /** true 면 기존 대화를 재사용하지 않고 항상 새 세션을 만든다 */
  fresh?: boolean;
  mode?: ChatMode;
  title?: string;
}

export interface UndoResponse {
  ok: boolean;
  deletedCount: number;
  conversation: Conversation;
  messages: Message[];
}

export interface EditMessageRequest {
  content: string;
  actionText?: string;
}

export interface BranchResponse {
  conversation: Conversation;
  sourceConversationId: string;
  messageCount: number;
}

export interface SummarizeResponse {
  summary: ConversationSummary;
  createdMemories: Memory[];
  auto?: boolean;
}

export interface MemoryListResponse {
  memories: Memory[];
  counts: Record<MemoryType, number> & { total: number };
}

export interface MemorySearchResponse {
  query: string;
  retrieval_mode: RetrievalMode;
  hits: Memory[];
  pipeline: {
    candidateCount: number;
    weights: Record<string, number>;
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
  /** 5단계: 현재 표정·장소 슬롯 */
  stage: StageState;
  /** 6단계: 이 대화의 저장된 요약 목록 */
  summaries: ConversationSummary[];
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
    relation_events?: unknown[];
    secret_reveals?: unknown[];
    group_conversations?: unknown[];
    group_members?: unknown[];
    group_messages?: unknown[];
    user_presence?: unknown[];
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

/** 6단계 하이브리드 검색 가중치 (키워드 + BM25 + 로컬 임베딩) */
export const MEMORY_HYBRID_WEIGHTS = {
  keyword: 0.25,
  bm25: 0.2,
  embedding: 0.15,
  importance: 0.2,
  recency: 0.1,
  frequency: 0.05,
  pinned: 0.05,
} as const;

/** 6단계 로컬 임베딩 중심 검색 가중치 */
export const MEMORY_EMBEDDING_WEIGHTS = {
  embedding: 0.5,
  bm25: 0.15,
  keyword: 0.1,
  importance: 0.13,
  recency: 0.07,
  frequency: 0.03,
  pinned: 0.02,
} as const;

/** 자동 대화 요약 주기 (메시지 수 기준) */
export const AUTO_SUMMARY_EVERY_MESSAGES = 12;

/* ────────────────────────────────────────────────────────────
 * 7단계: 독립 캐릭터 관계 심화 · 비밀 접근 제어(Secret Gate)
 * ──────────────────────────────────────────────────────────── */
export type RelationBadgeKey =
  | 'best_friends'
  | 'lover_candidate'
  | 'rival'
  | 'awkward'
  | 'trusted'
  | 'tense'
  | 'acquaintance';

export interface RelationBadge {
  key: RelationBadgeKey;
  label: string;
  emoji: string;
  color: string;
  description: string;
}

export const RELATION_BADGE_META: Record<RelationBadgeKey, RelationBadge> = {
  best_friends: {
    key: 'best_friends',
    label: '절친',
    emoji: '🤝',
    color: '#34D399',
    description: '친밀도와 신뢰가 높고 갈등이 낮은 절친 사이',
  },
  lover_candidate: {
    key: 'lover_candidate',
    label: '연인 후보',
    emoji: '💗',
    color: '#F472B6',
    description: '친밀도·신뢰가 높고 설렘/호감 표현이 쌓인 사이',
  },
  rival: {
    key: 'rival',
    label: '라이벌',
    emoji: '⚔️',
    color: '#F43F5E',
    description: '갈등이 높아 팽팽히 맞서는 라이벌 관계',
  },
  awkward: {
    key: 'awkward',
    label: '어색',
    emoji: '😅',
    color: '#FBBF24',
    description: '갈등이 쌓여 거리가 생긴 어색한 사이',
  },
  trusted: {
    key: 'trusted',
    label: '신뢰하는 동료',
    emoji: '🫱',
    color: '#60A5FA',
    description: '신뢰가 두텁고 함께하는 사이',
  },
  tense: {
    key: 'tense',
    label: '긴장 관계',
    emoji: '⚡',
    color: '#FB923C',
    description: '작은 오해와 갈등이 쌓여 긴장한 사이',
  },
  acquaintance: {
    key: 'acquaintance',
    label: '지인',
    emoji: '🙂',
    color: '#A78BFA',
    description: '아직 가깝지도 멀지도 않은 기본 관계',
  },
};

export type RelationEventKind =
  | 'praise'
  | 'gossip'
  | 'conflict'
  | 'promise'
  | 'mention'
  | 'joint_event'
  | 'encounter'
  | 'quarrel'
  | 'worry'
  | 'rumor'
  | 'manual_edit';

export interface RelationEvent {
  id: string;
  userId: string;
  worldId: string;
  relationId: string | null;
  fromCharacterId: string;
  toCharacterId: string;
  kind: RelationEventKind;
  summary: string;
  deltaIntimacy: number;
  deltaTrust: number;
  deltaConflict: number;
  source: 'conversation' | 'autonomous' | 'manual' | 'system';
  createdAt: string;
  fromName?: string;
  toName?: string;
}

export interface RelationNode {
  id: string;
  name: string;
  imageUrl: string | null;
  color: string;
  tagline: string;
  secretCount: number;
  lockedSecretCount: number;
}

export interface SecretRevealLog {
  id: string;
  userId: string;
  worldId: string;
  memoryId: string;
  ownerCharacterId: string;
  revealedToCharacterId: string | null;
  conversationId: string | null;
  conditionType: 'direct_question' | 'trust_threshold' | 'keyword' | 'explicit_share' | 'manual';
  conditionDetail: string;
  messageExcerpt: string;
  createdAt: string;
  ownerName?: string;
  revealedToName?: string | null;
  memoryContent?: string;
}

export interface SecretGateCharacterSummary {
  characterId: string;
  characterName: string;
  secretCount: number;
  sharedCount: number;
  lockedCount: number;
  revealedCount: number;
}

export interface SecretGateOverview {
  worldId: string;
  characters: SecretGateCharacterSummary[];
  reveals: SecretRevealLog[];
  totalSecrets: number;
  blockedBetweenCharacters: number;
}

export interface SecretItemView {
  id: string;
  characterId: string;
  content: string | null;
  redacted: boolean;
  label: string;
  keywords: string[];
  importance: number;
  sharedWith: string[];
  revealedToPlayer: boolean;
  createdAt: string;
}

export interface CharacterSecretsResponse {
  characterId: string;
  characterName: string;
  viewerCharacterId: string | null;
  viewerName?: string;
  isSelf: boolean;
  secrets: SecretItemView[];
  blockedCount: number;
}

export interface WorldRelationsResponse {
  world: World;
  nodes: RelationNode[];
  relations: CharacterRelation[];
  events: RelationEvent[];
  secretGate: SecretGateOverview;
  updatedAt: string;
}

export interface RelationPatchRequest {
  intimacy?: number;
  trust?: number;
  conflict?: number;
  relationType?: string;
  summary?: string;
  recentEvent?: string | null;
}

export interface RelationPatchResponse {
  ok: boolean;
  relation: CharacterRelation;
  overridden: boolean;
  base: CharacterRelation | null;
}

export interface RelationUpdateNotice {
  relationId: string;
  worldId: string;
  fromCharacterId: string;
  toCharacterId: string;
  fromName: string;
  toName: string;
  kind: RelationEventKind;
  summary: string;
  deltaIntimacy: number;
  deltaTrust: number;
  deltaConflict: number;
  intimacy: number;
  trust: number;
  conflict: number;
  badge: RelationBadge;
}

export interface SecretRevealNotice {
  memoryId: string;
  title: string;
  label: '비밀이 드러났어요!';
  content: string;
  conditionType: SecretRevealLog['conditionType'];
  conditionDetail: string;
  revealedAt: string;
}

/* ────────────────────────────────────────────────────────────
 * 8단계: 미접속 자율 사건 · 사용자별 시계 · 단체 대화
 * ──────────────────────────────────────────────────────────── */
export interface OfflineSummaryEvent extends WorldEvent {
  worldName?: string;
  worldEmoji?: string;
  characterName?: string;
}

export interface OfflineSummaryResponse {
  total: number;
  unacknowledged: number;
  title: string;
  events: OfflineSummaryEvent[];
  byWorld: { worldId: string; worldName: string; emoji: string; count: number }[];
  generated?: number;
  lastSeenAt: string | null;
  checkedAt: string;
}

export interface AutonomousSimulateResponse {
  clock: WorldClock;
  generatedEvents: number;
  generatedMemories: number;
  generatedProactive: number;
  relationUpdates: RelationUpdateNotice[];
  offlineSummary: OfflineSummaryResponse;
}

export interface GroupMember {
  characterId: string;
  name: string;
  imageUrl: string | null;
  color: string;
  tagline: string;
  sortOrder: number;
  memoryCount?: number;
  secretBlockedCount?: number;
}

export interface GroupConversation {
  id: string;
  userId: string;
  worldId: string;
  title: string;
  mode: ChatMode;
  createdAt: string;
  updatedAt: string;
  lastMessageAt: string;
  members: GroupMember[];
  world?: World;
  lastMessagePreview?: string;
  lastMessageRole?: 'user' | 'character' | 'system';
  lastSpeakerName?: string;
  messageCount?: number;
}

export interface GroupMessage {
  id: string;
  groupId: string;
  role: 'user' | 'character' | 'system';
  characterId: string | null;
  characterName: string;
  content: string;
  actionText: string;
  thought: string;
  emotionDelta: Partial<Record<EmotionKey, number>>;
  memoriesUsed: MemoryHitBrief[];
  secretReveal: boolean;
  createdAt: string;
}

export interface GroupSecretGateMember {
  memberId: string;
  memberName: string;
  blockedSecrets: number;
  ownHiddenSecrets: number;
  allowedSecrets: number;
}

export interface GroupDetailResponse {
  group: GroupConversation;
  world: World;
  members: GroupMember[];
  messages: GroupMessage[];
  relations: CharacterRelation[];
  secretGate: GroupSecretGateMember[];
  clock: WorldClock;
}

export interface GroupCreateRequest {
  characterIds: string[];
  title?: string;
  mode?: ChatMode;
}

export interface GroupSendResponse {
  group: GroupConversation;
  userMessage: GroupMessage;
  replies: GroupMessage[];
  secretGate: {
    blockedSecrets: number;
    perMember: {
      characterId: string;
      characterName: string;
      blockedSecrets: number;
      allowedSecrets: number;
      usedMemoryIds: string[];
      relationHints: { otherId: string; otherName: string; badge: RelationBadge; intimacy: number; trust: number; conflict: number }[];
    }[];
  };
  clock: WorldClock;
}

export const APP_NAME = 'ZETA';
export const APP_TAGLINE = 'AI 캐릭터 · 자유 역할극';
