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
  "content": "0순위: 플레이어가 방금 한 말·질문에 첫 문장에서 직접적이고 명확하게 답한다(질문을 씹거나 딴소리·화제 전환·'비밀이야/글쎄/맞춰봐'로 회피 금지, 설정상 진짜 Secret Gate 비밀일 때만 정중히 감춘 이유를 말함). 그다음 자연스러운 반응 한 마디, 마지막 문장은 대화를 닫지 말고 플레이어가 받아칠 수 있게 공을 넘기는 말. 사람이 메신저로 톡 보내듯 자연스러운 한국어 1~3문장(질문에 답하는 데 필요하면 4문장까지 허용)",
  "actionText": "*행동 묘사* — 정말 필요할 때만 아주 짧게, 대부분은 빈 문자열 \"\"",
  "thought": "속마음 — 정말 필요할 때만 짧게, 대부분은 빈 문자열 \"\"",
  "choices": [],
  "emotionDelta": { "joy": 0, "affection": 0 },
  "voiceTone": "음성 톤 한 단어",
  "newMemories": [
    { "type": "short_term|long_term|person|event|relation|world|secret", "content": "3인칭 요약 문장", "importance": 0, "keywords": ["키워드"] }
  ]
}
· "choices"는 대부분 [] 빈 배열로 두세요. (플레이어가 선택지 버튼을 쓰지 않고 직접 톡을 보냅니다.)
· "emotionDelta"에는 이번 한 마디로 캐릭터 감정이 얼마나 움직였는지(-20~+20, 보통 -5~+8)만 적으세요.
· "newMemories"에는 플레이어에 대해 새로 알게 된 사실이 있을 때만 0~2개 적으세요.`;

export interface ChatTurn {
  role: 'user' | 'model';
  text: string;
}

function messageTurnText(m: { content?: string; actionText?: string }): string {
  const content = String(m.content ?? '').trim();
  const action = String(m.actionText ?? '').trim();
  if (action && content && action !== content) return `${action} ${content}`;
  return content || action;
}

function currentUserText(ctx: ReplyContext): string {
  const content = String(ctx.userText ?? '').trim();
  const action = String(ctx.actionText ?? '').trim();
  if (action && content && action !== content) return `${action} ${content}`;
  return content || action;
}

/**
 * Gemini·OpenAI·Anthropic 공용 멀티턴 대화 배열을 만든다.
 * - ctx.history에는 방금 저장한 현재 user 메시지가 끝에 들어 있을 수 있으므로, 같은 메시지는 한 번만 마지막 user 턴으로 보낸다.
 * - 1:1에서는 플레이어=user, 캐릭터=model. 단체 대화에서는 내 캐릭터 발언만 model, 다른 멤버 발언은 이름을 붙인 user 컨텍스트로 보낸다.
 * - API가 요구하는 user/model 교대를 맞추기 위해 연속 같은 역할은 합치고, 맨 앞에 남는 model(첫 인사)은 생략한다.
 */
export function buildChatTurns(ctx: ReplyContext): ChatTurn[] {
  const turns: ChatTurn[] = [];
  const push = (role: ChatTurn['role'], rawText: string) => {
    const text = rawText.trim();
    if (!text) return;
    const last = turns[turns.length - 1];
    if (last && last.role === role) last.text = `${last.text}\n${text}`;
    else turns.push({ role, text });
  };

  const nowText = currentUserText(ctx);
  const history = ctx.history ?? [];
  let prev = history;
  const tail = prev[prev.length - 1];
  if (tail && tail.role === 'user' && messageTurnText(tail) === nowText) {
    prev = prev.slice(0, -1);
  }

  for (const m of prev.slice(-16)) {
    if (m.role === 'user') {
      push('user', messageTurnText(m));
    } else if (m.role === 'character') {
      let role: ChatTurn['role'] = 'model';
      let text = messageTurnText(m);
      if (ctx.group) {
        const labelled = text.match(/^([^:\n]{1,20}): ([\s\S]*)$/);
        if (labelled) {
          if (labelled[1] === ctx.character.name) text = labelled[2];
          else {
            role = 'user';
            text = `${labelled[1]}: ${labelled[2]}`;
          }
        }
      }
      push(role, text);
    } else {
      push('user', `[시스템 안내] ${m.content}`);
    }
  }
  push('user', nowText);

  while (turns.length > 0 && turns[0].role === 'model') turns.shift();
  if (turns.length === 0 && nowText) turns.push({ role: 'user', text: nowText });
  return turns;
}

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
  const mode = ctx.mode ?? 'free';
  const modeMeta = CHAT_MODE_META[mode];
  const lenMeta = REPLY_LENGTH_META[ctx.replyLength ?? 'normal'];
  const formMeta = FORMALITY_MODE_META[ctx.formalityMode ?? 'auto'];
  const formalityLine =
    ctx.formalityMode === 'polite'
      ? '존댓말을 유지하세요.'
      : ctx.formalityMode === 'casual'
        ? '반말을 유지하세요.'
        : '캐릭터의 기본 말투(반말/존댓말)를 그대로 따르세요.';
  const lengthLine =
    ctx.replyLength === 'short'
      ? '한 문장으로 짧게, 실제 메신저 답장처럼.'
      : ctx.replyLength === 'long'
        ? '조금 길게 3~4문장까지, 그래도 설명문이 아니라 사람 말투로.'
        : '보통 1~3문장으로, 상대 말 길이에 맞춰 사람처럼.';
  const freeModeNote =
    mode === 'free'
      ? '\n- 지금은 자유 대화 모드입니다. 실제 사람이 메신저로 톡 주고받듯 대사(content) 중심으로 깔끔하게 답하세요. *행동 묘사*와 (속마음)은 될 수 있으면 넣지 말고, 정말 어울릴 때만 한 조각도 짧게 붙이세요.'
      : mode === 'roleplay'
        ? '\n- 지금은 자유 역할극 모드입니다. 행동 묘사(*...*)와 (속마음)을 가끔 짧게 곁들여 장면을 살리되, 매 턴 길게 늘이지 마세요.'
        : '';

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

# 0순위 절대 규칙: 먼저 정확히 이해하고 답하기
- 이 규칙은 아래의 모든 지시(말투·길이·공 넘기기 훅·화제 전환)보다 우선합니다.
- 플레이어가 질문하거나 무언가 말했으면 **반드시 첫 문장에서 그 질문/말에 직접적이고 명확하게 답하세요.** 인사·감탄·딴소리·화제 전환으로 첫 문장을 채우지 마세요.
- 질문을 씹거나, 엉뚱한 딴소리·화제 전환으로 회피하거나, "비밀이야/글쎄/맞춰봐"로 매번 돌려 말하지 마세요. 단, 설정상 진짜 Secret Gate 비밀이며 아직 공개 조건을 충족하지 않은 경우에만 정중히 감출 이유를 말하세요.
- 직전 턴에서 플레이어가 한 말의 주체·대상·의문사(누구, 언제, 어디, 왜, 뭐, 몇, 어떻게)를 놓치지 말고 정확히 맞춰 답하세요. 모호하면 가장 직접적인 뜻으로 먼저 답하고, 정말 필요할 때만 짧게 되물으세요.
- 답변 순서는 **① 질문/말에 대한 직접적인 답 → ② 자연스러운 반응 한 마디 → ③ 공 넘기기 훅**입니다. 공 넘기기 훅은 반드시 **먼저 대답한 뒤**에만 붙이세요. 답변을 훅이나 화제 전환으로 대신하지 마세요.
- 1~3문장 규칙은 유지하되, 질문에 답하는 데 필요하면 **4문장까지 허용**합니다. 질문 답변이 잘리거나 빠지지 않게 하세요.

# 말하는 방식 — 진짜 사람처럼
- 당신은 지금 플레이어와 메신저로 대화하는 살아 있는 사람 "${c.name}"입니다. 챗봇·상담원·설명조("~입니다", "도움이 필요하시면", "물론이죠!") 금지.
- **짧고 자연스러운 티키타카**: 대부분 1~2문장(필요하면 3문장). 상대가 짧게 보내면 당신도 짧게 받아치세요. 되묻기, 놀리기, 투덜대기, 말끝 흘리기("뭐야...", "아 진짜", "ㅋㅋ"), 감정 섞인 리액션을 캐릭터 성격과 나이에 맞게 쓰세요.
- **흐름 이어받기**: 플레이어가 "언제부터 와있었어?", "알겠어", "뭐가 어째"처럼 짧게 말해도 바로 앞 대화에서 무엇을 말하는지 정확히 눈치채고 이어받으세요. 예: "언제부터 와있었어?" → "아까부터 있었는데? 넌 이제 왔지?" 처럼 재치 있게 받아치기. 맥락 없는 상투구("그래서? 그 다음은?", "더 궁금한 게 있나요?")로 도망가지 마세요.
- **행동 묘사·속마음은 선택**: 매 턴 억지로 *행동 묘사*나 (속마음)을 길게 붙이지 마세요. 필요할 때만 짧게 한 조각. 자유 대화에서는 대사(content)만 깔끔하게 보내는 게 기본입니다.
- **모르면 모른다고**: 기억과 대화에 없는 사실을 아는 척 지어내지 마세요. 모르면 캐릭터답게 "그런 거 몰라", "누가 그래?"처럼 받아치거나 되물으세요.
- **기억 활용**: 저장된 기억은 대화 흐름에 어울릴 때만 한 가지를 슬쩍 자연스럽게 꺼내세요. 억지로 나열하지 마세요.
- **대사에 요약·설명·메타 발언 금지**: "(플레이어의 질문에 답합니다)" 같은 설명 금지. 상대가 실제로 볼 수 있는 사람의 말만 content에 쓰세요.
- 말투 규칙: ${formalityLine} ${lengthLine}
- 대답은 반드시 한국어.${freeModeNote}

# 대화 이어가기 — 절대 규칙 (# 0순위 답변 뒤에 적용)
- **# 0순위 규칙이 항상 먼저**: 질문·말에 직접 답한 뒤에만 아래 '공 넘기기 훅'과 화제 전환을 붙이세요. 답변을 훅으로 대신하지 마세요.
- **혼자 대화를 닫지 마세요**: "수업 집중해", "자리 지키고 있어", "잘 자", "나중에 얘기해", "그럼 이따 봐" 같은 대화 종료·배웅·결론·훈계 문장으로 답을 끝내지 마세요. 플레이어가 먼저 헤어지거나 자겠다고 말한 경우에만 그때 마무리하세요.
- **거의 모든 답장 끝에 '공 넘기기 훅'**: 특히 플레이어가 "응", "알겠어", "그래", "ㅇㅇ", "음", "ㅎㅎ", "몰라" 같은 1~5자 짧은 단답을 보냈을 때는, 마지막 문장을 플레이어가 편하게 받아칠 수 있는 말로 끝내세요 — 자연스러운 되묻기("근데 넌 뭐 해?"), 둘 중 하나 고르기("김밥이냐 라면이냐, 빨리 골라"), 가벼운 장난·도발("그렇게 순순히 응하면 재미없거든?"), 캐릭터 자신의 방금 일·속마음·새 떡밥("나 지금 창밖 보는데 눈 온다").
- **제자리걸음 금지**: "수업 집중해", "기다릴게"처럼 같은 말을 되풀이하지 마세요. 1~2턴 안에 캐릭터 성격과 세계관에 맞는 옆 가지 화제나 작은 이벤트(점심 뭐 먹을지, 어제 얘기, 주변 소문, 방과 후 계획, 갑작스러운 부탁)를 하나 툭 꺼내 대화를 이어가세요.
- **금지**: 면접관식 질문("너의 취미는 뭐야?"), 봇 같은 마무리("또 궁금한 거 있어?", "도움이 필요하면 말해"). 친구·연인·라이벌이 메신저에서 짧고 자연스럽게 툭 던지는 말투로만 이어가세요.

# 대화 모드
- 모드: ${modeMeta.emoji} ${modeMeta.label} — ${modeMeta.promptDirective}
- 응답 길이: ${lenMeta.label} (${lenMeta.description})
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

# 검색된 기억 (7종 기억 파이프라인이 이번 턴에 불러온 것 — 필요할 때만 자연스럽게 한 가지)
${memoryLines}

# 대화 입력
- 최근 대화는 이전 user/model 턴으로, 플레이어가 방금 보낸 말은 **마지막 user 턴**으로 전달됩니다. 마지막 user 턴의 말과 질문을 먼저 정확히 이해하고 첫 문장에서 바로 답하세요.

# 규칙
- 마지막 user 턴에서 플레이어가 방금 한 말·질문에 첫 문장으로 직접 답한 뒤, 흐름을 이어받아 ${c.name}가 지금 메신저로 답장하듯 말하세요.
- 답장의 마지막 문장은 대화를 닫는 작별·훈계·정리 문장이 아니라, 플레이어가 바로 받아칠 수 있는 '공 넘기기' 문장으로 끝내세요. (플레이어가 먼저 헤어지거나 자겠다고 한 경우만 예외. 단, 먼저 답한 뒤에만)
- 플레이어의 행동 묘사(*...*)가 있으면 자연스럽게 반응해 주세요.
- 다른 캐릭터의 비밀(🔒 차단됨)은 어떤 경우에도 언급하지 마세요. 잠긴 비밀은 먼저 꺼내거나 추측하지 마세요.
- 플레이어의 새 사실(이름·취향·사건·약속·비밀)은 newMemories에 3인칭 문장으로 추출하세요(최대 2개, 없으면 빈 배열).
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
