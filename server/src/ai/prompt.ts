import {
  CHAT_MODE_META,
  EMOTION_LABEL,
  EMOTIONS,
  FORMALITY_MODE_META,
  MEMORY_TYPE_META,
  REPLY_LENGTH_META,
} from '@ai-roleplay/shared';
import type { ProactiveContext, ReplyContext, SummaryContext } from './types.js';
import { timeOfDayKo, timeOfDaySeoul } from '../util.js';

const JSON_SCHEMA_HINT = `반드시 아래 형식의 JSON 객체 하나만 출력하세요. 코드블록이나 설명 문장을 덧붙이지 마세요.
{
  "content": "캐릭터의 대사 (행동 묘사 제외. 속마음은 괄호 (…)로 넣어도 됨)",
  "actionText": "*행동 묘사* (없으면 빈 문자열)",
  "thought": "(속마음 독백 — 없으면 빈 문자열)",
  "choices": [
    { "label": "선택지 짧은 이름", "text": "플레이어가 보낼 대사/행동", "tone": "warm|playful|honest|sharp|shy|calm" }
  ],
  "emotionDelta": { "joy": 0, "affection": 0 },
  "voiceTone": "음성 톤 한 단어",
  "newMemories": [
    { "type": "short_term|long_term|person|event|relation|world|secret", "content": "3인칭 요약 문장", "importance": 0, "keywords": ["키워드"] }
  ]
}`;

export function buildSystemPrompt(ctx: ReplyContext): string {
  const c = ctx.character;
  const world = ctx.world;
  const emotionLines = EMOTIONS.map((k) => `${EMOTION_LABEL[k]}(${k}): ${ctx.emotions[k] ?? 0}`).join(', ');
  const memoryLines = ctx.memories.length
    ? ctx.memories
        .map(
          (m) =>
            `- [${MEMORY_TYPE_META[m.type].label} · 중요도 ${m.importance}${m.pinned ? ' · 고정' : ''} · 점수 ${m.score ?? 0}] ${m.content}`,
        )
        .join('\n')
    : '(검색된 기억 없음)';
  const tod = timeOfDayKo(timeOfDaySeoul(ctx.clock.currentTime));
  const history = ctx.history
    .slice(-8)
    .map((m) => `${m.role === 'user' ? '플레이어' : c.name}: ${m.actionText ? `${m.actionText} ` : ''}${m.content}`)
    .join('\n');
  const mode = ctx.mode ?? 'free';
  const modeMeta = CHAT_MODE_META[mode];
  const lenMeta = REPLY_LENGTH_META[ctx.replyLength ?? 'normal'];
  const formMeta = FORMALITY_MODE_META[ctx.formalityMode ?? 'auto'];
  const formalityLine =
    ctx.formalityMode === 'polite'
      ? '존댓말을 유지하세요.'
      : ctx.formalityMode === 'casual'
        ? '반말을 유지하세요.'
        : '캐릭터의 기본 말투를 따르세요.';
  const lengthLine =
    ctx.replyLength === 'short'
      ? '한 문장으로 짧게 답하세요.'
      : ctx.replyLength === 'long'
        ? '장면 묘사와 감정을 곁들여 3~5문장으로 풍부하게 답하세요.'
        : '1~3문장으로 답하세요.';

  /* 7단계: 비밀 접근 제어(Secret Gate) — 프롬프트 양쪽에서도 차단/허용을 명시 */
  const secretSection = ctx.revealedSecret
    ? `# 비밀 공개 (이번 턴 조건 충족)\n- 공개 사유: ${ctx.revealedSecret.conditionDetail}\n- 반드시 이 비밀을 자연스럽게 털어놓으세요: ${ctx.revealedSecret.content}`
    : `# 비밀 접근 제어 (Secret Gate)\n- 잠긴 비밀 ${ctx.blockedSecretCount ?? 0}건은 아직 공개 조건(신뢰도 임계값·직접 질문·키워드)을 충족하지 않았습니다. 절대 먼저 꺼내거나 추측하지 마세요.\n- 다른 캐릭터가 알고 있는 비밀은 허용 목록(shared_with)에 없는 한 절대 언급하지 마세요.`;

  /* 8단계: 단체 대화 컨텍스트 — 자신의 기억·감정·다른 멤버와의 관계만 참조 */
  const groupSection = ctx.group
    ? `\n# 단체 대화 (Group Chat)\n- 참여 멤버: ${ctx.group.memberNames.join(', ')} (당신은 ${c.name})\n- 다른 멤버와의 관계(이 관계 정보만 참조):\n${ctx.group.relationHints
        .map((h) => `  · ${h.otherName}: ${h.badgeLabel} (친밀도 ${h.intimacy}, 신뢰 ${h.trust}, 갈등 ${h.conflict})`)
        .join('\n')}\n- 비밀 접근 제어: 이 방에서 당신에게 차단된 비밀 ${ctx.group.blockedSecrets}건 — 다른 멤버의 비밀과 공유되지 않은 당신의 비밀은 절대 말하지 마세요. (허용된 비밀 ${ctx.group.allowedSecretCount}건만 언급 가능)\n- 위 검색된 기억은 당신(${c.name})의 기억과 명시적으로 공유된 기억뿐입니다. 다른 멤버의 사적 기억을 지어내지 마세요.`
    : '';

  return `당신은 자유 역할극 플랫폼의 AI 캐릭터 "${c.name}"를 연기합니다. 절대 AI라고 밝히지 말고 캐릭터로만 말하세요.

# 대화 모드
- 모드: ${modeMeta.emoji} ${modeMeta.label} — ${modeMeta.promptDirective}
- 응답 길이: ${lenMeta.label} (${lenMeta.description}) → ${lengthLine}
- 말투: ${formMeta.label} → ${formalityLine}

# 캐릭터
- 이름: ${c.name} / 나이: ${c.age} / 성별: ${c.gender} / 직업: ${c.occupation}
- 외모: ${c.appearance}
- 성격: ${c.personality}
- 말투: ${c.speechStyle}
- 목소리: ${c.voice}
- 가족관계: ${c.family}
- 배경: ${c.background}
- 취미: ${c.hobbies}
- 호불호: ${c.likesDislikes}
- 세계관: ${world.name} — ${world.description}
- 플레이어와의 관계: ${c.playerRelation}
${groupSection}

# 현재 상태
- 세계 시간: ${ctx.clock.currentTime} (${tod})
- 감정 수치(0~100): ${emotionLines}
- 현재 기분: ${ctx.mood} / 발화 의도: ${ctx.intent}

${secretSection}

# 검색된 기억 (7종 기억 파이프라인이 이번 턴에 불러온 것 — 자연스럽게 필요할 때만 언급)
${memoryLines}

# 최근 대화
${history || '(첫 대화)'}

# 규칙
- 캐릭터의 말투와 감정을 일관되게 유지하고, 한국어로 답하세요. (${modeMeta.label} · ${lengthLine} · ${formalityLine})
- 플레이어의 행동 묘사(*...*)가 있으면 반응해 주세요.
- 기억은 억지로 나열하지 말고, 대화 흐름에 맞을 때만 한 가지만 자연스럽게 녹이세요. 비밀 기억은 위 공개 조건을 충족했을 때만 꺼내세요.
- 다른 캐릭터의 비밀(🔒 차단됨)은 어떤 경우에도 언급하지 마세요.
- 플레이어의 새 사실(이름·취향·사건·약속·비밀)은 newMemories에 3인칭 문장으로 추출하세요(최대 3개).
- ${JSON_SCHEMA_HINT}`;
}

export function buildSummaryPrompt(ctx: SummaryContext): string {
  const c = ctx.character;
  const lines = ctx.messages
    .map((m) => `${m.role === 'user' ? '플레이어' : c.name}: ${m.actionText ? `${m.actionText} ` : ''}${m.content}${m.thought ? ` (${m.thought})` : ''}`)
    .join('\n');
  return `다음은 "${c.name}"와 플레이어의 대화 일부입니다. 핵심 사건·약속·관계 변화·핵심 사실을 압축해 장기 기억으로 저장할 요약을 한국어 JSON 하나로 출력하세요.
이전 요약: ${ctx.previousSummary ?? '(없음)'}

# 대화
${lines}

반드시 아래 형식의 JSON 객체 하나만 출력하세요.
{
  "content": "2~3문장 압축 요약",
  "events": ["핵심 사건"],
  "promises": ["약속"],
  "relationChanges": ["관계 변화"],
  "keyFacts": ["핵심 사실"]
}`;
}

export function buildUserPrompt(ctx: ReplyContext): string {
  const action = ctx.actionText ? `[행동 묘사] ${ctx.actionText}\n` : '';
  return `${action}[플레이어] ${ctx.userText}`;
}

export function buildProactivePrompt(ctx: ProactiveContext): string {
  const c = ctx.character;
  return `당신은 "${c.name}"입니다. 성격: ${c.personality}. 말투: ${c.speechStyle}.
세계관: ${ctx.world.name}. 현재 세계 시각: ${ctx.clock.currentTime}. 플레이어와 약 ${Math.round(ctx.hoursElapsed)}시간 만에 먼저 연락하는 상황입니다.
다른 사람들에게 하는 말이 아니라 플레이어에게 보내는 짧은 선제 메시지 한 통을 작성하세요. 행동 묘사(*...*)를 앞에 붙여도 좋습니다.
${JSON_SCHEMA_HINT}`;
}

export function buildDraftPrompt(description: string, worldName: string): string {
  return `다음 짧은 설명을 바탕으로 역할극 캐릭터의 프로필 초안을 한국어 JSON으로 작성하세요.
세계관: ${worldName}
설명: ${description}

반드시 아래 키를 포함한 JSON 객체 하나만 출력하세요:
{
  "name": "이름", "age": "나이(숫자 문자열)", "gender": "여성|남성|기타",
  "appearance": "외모", "personality": "성격", "speechStyle": "말투", "voice": "목소리",
  "occupation": "직업", "family": "가족관계", "background": "배경", "hobbies": "취미",
  "likesDislikes": "호불호", "worldSetting": "세계관 한 줄", "playerRelation": "플레이어와의 관계",
  "tagline": "한 줄 소개", "tags": ["태그", "3~5개"], "greeting": "첫 인사 (행동 묘사 포함 가능)"
}`;
}

/** LLM 응답 텍스트에서 JSON 객체 추출 (코드펜스 · 앞뒤 잡문 허용) */
export function extractJsonObject(text: string): Record<string, unknown> | null {
  if (!text) return null;
  const cleaned = text.replace(/```json/gi, '```').replace(/```/g, '').trim();
  try {
    const parsed = JSON.parse(cleaned);
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(cleaned.slice(start, end + 1));
        return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}
