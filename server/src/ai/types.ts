import type {
  AIEngineKind,
  CharacterDraft,
  Character,
  EmotionKey,
  EmotionStateRow,
  Memory,
  Message,
  MessageChoice,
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
}

export interface ReplyResult {
  content: string;
  actionText: string;
  choices: MessageChoice[];
  voiceMeta: VoiceMeta;
  usedMemoryIds: string[];
  engine: AIEngineKind;
  /** 외부 LLM이 새로 추출을 제안한 기억 (로컬 규칙 추출과 합쳐 저장) */
  extraMemories?: { type: string; content: string; importance?: number; keywords?: string[] }[];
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
}
