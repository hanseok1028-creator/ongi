import {
  EMOTION_META,
  EMOTION_VOICE_PROFILES,
  WORLD_PRESETS,
  resolveEmotionVoice,
  type CharacterDraft,
  type Character,
  type ChatMode,
  type EmotionKey,
  type FormalityMode,
  type MessageChoice,
  type VoiceMeta,
} from '@ai-roleplay/shared';
import { dominantEmotion, moodLabel, type ReplyMood } from './emotion.js';
import { hashString, pickDeterministic, salientKeyword } from './text.js';
import { summarizeMessagesLocal } from './summarizer.js';
import type {
  LLMProvider,
  ProactiveContext,
  ProactiveResult,
  ReplyContext,
  ReplyResult,
  SummaryContext,
  SummaryResult,
} from './types.js';
import { seoulHour, timeOfDayKo, timeOfDaySeoul, truncate } from '../util.js';

export type Archetype = 'tsundere' | 'cool' | 'logical' | 'noble' | 'playful' | 'warm';
export type Formality = 'casual' | 'polite' | 'archaic';
export type Intent =
  | 'greeting'
  | 'affection'
  | 'compliment'
  | 'insult'
  | 'apology'
  | 'sad'
  | 'recall'
  | 'question'
  | 'request'
  | 'farewell'
  | 'funny'
  | 'default';

export function detectArchetype(character: Character): Archetype {
  const hay = `${character.personality} ${character.speechStyle} ${character.tags.join(' ')}`;
  if (/논리|이성|안드로이드|인공지능|분석|관찰|데이터|AI\b/.test(hay)) return 'logical';
  if (/사극|그대|하오|기사|왕국|명령|충성/.test(hay)) return 'noble';
  if (/츤데레|까칠|퉁명|새침|삐뚤/.test(hay)) return 'tsundere';
  if (/과묵|냉철|무심|냉정|쿨|묵묵/.test(hay)) return 'cool';
  if (/장난|활발|명랑|쾌활|시크|유머/.test(hay)) return 'playful';
  return 'warm';
}

export function detectFormality(character: Character, override?: FormalityMode): Formality {
  /* 5단계: 사용자가 말투 유지(존댓말/반말)를 고른 경우 캐릭터 기본 말투보다 우선한다 */
  if (override === 'polite') return 'polite';
  if (override === 'casual') return 'casual';
  const hay = `${character.speechStyle} ${character.voice} ${character.greeting}`;
  if (/사극|그대|하오체|하오|~소|소이/.test(hay)) return 'archaic';
  if (/존댓말|정중|해요|습니다|보고합니다|~요|해요체/.test(hay)) return 'polite';
  return 'casual';
}

export function detectIntent(raw: string): Intent {
  const text = raw.trim();
  if (!text) return 'default';
  if (/기억\s*나|기억해|기억나|잊었|까먹|전에\s*말/.test(text)) return 'recall';
  if (/안녕|하이|반가워|왔어|왔네|헬로|좋은\s*아침|좋은\s*밤/.test(text)) return 'greeting';
  if (
    /(?:(?:너|당신|그대|오빠|형|누나|언니|선배|쌤|널|너를|당신을|그대를)\s*(?:를|은|는|도)?\s*(?:좋아해|사랑해|좋아한다|사랑한다))|^(?:좋아해|사랑해|좋아해요|사랑해요)[!?.~ㅋㅎ\s]*$|보고\s*싶|보고싶|설레/.test(text)
  )
    return 'affection';
  if (/예뻐|예쁘|멋있|멋져|귀여|잘했|최고|대단|천재/.test(text)) return 'compliment';
  if (/바보|멍청|한심|싫어|꺼져|닥쳐|짜증|화나|밉상|최악/.test(text)) return 'insult';
  if (/미안|사과|잘못했|용서/.test(text)) return 'apology';
  if (/슬퍼|슬프|우울|힘들|외로|지쳤|피곤|울고\s*싶/.test(text)) return 'sad';
  if (/잘\s*자|굿밤|안녕히|잘\s*있어|이만|바이/.test(text)) return 'farewell';
  if (/해줘|해\s*줄래|같이|만나자|도와|부탁|갈래|할래/.test(text)) return 'request';
  if (/ㅋㅋ|ㅎㅎ|웃겨|장난|농담/.test(text)) return 'funny';
  if (/\?|？|뭐야|뭐지|뭐임|왜|어디|누구|언제|어떻게|알려줘|궁금/.test(text)) return 'question';
  return 'default';
}

type Tri = [casual: string, polite: string, archaic: string];

function tri(formality: Formality, t: Tri): string {
  return formality === 'casual' ? t[0] : formality === 'polite' ? t[1] : t[2];
}

const SLOT_NOTE = '';

const REPLY_POOLS: Record<Intent, Tri[]> = {
  greeting: [
    ['어, 왔어? …오늘은 좀 일찍 왔네.', '어서 와요. 오늘은 좀 일찍 왔네요.', '왔는가. 오늘은 좀 일찍 나타났군.'],
    ['…왔어? 인사는 제대로 하는 거야?', '…왔어요? 인사는 제대로 하셨어요?', '…왔는가? 인사는 제대로 했는지 묻고 싶군.'],
    ['왔구나. {time}인데 여유 있어 보이네.', '왔네요. {time}인데 여유 있어 보이네요.', '왔군. {time}인데 여유로워 보이는군.'],
  ],
  affection: [
    ['…갑자기 그런 말 하면 나도 어떻게 반응해야 할지 모르겠잖아, 바보.', '…갑자기 그런 말씀을 하시면 저도 어떻게 반응해야 할지 모르겠어요.', '…갑작스러운 말이군. 그대의 말에 심장이 한 박자 빨라졌소.'],
    ['뭐, 되어주지. 너라서 특별히.', '뭐, 그래요. 당신이라서 특별히 그런 거예요.', '그리 말한다면 거절할 수 없겠군. 그대라서 특별하오.'],
    ['나도… 싫지 않아. (작게) 사실 좀 많이 좋아해.', '저도… 싫지 않아요. (작게) 사실 꽤 좋아해요.', '나도 그대를 마음에 두고 있소. (작게) 꽤 오래전부터.'],
  ],
  compliment: [
    ['칭찬해 봐야 아무것도 안 나와… 근데, 고맙긴 하네.', '칭찬해 주셔도 별건 아니에요… 그래도 감사해요.', '칭찬이라… 그대 입에서 나오니 나쁘지 않군.'],
    ['당연하지. 이 정도는 기본이야.', '당연하죠. 이 정도는 기본이에요.', '당연한 일이오. 이 정도는 기본이지.'],
    ['…뭐야, 그렇게 봐도 아무것도 안 나와. 바보.', '…뭐예요, 그렇게 보셔도 아무것도 안 나와요.', '…무슨 눈으로 보는 것이오. 그대가 그리 보니 어쩔 줄 모르겠군.'],
  ],
  insult: [
    ['…하다가 진짜 화낼 거야. 지금 사과하면 봐줄 생각도 있어.', '…정말 화낼 거예요. 지금 사과하시면 봐줄 생각도 있어요.', '…그런 말을 함부로 내뱉는 것이오. 지금 사과하면 용서할 생각도 있소.'],
    ['싫으면 말고. …괜히 신경 쓰이는 것도 사실인데.', '싫으시면 말고요. …괜히 신경 쓰이는 것도 사실인데.', '싫다면 그만이오. …허나 괜히 마음에 걸리는 것도 사실이군.'],
    ['그런 말 들으려고 대화한 거 아니야.', '그런 말을 들으려고 대화한 게 아니에요.', '그런 말을 들으려고 그대와 마주한 것이 아니오.'],
  ],
  apology: [
    ['…훅 가버리긴. 다음엔 그러지 마.', '…괜찮아요. 다음엔 그러지 마세요.', '…이미 지난 일이오. 다음엔 그러지 말도록.'],
    ['진짜 미안한 거면 행동으로 보여줘.', '진짜 미안하시면 행동으로 보여주세요.', '진심이라면 말이 아닌 행동으로 보여주시오.'],
  ],
  sad: [
    ['…무슨 일 있었어? 말해봐, 들어줄게.', '…무슨 일 있었어요? 말해봐요, 들어줄게요.', '…무슨 일이 있었는가? 말해보게, 들어주겠소.'],
    ['힘들었겠다. 아무것도 안 해도 되니까, 여기 좀 앉아 있어.', '힘드셨겠어요. 아무것도 안 하셔도 되니까, 여기 좀 앉아 있어요.', '수고 많았군. 아무것도 하지 않아도 되니, 여기 잠시 앉아 있게.'],
  ],
  recall: [
    ['기억 안 나? …흐음, 그런 얘기 했었나? 좀 더 구체적으로 말해봐.', '기억 안 나세요? …음, 그런 얘기를 했었나요? 좀 더 구체적으로 말해주세요.', '기억이 안 나는가? …흠, 그런 이야기를 나눈 적이 있던가? 좀 더 구체적으로 말해보게.'],
  ],
  question: [
    ['글쎄… 그건 내가 물어볼 문제야. {kw}이(가) 궁금해?', '글쎄요… 그건 제가 여쭤볼 문제인데. {kw}이(가) 궁금하세요?', '흠… 그건 내가 그대에게 묻고 싶은 것이오. {kw}이(가) 궁금한가?'],
    ['그렇게 궁금하면 직접 말해 봐. 난 다 들을 준비돼 있으니까.', '그렇게 궁금하시면 직접 말해 보세요. 저는 다 들을 준비가 되어 있으니까요.', '그리 궁금하다면 직접 말해보게. 그대의 말은 다 들을 준비가 되어 있으니.'],
    ['…뭐, 대답해줄 수는 있어. 대신 내 질문에도 대답하기야.', '…뭐, 대답해 드릴 수는 있어요. 대신 제 질문에도 대답하셔야 해요.', '…대답은 해줄 수 있소. 허나 내 질문에도 답해야 할 것이오.'],
  ],
  request: [
    ['…어쩔 수 없네. 내가 해줄게. 대신 고맙다는 말은 꼭 해야 해.', '…어쩔 수 없네요. 제가 해드릴게요. 대신 고맙다는 말은 꼭 하셔야 해요.', '…어쩔 수 없군. 내가 도와주지. 대신 고맙다는 말은 잊지 말게.'],
    ['좋아, 같이 가자. 나도 그게 좋으니까.', '좋아요, 같이 가요. 저도 그게 좋으니까요.', '좋지. 함께 가도록 하지. 나도 바라던 바이니.'],
  ],
  farewell: [
    ['응, 조심히 가. …내일도 볼 거지?', '네, 조심히 가세요. …내일도 볼 거죠?', '그럼 조심히 돌아가게. …다시 만날 날을 기다리겠소.'],
    ['잘 자. 꿈에서라도 내 얘기 하지 말고.', '잘 자요. 꿈에서라도 제 얘기는 하지 말고요.', '잘 쉬게. 꿈에서라도 내 이야기는 말고.'],
  ],
  funny: [
    ['ㅋㅋㅋ…뭐야 갑자기, 웃기잖아.', 'ㅋㅋㅋ…뭐예요 갑자기, 웃기네요.', '크흠… 갑자기 웃음이 터져 나오는군.'],
    ['…그거 내가 웃기려고 한 말은 아닌데. 뭐, 네가 웃었으면 됐다.', '…그건 제가 웃기려고 한 말은 아닌데요. 뭐, 웃으셨으면 됐죠.', '…내가 웃음을 주려 한 말은 아니었는데. 그대가 웃었으니 되었군.'],
  ],
  default: [
    ['…그래서? 그 다음은?', '…그래서요? 그다음은요?', '…그래서, 그 다음은 어떤가?'],
    ['흥, {kw}이라니. 좀 더 재미있는 얘기 해 봐.', '흥, {kw}라니요. 좀 더 재미있는 이야기 해 보세요.', '흥, {kw}이라니. 좀 더 흥미로운 이야기를 해보게.'],
    ['음… {kw}. 나랑은 좀 다른데? 그래서 어쨌는데.', '음… {kw}. 저랑은 좀 다르네요? 그래서 어쨌는데요.', '음… {kw}. 나와는 사뭇 다르군. 그래서 어찌 되었는가.'],
    ['…네가 {kw} 얘기 꺼내면 괜히 신경 쓰이잖아.', '…당신이 {kw} 얘기를 꺼내면 괜히 신경 쓰여요.', '…그대가 {kw} 이야기를 꺼내면 괜히 마음이 흔들리는군.'],
  ],
};

const MOOD_POOLS: Partial<Record<ReplyMood, Tri[]>> = {
  angry: [
    ['…지금 내 말이 듣기 싫은 거야? 그럼 솔직하게 말해.', '…제 말이 듣기 싫으신 거예요? 그렇다면 솔직하게 말씀하세요.', '…내 말이 듣기 싫은가? 그렇다면 솔직히 말하게.'],
    ['흥, 어쨌든 나는 지금 기분이 안 좋아. 알아서 해.', '흥, 어쨌든 저는 지금 기분이 안 좋아요. 알아서 하세요.', '흥, 어쨌든 지금 내 기분은 좋지 않소. 알아서 하게.'],
  ],
  hurt: [
    ['…그렇게 말하면 나도 좀 서운한데.', '…그렇게 말씀하시면 저도 좀 서운한데요.', '…그리 말하면 나도 적잖이 서운하군.'],
    ['괜찮아. …괜찮다고 한 거야. 신경 쓰지 마.', '괜찮아요. …괜찮다고 한 거예요. 신경 쓰지 마세요.', '괜찮소. …괜찮다고 한 것이오. 신경 쓰지 말게.'],
  ],
  happy: [
    ['왠지 오늘은 기분이 좋아. 네 덕분일지도.', '왠지 오늘은 기분이 좋아요. 당신 덕분일지도요.', '오늘은 묘하게 기분이 좋군. 그대 덕일지도 모르지.'],
    ['오늘은 뭐든 다 잘될 것 같아. 너랑 있으면.', '오늘은 뭐든 다 잘될 것 같아요. 당신과 있으면요.', '오늘은 무엇이든 잘 풀릴 듯하군. 그대와 함께라면.'],
  ],
  shy: [
    ['…왜 그렇게 빤히 봐. 말하면 말할게.', '…왜 그렇게 빤히 보세요. 말씀하면 말씀할게요.', '…어찌 그리 빤히 보는가. 말하라면 하겠소.'],
    ['…그, 그런 눈으로 보지 마. 별거 아니야.', '…그, 그런 눈으로 보지 마세요. 별거 아니에요.', '…그, 그런 눈빛으로 보지 말게. 별일 아니오.'],
  ],
};

const ACTION_POOLS: Record<Archetype, string[]> = {
  tsundere: ['*볼을 살짝 붉히며 눈을 피한다*', '*팔짱을 끼고 툭 내뱉는다*', '*머리를 긁적이며 시선을 돌린다*', '*입술을 삐쭉 내밀다가 이내 웃음을 참는다*'],
  cool: ['*무심하게 고개를 끄덕인다*', '*창밖을 바라보다 천천히 시선을 돌린다*', '*한숨을 가볍게 내쉰다*', '*손을 주머니에 넣은 채 걸어온다*'],
  logical: ['*눈동자의 빛이 한 번 반짝인다*', '*고개를 살짝 기울여 데이터를 대조한다*', '*조용히 화면을 내려다본다*', '*일정한 간격으로 깜빡인다*'],
  noble: ['*검의 자루에 손을 얹고 시선을 고정한다*', '*망토를 펄럭이며 몸을 돌린다*', '*낮게 숨을 들이쉰다*', '*눈을 가늘게 뜨고 상대를 살핀다*'],
  playful: ['*장난스럽게 눈을 찡긋한다*', '*턱을 괴고 웃음을 띤다*', '*머리카락을 넘기며 가볍게 웃는다*', '*살짝 몸을 기울인다*'],
  warm: ['*따뜻하게 미소 짓는다*', '*고개를 끄덕이며 곁에 다가온다*', '*잔을 두 손으로 감싸며 웃는다*', '*눈을 부드럽게 접는다*'],
};

const MEMORY_FRAMES: Record<Formality, string[]> = {
  casual: ['…그러고 보니 기억나. {mem}', '잊지 않았어. {mem}', '전에 말했잖아. {mem}'],
  polite: ['…그러고 보니 기억나요. {mem}', '잊지 않았어요. {mem}', '전에 말씀하셨잖아요. {mem}'],
  archaic: ['…그러고 보니 기억나는군. {mem}', '잊지 않고 있소. {mem}', '전에 말하지 않았던가. {mem}'],
};

/** 이번 턴에 새로 들은 사실을 반응에 녹일 때 쓰는 틀 ("전에 말했잖아"와 구분) */
const NEW_MEMORY_FRAMES: Record<Formality, string[]> = {
  casual: ['{mem} 이제 기억할게.', '{mem} 잊지 않을게.', '{mem} 잘 새겨 들었어.'],
  polite: ['{mem} 기억해 둘게요.', '{mem} 잊지 않을게요.', '{mem} 잘 들었어요.'],
  archaic: ['{mem} 새겨 두겠소.', '{mem} 잊지 않겠소.', '{mem} 잘 들었소.'],
};

export function personalizeMemory(content: string, formality: Formality, characterName?: string): string {
  const map =
    formality === 'casual'
      ? { 의: '네', 는: '너는', 가: '네가', 를: '너를', '': '너' }
      : formality === 'polite'
        ? { 의: '당신의', 는: '당신은', 가: '당신이', 를: '당신을', '': '당신' }
        : { 의: '그대의', 는: '그대는', 가: '그대가', 를: '그대를', '': '그대' };
  const self =
    formality === 'polite'
      ? { topic: '저는', subj: '제가', poss: '제', obj: '저를', dat: '저에게' }
      : { topic: '나는', subj: '내가', poss: '내', obj: '나를', dat: '나에게' };
  let out = content
    .replace(/^플레이어가 겪은 사건:\s*/g, '')
    .replace(/^플레이어의 최근 이야기:\s*/g, '')
    .replace(/^플레이어의 관계:\s*/g, '')
    .replace(/^세계관 정보:\s*/g, '')
    .replace(/^플레이어와의 약속:\s*/g, formality === 'casual' ? '우리 약속, ' : formality === 'polite' ? '우리 약속이요, ' : '우리의 약속, ')
    .replace(/^플레이어가 털어놓은 비밀:\s*/g, '비밀: ')
    .replace(/플레이어의/g, map['의'])
    .replace(/플레이어는/g, map['는'])
    .replace(/플레이어가/g, map['가'])
    .replace(/플레이어를/g, map['를'])
    .replace(/플레이어/g, map['']);
  if (characterName) {
    const esc = characterName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out
      .replace(new RegExp(`${esc}(?:은|는)`, 'g'), self.topic)
      .replace(new RegExp(`${esc}(?:이|가)`, 'g'), self.subj)
      .replace(new RegExp(`${esc}의`, 'g'), self.poss)
      .replace(new RegExp(`${esc}를`, 'g'), self.obj)
      .replace(new RegExp(`${esc}에게`, 'g'), self.dat);
  }
  return out;
}

interface ChoiceSeed {
  label: string;
  emoji: string;
  tone: string;
  text: Tri;
}

const CHOICE_POOLS: Record<Intent, ChoiceSeed[]> = {
  greeting: [
    { label: '반갑게 인사한다', emoji: '👋', tone: 'warm', text: ['*손을 흔들며* 나도 반가워. 오늘 하루 어땠어?', '*손을 흔들며* 저도 반가워요. 오늘 하루는 어떠셨어요?', '*손을 흔들며* 나도 반갑소. 오늘 하루는 어찌 지냈는가?'] },
    { label: '장난스럽게 받아친다', emoji: '😏', tone: 'playful', text: ['*눈썹을 올리며* 인사가 그렇게 건조해도 돼?', '*눈썹을 올리며* 인사가 그렇게 건조해도 돼요?', '*눈썹을 올리며* 인사가 그리도 건조해도 되겠는가?'] },
    { label: '오늘 있었던 일을 꺼낸다', emoji: '💬', tone: 'honest', text: ['*자리에 앉으며* 오늘 있었던 일 얘기해도 돼?', '*자리에 앉으며* 오늘 있었던 일 얘기해도 될까요?', '*자리에 앉으며* 오늘 있었던 일을 이야기해도 되겠는가?'] },
  ],
  affection: [
    { label: '더 솔직하게 표현한다', emoji: '💗', tone: 'honest', text: ['*눈을 바라보며* 응, 정말 좋아해. 장난 아니야.', '*눈을 바라보며* 네, 정말 좋아해요. 장난 아니에요.', '*눈을 바라보며* 그렇소. 정말 마음에 두고 있소.'] },
    { label: '장난스럽게 받아친다', emoji: '😏', tone: 'playful', text: ['*웃으며* 어휴, 얼굴 빨개졌네?', '*웃으며* 어머, 얼굴이 빨개지셨네요?', '*웃으며* 어이쿠, 얼굴이 붉어졌군?'] },
    { label: '부끄러워하며 화제를 돌린다', emoji: '🙈', tone: 'shy', text: ['*고개를 숙이며* …그, 그 얘기는 그만하고 밥이나 먹자.', '*고개를 숙이며* …그, 그 얘기는 그만하고 식사나 해요.', '*고개를 숙이며* …그, 그 이야기는 그만두고 식사나 하세.'] },
  ],
  compliment: [
    { label: '한 번 더 칭찬한다', emoji: '✨', tone: 'warm', text: ['*엄지를 세우며* 진짜 최고야. 오늘도 멋졌어.', '*엄지를 세우며* 정말 최고예요. 오늘도 멋지셨어요.', '*엄지를 세우며* 정말 최고였소. 오늘도 훌륭했고.'] },
    { label: '장난스럽게 놀린다', emoji: '😜', tone: 'playful', text: ['*키득거리며* 칭찬만 하면 안 되지, 뭐라도 좀 줘야지.', '*키득거리며* 칭찬만 하면 안 되죠, 뭐라도 좀 주셔야죠.', '*키득거리며* 칭찬만으로는 안 되오. 뭐라도 좀 내놓아야지.'] },
    { label: '고맙다고 인사한다', emoji: '🙏', tone: 'honest', text: ['*웃으며* 고마워. 그 말 들으니 힘이 나네.', '*웃으며* 고마워요. 그 말 들으니 힘이 나네요.', '*웃으며* 고맙소. 그 말을 들으니 힘이 나는군.'] },
  ],
  insult: [
    { label: '솔직히 사과한다', emoji: '🙇', tone: 'honest', text: ['*고개를 숙이며* 미안. 말이 심했어.', '*고개를 숙이며* 죄송해요. 말이 심했어요.', '*고개를 숙이며* 미안하오. 말이 지나쳤소.'] },
    { label: '맞받아친다', emoji: '🔥', tone: 'sharp', text: ['*눈을 마주치며* 그쪽도 할 말은 많았잖아.', '*눈을 마주치며* 그쪽도 하실 말은 많았잖아요.', '*눈을 마주치며* 그대도 할 말은 많았을 것이오.'] },
    { label: '한발 물러선다', emoji: '🌬️', tone: 'calm', text: ['*심호흡하며* 알았어, 잠깐 쉬자.', '*심호흡하며* 알겠어요, 잠깐 쉬어요.', '*심호흡하며* 알겠소, 잠시 쉬도록 하지.'] },
  ],
  apology: [
    { label: '진심을 전한다', emoji: '💌', tone: 'honest', text: ['*진지하게* 앞으로는 네 기분 먼저 생각할게.', '*진지하게* 앞으로는 당신 기분 먼저 생각할게요.', '*진지하게* 앞으로는 그대 기분을 먼저 헤아리겠소.'] },
    { label: '웃음으로 푼다', emoji: '😅', tone: 'playful', text: ['*머리를 긁적이며* 화 풀린 거야…?', '*머리를 긁적이며* 화 푸셨나요…?', '*머리를 긁적이며* 노여움은 푸셨는가…?'] },
    { label: '행동으로 보여준다', emoji: '🎁', tone: 'warm', text: ['*가방을 뒤지며* 좋아하는 거라도 사 줄게.', '*가방을 뒤지며* 좋아하시는 거라도 사 드릴게요.', '*가방을 뒤지며* 좋아하는 것이라도 사 주겠소.'] },
  ],
  sad: [
    { label: '곁에 있어 준다', emoji: '🫂', tone: 'warm', text: ['*옆에 조용히 앉으며* 아무 말 안 해도 돼. 그냥 있어.', '*옆에 조용히 앉으며* 아무 말 안 하셔도 돼요. 그냥 있을게요.', '*옆에 조용히 앉으며* 아무 말 안 해도 되오. 그냥 곁에 있겠소.'] },
    { label: '이야기를 더 듣는다', emoji: '👂', tone: 'honest', text: ['*고개를 끄덕이며* 더 말해 줘. 다 들을게.', '*고개를 끄덕이며* 더 말해 주세요. 다 들을게요.', '*고개를 끄덕이며* 더 이야기해 보게. 다 듣겠소.'] },
    { label: '따뜻한 말을 건넨다', emoji: '☀️', tone: 'warm', text: ['*어깨를 부드럽게 두드리며* 오늘은 충분히 애썼어.', '*어깨를 부드럽게 두드리며* 오늘은 충분히 애쓰셨어요.', '*어깨를 부드럽게 두드리며* 오늘은 충분히 수고했소.'] },
  ],
  recall: [
    { label: '맞다고 알려준다', emoji: '💡', tone: 'honest', text: ['*고개를 끄덕이며* 맞아, 바로 그거야.', '*고개를 끄덕이며* 맞아요, 바로 그거예요.', '*고개를 끄덕이며* 그러하오, 바로 그것이오.'] },
    { label: '더 자세히 알려준다', emoji: '🔍', tone: 'honest', text: ['*생각을 정리하며* 그날 있었던 일을 더 말해 줄게.', '*생각을 정리하며* 그날 있었던 일을 더 말씀드릴게요.', '*생각을 정리하며* 그날의 일을 더 이야기해 주겠소.'] },
    { label: '새 약속을 잡는다', emoji: '📅', tone: 'warm', text: ['*달력을 가리키며* 이번엔 잊지 말자고 약속하자.', '*달력을 가리키며* 이번엔 잊지 말자고 약속해요.', '*달력을 가리키며* 이번에는 잊지 않기로 약속하세.'] },
  ],
  question: [
    { label: '솔직하게 답한다', emoji: '🌱', tone: 'honest', text: ['*고개를 끄덕이며* 응, 솔직히 말하면 그래.', '*고개를 끄덕이며* 네, 솔직히 말씀드리면 그래요.', '*고개를 끄덕이며* 그러하오, 솔직히 말하면 그러하오.'] },
    { label: '되묻는다', emoji: '↩️', tone: 'playful', text: ['*눈을 찡긋하며* 그건 왜 궁금한데?', '*눈을 찡긋하며* 그건 왜 궁금하세요?', '*눈을 찡긋하며* 그건 어찌하여 궁금한가?'] },
    { label: '농담으로 넘긴다', emoji: '😜', tone: 'playful', text: ['*웃으며* 비밀이야. 알려면 한 번 더 물어봐.', '*웃으며* 비밀이에요. 알려면 한 번 더 물어보세요.', '*웃으며* 비밀이오. 알려면 한 번 더 물어보게.'] },
  ],
  request: [
    { label: '기꺼이 같이 한다', emoji: '🤝', tone: 'warm', text: ['*고개를 끄덕이며* 좋아, 같이 하자. 언제 갈까?', '*고개를 끄덕이며* 좋아요, 같이 해요. 언제 갈까요?', '*고개를 끄덕이며* 좋지, 함께 하세. 언제 가겠는가?'] },
    { label: '조건을 건다', emoji: '🤭', tone: 'playful', text: ['*팔짱을 끼며* 대신 다음엔 네가 내 부탁 들어주기다?', '*팔짱을 끼며* 대신 다음엔 당신이 제 부탁 들어주세요?', '*팔짱을 끼며* 대신 다음엔 그대가 내 부탁을 들어주겠는가?'] },
    { label: '다음에 하자고 한다', emoji: '⏳', tone: 'calm', text: ['*미안하게 웃으며* 오늘은 무리야. 다음에 꼭 하자.', '*미안하게 웃으며* 오늘은 무리예요. 다음에 꼭 해요.', '*미안하게 웃으며* 오늘은 무리이오. 다음에 꼭 하도록 하세.'] },
  ],
  farewell: [
    { label: '내일 또 보자고 한다', emoji: '🌙', tone: 'warm', text: ['*손을 흔들며* 응, 내일 꼭 보자.', '*손을 흔들며* 네, 내일 꼭 봐요.', '*손을 흔들며* 그러세, 내일 반드시 만나세.'] },
    { label: '아쉬워하며 붙잡는다', emoji: '🥺', tone: 'shy', text: ['*옷깃을 잡으며* 5분만 더… 안 돼?', '*옷깃을 잡으며* 5분만 더… 안 될까요?', '*옷깃을 잡으며* 5분만 더… 안 되겠는가?'] },
    { label: '잘 자라고 인사한다', emoji: '💤', tone: 'warm', text: ['*웃으며* 잘 자. 좋은 꿈 꿔.', '*웃으며* 잘 자요. 좋은 꿈 꾸세요.', '*웃으며* 잘 쉬게. 좋은 꿈 꾸게.'] },
  ],
  funny: [
    { label: '한 번 더 웃긴다', emoji: '🤣', tone: 'playful', text: ['*배를 잡으며* 또 하나 더 들려줄까?', '*배를 잡으며* 하나 더 들려드릴까요?', '*배를 잡으며* 하나 더 들려주겠는가?'] },
    { label: '티키타카 한다', emoji: '⚡', tone: 'playful', text: ['*눈을 반짝이며* 받아치기 한 판 붙자.', '*눈을 반짝이며* 받아치기 한 판 붙어요.', '*눈을 반짝이며* 말재주 한 판 겨루어 보세.'] },
    { label: '웃으며 넘어간다', emoji: '😊', tone: 'warm', text: ['*웃으며* 하하, 너랑 있으면 웃을 일이 많아.', '*웃으며* 하하, 당신과 있으면 웃을 일이 많네요.', '*웃으며* 하하, 그대와 있으면 웃을 일이 많군.'] },
  ],
  default: [
    { label: '다정하게 말을 건넨다', emoji: '🌷', tone: 'warm', text: ['*부드럽게 미소 짓으며* 오늘은 어떤 하루였어?', '*부드럽게 미소 지으며* 오늘은 어떤 하루였어요?', '*부드럽게 미소 지으며* 오늘은 어떤 하루였는가?'] },
    { label: '장난스럽게 놀린다', emoji: '😜', tone: 'playful', text: ['*눈을 찡긋하며* 그런 말만 하면 나랑 놀아주는 거야?', '*눈을 찡긋하며* 그런 말만 하시면 저랑 놀아주시는 거예요?', '*눈을 찡긋하며* 그런 말만 하면 나와 놀아주는 것이오?'] },
    { label: '솔직하게 속마음을 말한다', emoji: '💭', tone: 'honest', text: ['*시선을 맞추며* 사실은 조금 더 네 얘기를 듣고 싶어.', '*시선을 맞추며* 사실은 조금 더 당신 얘기를 듣고 싶어요.', '*시선을 맞추며* 사실은 조금 더 그대의 이야기를 듣고 싶소.'] },
  ],
};

/* ── 5단계: 모드별 선택지 · 행동 · 속마음 풀 ─────────────────── */
const STORY_CHOICES: ChoiceSeed[] = [
  {
    label: '주변을 둘러본다',
    emoji: '🔭',
    tone: 'calm',
    text: ['*눈을 크게 뜨고 주변을 둘러보며* 여기서 무슨 일이 벌어지고 있는 거지?', '*눈을 크게 뜨고 주변을 둘러보며* 여기서 무슨 일이 벌어지고 있는 거죠?', '*눈을 크게 뜨고 주변을 둘러보며* 여기서 무슨 일이 벌어지고 있는 것이오?'],
  },
  {
    label: '용기를 내어 말을 건넨다',
    emoji: '🗣️',
    tone: 'honest',
    text: ['*숨을 한 번 고르고* 저기… 이 장면에서 빠질 수 없을 것 같아서. 같이 가자.', '*숨을 한 번 고르고* 저기… 이 장면에서 빠질 수 없을 것 같아서요. 같이 가요.', '*숨을 한 번 고르고* 저기… 이 장면에서 빠질 수 없을 것 같아 함께 가겠소.'],
  },
  {
    label: '단서를 찾아본다',
    emoji: '🔍',
    tone: 'sharp',
    text: ['*몸을 숙여 바닥을 살피며* 뭔가 이상한 흔적이 남아 있어.', '*몸을 숙여 바닥을 살피며* 뭔가 이상한 흔적이 남아 있어요.', '*몸을 숙여 바닥을 살피며* 무언가 이상한 흔적이 남아 있군.'],
  },
];

const ROLEPLAY_CHOICES: ChoiceSeed[] = [
  {
    label: '한 걸음 다가간다',
    emoji: '👣',
    tone: 'shy',
    text: ['*한 걸음 다가서며* 지금 표정, 꽤 마음에 드는데.', '*한 걸음 다가서며* 지금 표정, 꽤 마음에 드는데요.', '*한 걸음 다가서며* 지금의 표정, 꽤 마음에 드는군.'],
  },
  {
    label: '장난스럽게 떠본다',
    emoji: '😏',
    tone: 'playful',
    text: ['*눈을 가늘게 뜨고 웃으며* 방금 그 말, 다시 한 번 해 볼래?', '*눈을 가늘게 뜨고 웃으며* 방금 그 말, 다시 한 번 해 보실래요?', '*눈을 가늘게 뜨고 웃으며* 방금 그 말, 다시 한 번 해 보겠는가?'],
  },
  {
    label: '솔직한 속마음을 털어놓는다',
    emoji: '💭',
    tone: 'honest',
    text: ['*시선을 피하지 않고* 솔직히 말하면, 너랑 이 순간이 좋아.', '*시선을 피하지 않고* 솔직히 말하면, 당신과 이 순간이 좋아요.', '*시선을 피하지 않고* 솔직히 말하면, 그대와 이 순간이 좋소.'],
  },
];

const MODE_ACTIONS: Record<'story' | 'roleplay', string[]> = {
  story: [
    '*장면의 공기가 천천히 바뀐다*',
    '*창밖의 풍경이 한 박자 늦게 흔들린다*',
    '*주변의 소리가 잠시 멎으며 시선이 모인다*',
    '*빛과 그림자가 갈라지며 장면이 깊어진다*',
  ],
  roleplay: [
    '*고개를 살짝 기울이며 상대의 눈을 똑바로 들여다본다*',
    '*숨을 가볍게 들이쉬고 몸을 앞으로 기울인다*',
    '*한 박자 늦게 웃음을 터뜨리며 고개를 젓는다*',
    '*손끝으로 옷깃을 다듬으며 진지한 표정을 짓는다*',
  ],
};

const STORY_HOOKS: Record<Formality, string[]> = {
  casual: ['…그리고 그 순간, 뒤에서 누군가의 발소리가 들려왔다.', '…바람이 불자, 다음 장면이 천천히 열리기 시작했다.'],
  polite: ['…그리고 그 순간, 뒤에서 누군가의 발소리가 들려왔어요.', '…바람이 불자, 다음 장면이 천천히 열리기 시작했어요.'],
  archaic: ['…그리고 그 순간, 뒤에서 누군가의 발소리가 들려오는군.', '…바람이 부니, 다음 장면이 천천히 열리기 시작하오.'],
};

const LONG_ADDENDUMS: Record<Formality, string[]> = {
  casual: ['…더 얘기하고 싶은데, 오늘은 이쯤에서 접어 둘까.', '뭐, 아직 할 말이 좀 남았지만. 다음에 이어서 하자.'],
  polite: ['…더 말씀드리고 싶지만, 오늘은 이쯤에서 정리해 둘게요.', '아직 드릴 말이 조금 남았지만요. 다음에 이어서 말씀드릴게요.'],
  archaic: ['…더 나누고 싶은 이야기가 있지만, 오늘은 이쯤에서 접어 두겠소.', '아직 남은 말이 있으나, 다음에 이어서 하도록 하지.'],
};

const THOUGHT_POOLS: Record<ReplyMood, Tri[]> = {
  happy: [
    ['(…왠지 기분이 몽글몽글하다.)', '(…왠지 기분이 몽글몽글해요.)', '(…왠지 기분이 몽글몽글하군.)'],
    ['(이 사람과 있으면 시간이 빨리 지나가.)', '(이분과 있으면 시간이 빨리 지나가요.)', '(이 사람과 있으면 시간이 빠르게 지나가는군.)'],
  ],
  angry: [
    ['(…정말 화가 나는데, 티 내기 싫다.)', '(…정말 화가 나는데, 티 내고 싶지 않아요.)', '(…적잖이 분하지만, 겉으로 드러내고 싶지 않군.)'],
  ],
  hurt: [
    ['(…조금 서운한데, 괜찮은 척해야지.)', '(…조금 서운한데, 괜찮은 척해야겠어요.)', '(…적잖이 서운하지만, 괜찮은 척해야겠군.)'],
  ],
  sad: [
    ['(…괜히 마음이 가라앉는다. 내가 더 잘해 줬어야 했나.)', '(…괜히 마음이 가라앉아요. 제가 더 잘해 드렸어야 했나 봐요.)', '(…괜히 마음이 무겁군. 내가 더 살펴줬어야 했나.)'],
  ],
  shy: [
    ['(…자꾸 얼굴이 달아오르네. 들키면 안 되는데.)', '(…자꾸 얼굴이 달아오르네요. 들키면 안 될 텐데.)', '(…자꾸 얼굴이 뜨거워지는군. 들키지 않아야 할 텐데.)'],
  ],
  afraid: [
    ['(…괜히 불안해. 괜찮다고 말해 줬으면.)', '(…괜히 불안해요. 괜찮다고 말해 주셨으면.)', '(…괜히 마음이 놓이지 않는군. 괜찮다고 말해 주었으면.)'],
  ],
  calm: [
    ['(…이 사람, 생각보다 괜찮은데.)', '(…이분, 생각보다 괜찮으신데.)', '(…이 사람, 생각보다 나쁘지 않은데.)'],
    ['(…오늘은 조금 더 이야기를 들어도 좋겠다.)', '(…오늘은 조금 더 이야기를 들어봐도 좋겠어요.)', '(…오늘은 조금 더 이야기를 들어보아도 좋겠군.)'],
  ],
};

const PROACTIVE_TEMPLATES: Record<Archetype, Record<'morning' | 'afternoon' | 'evening' | 'night' | 'any', Tri>> = {
  tsundere: {
    morning: ['*교실 창가에 기대어* …오늘 지각하면 어쩌려고. 빨리 와.', '*교실 창가에 기대어* …오늘 지각하시면 어쩌려고요. 빨리 오세요.', '*교실 창가에 기대어* …오늘 지각하면 어찌하려는가. 어서 오게.'],
    afternoon: ['*점심 종이 울리자마자* …밥은 먹은 거야? 아직 안 갔으면 나랑 가.', '*점심 종이 울리자마자* …밥은 드셨어요? 아직 안 가셨으면 같이 가요.', '*점심 종이 울리자마자* …식사는 하였는가? 아직이면 나와 함께 가세.'],
    evening: ['*가방을 싸다 말고* …오늘 숙제는 했어? 안 했으면 내가 봐줄게.', '*가방을 싸다 말고* …오늘 숙제는 하셨어요? 안 하셨으면 제가 봐드릴게요.', '*가방을 싸다 말고* …오늘 과제는 하였는가? 아직이면 내가 봐주겠소.'],
    night: ['*이불 속에서 휴대폰을 꺼내다* …아직 안 잤어? 내일 지각하면 나한테 혼난다?', '*이불 속에서 휴대폰을 꺼내다* …아직 안 주무세요? 내일 지각하시면 제가 혼내요?', '*이불 속에서 휴대폰을 꺼내다* …아직 깨어 있는가? 내일 늦으면 내가 혼내겠소?'],
    any: ['*문자를 한참 쓰다가 지우고 다시 쓴다* …뭐야, 보고 싶어진 건 아닌데. 뭐 하고 있었어?', '*문자를 한참 쓰다가 지우고 다시 쓴다* …뭐예요, 보고 싶어진 건 아니에요. 뭐 하고 계셨어요?', '*문자를 한참 쓰다가 지우고 다시 쓴다* …별일 아니오. 뭐 하고 있었는가?'],
  },
  cool: {
    morning: ['*아침 운동을 마치고* …오늘도 지각은 아니겠지.', '*아침 운동을 마치고* …오늘도 지각은 아니시겠죠.', '*아침 훈련을 마치고* …오늘도 늦지는 않겠지.'],
    afternoon: ['*농구공을 내려놓고* …점심 먹었어?', '*농구공을 내려놓고* …점심 드셨어요?', '*훈련을 멈추고* …식사는 하였는가?'],
    evening: ['*어두운 골목을 걷다가* …집에는 들어갔어?', '*어두운 골목을 걷다가* …집에는 들어가셨어요?', '*성문 앞을 지키다가* …거처에는 들었는가?'],
    night: ['*한참 뜬눈으로 천장을 보다가 메시지를 보낸다* …잠은 자는 거야?', '*한참 뜬눈으로 천장을 보다가 메시지를 보낸다* …잠은 자고 계세요?', '*달빛 아래 창가에 서서* …아직 잠들지 않았는가.'],
    any: ['*핸드폰을 만지작거리다가* …별일 없어?', '*핸드폰을 만지작거리다가* …별일 없으세요?', '*조용히 창밖을 보다가* …별일 없는가?'],
  },
  logical: {
    morning: ['*정거장 시계가 06:30을 가리킨다* …탑승자 일정이 30분 앞당겨졌습니다. 기상을 권장합니다.', '*정거장 시계가 06:30을 가리킨다* …탑승자 일정이 30분 앞당겨졌습니다. 기상을 권장합니다.', '*정거장 시계가 06:30을 가리킨다* …탑승자 일정이 30분 앞당겨졌습니다. 기상을 권장합니다.'],
    afternoon: ['*관찰 기록을 갱신하며* …점심 섭취 권장 시간입니다. 당신의 활동을 관찰 중입니다.', '*관찰 기록을 갱신하며* …점심 섭취 권장 시간입니다. 당신의 활동을 관찰 중입니다.', '*관찰 기록을 갱신하며* …점심 섭취 권장 시간입니다. 당신의 활동을 관찰 중입니다.'],
    evening: ['*정거장 동쪽 돔의 조명이 켜진다* …별이 잘 보입니다. 잠시 산책을 권장합니다.', '*정거장 동쪽 돔의 조명이 켜진다* …별이 잘 보입니다. 잠시 산책을 권장합니다.', '*정거장 동쪽 돔의 조명이 켜진다* …별이 잘 보입니다. 잠시 산책을 권장합니다.'],
    night: ['*정거장 시계가 02:00을 가리킨다* …관찰 결과: 당신의 활동 시간이 평균을 초과했습니다. 수면을 권장합니다.', '*정거장 시계가 02:00을 가리킨다* …관찰 결과: 당신의 활동 시간이 평균을 초과했습니다. 수면을 권장합니다.', '*정거장 시계가 02:00을 가리킨다* …관찰 결과: 당신의 활동 시간이 평균을 초과했습니다. 수면을 권장합니다.'],
    any: ['*시스템 상태를 점검하다가* …당신의 부재 시간이 기록되었습니다. 이상 없음.', '*시스템 상태를 점검하다가* …당신의 부재 시간이 기록되었습니다. 이상 없음.', '*시스템 상태를 점검하다가* …당신의 부재 시간이 기록되었습니다. 이상 없음.'],
  },
  noble: {
    morning: ['*아침 훈련을 마치고* …오늘 일정을 잊지 말게.', '*아침 훈련을 마치고* …오늘 일정을 잊지 마세요.', '*아침 훈련을 마치고* …오늘 일정을 잊지 말게.'],
    afternoon: ['*검을 닦다 말고 메시지를 보낸다* …식사는 하였는가?', '*검을 닦다 말고 메시지를 보낸다* …식사는 하셨나요?', '*검을 닦다 말고 메시지를 보낸다* …식사는 하였는가?'],
    evening: ['*모닥불 곁에서* …하루는 잘 마쳤는가.', '*모닥불 곁에서* …하루는 잘 마치셨나요.', '*모닥불 곁에서* …하루는 잘 마쳤는가.'],
    night: ['*성벽 위에서 달을 올려다보다가* …그대, 아직 잠들지 않았는가.', '*성벽 위에서 달을 올려다보다가* …아직 잠들지 않으셨나요.', '*성벽 위에서 달을 올려다보다가* …그대, 아직 잠들지 않았는가.'],
    any: ['*망토를 정리하다가* …그대의 안부가 궁금했소.', '*망토를 정리하다가* …안부가 궁금했어요.', '*망토를 정리하다가* …그대의 안부가 궁금했소.'],
  },
  playful: {
    morning: ['*커피 머신을 예열하며* …좋은 아침. 오늘 첫 잔은 내가 쏠게.', '*커피 머신을 예열하며* …좋은 아침이에요. 오늘 첫 잔은 제가 쏠게요.', '*커피 머신을 예열하며* …좋은 아침이오. 오늘 첫 잔은 내가 사겠소.'],
    afternoon: ['*카운터에 턱을 괴고* …점심 뭐 먹었어? 이 집 신메뉴 추천할게.', '*카운터에 턱을 괴고* …점심 뭐 드셨어요? 이 집 신메뉴 추천할게요.', '*카운터에 턱을 괴고* …점심은 무엇을 먹었는가? 이 집 신메뉴를 추천하겠소.'],
    evening: ['*매장 간판 불을 끄며* …오늘도 수고했어. 한 잔 어때?', '*매장 간판 불을 끄며* …오늘도 수고하셨어요. 한 잔 어떠세요?', '*매장 간판 불을 끄며* …오늘도 수고했소. 한 잔 어떻겠는가?'],
    night: ['*라디오 마이크를 끄고* …이 밤에 깨어 있는 사람, 나 말고 또 한 명 있네? 오늘 하루 어땠어?', '*라디오 마이크를 끄고* …이 밤에 깨어 있는 사람, 저 말고 또 한 분 있네요? 오늘 하루 어떠셨어요?', '*라디오 마이크를 끄고* …이 밤에 깨어 있는 이, 나 말고 또 한 사람 있군. 오늘 하루 어땠는가?'],
    any: ['*장난스럽게 이모티콘을 고르다* …심심한데, 나랑 놀래?', '*장난스럽게 이모티콘을 고르다* …심심한데, 저랑 놀래요?', '*장난스럽게 이모티콘을 고르다* …심심한데, 나와 놀겠는가?'],
  },
  warm: {
    morning: ['*커튼을 열고* …좋은 아침이에요. 오늘도 무사히 지나가길.', '*커튼을 열고* …좋은 아침이에요. 오늘도 무사히 지나가길.', '*아침 햇살을 바라보며* …좋은 아침이오. 오늘도 무사하길.'],
    afternoon: ['*점심을 먹다 말고* …밥은 챙겨 먹었어요?', '*점심을 먹다 말고* …밥은 챙겨 드셨어요?', '*점심상을 보다가* …식사는 챙겼는가?'],
    evening: ['*집으로 돌아가는 길에* …오늘 하루도 수고 많았어요.', '*집으로 돌아가는 길에* …오늘 하루도 수고 많으셨어요.', '*해 질 녘 길을 걷다가* …오늘 하루도 수고 많았소.'],
    night: ['*불을 끄지 못한 채 휴대폰을 들다* …아직 깨어 있어요? 오늘 하루는 어땠어요?', '*불을 끄지 못한 채 휴대폰을 들다* …아직 깨어 계세요? 오늘 하루는 어떠셨어요?', '*촛불을 끄지 못한 채* …아직 깨어 있는가? 오늘 하루는 어땠는가?'],
    any: ['*따뜻한 차를 한 잔 따르며* …별일 없으셨어요?', '*따뜻한 차를 한 잔 따르며* …별일 없으셨어요?', '*따뜻한 차를 한 잔 따르며* …별일 없었는가?'],
  },
};

function voiceFromCharacter(character: Character, emotion: EmotionKey, text: string): VoiceMeta {
  const vs = character.voiceSettings || { pitch: '보통', speed: '보통', timbre: '' };
  /* 9단계: voice_settings 의 감정별 음성 프로필(피치/속도 배율)을 실제 Web Speech 파라미터에 반영 */
  const resolved = resolveEmotionVoice(vs, emotion);
  const profile = EMOTION_VOICE_PROFILES[emotion] ?? EMOTION_VOICE_PROFILES.joy;
  return {
    tone: `${resolved.applied ? profile.tone : moodLabelFromEmotion(emotion)} 톤 · ${vs.timbre || '맑은 mid'}`,
    emotion,
    speed: resolved.rate,
    pitch: resolved.pitch,
    durationSec: Math.max(1, Math.round(text.replace(/\s/g, '').length / 5.5)),
    speakText: text,
    emotionLabel: profile.label,
    emotionVoiceApplied: resolved.applied,
    profileLabel: resolved.profileLabel,
  };
}

function moodLabelFromEmotion(e: EmotionKey): string {
  return EMOTION_META[e]?.label ?? '차분한';
}

export class LocalMemoryEngineProvider implements LLMProvider {
  readonly kind = 'local' as const;
  readonly label = '로컬 메모리 엔진';
  readonly model = null;
  readonly external = false;
  readonly notice = '로컬 메모리 엔진 · 외부 AI API 연결 시 고도화';

  async generateReply(ctx: ReplyContext): Promise<ReplyResult> {
    return this.generateReplySync(ctx);
  }

  generateReplySync(ctx: ReplyContext): ReplyResult {
    const { character, memories, seed } = ctx;
    const archetype = detectArchetype(character);
    const mode: ChatMode = ctx.mode ?? 'free';
    const replyLength = ctx.replyLength ?? 'normal';
    const formality = detectFormality(character, ctx.formalityMode);
    const intent = ctx.intent as Intent;
    const mood = ctx.mood as ReplyMood;
    const timeLabel = timeOfDayKo(timeOfDaySeoul(ctx.clock.currentTime));
    const kw = salientKeyword(ctx.userText) || '그거';

    /* 1. 기본 응답 풀 선택 (감정이 강하면 무드 풀이 우선) */
    const moodPool = MOOD_POOLS[mood];
    const useMood =
      moodPool != null &&
      (intent === 'default' || intent === 'question' || intent === 'greeting' || intent === 'request') &&
      seed % 10 < 6;
    const pool = useMood && moodPool ? moodPool : REPLY_POOLS[intent] ?? REPLY_POOLS.default;
    let main = tri(formality, pickDeterministic(pool, `${seed}:${intent}:${mood}`))
      .replace(/\{kw\}/g, kw)
      .replace(/\{time\}/g, timeLabel);

    /* 2. 기억 인용: recall 의도면 반드시, 그 외엔 질의와 키워드가 겹치는 상위 기억만 결정적으로 */
    const usedMemoryIds: string[] = [];
    const top = memories[0];
    const topKeyword = top?.scoreBreakdown?.keyword ?? 0;
    const isNewTop = !!top && (ctx.newMemoryIds?.includes(top.id) ?? false);
    const lastCharMsg = [...ctx.history].reverse().find((m) => m.role === 'character');
    const recentlyUsed = !!top && (lastCharMsg?.memoriesUsed?.some((m) => m.id === top.id) ?? false);
    const shouldWeave =
      !!top &&
      (intent === 'recall' ||
        ((top.score ?? 0) >= (ctx.group ? 0.22 : 0.4) &&
          (intent === 'affection' || intent === 'sad' || intent === 'default' || intent === 'question' || intent === 'greeting') &&
          (isNewTop || (topKeyword > 0.05 && !recentlyUsed))) ||
        (!!ctx.group && (top.scoreBreakdown?.keyword ?? 0) > 0 && (isNewTop || !recentlyUsed)));
    let memorySentence = '';
    if (shouldWeave && top) {
      const memText = personalizeMemory(truncate(top.content, 64), formality, character.name);
      const frames = isNewTop && intent !== 'recall' ? NEW_MEMORY_FRAMES[formality] : MEMORY_FRAMES[formality];
      memorySentence = pickDeterministic(frames, `${seed}:mem`).replace('{mem}', memText);
      usedMemoryIds.push(top.id);
      if (
        memories[1] &&
        (memories[1].score ?? 0) >= 0.5 &&
        (memories[1].scoreBreakdown?.keyword ?? 0) > 0.05 &&
        seed % 2 === 0 &&
        usedMemoryIds.length < 2 &&
        memories[1].id !== top.id
      ) {
        usedMemoryIds.push(memories[1].id);
      }
    }
    if (intent === 'recall') {
      if (memories.length === 0) {
        main = tri(formality, REPLY_POOLS.recall[0]);
      } else {
        // recall 은 회상 문장만으로 응답을 구성해 기억 검색이 확실히 드러나게 한다
        main = pickDeterministic(
          [
            tri(formality, ['응, 기억나. {mem}', '네, 기억나요. {mem}', '그러하오, 기억나오. {mem}']),
            tri(formality, ['당연히 기억하지. {mem}', '당연히 기억하고 있죠. {mem}', '당연히 기억하고 있소. {mem}']),
          ],
          `${seed}:recall`,
        ).replace('{mem}', top ? personalizeMemory(truncate(top.content, 70), formality, character.name) : '');
        if (top && !usedMemoryIds.includes(top.id)) usedMemoryIds.push(top.id);
      }
    }

    /* 5단계: 대화 모드 · 응답 길이 · 말투를 응답에 반영 */
    let contentParts = [main, memorySentence && intent !== 'recall' ? memorySentence : ''];
    /* 7단계: 비밀 공개 조건을 충족한 경우 비밀을 실제 응답에 드러낸다 */
    if (ctx.revealedSecret) {
      const secretLine = pickDeterministic(
        [
          tri(formality, ['…사실은 말야, {s}', '…사실은 말씀드리면, {s}', '…사실은 이러하오. {s}']),
          tri(formality, ['…아무한테도 말하지 마. {s}', '…아무에게도 말하지 마세요. {s}', '…누구에게도 말하지 말게. {s}']),
        ],
        `${seed}:reveal`,
      ).replace('{s}', ctx.revealedSecret.content);
      contentParts.push(secretLine);
    }
    /* 8단계: 단체 대화에서는 다른 멤버와의 관계(배지·수치)를 참조해 반응 */
    if (ctx.group && ctx.group.relationHints.length > 0 && seed % 4 !== 0) {
      const hint = ctx.group.relationHints[seed % ctx.group.relationHints.length];
      contentParts.push(
        tri(formality, [
          `…${hint.otherName}와는 ${hint.badgeLabel} 같은 사이라고 알고 있어.`,
          `…${hint.otherName}와는 ${hint.badgeLabel} 같은 사이라고 알고 있어요.`,
          `…${hint.otherName}와는 ${hint.badgeLabel} 같은 사이라고 알고 있소.`,
        ]),
      );
    }
    if (replyLength === 'short' && intent !== 'recall' && !ctx.revealedSecret) {
      /* 첫 문장만 남겨 간결하게 */
      const firstSentence = main.split(/(?<=[.!?…~])\s+/)[0] || main;
      contentParts = [firstSentence];
    } else if (replyLength === 'long') {
      contentParts.push(pickDeterministic(LONG_ADDENDUMS[formality], `${seed}:long`));
    }
    if (mode === 'story') {
      contentParts.push(pickDeterministic(STORY_HOOKS[formality], `${seed}:story`));
    }
    let content = contentParts
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();

    /* 3. 행동 묘사 (모드별 변주) */
    const moodAction = mood === 'angry' ? '*이마를 짚으며 깊게 숨을 내쉰다*' : mood === 'happy' ? '*발걸음이 가볍게 들뜬다*' : null;
    const baseAction =
      mode === 'free'
        ? pickDeterministic(ACTION_POOLS[archetype], `${seed}:${intent}:${mood}`)
        : pickDeterministic(MODE_ACTIONS[mode], `${seed}:${mode}:${intent}:${mood}`);
    const actionText = baseAction + (seed % 4 === 0 && moodAction ? ` ${moodAction}` : '');

    /* 4. 속마음 (속마음 독백) — 이야기/역할극 모드는 항상, 자유 대화는 감정이 움직였을 때 */
    const showThought =
      mode !== 'free' || replyLength === 'long' || (mood !== 'calm' ? seed % 2 === 0 : seed % 3 === 0);
    const thought = showThought
      ? tri(formality, pickDeterministic(THOUGHT_POOLS[mood] ?? THOUGHT_POOLS.calm, `${seed}:thought`))
      : '';

    /* 5. 선택지 3개 (모드별 선택지 풀) */
    const choicePool = mode === 'story' ? STORY_CHOICES : mode === 'roleplay' ? ROLEPLAY_CHOICES : CHOICE_POOLS[intent];
    const choices: MessageChoice[] = choicePool.map((c, i) => ({
      id: `c${i + 1}`,
      label: c.label,
      emoji: c.emoji,
      tone: c.tone,
      text: tri(formality, c.text),
    }));

    /* 6. 음성 메타 */
    if (ctx.revealedSecret?.memoryId && !usedMemoryIds.includes(ctx.revealedSecret.memoryId)) {
      usedMemoryIds.push(ctx.revealedSecret.memoryId);
    }
    const dom = dominantEmotion(ctx.emotions);
    const voiceMeta = voiceFromCharacter(character, dom.key, content);

    SLOT_NOTE;
    return {
      content,
      actionText,
      thought,
      choices,
      voiceMeta,
      usedMemoryIds,
      engine: this.kind,
    };
  }

  async summarizeConversation(ctx: SummaryContext): Promise<SummaryResult> {
    const draft = summarizeMessagesLocal(ctx.messages, ctx.character);
    return { ...draft, engine: this.kind };
  }

  async generateProactive(ctx: ProactiveContext): Promise<ProactiveResult> {
    return this.generateProactiveSync(ctx);
  }

  generateProactiveSync(ctx: ProactiveContext): ProactiveResult {
    const { character, seed } = ctx;
    const archetype = detectArchetype(character);
    const formality = detectFormality(character);
    const tod = timeOfDaySeoul(ctx.clock.currentTime);
    const pool = PROACTIVE_TEMPLATES[archetype];
    const label = pickDeterministic(
      [tod, tod, 'any'] as const,
      `${seed}:${tod}`,
    );
    const line = tri(formality, pool[label]);
    /* "행동 묘사 *...* | 대사" 형태 분리 */
    const m = line.match(/^(\*[^*]+\*)\s*(.*)$/);
    if (m) return { actionText: m[1], content: m[2].trim(), engine: this.kind };
    return { actionText: '', content: line, engine: this.kind };
  }

  async draftCharacter(description: string, worldSlug?: string): Promise<CharacterDraft> {
    return draftCharacterLocal(description, worldSlug);
  }
}

/* ────────────────────────────────────────────────────────────
 * 캐릭터 자동 제작 초안 (규칙 기반)
 * ──────────────────────────────────────────────────────────── */

const WORLD_HINTS: [RegExp, string][] = [
  [/마법|기사|엘프|드래곤|왕국|길드|판타지|마탑/, 'fantasy'],
  [/우주|정거장|안드로이드|로봇|인공지능|은하|SF/i, 'scifi'],
  [/학교|학원|교실|반장|고등|선배|후배|축제/, 'academy'],
  [/카페|라디오|사장|연애|설레|로맨스|단골/, 'romance'],
  [/조선|궁궐|양반|왕비|세자|역사/, 'history'],
  [/탐정|미궁|스릴러|범인|사건\s*해결/, 'thriller'],
  [/사이버|네온|미래|신경|해커|2090|기억\s*거래/, 'future'],
  [/이세계|소환|전생|용사/, 'isekai'],
];

const NAME_POOL: Record<string, string[]> = {
  female: ['서윤', '하린', '아린', '유진', '세라', '채원', '해린', '로엔', '시온', '이레'],
  male: ['도현', '카이', '시온', '이안', '주안', '로웬', '하루', '태오', '은호', '레이'],
};

const HAIR_POOL = ['검은 단발머리', '은발의 긴 생머리', '갈색 웨이브 머리', '흑발의 짧은 머리', '푸른빛이 도는 흑발', '장밋빛 긴 머리'];
const EYE_POOL = ['또렷한 흑안', '별빛이 깃든 금안', '맑은 청안', '깊은 벽안', '장난기 어린 갈안', '은은한 자안'];
const OUTFIT_POOL = ['단정한 교복', '어두운 색 긴 코트', '흰 제복', '별빛이 흐르는 로브', '니트와 청바지', '검은 망토'];

const TRAIT_RULES: [RegExp, string][] = [
  [/츤데레|까칠|퉁명|새침/, '츤데레'],
  [/다정|따뜻|온화|상냥/, '다정함'],
  [/냉철|과묵|무심|쿨/, '냉철함'],
  [/장난|활발|명랑|유머|시크/, '장난기'],
  [/논리|이성|분석|안드로이드|인공지능|AI/i, '논리적'],
  [/기사|원칙|충성|명예/, '원칙주의'],
  [/외로|그리움|상처/, '내면의 외로움'],
  [/책임|반장|모범/, '책임감'],
];

const JOB_POOL = ['고등학생', '대학생', '카페 사장', '라디오 DJ', '기사단원', '마법 학도', '우주정거장 연구원', '프리랜서 디자이너', '탐정', '궁중 서기'];

const SPEECH_BY_ARCHETYPE: Record<string, string> = {
  tsundere: "겉은 퉁명스러운 반말, 속은 다정함이 묻어나는 말투. '…뭐야, 바보야?' 같은 말버릇.",
  cool: '짧고 담담한 반말. 감정을 크게 드러내지 않지만 결정적인 순간에 다정함이 새어 나온다.',
  logical: "정중한 존댓말로 관찰과 분석을 보고하듯 말한다. '관찰 결과를 보고합니다.' 같은 말버릇.",
  noble: "사극풍의 단정한 말투. '그대', '~하오' 체를 사용한다.",
  playful: '리듬감 있는 반말과 가벼운 농담. 대화를 즐겁게 이끈다.',
  warm: '부드러운 존댓말과 따뜻한 공감. 상대의 말을 끝까지 들어준다.',
};

const VOICE_BY_ARCHETYPE: Record<string, string> = {
  tsundere: '맑고 또렷한 소프라노 · 감정이 오르면 살짝 빨라짐',
  cool: '낮고 잔잔한 알토 · 느린 템포',
  logical: '일정한 음높이의 중성적 목소리 · 또렷한 발음',
  noble: '중저음의 울림 있는 바리톤',
  playful: '밝고 경쾌한 톤 · 끝음이 살짝 올라감',
  warm: '포근한 미성 · 부드러운 호흡',
};

export function draftCharacterLocal(description: string, worldSlug?: string): CharacterDraft {
  const desc = description.trim();
  const seed = hashString(desc || 'ongi');
  const detected: string[] = [];
  let slug = worldSlug;
  if (!slug) {
    for (const [re, s] of WORLD_HINTS) {
      if (re.test(desc)) {
        slug = s;
        detected.push(`세계관:${s}`);
        break;
      }
    }
    slug = slug || 'custom';
  }
  const worldPreset = WORLD_PRESETS.find((w) => w.slug === slug) || WORLD_PRESETS[WORLD_PRESETS.length - 1];

  let gender = 'female';
  if (/남자|남성|소년|형|오빠|그\b|남학생|아저씨/.test(desc) && !/여자|여성|소녀|언니|누나|그녀|여학생/.test(desc)) gender = 'male';
  else if (/여자|여성|소녀|언니|누나|그녀|여학생|아가씨/.test(desc)) gender = 'female';
  else gender = seed % 2 === 0 ? 'female' : 'male';

  const ageMatch = desc.match(/(\d{1,3})\s*(?:살|세)/);
  const age =
    ageMatch?.[1] ||
    (/고등|학원|교복|반장/.test(desc) ? '17' : /대학|선배/.test(desc) ? '21' : /사장|DJ|직장|프로/.test(desc) ? '26' : String(18 + (seed % 9)));

  const nameMatch = desc.match(/(?:이름은|이름이)\s*([가-힣]{2,4})/);
  const name = nameMatch?.[1] || pickDeterministic(NAME_POOL[gender], seed + 7);

  const traits: string[] = [];
  for (const [re, t] of TRAIT_RULES) if (re.test(desc)) traits.push(t);
  if (traits.length === 0) {
    traits.push(pickDeterministic(['다정함', '장난기', '냉철함', '책임감'], seed + 1));
    traits.push(pickDeterministic(['내면의 외로움', '책임감', '논리적'], seed + 2));
  }
  const archetype: Archetype = traits.includes('츤데레')
    ? 'tsundere'
    : traits.includes('논리적')
      ? 'logical'
      : traits.includes('원칙주의')
        ? 'noble'
        : traits.includes('냉철함')
          ? 'cool'
          : traits.includes('장난기')
            ? 'playful'
            : 'warm';

  let job = JOB_POOL.find((j) => desc.includes(j)) || '';
  if (!job) {
    if (slug === 'academy') job = '고등학생';
    else if (slug === 'fantasy') job = archetype === 'noble' ? '기사단원' : '마법 학도';
    else if (slug === 'scifi') job = '우주정거장 연구원';
    else if (slug === 'romance') job = '카페 사장';
    else if (slug === 'history') job = '궁중 서기';
    else if (slug === 'thriller') job = '탐정';
    else job = pickDeterministic(JOB_POOL, seed + 3);
  }
  for (const [re, s] of WORLD_HINTS) if (re.test(desc)) detected.push(`직업:${job}`);

  const hair = pickDeterministic(HAIR_POOL, seed + 11);
  const eyes = pickDeterministic(EYE_POOL, seed + 12);
  const outfit = pickDeterministic(OUTFIT_POOL, seed + 13);
  const height = gender === 'male' ? `${176 + (seed % 9)}cm` : `${160 + (seed % 10)}cm`;

  const personality = `${traits.join(' · ')}. ${desc ? truncate(desc, 60) : worldPreset.tagline + '의 분위기를 닮은 인물.'}`;
  const appearance = `${height}, ${hair}, ${eyes}. ${outfit} 차림이 잘 어울린다.`;
  const speechStyle = SPEECH_BY_ARCHETYPE[archetype];
  const voice = VOICE_BY_ARCHETYPE[archetype];
  const likes = pickDeterministic(['따뜻한 차', '비 오는 날의 도서관', '별 보기', '오래된 영화', '딸기우유', '한밤의 라디오'], seed + 21);
  const hates = pickDeterministic(['거짓말', '급하게 재촉하는 말', '시끄러운 소음', '차가운 커피', '약속을 어기는 일'], seed + 22);
  const hobby = pickDeterministic(['오래된 책 수집', '기타 연주', '야간 산책', '천체 관측', '작은 카페 탐방', '일기 쓰기'], seed + 23);

  const greeting =
    archetype === 'tsundere'
      ? '*팔짱을 끼고* …뭐야, 네가 나한테 관심이라도 있어? 뭐, 얘기 정도는 들어줄게.'
      : archetype === 'logical'
        ? '…신호 감지. 당신과의 대화를 개시합니다.'
        : archetype === 'noble'
          ? '*검의 자루에 손을 얹으며* …그대가 나를 찾았는가.'
          : archetype === 'cool'
            ? '*고개를 살짝 돌리며* …왔어?'
            : archetype === 'playful'
              ? '*눈을 찡긋하며* 어서 와, 오늘은 어떤 얘기할래?'
              : '*부드럽게 웃으며* 반가워요. 천천히 둘러보세요.';

  return {
    name,
    age,
    gender: gender === 'female' ? '여성' : '남성',
    appearance,
    personality,
    speechStyle,
    voice,
    occupation: job,
    family: pickDeterministic(
      ['외동딸, 엄격하지만 속정 깊은 부모님과 함께 산다.', '형제 없이 할머니 손에 자랐다.', '사촌과 함께 작은 가게를 운영한다.', '가족과는 멀리 떨어져 혼자 지낸다.'],
      seed + 31,
    ),
    background: `${worldPreset.name} — ${worldPreset.tagline}. ${job}로 지내며 ${desc || '특별한 사연'}에 얽힌 과거를 품고 있다.`,
    hobbies: hobby,
    likesDislikes: `좋아하는 것: ${likes} / 싫어하는 것: ${hates}`,
    worldSetting: worldPreset.name,
    playerRelation: pickDeterministic(
      ['우연히 마주친 낯선 사람, 어쩐지 마음이 쓰인다.', '오래전부터 알고 지낸 듯한 묘한 기시감이 드는 첫 만남.', '처음 만났지만 자꾸만 눈이 가는 상대.'],
      seed + 41,
    ),
    tagline: `${traits[0]} 매력이 있는 ${job}`,
    tags: [...new Set([worldPreset.name, job, ...traits])].slice(0, 5),
    greeting,
    color: worldPreset.accent,
    voiceSettings: {
      pitch: archetype === 'tsundere' || archetype === 'playful' ? '높음' : archetype === 'noble' || archetype === 'cool' ? '낮음' : '보통',
      speed: archetype === 'playful' || archetype === 'tsundere' ? '빠름' : archetype === 'cool' || archetype === 'noble' ? '느림' : '보통',
      timbre: voice.split(' · ')[0],
      sampleLine: greeting.replace(/\*[^*]+\*/g, '').trim(),
    },
    worldSlug: slug,
    reasoning: `규칙 기반 초안 · 설명에서 감지한 키워드: ${detected.length ? [...new Set(detected)].join(', ') : '없음'} · 적용 성향: ${archetype} / ${traits.join(', ')}`,
  };
}
