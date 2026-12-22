/**
 * 9단계: 스토리 모드 분기 · 멀티 엔딩 서비스
 * · 기존 stories 테이블(제목·전제·챕터 분기)을 대화(conversation)와 실제로 연결한다.
 * · 진행도·선택 분기는 story_progress(user_id 별 분리), 달성 엔딩은 story_endings 에 기록된다.
 * · 분기 선택 시 실제 감정(emotion_states) · 관계(character_relations + relation_events) · 기억(memories)에 반영된다.
 */
import {
  EMOTION_META,
  EMOTION_VOICE_PROFILES,
  STORY_ENDING_META,
  STORY_ENDING_ORDER,
  resolveEmotionVoice,
  type Character,
  type EmotionKey,
  type Memory,
  type Message,
  type Story,
  type StoryBranch,
  type StoryChapterView,
  type StoryChoiceOption,
  type StoryChooseResponse,
  type StoryEndingCollectionItem,
  type StoryEndingRecord,
  type StoryEndingType,
  type StoryProgress,
  type StoryStateView,
  type VoiceMeta,
  type World,
  type WorldClock,
} from '@ai-roleplay/shared';
import { db, transaction } from '../db.js';
import {
  rowToCharacter,
  rowToMemory,
  rowToMessage,
  rowToStory,
  rowToStoryEnding,
  rowToStoryProgress,
  rowToWorld,
  memoryToBrief,
} from '../mappers.js';
import { getClock, getConversationRow, tickClock } from './store.js';
import {
  getEmotionState,
  insertMemory,
  saveEmotionState,
} from './memoryStore.js';
import { computeStage } from './stage.js';
import { applyEmotionDelta } from '../ai/emotion.js';
import { dominantEmotion } from '../ai/emotion.js';
import { extractKeywords } from '../ai/text.js';
import { applyRelationDelta } from './relations.js';
import { nowIso, truncate, uid } from '../util.js';

type Row = Record<string, unknown>;

const DEFAULT_TOTAL_CHAPTERS = 3;

export function storyRow(id: string): Story | null {
  const row = db.prepare('SELECT * FROM stories WHERE id = ?').get(id) as Row | undefined;
  return row ? rowToStory(row) : null;
}

/** 캐릭터의 대표 스토리(가장 최근 갱신) — 없으면 null */
export function getPrimaryStory(characterId: string): Story | null {
  const row = db
    .prepare('SELECT * FROM stories WHERE character_id = ? ORDER BY updated_at DESC, rowid ASC LIMIT 1')
    .get(characterId) as Row | undefined;
  return row ? rowToStory(row) : null;
}

export function totalChaptersOf(story: Story): number {
  const maxBranch = story.branches.reduce((m, b) => Math.max(m, Number(b.chapter) || 0), 0);
  return Math.max(DEFAULT_TOTAL_CHAPTERS, maxBranch, story.currentChapter || 1);
}

function branchOf(story: Story, chapter: number): StoryBranch {
  const found = story.branches.find((b) => Number(b.chapter) === chapter);
  if (found) return found;
  return {
    chapter,
    label: `${chapter}장`,
    description: chapter === 1 ? story.premise : `${story.title}의 ${chapter}장 장면`,
  };
}

function otherCharacterInWorld(character: Character, userId: string): Character | null {
  const row = db
    .prepare('SELECT * FROM characters WHERE world_id = ? AND id != ? AND (is_public = 1 OR owner_id = ?) ORDER BY recommend_score DESC LIMIT 1')
    .get(character.worldId, character.id, userId) as Row | undefined;
  return row ? rowToCharacter(row) : null;
}

/**
 * 챕터별 분기 선택지 3~4개를 결정적으로 생성한다.
 * · warm / honest / (마지막 장) bold 는 진심 루트, distant 는 거리 두기 루트.
 */
export function buildChapterChoices(story: Story, chapter: number, character: Character): StoryChoiceOption[] {
  const total = totalChaptersOf(story);
  const branch = branchOf(story, chapter);
  const name = character.name;
  const title = story.title;

  const warm: StoryChoiceOption = {
    id: `c${chapter}-warm`,
    label:
      chapter === 1
        ? '먼저 다정하게 말을 건넨다'
        : chapter === total
          ? '진심을 담아 곁을 지킨다'
          : '한 걸음 다가가 마음을 헤아린다',
    description: `${branch.label} 장면에서 ${name}의 마음을 먼저 살피며 다가간다`,
    emoji: '💗',
    tone: 'warm',
    emotionDelta: { affection: 8, trust: 6, excitement: 5, joy: 4 },
    relationDelta: { intimacy: 5, trust: 3, conflict: -1 },
    branchLabel: branch.label,
    responseText: `*${branch.label} — ${name}의 표정이 한결 부드러워진다* …네가 먼저 다가와 줘서 고마워. 이 장면, 너와 함께라면 끝까지 갈 수 있을 것 같아.`,
    isTrueRoute: true,
  };

  const honest: StoryChoiceOption = {
    id: `c${chapter}-honest`,
    label:
      chapter === 1
        ? '궁금한 것을 솔직하게 묻는다'
        : chapter === total
          ? '끝까지 진심을 듣겠다고 말한다'
          : '숨기고 있는 마음을 조심히 묻는다',
    description: `${branch.label}에서 ${name}이 감추고 있는 이야기를 솔직하게 꺼낸다`,
    emoji: '🌱',
    tone: 'honest',
    emotionDelta: { trust: 8, affection: 5, surprise: 3, relief: 3 },
    relationDelta: { intimacy: 3, trust: 5, conflict: -1 },
    branchLabel: branch.label,
    responseText: `*${branch.label} — ${name}이 잠시 시선을 내리다 천천히 고개를 든다* …솔직하게 물어봐 줘서 다행이야. 사실은 말하고 싶었는데, 용기가 안 났어.`,
    isTrueRoute: true,
  };

  const distant: StoryChoiceOption = {
    id: `c${chapter}-distant`,
    label:
      chapter === 1
        ? '한 걸음 물러서서 지켜본다'
        : chapter === total
          ? '마음을 닫고 고개를 돌린다'
          : '화제를 돌리고 거리를 둔다',
    description: `${branch.label}에서 ${name}에게서 한 걸음 물러나 상황을 지켜본다`,
    emoji: '🌫️',
    tone: 'distant',
    emotionDelta: { anxiety: 4, hurt: 3, trust: -3, affection: -4 },
    relationDelta: { intimacy: -3, trust: -2, conflict: 4 },
    branchLabel: branch.label,
    responseText: `*${branch.label} — ${name}은 대답 대신 시선을 피한다* …괜찮아. 굳이 더 말하지 않아도 돼.`,
    isTrueRoute: false,
  };

  const choices: StoryChoiceOption[] = [warm, honest, distant];

  if (chapter === total) {
    const bold: StoryChoiceOption = {
      id: `c${chapter}-bold`,
      label: `${title}의 마지막 장면에 함께 나선다`,
      description: `${name}의 손을 잡고 마지막 장면으로 나아간다`,
      emoji: '🌟',
      tone: 'bold',
      emotionDelta: { affection: 9, trust: 8, excitement: 6, joy: 5 },
      relationDelta: { intimacy: 6, trust: 4, conflict: -2 },
      branchLabel: branch.label,
      responseText: `*${branch.label} — ${name}이 네 손을 꼭 잡는다* …좋아, 이제 도망치지 않을게. ${title}의 마지막 장면, 함께 가자.`,
      isTrueRoute: true,
    };
    choices.splice(2, 0, bold);
  }
  return choices;
}

export function getProgress(userId: string, storyId: string): StoryProgress | null {
  const row = db.prepare('SELECT * FROM story_progress WHERE user_id = ? AND story_id = ?').get(userId, storyId) as
    | Row
    | undefined;
  return row ? rowToStoryProgress(row) : null;
}

export function getOrCreateProgress(userId: string, story: Story, conversationId?: string | null): StoryProgress {
  const existing = getProgress(userId, story.id);
  const total = totalChaptersOf(story);
  if (existing) {
    if (conversationId && existing.conversationId !== conversationId) {
      db.prepare('UPDATE story_progress SET conversation_id = ?, updated_at = ? WHERE id = ?').run(
        conversationId,
        nowIso(),
        existing.id,
      );
      return getProgress(userId, story.id)!;
    }
    if (existing.totalChapters !== total) {
      db.prepare('UPDATE story_progress SET total_chapters = ? WHERE id = ?').run(total, existing.id);
      return getProgress(userId, story.id)!;
    }
    return existing;
  }
  const id = uid('stprog');
  const ts = nowIso();
  db.prepare(
    `INSERT INTO story_progress(
      id, user_id, story_id, character_id, world_id, conversation_id, current_chapter, total_chapters,
      progress, chosen_branches, status, ending_key, started_at, updated_at, completed_at
    ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, 0, '[]', 'active', NULL, ?, ?, NULL)`,
  ).run(id, userId, story.id, story.characterId, story.worldId, conversationId ?? null, total, ts, ts);
  return getProgress(userId, story.id)!;
}

export function listEndings(userId: string, storyId: string): StoryEndingRecord[] {
  const rows = db
    .prepare('SELECT * FROM story_endings WHERE user_id = ? AND story_id = ? ORDER BY achieved_at ASC')
    .all(userId, storyId) as Row[];
  return rows.map(rowToStoryEnding);
}

export function endingCollection(userId: string, storyId: string): StoryStateView['endingCollection'] {
  const endings = listEndings(userId, storyId);
  const byKey = new Map(endings.map((e) => [e.endingKey, e]));
  const items: StoryEndingCollectionItem[] = STORY_ENDING_ORDER.map((key) => {
    const meta = STORY_ENDING_META[key];
    const achieved = byKey.get(key);
    return {
      key,
      label: meta.label,
      emoji: meta.emoji,
      color: meta.color,
      description: meta.description,
      conditionHint: meta.conditionHint,
      achieved: !!achieved,
      achievedAt: achieved?.achievedAt,
    };
  });
  return { total: STORY_ENDING_ORDER.length, achieved: items.filter((i) => i.achieved).length, items };
}

/** 현재 유저의 스토리 상태 뷰 (진행도·챕터·분기 선택지·목표 힌트·엔딩 컬렉션) */
export function buildStoryState(
  userId: string,
  story: Story,
  character: Character,
  conversationId?: string | null,
  opts: { create?: boolean } = {},
): StoryStateView {
  let progress = getProgress(userId, story.id);
  if (!progress) {
    progress = opts.create === false ? virtualProgress(userId, story) : getOrCreateProgress(userId, story, conversationId);
  } else if (conversationId && progress.conversationId !== conversationId) {
    progress = getOrCreateProgress(userId, story, conversationId);
  }
  const total = totalChaptersOf(story);
  const endings = listEndings(userId, story.id);
  const collection = endingCollection(userId, story.id);
  const completed = progress.status === 'completed';
  const chapterNo = Math.min(progress.currentChapter, total);
  const branch = branchOf(story, chapterNo);
  const choices = completed ? [] : buildChapterChoices(story, chapterNo, character);
  const chapter: StoryChapterView | null = completed
    ? null
    : {
        chapter: chapterNo,
        label: branch.label,
        description: branch.description,
        goalHint: `목표 · ${branch.label}: ${branch.description}`,
        choices,
        reached: true,
        chosen: progress.chosenBranches.find((c) => c.chapter === chapterNo)
          ? (() => {
              const c = progress.chosenBranches.find((x) => x.chapter === chapterNo)!;
              return { choiceId: c.choiceId, label: c.label, tone: c.tone, at: c.at };
            })()
          : undefined,
      };
  const chapterProgress = completed
    ? 100
    : Math.round((Math.min(total, Math.max(0, progress.currentChapter - 1)) / total) * 100);
  const goalHint = completed && progress.endingKey
    ? `${STORY_ENDING_META[progress.endingKey].emoji} ${STORY_ENDING_META[progress.endingKey].label} 달성 — 다른 선택으로 다시 도전해 다른 엔딩을 모아 보세요. (엔딩 ${collection.achieved}/${collection.total})`
    : chapter?.goalHint ?? story.premise;

  return {
    story,
    progress,
    chapter,
    chapterProgress,
    goalHint,
    choices,
    endings,
    endingCollection: collection,
  };
}

function virtualProgress(userId: string, story: Story): StoryProgress {
  const ts = nowIso();
  return {
    id: `virtual-${story.id}`,
    userId,
    storyId: story.id,
    characterId: story.characterId,
    worldId: story.worldId,
    conversationId: null,
    currentChapter: 1,
    totalChapters: totalChaptersOf(story),
    progress: 0,
    chosenBranches: [],
    status: 'active',
    endingKey: null,
    startedAt: ts,
    updatedAt: ts,
    completedAt: null,
  };
}

/** 감정 수치 + 선택 경로로 엔딩 판정 (멀티 엔딩 4종: true / happy / friend / bad) */
export function evaluateEnding(
  values: Record<EmotionKey, number>,
  chosen: StoryProgress['chosenBranches'],
): StoryEndingType {
  const trust = values.trust ?? 0;
  const affection = values.affection ?? 0;
  const joy = values.joy ?? 0;
  const excitement = values.excitement ?? 0;
  const trueChoices = chosen.filter((c) => c.tone === 'warm' || c.tone === 'honest' || c.tone === 'bold').length;
  const distantChoices = chosen.filter((c) => c.tone === 'distant').length;
  /* 거리를 두는 선택이 2회 이상이면 이전 회차의 감정 수치와 무관하게 배드 엔딩 (재도전으로도 모든 엔딩 수집 가능) */
  if (distantChoices >= 2) return 'bad';
  if (trust >= 40 && affection >= 34 && trueChoices >= 2 && distantChoices === 0) return 'true';
  if (affection >= 28 || joy >= 26 || excitement >= 10) return 'happy';
  if (trust >= 30) return 'friend';
  return 'bad';
}

function insertStoryMessage(input: {
  conversationId: string;
  role: 'user' | 'character';
  content: string;
  actionText?: string;
  voiceMeta?: VoiceMeta | null;
  engine?: string;
  createdAt: string;
}): Message {
  const id = uid('msg');
  db.prepare(
    `INSERT INTO messages(id, conversation_id, role, content, action_text, thought_text, choices, emotion_delta, memories_used, memories_extracted, voice_meta, proactive, engine, created_at)
     VALUES (?, ?, ?, ?, ?, '', '[]', '{}', '[]', '[]', ?, 0, ?, ?)`,
  ).run(
    id,
    input.conversationId,
    input.role,
    input.content,
    input.actionText ?? '',
    JSON.stringify(input.voiceMeta ?? {}),
    input.engine ?? 'story',
    input.createdAt,
  );
  return rowToMessage(db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as Row);
}

function voiceForStory(character: Character, values: Record<EmotionKey, number>, text: string): VoiceMeta {
  const dom = dominantEmotion(values);
  const resolved = resolveEmotionVoice(character.voiceSettings, dom.key);
  const profile = EMOTION_VOICE_PROFILES[dom.key] ?? EMOTION_VOICE_PROFILES.joy;
  return {
    tone: `${resolved.applied ? profile.tone : EMOTION_META[dom.key].label} 톤 · ${character.voiceSettings?.timbre || '기본 음색'}`,
    emotion: dom.key,
    speed: resolved.rate,
    pitch: resolved.pitch,
    durationSec: Math.max(1, Math.round(text.replace(/\s/g, '').length / 5.5)),
    speakText: text,
    emotionLabel: profile.label,
    emotionVoiceApplied: resolved.applied,
    profileLabel: resolved.profileLabel,
  };
}

function ownedConversationForStory(conversationId: string, userId: string) {
  const conv = getConversationRow(conversationId);
  if (!conv) throw Object.assign(new Error('conversation not found'), { status: 404 });
  if (conv.userId !== userId) throw Object.assign(new Error('이 대화에 접근할 수 없습니다.'), { status: 403 });
  const chRow = db.prepare('SELECT * FROM characters WHERE id = ?').get(conv.characterId) as Row | undefined;
  if (!chRow) throw Object.assign(new Error('character not found'), { status: 404 });
  const character = rowToCharacter(chRow);
  const wRow = db.prepare('SELECT * FROM worlds WHERE id = ?').get(character.worldId) as Row | undefined;
  if (!wRow) throw Object.assign(new Error('world not found'), { status: 404 });
  const world = rowToWorld(wRow);
  return { conv, character, world };
}

/** 대화의 스토리 상태 (스토리 모드 상세 응답용) */
export function getStoryStateForConversation(
  conversationId: string,
  userId: string,
  opts: { create?: boolean; storyId?: string } = {},
): StoryStateView | null {
  const { conv, character } = ownedConversationForStory(conversationId, userId);
  const story = opts.storyId ? storyRow(opts.storyId) : getPrimaryStory(character.id);
  if (!story || story.characterId !== character.id) return null;
  return buildStoryState(userId, story, character, conv.id, opts);
}

export function getStoryStateForCharacter(
  characterId: string,
  userId: string,
  opts: { conversationId?: string; create?: boolean; storyId?: string } = {},
): StoryStateView | null {
  const chRow = db.prepare('SELECT * FROM characters WHERE id = ?').get(characterId) as Row | undefined;
  if (!chRow) return null;
  const character = rowToCharacter(chRow);
  if (!character.isPublic && character.ownerId !== userId) return null;
  const story = opts.storyId ? storyRow(opts.storyId) : getPrimaryStory(character.id);
  if (!story || story.characterId !== character.id) return null;
  return buildStoryState(userId, story, character, opts.conversationId ?? null, opts);
}

/** 분기 선택지 클릭 → 진행도·감정·관계·기억에 반영하고, 마지막 장이면 엔딩 판정 */
export function chooseStoryBranch(conversationId: string, userId: string, choiceId: string): StoryChooseResponse {
  const { conv, character, world } = ownedConversationForStory(conversationId, userId);
  const story = getPrimaryStory(character.id);
  if (!story) throw Object.assign(new Error('이 캐릭터에는 스토리가 없습니다.'), { status: 404 });
  let progress = getOrCreateProgress(userId, story, conv.id);
  if (progress.status === 'completed') {
    throw Object.assign(new Error('이미 엔딩에 도달했습니다. 다시 도전한 뒤 선택해 주세요.'), { status: 409 });
  }
  const total = totalChaptersOf(story);
  const chapter = Math.min(progress.currentChapter, total);
  const choices = buildChapterChoices(story, chapter, character);
  const choice = choices.find((c) => c.id === choiceId);
  if (!choice) {
    throw Object.assign(new Error('현재 챕터의 선택지가 아닙니다.'), { status: 400 });
  }
  const branch = branchOf(story, chapter);
  const ts = nowIso();
  const clockBefore = tickClock(world.id, userId);

  const beforeEmotions = getEmotionState(userId, character.id);
  const nextValues = applyEmotionDelta(beforeEmotions.values, choice.emotionDelta, beforeEmotions.baseline);
  const lastTrigger = `스토리 분기 · ${choice.label}`;
  const savedEmotions = saveEmotionState(userId, character.id, nextValues, beforeEmotions.baseline, lastTrigger);

  /* 관계: 같은 세계관의 다른 캐릭터와의 관계에 반영 + relation_events 로그 */
  const other = otherCharacterInWorld(character, userId);
  const relationUpdates = other
    ? [
        applyRelationDelta(
          userId,
          world.id,
          character.id,
          other.id,
          choice.relationDelta,
          'joint_event',
          `스토리 분기 · ${story.title} ${chapter}장 '${branch.label}': ${choice.label}`,
          'story',
        ),
      ].filter((x): x is NonNullable<typeof x> => !!x)
    : [];

  const outcomeAt = ts;
  const replyAt = new Date(Date.parse(ts) + 1).toISOString();
  let outcomeMessage: Message;
  let characterReply: Message;
  let memory: Memory | null = null;
  let ending: StoryEndingRecord | null = null;
  let endingUnlocked = false;
  let progressDelta = 0;
  let finalState: StoryStateView | null = null;

  transaction(() => {
    outcomeMessage = insertStoryMessage({
      conversationId: conv.id,
      role: 'user',
      content: `${choice.emoji} ${choice.label}`,
      createdAt: outcomeAt,
    });
    characterReply = insertStoryMessage({
      conversationId: conv.id,
      role: 'character',
      content: choice.responseText,
      voiceMeta: voiceForStory(character, nextValues, choice.responseText),
      engine: 'story',
      createdAt: replyAt,
    });

    /* 기억: 스토리 분기 사건을 사건 기억으로 저장 */
    const memContent = `[스토리 · ${story.title}] ${chapter}장 ${branch.label} — ${choice.label}: ${truncate(
      choice.responseText.replace(/\*[^*]+\*/g, '').trim(),
      110,
    )}`;
    memory = insertMemory({
      userId,
      characterId: character.id,
      worldId: world.id,
      conversationId: conv.id,
      type: 'event',
      content: memContent,
      keywords: [...new Set([...extractKeywords(story.title, 3), ...extractKeywords(branch.label, 2), ...extractKeywords(choice.label, 2), '스토리'])].slice(0, 10),
      importance: 70,
      accessScope: 'character',
      sourceMessageId: characterReply.id,
      createdAt: replyAt,
    });

    const prevProgress = progress.progress;
    const chosenBranches = [
      ...progress.chosenBranches,
      {
        chapter,
        choiceId: choice.id,
        label: choice.label,
        branchLabel: branch.label,
        tone: choice.tone,
        at: ts,
      },
    ];

    if (chapter >= total) {
      const endingKey = evaluateEnding(nextValues, chosenBranches);
      const meta = STORY_ENDING_META[endingKey];
      const chapterPath = chosenBranches.map((c) => ({ chapter: c.chapter, label: c.branchLabel, choiceId: c.choiceId }));
      const existing = db
        .prepare('SELECT * FROM story_endings WHERE user_id = ? AND story_id = ? AND ending_key = ?')
        .get(userId, story.id, endingKey) as Row | undefined;
      if (existing) {
        ending = rowToStoryEnding(existing);
        endingUnlocked = false;
      } else {
        const eid = uid('stend');
        db.prepare(
          `INSERT INTO story_endings(id, user_id, story_id, character_id, world_id, ending_key, ending_label, ending_type, ending_summary, chapter_path, achieved_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          eid,
          userId,
          story.id,
          character.id,
          world.id,
          endingKey,
          meta.label,
          meta.key,
          `${meta.description} — ${story.title} (${chosenBranches.map((c) => c.label).join(' → ')})`,
          JSON.stringify(chapterPath),
          replyAt,
        );
        ending = rowToStoryEnding(db.prepare('SELECT * FROM story_endings WHERE id = ?').get(eid) as Row);
        endingUnlocked = true;
      }
      db.prepare(
        `UPDATE story_progress
         SET current_chapter = ?, progress = 100, chosen_branches = ?, status = 'completed', ending_key = ?,
             updated_at = ?, completed_at = ?, conversation_id = ?
         WHERE id = ?`,
      ).run(total, JSON.stringify(chosenBranches), endingKey, replyAt, replyAt, conv.id, progress.id);
      progressDelta = 100 - prevProgress;
      progress = getProgress(userId, story.id)!;
      finalState = buildStoryState(userId, story, character, conv.id);
    } else {
      const nextChapter = chapter + 1;
      const nextProgress = Math.round((nextChapter - 1) / total * 100);
      db.prepare(
        `UPDATE story_progress
         SET current_chapter = ?, progress = ?, chosen_branches = ?, updated_at = ?, conversation_id = ?
         WHERE id = ?`,
      ).run(nextChapter, nextProgress, JSON.stringify(chosenBranches), replyAt, conv.id, progress.id);
      progressDelta = nextProgress - prevProgress;
      progress = getProgress(userId, story.id)!;
      finalState = buildStoryState(userId, story, character, conv.id);
    }

    db.prepare(
      `UPDATE conversations SET last_message_at = ?, last_user_at = ?, last_proactive_at = NULL, unread_count = 0 WHERE id = ?`,
    ).run(replyAt, replyAt, conv.id);
  });

  const clockAfter = advanceStoryClock(world.id, userId);
  const state = finalState ?? buildStoryState(userId, story, character, conv.id);
  return {
    storyState: state,
    choice,
    outcomeMessage: outcomeMessage!,
    characterReply: characterReply!,
    emotions: savedEmotions,
    stage: computeStage(character, world, clockAfter, savedEmotions),
    relationUpdates,
    memory,
    ending,
    endingUnlocked,
    progressDelta,
  };
}

function advanceStoryClock(worldId: string, userId: string): WorldClock {
  const clock = getClock(worldId, userId);
  const newTime = new Date(Date.parse(clock.currentTime) + 0.01 * 3600_000).toISOString();
  db.prepare('UPDATE world_clock SET current_time = ?, last_tick_at = ? WHERE user_id = ? AND world_id = ?').run(
    newTime,
    nowIso(),
    userId,
    worldId,
  );
  return getClock(worldId, userId);
}

/** 스토리 다시 도전 — 진행도만 초기화하고 달성한 엔딩 기록은 유지한다. */
export function restartStory(conversationId: string, userId: string): StoryStateView {
  const { conv, character } = ownedConversationForStory(conversationId, userId);
  const story = getPrimaryStory(character.id);
  if (!story) throw Object.assign(new Error('이 캐릭터에는 스토리가 없습니다.'), { status: 404 });
  const progress = getOrCreateProgress(userId, story, conv.id);
  const ts = nowIso();
  const total = totalChaptersOf(story);
  db.prepare(
    `UPDATE story_progress
     SET current_chapter = 1, progress = 0, chosen_branches = '[]', status = 'active', ending_key = NULL,
         completed_at = NULL, updated_at = ?, conversation_id = ?, total_chapters = ?
     WHERE id = ?`,
  ).run(ts, conv.id, total, progress.id);
  return buildStoryState(userId, story, character, conv.id);
}

export function listEndingsForUser(
  userId: string,
  opts: { characterId?: string; storyId?: string } = {},
): { endings: StoryEndingRecord[]; collection: StoryStateView['endingCollection'] | null } {
  let sql = 'SELECT * FROM story_endings WHERE user_id = ?';
  const params: string[] = [userId];
  if (opts.storyId) {
    sql += ' AND story_id = ?';
    params.push(opts.storyId);
  }
  if (opts.characterId) {
    sql += ' AND character_id = ?';
    params.push(opts.characterId);
  }
  sql += ' ORDER BY achieved_at DESC';
  const rows = db.prepare(sql).all(...params) as Row[];
  const endings = rows.map(rowToStoryEnding);
  let collection: StoryStateView['endingCollection'] | null = null;
  if (opts.storyId) collection = endingCollection(userId, opts.storyId);
  else if (opts.characterId) {
    const story = getPrimaryStory(opts.characterId);
    if (story) collection = endingCollection(userId, story.id);
  }
  return { endings, collection };
}

export { memoryToBrief };
