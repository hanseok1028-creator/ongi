import type {
  AIEngineKind,
  CharacterDraft,
  Character,
  ChatMode,
  ConversationSummaryHighlights,
  EmotionKey,
  EmotionStateRow,
  FormalityMode,
  Memory,
  Message,
  MessageChoice,
  ReplyLength,
  VoiceMeta,
  World,
  WorldClock,
} from '@ai-roleplay/shared';

export interface ReplyContext {
  character: Character;
  world: World;
  clock: WorldClock;
  history: Message[];
  userText: string;
  actionText: string;
  /** 검색 파이프라인이 뽑아 올린 상위 기억 (점수 포함) */
  memories: Memory[];
  emotions: Record<EmotionKey, number>;
  emotionRow: EmotionStateRow;
  intent: string;
  mood: string;
  seed: number;
  /** 이번 턴에 새로 추출·저장된 기억 id (방금 들은 사실은 "전에 말했잖아" 대신 새로 새기는 톤으로 반응) */
  newMemoryIds?: string[];
  /* 5단계: 대화 모드 · 응답 스타일 */
  mode?: ChatMode;
  replyLength?: ReplyLength;
  formalityMode?: FormalityMode;
  /** 7단계: 이번 턴 비밀 공개 조건을 충족해 드러난 비밀 */
  revealedSecret?: { memoryId?: string; content: string; conditionDetail: string } | null;
  /** 7단계: 잠겨 있는 비밀 개수 (프롬프트에서 절대 언급 금지 안내용) */
  blockedSecretCount?: number;
  /** 8단계: 단체 대화 컨텍스트 — 자신의 기억·감정·다른 멤버와의 관계만 참조 */
  group?: {
    groupId: string;
    memberNames: string[];
    otherMembers: string[];
    relationHints: {
      otherId: string;
      otherName: string;
      badgeLabel: string;
      intimacy: number;
      trust: number;
      conflict: number;
    }[];
    blockedSecrets: number;
    allowedSecretCount: number;
  };
}

export interface ReplyResult {
  content: string;
  actionText: string;
  /** 5단계: (속마음) 독백 — 없으면 빈 문자열 */
  thought?: string;
  choices: MessageChoice[];
  voiceMeta: VoiceMeta;
  usedMemoryIds: string[];
  engine: AIEngineKind;
  /** 14단계: Gemini JSON 응답의 emotionDelta (캐릭터 감정 수치에 반영) */
  emotionDelta?: Partial<Record<EmotionKey, number>>;
  /** 외부 LLM이 새로 추출을 제안한 기억 (로컬 규칙 추출과 합쳐 저장) */
  extraMemories?: { type: string; content: string; importance?: number; keywords?: string[] }[];
  /** 10단계: 외부 LLM 이 반환한 실제 토큰 사용량(있으면 사용량 로그에 우선 반영) */
  usage?: { promptTokens?: number; completionTokens?: number };
}

export interface SummaryContext {
  character: Character;
  messages: Message[];
  previousSummary?: string | null;
}

export interface SummaryResult {
  content: string;
  highlights: ConversationSummaryHighlights;
  engine: AIEngineKind;
}

export interface ProactiveContext {
  character: Character;
  world: World;
  clock: WorldClock;
  hoursElapsed: number;
  seed: number;
}

export interface ProactiveResult {
  content: string;
  actionText: string;
  engine: AIEngineKind;
}

export interface LLMProvider {
  readonly kind: AIEngineKind;
  readonly label: string;
  readonly model: string | null;
  readonly external: boolean;
  readonly notice: string;
  generateReply(ctx: ReplyContext): Promise<ReplyResult>;
  generateProactive(ctx: ProactiveContext): Promise<ProactiveResult>;
  draftCharacter(description: string, worldSlug?: string): Promise<CharacterDraft>;
  /** 6단계: 대화 요약 (로컬 규칙 요약기 / 외부 LLM 요약) */
  summarizeConversation(ctx: SummaryContext): Promise<SummaryResult>;
}
