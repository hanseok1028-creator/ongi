import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AIMeta,
  Character,
  CharacterCreateRequest,
  CharacterExpression,
  CharacterOutfit,
  World,
} from '@ai-roleplay/shared';
import {
  BACKGROUND_PRESETS,
  EXPRESSION_PRESETS,
  HAIR_PRESETS,
  OUTFIT_PRESETS,
  POSE_PRESETS,
  SEASON_KEYS,
  SEASON_LABEL,
  VOICE_PRESETS,
} from '@ai-roleplay/shared';
import { api } from '../api';
import { useAuth } from '../auth';
import { Avatar, Portrait } from '../components/Avatar';
import {
  IconClose,
  IconEdit,
  IconPlus,
  IconShield,
  IconSparkle,
  IconSpeaker,
  IconTrash,
  IconUpload,
} from '../components/icons';
import { cx, speakText } from '../utils';

interface Props {
  worlds: World[];
  aiMeta: AIMeta | null;
  editCharacterId?: string;
  onOpenCharacter: (id: string) => void;
}

interface FormState {
  name: string;
  age: string;
  gender: string;
  occupation: string;
  worldSlug: string;
  tagline: string;
  tags: string;
  greeting: string;
  imageUrl: string;
  color: string;
  appearance: string;
  personality: string;
  speechStyle: string;
  voice: string;
  pitch: string;
  speed: string;
  timbre: string;
  family: string;
  background: string;
  hobbies: string;
  likesDislikes: string;
  worldSetting: string;
  playerRelation: string;
  isPublic: boolean;
  /* 4단계: 외형 일관성 메타 슬롯 */
  hair: string;
  bgSetting: string;
  pose: string;
  seasonSpring: string;
  seasonSummer: string;
  seasonAutumn: string;
  seasonWinter: string;
  expressions: CharacterExpression[];
  outfits: CharacterOutfit[];
  /* 4단계: 음성 설정 */
  voicePreset: string;
  voiceName: string;
  rate: number;
  emotionVoice: boolean;
}

function makeEmptyForm(): FormState {
  return {
    name: '',
    age: '',
    gender: '여성',
    occupation: '',
    worldSlug: 'custom',
    tagline: '',
    tags: '',
    greeting: '',
    imageUrl: '',
    color: '#c084fc',
    appearance: '',
    personality: '',
    speechStyle: '',
    voice: '',
    pitch: '보통',
    speed: '보통',
    timbre: '',
    family: '',
    background: '',
    hobbies: '',
    likesDislikes: '',
    worldSetting: '',
    playerRelation: '',
    isPublic: true,
    hair: '',
    bgSetting: '',
    pose: '',
    seasonSpring: '',
    seasonSummer: '',
    seasonAutumn: '',
    seasonWinter: '',
    expressions: [],
    outfits: [],
    voicePreset: '',
    voiceName: '',
    rate: 1,
    emotionVoice: true,
  };
}

function formFromCharacter(c: Character, worldSlug: string): FormState {
  const meta = c.appearanceMeta;
  const vs = c.voiceSettings;
  return {
    name: c.name,
    age: c.age,
    gender: c.gender || '여성',
    occupation: c.occupation,
    worldSlug,
    tagline: c.tagline,
    tags: c.tags.join(', '),
    greeting: c.greeting,
    imageUrl: c.imageUrl ?? '',
    color: c.color,
    appearance: c.appearance,
    personality: c.personality,
    speechStyle: c.speechStyle,
    voice: c.voice,
    pitch: vs?.pitch ?? '보통',
    speed: vs?.speed ?? '보통',
    timbre: vs?.timbre ?? '',
    family: c.family,
    background: c.background,
    hobbies: c.hobbies,
    likesDislikes: c.likesDislikes,
    worldSetting: c.worldSetting,
    playerRelation: c.playerRelation,
    isPublic: c.isPublic,
    hair: meta?.hair ?? '',
    bgSetting: meta?.background ?? '',
    pose: meta?.pose ?? '',
    seasonSpring: meta?.seasonalOutfits?.spring ?? '',
    seasonSummer: meta?.seasonalOutfits?.summer ?? '',
    seasonAutumn: meta?.seasonalOutfits?.autumn ?? '',
    seasonWinter: meta?.seasonalOutfits?.winter ?? '',
    expressions: (c.expressions ?? []).map((e) => ({ ...e })),
    outfits: (c.outfits ?? []).map((o) => ({ ...o })),
    voicePreset: vs?.preset ?? '',
    voiceName: vs?.voiceName ?? '',
    rate: typeof vs?.rate === 'number' ? vs.rate : 1,
    emotionVoice: vs?.emotionVoice !== false,
  };
}

const IMAGE_PRESETS: { name: string; label: string; url: string }[] = [
  { name: 'seoyun', label: '서윤', url: '/characters/seoyun.webp' },
  { name: 'dohyeon', label: '도현', url: '/characters/dohyeon.webp' },
  { name: 'ariel', label: '아리엘', url: '/characters/ariel.webp' },
  { name: 'kairen', label: '카이렌', url: '/characters/kairen.webp' },
  { name: 'yujin', label: '유진', url: '/characters/yujin.webp' },
  { name: 'sera', label: '세라', url: '/characters/sera.webp' },
];

const SEASON_FIELDS: { key: 'spring' | 'summer' | 'autumn' | 'winter'; field: keyof FormState }[] = [
  { key: 'spring', field: 'seasonSpring' },
  { key: 'summer', field: 'seasonSummer' },
  { key: 'autumn', field: 'seasonAutumn' },
  { key: 'winter', field: 'seasonWinter' },
];

/** 업로드 전 브라우저에서 최대 1024px 로 축소하고 WebP(실패 시 JPEG)로 변환 */
async function processImageFile(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('이미지를 읽을 수 없어요.'));
      el.src = objectUrl;
    });
    const maxDim = 1024;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('이 브라우저에서는 이미지를 변환할 수 없어요.');
    ctx.drawImage(img, 0, 0, w, h);
    let out = canvas.toDataURL('image/webp', 0.85);
    if (!out.startsWith('data:image/webp')) out = canvas.toDataURL('image/jpeg', 0.85);
    return out;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function CreateView({ worlds, aiMeta, editCharacterId, onOpenCharacter }: Props) {
  const { isGuest, openAuth } = useAuth();
  const [form, setForm] = useState<FormState>(makeEmptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingShareCode, setEditingShareCode] = useState<string | null>(null);
  const [editingPublic, setEditingPublic] = useState(false);
  const [draftDesc, setDraftDesc] = useState('');
  const [draftWorld, setDraftWorld] = useState('');
  const [drafting, setDrafting] = useState(false);
  const [draftReasoning, setDraftReasoning] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [myCharacters, setMyCharacters] = useState<Character[]>([]);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadMsg, setUploadMsg] = useState<string | null>(null);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [busyDup, setBusyDup] = useState<string | null>(null);
  const imageFileRef = useRef<HTMLInputElement>(null);

  const flash = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 2600);
  };

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));

  /* 기기 Web Speech 음성 목록 */
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const load = () => {
      try {
        setVoices(window.speechSynthesis.getVoices());
      } catch {
        /* ignore */
      }
    };
    load();
    window.speechSynthesis.addEventListener('voiceschanged', load);
    return () => window.speechSynthesis.removeEventListener('voiceschanged', load);
  }, []);

  const sortedVoices = useMemo(() => {
    const ko = voices.filter((v) => v.lang.toLowerCase().startsWith('ko'));
    const rest = voices.filter((v) => !v.lang.toLowerCase().startsWith('ko'));
    return [...ko, ...rest];
  }, [voices]);

  const loadMyCharacters = async () => {
    try {
      const res = await api.myCharacters();
      setMyCharacters(res.characters);
    } catch {
      /* 내 캐릭터 목록은 실패해도 제작 폼은 사용 가능 */
    }
  };

  useEffect(() => {
    void loadMyCharacters();
  }, []);

  const applyLoadedCharacter = (c: Character, worldSlug: string) => {
    setEditingId(c.id);
    setEditingShareCode(c.shareCode ?? null);
    setEditingPublic(c.isPublic);
    setForm(formFromCharacter(c, worldSlug));
    setUploadMsg(null);
    setError(null);
  };

  useEffect(() => {
    if (!editCharacterId) return;
    (async () => {
      try {
        const detail = await api.character(editCharacterId);
        applyLoadedCharacter(detail.character, detail.world.slug);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch (e) {
        setError((e as Error).message);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editCharacterId]);

  const selectedWorld = useMemo(() => worlds.find((w) => w.slug === form.worldSlug), [worlds, form.worldSlug]);

  const runDraft = async () => {
    const desc = draftDesc.trim();
    if (desc.length < 3) {
      setError('캐릭터 설명을 3자 이상 적어 주세요. 예: "츤데레 반장 소녀, 딸기우유를 좋아해"');
      return;
    }
    setDrafting(true);
    setError(null);
    setDraftReasoning(null);
    try {
      const draft = await api.draftCharacter(desc, draftWorld || undefined);
      setForm((f) => ({
        ...f,
        name: draft.name ?? f.name,
        age: draft.age ?? f.age,
        gender: draft.gender ?? f.gender,
        occupation: draft.occupation ?? f.occupation,
        worldSlug: draft.worldSlug ?? f.worldSlug,
        tagline: draft.tagline ?? f.tagline,
        tags: draft.tags?.join(', ') ?? f.tags,
        greeting: draft.greeting ?? f.greeting,
        color: draft.color ?? f.color,
        appearance: draft.appearance ?? f.appearance,
        personality: draft.personality ?? f.personality,
        speechStyle: draft.speechStyle ?? f.speechStyle,
        voice: draft.voice ?? f.voice,
        pitch: draft.voiceSettings?.pitch ?? f.pitch,
        speed: draft.voiceSettings?.speed ?? f.speed,
        timbre: draft.voiceSettings?.timbre ?? f.timbre,
        family: draft.family ?? f.family,
        background: draft.background ?? f.background,
        hobbies: draft.hobbies ?? f.hobbies,
        likesDislikes: draft.likesDislikes ?? f.likesDislikes,
        worldSetting: draft.worldSetting ?? f.worldSetting,
        playerRelation: draft.playerRelation ?? f.playerRelation,
        /* 외형 메타가 비어 있으면 외모 설명에서 헤어 슬롯을 자동 제안 */
        hair: f.hair || (draft.appearance ? draft.appearance.split(',')[0].trim().slice(0, 30) : ''),
      }));
      setDraftReasoning(draft.reasoning ?? '초안이 폼에 채워졌어요. 자유롭게 고쳐서 저장하세요.');
      flash('✨ 캐릭터 초안을 폼에 채웠어요');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setDrafting(false);
    }
  };

  const resetForm = () => {
    setForm(makeEmptyForm());
    setEditingId(null);
    setEditingShareCode(null);
    setEditingPublic(false);
    setDraftReasoning(null);
    setDraftDesc('');
    setDraftWorld('');
    setError(null);
    setUploadMsg(null);
  };

  const startEdit = async (id: string) => {
    try {
      const detail = await api.character(id);
      applyLoadedCharacter(detail.character, detail.world.slug);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      flash((e as Error).message);
    }
  };

  /* ── 이미지 업로드/프리셋 ── */
  const onPickImage = async (file: File | null) => {
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      setError('PNG · JPEG · WebP 이미지만 업로드할 수 있어요.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError('원본 이미지는 5MB 이하만 선택할 수 있어요.');
      return;
    }
    setUploading(true);
    setError(null);
    setUploadMsg(null);
    try {
      const dataUrl = await processImageFile(file);
      const res = await api.uploadImage(dataUrl);
      set('imageUrl', res.url);
      setUploadMsg(`업로드 완료 · ${(res.size / 1024).toFixed(0)}KB · ${res.url}`);
      flash('프로필 이미지를 서버 uploads/ 에 저장했어요');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(false);
      if (imageFileRef.current) imageFileRef.current.value = '';
    }
  };

  /* ── 외형 슬롯 편집 ── */
  const updateExpression = (idx: number, patch: Partial<CharacterExpression>) => {
    setForm((f) => ({ ...f, expressions: f.expressions.map((e, i) => (i === idx ? { ...e, ...patch } : e)) }));
  };
  const addExpressionPreset = (preset: { name: string; label: string; prompt: string }) => {
    setForm((f) => {
      if (f.expressions.some((e) => e.label === preset.label)) return f;
      if (f.expressions.length >= 12) return f;
      return {
        ...f,
        expressions: [...f.expressions, { name: preset.name || `expr_${f.expressions.length + 1}`, label: preset.label, prompt: preset.prompt }],
      };
    });
  };
  const removeExpression = (idx: number) => setForm((f) => ({ ...f, expressions: f.expressions.filter((_, i) => i !== idx) }));

  const updateOutfit = (idx: number, patch: Partial<CharacterOutfit>) => {
    setForm((f) => ({ ...f, outfits: f.outfits.map((o, i) => (i === idx ? { ...o, ...patch } : o)) }));
  };
  const addOutfitPreset = (preset: { name: string; description: string; season?: string }) => {
    setForm((f) => {
      if (f.outfits.some((o) => o.name === preset.name)) return f;
      if (f.outfits.length >= 12) return f;
      return { ...f, outfits: [...f.outfits, { ...preset }] };
    });
  };
  const removeOutfit = (idx: number) => setForm((f) => ({ ...f, outfits: f.outfits.filter((_, i) => i !== idx) }));

  /* ── 음성 설정 ── */
  const applyVoicePreset = (id: string) => {
    const p = VOICE_PRESETS.find((x) => x.id === id);
    setForm((f) => ({
      ...f,
      voicePreset: id,
      pitch: p ? (p.pitchValue >= 1.08 ? '높음' : p.pitchValue <= 0.9 ? '낮음' : '보통') : f.pitch,
      timbre: p ? p.timbre : f.timbre,
      rate: p ? Math.max(0.7, Math.min(1.4, Math.round((1 + p.rateOffset) * 100) / 100)) : f.rate,
    }));
  };

  const previewVoice = () => {
    const preset = VOICE_PRESETS.find((p) => p.id === form.voicePreset);
    const pitch = preset ? preset.pitchValue : form.pitch === '높음' ? 1.15 : form.pitch === '낮음' ? 0.85 : 1;
    const text =
      form.greeting.replace(/\*[^*]+\*/g, '').trim() ||
      form.voice.trim() ||
      `안녕, 나는 ${form.name.trim() || '새 캐릭터'}야.`;
    const ok = speakText(text, { rate: form.rate, pitch, voiceName: form.voiceName || undefined });
    flash(
      ok
        ? `🔊 미리듣기 재생 · ${form.rate.toFixed(2)}x${form.emotionVoice ? ' · 감정별 음성 변화 ON' : ''}`
        : '이 기기에서는 음성 합성을 지원하지 않아요',
    );
  };

  /* ── 일관성 프롬프트 (외부 이미지 API 확장 대용) ── */
  const imagePrompt = useMemo(() => {
    const parts = [
      form.name.trim() || '(이름 미입력)',
      [form.gender, form.age.trim() ? `${form.age.trim()}세` : ''].filter(Boolean).join(' '),
      form.appearance.trim(),
      form.hair.trim() ? `헤어: ${form.hair.trim()}` : '',
      form.bgSetting.trim() ? `배경: ${form.bgSetting.trim()}` : '',
      form.pose.trim() ? `자세: ${form.pose.trim()}` : '',
      form.outfits.length > 0 ? `의상: ${form.outfits.map((o) => o.name).join(', ')}` : '',
    ].filter(Boolean);
    return parts.join(', ').slice(0, 1000);
  }, [form]);

  /* ── 공개 설정 (게스트는 로그인 모달 안내) ── */
  const togglePublic = () => {
    if (isGuest) {
      openAuth({
        mode: 'register',
        message: '공개 캐릭터 등록은 로그인 후 가능해요. 로그인하면 탐색 탭에 내 캐릭터가 노출되고, 비공개는 내 계정에만 보관돼요.',
      });
      return;
    }
    set('isPublic', !form.isPublic);
  };

  const copyShareLink = async (code: string) => {
    const link = `${window.location.origin}/?c=${code}`;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(link);
        flash('공유 링크를 복사했어요');
        return;
      }
      throw new Error('no clipboard');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = link;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        const ok = document.execCommand('copy');
        flash(ok ? '공유 링크를 복사했어요' : `공유 링크: ${link}`);
      } catch {
        flash(`공유 링크: ${link}`);
      }
      ta.remove();
    }
  };

  const validate = (): string | null => {
    const name = form.name.trim();
    if (!name) return '캐릭터 이름을 입력해 주세요.';
    if (name.length > 30) return '캐릭터 이름은 30자 이하로 입력해 주세요.';
    const limits: [string, string, number][] = [
      ['한 줄 소개', form.tagline, 120],
      ['첫 인사', form.greeting, 400],
      ['나이', form.age, 20],
      ['직업', form.occupation, 120],
      ['외모', form.appearance, 600],
      ['성격', form.personality, 600],
      ['말투', form.speechStyle, 400],
      ['목소리', form.voice, 200],
      ['가족관계', form.family, 400],
      ['배경', form.background, 800],
      ['취미', form.hobbies, 300],
      ['호불호', form.likesDislikes, 400],
      ['세계관 설명', form.worldSetting, 500],
      ['플레이어와의 관계', form.playerRelation, 400],
    ];
    for (const [label, value, max] of limits) {
      if (value.length > max) return `${label}은(는) ${max}자 이하로 입력해 주세요.`;
    }
    const tags = form.tags.split(/[,\n#]/).map((t) => t.trim()).filter(Boolean);
    if (tags.length > 8) return '태그는 8개 이하로 입력해 주세요.';
    return null;
  };

  const submit = async () => {
    const v = validate();
    if (v) {
      setError(v);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    setSaving(true);
    setError(null);
    const payload: CharacterCreateRequest = {
      worldSlug: form.worldSlug,
      name: form.name.trim(),
      age: form.age.trim(),
      gender: form.gender,
      occupation: form.occupation.trim(),
      appearance: form.appearance.trim(),
      personality: form.personality.trim(),
      speechStyle: form.speechStyle.trim(),
      voice: form.voice.trim(),
      family: form.family.trim(),
      background: form.background.trim(),
      hobbies: form.hobbies.trim(),
      likesDislikes: form.likesDislikes.trim(),
      worldSetting: form.worldSetting.trim(),
      playerRelation: form.playerRelation.trim(),
      tagline: form.tagline.trim(),
      tags: form.tags
        .split(/[,\n#]/)
        .map((t) => t.trim())
        .filter(Boolean)
        .slice(0, 8),
      greeting: form.greeting.trim(),
      color: form.color,
      imageUrl: form.imageUrl.trim() || null,
      expressions: form.expressions
        .filter((e) => e.label.trim())
        .map((e, i) => ({ name: e.name || `expr_${i + 1}`, label: e.label.trim(), prompt: (e.prompt ?? '').trim() })),
      outfits: form.outfits
        .filter((o) => o.name.trim())
        .map((o) => ({ name: o.name.trim(), description: (o.description ?? '').trim(), ...(o.season ? { season: o.season } : {}) })),
      appearanceMeta: {
        hair: form.hair.trim(),
        background: form.bgSetting.trim(),
        pose: form.pose.trim(),
        seasonalOutfits: {
          spring: form.seasonSpring.trim(),
          summer: form.seasonSummer.trim(),
          autumn: form.seasonAutumn.trim(),
          winter: form.seasonWinter.trim(),
        },
        imagePrompt,
      },
      voiceSettings: {
        pitch: form.pitch,
        speed: form.rate >= 1.1 ? '빠름' : form.rate <= 0.9 ? '느림' : '보통',
        timbre: form.timbre.trim(),
        sampleLine: form.greeting.replace(/\*[^*]+\*/g, '').trim() || form.greeting.trim() || `안녕, 나는 ${form.name.trim()}야.`,
        rate: form.rate,
        preset: form.voicePreset,
        voiceName: form.voiceName,
        emotionVoice: form.emotionVoice,
      },
      isPublic: isGuest ? false : form.isPublic,
    };
    try {
      let saved: Character;
      if (editingId) {
        saved = await api.updateCharacter(editingId, payload as unknown as Record<string, unknown>);
        flash('캐릭터를 수정했어요');
      } else {
        saved = await api.createCharacter(payload);
        flash('새 캐릭터를 만들었어요!');
      }
      await loadMyCharacters();
      if (!editingId) resetForm();
      onOpenCharacter(saved.id);
    } catch (e) {
      setError((e as Error).message);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSaving(false);
    }
  };

  const duplicateCharacter = async (id: string) => {
    setBusyDup(id);
    setError(null);
    try {
      const copy = await api.duplicateCharacter(id);
      await loadMyCharacters();
      flash(`'${copy.name}'(으)로 복제했어요 (비공개)`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyDup(null);
    }
  };

  const removeCharacter = async (id: string) => {
    try {
      await api.deleteCharacter(id);
      setMyCharacters((list) => list.filter((c) => c.id !== id));
      setPendingDelete(null);
      if (editingId === id) resetForm();
      flash('내 캐릭터를 삭제했어요');
    } catch (e) {
      flash((e as Error).message);
    }
  };

  return (
    <div className="page page-with-nav" data-testid="create-view">
      <header className="home-top" style={{ paddingBottom: 14 }}>
        <div>
          <h1 className="page-title">캐릭터 스튜디오</h1>
          <p className="page-sub">14개 필드 + 외형 슬롯(표정·복장·헤어·배경·자세·계절 의상) + 음성 설정으로 캐릭터를 만드세요.</p>
        </div>
        {editingId && (
          <button className="btn btn-ghost btn-sm" onClick={resetForm} data-testid="new-character-btn">
            새로 만들기
          </button>
        )}
      </header>

      {error && (
        <div className="error-banner" data-testid="create-error">
          {error}
        </div>
      )}

      <div className="draft-box">
        <div className="draft-head">
          <IconSparkle size={18} className="spark" /> 간단 설명으로 캐릭터 자동 완성
        </div>
        <p>
          원하는 캐릭터를 한두 문장으로 설명하면 이름·외모·성격·말투·배경·첫 인사까지 초안을 채워 드려요. 현재 엔진:{' '}
          {aiMeta?.engineLabel ?? '로컬 메모리 엔진'}
        </p>
        <div className="draft-controls">
          <textarea
            className="textarea"
            style={{ minHeight: 72 }}
            value={draftDesc}
            onChange={(e) => setDraftDesc(e.target.value)}
            placeholder="예: 츤데레인 고등학교 반장 소녀. 딸기우유를 좋아하고 무대 공포증이 있어. 말투는 퉁명스러운 반말."
            data-testid="draft-description"
          />
          <div style={{ display: 'flex', gap: 8 }}>
            <select
              className="select"
              value={draftWorld}
              onChange={(e) => setDraftWorld(e.target.value)}
              style={{ flex: 1 }}
              aria-label="초안 세계관 (선택)"
            >
              <option value="">세계관 자동 추천</option>
              {worlds.map((w) => (
                <option key={w.slug} value={w.slug}>
                  {w.emoji} {w.name}
                </option>
              ))}
            </select>
            <button className="btn btn-primary" onClick={() => void runDraft()} disabled={drafting} data-testid="draft-button">
              {drafting ? (
                <>
                  <span className="spinner" style={{ width: 15, height: 15, borderWidth: 2 }} /> 생성 중…
                </>
              ) : (
                <>
                  <IconSparkle size={16} /> AI 초안 생성
                </>
              )}
            </button>
          </div>
        </div>
        {draftReasoning && (
          <div className="draft-reasoning" data-testid="draft-reasoning">
            {draftReasoning}
          </div>
        )}
      </div>

      {/* ─────────────── 1. 기본 정보 ─────────────── */}
      <div className="form-section">
        <div className="form-section-title">
          <span className="num">1</span> 기본 정보
          {editingId && <span className="badge badge-accent" style={{ marginLeft: 8 }}>수정 모드</span>}
        </div>
        <div className="card create-card">
          <div className="form-grid">
            <div className="form-row-2">
              <div className="field">
                <label className="field-label" htmlFor="cf-name">
                  이름 <small>필수 · 30자 이하</small>
                </label>
                <input
                  id="cf-name"
                  className="input"
                  value={form.name}
                  onChange={(e) => set('name', e.target.value)}
                  placeholder="예: 한서윤"
                  maxLength={30}
                  data-testid="cf-name"
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="cf-age">
                  나이
                </label>
                <input id="cf-age" className="input" value={form.age} onChange={(e) => set('age', e.target.value)} placeholder="17" maxLength={20} data-testid="cf-age" />
              </div>
            </div>
            <div className="form-row-2">
              <div className="field">
                <label className="field-label" htmlFor="cf-gender">
                  성별
                </label>
                <select id="cf-gender" className="select" value={form.gender} onChange={(e) => set('gender', e.target.value)} data-testid="cf-gender">
                  <option>여성</option>
                  <option>남성</option>
                  <option>기타</option>
                </select>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="cf-job">
                  직업
                </label>
                <input id="cf-job" className="input" value={form.occupation} onChange={(e) => set('occupation', e.target.value)} placeholder="고등학생 · 반장" maxLength={120} data-testid="cf-job" />
              </div>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="cf-world">
                세계관 <small>세계관마다 기억이 독립 저장됩니다</small>
              </label>
              <select
                id="cf-world"
                className="select"
                value={form.worldSlug}
                onChange={(e) => {
                  set('worldSlug', e.target.value);
                  const w = worlds.find((x) => x.slug === e.target.value);
                  if (w) set('color', w.accent);
                }}
                data-testid="cf-world"
              >
                {worlds.map((w) => (
                  <option key={w.slug} value={w.slug}>
                    {w.emoji} {w.name} — {w.tagline}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="cf-tagline">
                한 줄 소개 <small>{form.tagline.length}/120</small>
              </label>
              <input id="cf-tagline" className="input" value={form.tagline} onChange={(e) => set('tagline', e.target.value)} placeholder="까칠한 반장, 사실은 누구보다 다정해" maxLength={120} data-testid="cf-tagline" />
            </div>
            <div className="form-row-2">
              <div className="field">
                <label className="field-label" htmlFor="cf-tags">
                  태그 <small>쉼표 구분 · 최대 8개</small>
                </label>
                <input id="cf-tags" className="input" value={form.tags} onChange={(e) => set('tags', e.target.value)} placeholder="학원물, 츤데레, 반장" data-testid="cf-tags" />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="cf-color">
                  대표 색상
                </label>
                <input id="cf-color" className="input" type="color" value={form.color} onChange={(e) => set('color', e.target.value)} style={{ padding: 4, height: 44 }} />
              </div>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="cf-greeting">
                첫 인사 <small>행동 묘사는 *별표*로 · 400자 이하</small>
              </label>
              <input id="cf-greeting" className="input" value={form.greeting} onChange={(e) => set('greeting', e.target.value)} placeholder="*팔짱을 끼고* …뭐야, 전학생?" maxLength={400} data-testid="cf-greeting" />
            </div>

            {/* 공개 / 비공개 설정 */}
            <button type="button" className="switch-row" onClick={togglePublic} data-testid="cf-public-toggle">
              <span>
                🌐 공개 캐릭터로 등록 <small style={{ color: 'var(--muted)' }}>{isGuest ? '🔒 로그인 후 가능 · 비공개로 저장돼요' : '탐색 탭에 노출 · 끄면 나만 볼 수 있어요'}</small>
              </span>
              <span className={cx('switch', !isGuest && form.isPublic && 'on')} />
            </button>

            {editingId && editingShareCode && (
              <div className="share-box" data-testid="share-box">
                <div className="share-head">
                  🔗 캐릭터 공유 링크 <span className={cx('badge', editingPublic ? 'badge-new' : 'badge-soft')}>{editingPublic ? '🌐 공개' : '🔒 비공개'}</span>
                </div>
                <div className="share-row">
                  <input className="input" readOnly value={`${window.location.origin}/?c=${editingShareCode}`} data-testid="share-link-input" onFocus={(e) => e.target.select()} />
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => void copyShareLink(editingShareCode)} data-testid="copy-share-link">
                    복사
                  </button>
                </div>
                <p className="field-hint">
                  공유 코드 <b>{editingShareCode}</b> · {editingPublic ? '링크를 받은 누구나 이 캐릭터를 열고 대화할 수 있어요.' : '비공개 캐릭터의 링크는 내가 로그인한 상태에서만 열려요.'}
                </p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ─────────────── 2. 외형 · 이미지 일관성 ─────────────── */}
      <div className="form-section" data-testid="appearance-section">
        <div className="form-section-title">
          <span className="num">2</span> 외형 · 이미지 일관성 메타
        </div>
        <div className="card create-card">
          <div className="form-grid">
            <div className="image-studio">
              <div className="image-preview">
                <Portrait name={form.name || '?'} imageUrl={form.imageUrl || null} color={form.color} className="image-preview-img" />
              </div>
              <div className="image-controls">
                <div className="field-label">
                  프로필 이미지 <small>업로드는 서버 uploads/ 에 저장 (최대 1024px WebP/JPEG · 2.5MB)</small>
                </div>
                <div className="image-btn-row">
                  <input
                    ref={imageFileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    style={{ display: 'none' }}
                    onChange={(e) => void onPickImage(e.target.files?.[0] ?? null)}
                    data-testid="cf-image-file"
                  />
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => imageFileRef.current?.click()} disabled={uploading} data-testid="cf-image-upload">
                    {uploading ? (
                      <>
                        <span className="spinner" style={{ width: 13, height: 13, borderWidth: 2 }} /> 업로드 중…
                      </>
                    ) : (
                      <>
                        <IconUpload size={14} /> 이미지 업로드
                      </>
                    )}
                  </button>
                  {form.imageUrl && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => { set('imageUrl', ''); setUploadMsg(null); }} data-testid="cf-image-clear">
                      <IconClose size={13} /> 그라디언트로 되돌리기
                    </button>
                  )}
                </div>
                {uploadMsg && (
                  <div className="upload-msg" data-testid="image-upload-status">
                    ✅ {uploadMsg}
                  </div>
                )}
                <div className="preset-grid" data-testid="image-presets">
                  {IMAGE_PRESETS.map((p) => (
                    <button
                      key={p.name}
                      type="button"
                      className={cx('image-preset', form.imageUrl === p.url && 'active')}
                      onClick={() => { set('imageUrl', p.url); setUploadMsg(null); }}
                      data-testid={`image-preset-${p.name}`}
                    >
                      <img src={p.url} alt={p.label} loading="lazy" />
                      <span>{p.label}</span>
                    </button>
                  ))}
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="cf-image">
                    또는 이미지 URL <small>/characters/… · /uploads/… · https://…</small>
                  </label>
                  <input id="cf-image" className="input" value={form.imageUrl} onChange={(e) => set('imageUrl', e.target.value)} placeholder="https://… 또는 /characters/seoyun.webp" data-testid="cf-image" />
                </div>
              </div>
            </div>

            {/* 헤어 · 배경 · 자세 슬롯 */}
            <div className="slot-block">
              <div className="field">
                <label className="field-label" htmlFor="cf-hair">
                  헤어 슬롯
                </label>
                <input id="cf-hair" className="input" value={form.hair} onChange={(e) => set('hair', e.target.value)} placeholder="흑발 단발머리" maxLength={80} data-testid="cf-hair" />
                <div className="preset-chips">
                  {HAIR_PRESETS.map((h) => (
                    <button key={h} type="button" className={cx('tag-chip', form.hair === h && 'active')} onClick={() => set('hair', h)}>
                      {h}
                    </button>
                  ))}
                </div>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="cf-bg">
                  배경 슬롯
                </label>
                <input id="cf-bg" className="input" value={form.bgSetting} onChange={(e) => set('bgSetting', e.target.value)} placeholder="교실 창가" maxLength={120} data-testid="cf-bg" />
                <div className="preset-chips">
                  {BACKGROUND_PRESETS.map((b) => (
                    <button key={b} type="button" className={cx('tag-chip', form.bgSetting === b && 'active')} onClick={() => set('bgSetting', b)}>
                      {b}
                    </button>
                  ))}
                </div>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="cf-pose">
                  자세 슬롯
                </label>
                <input id="cf-pose" className="input" value={form.pose} onChange={(e) => set('pose', e.target.value)} placeholder="자연스럽게 서 있기" maxLength={80} data-testid="cf-pose" />
                <div className="preset-chips">
                  {POSE_PRESETS.map((p) => (
                    <button key={p} type="button" className={cx('tag-chip', form.pose === p && 'active')} onClick={() => set('pose', p)}>
                      {p}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* 표정 슬롯 */}
            <div className="slot-block" data-testid="expression-slots">
              <div className="slot-head">
                <span className="field-label">
                  표정 슬롯 <small>{form.expressions.length}/12 · 외부 이미지 API 연결 시 표정별 변형 이미지 슬롯으로 사용</small>
                </span>
              </div>
              <div className="preset-chips">
                {EXPRESSION_PRESETS.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    className={cx('tag-chip', form.expressions.some((e) => e.label === p.label) && 'active')}
                    onClick={() => addExpressionPreset(p)}
                    data-testid={`expr-preset-${p.name}`}
                  >
                    + {p.label}
                  </button>
                ))}
              </div>
              {form.expressions.length > 0 && (
                <div className="slot-list">
                  {form.expressions.map((ex, idx) => (
                    <div className="slot-row" key={`${ex.name}-${idx}`} data-testid={`expr-row-${idx}`}>
                      <input className="input slot-input" value={ex.label} onChange={(e) => updateExpression(idx, { label: e.target.value })} placeholder="표정 이름" maxLength={40} />
                      <input className="input slot-input" value={ex.prompt ?? ''} onChange={(e) => updateExpression(idx, { prompt: e.target.value })} placeholder="이미지 프롬프트 메모 (선택)" maxLength={300} data-testid={`expr-prompt-${idx}`} />
                      <button type="button" className="mem-icon-btn danger" onClick={() => removeExpression(idx)} aria-label="표정 슬롯 삭제">
                        <IconTrash size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 복장 슬롯 */}
            <div className="slot-block" data-testid="outfit-slots">
              <div className="slot-head">
                <span className="field-label">
                  복장 슬롯 <small>{form.outfits.length}/12 · 시즌 태그로 계절별 의상 연결</small>
                </span>
              </div>
              <div className="preset-chips">
                {OUTFIT_PRESETS.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    className={cx('tag-chip', form.outfits.some((o) => o.name === p.name) && 'active')}
                    onClick={() => addOutfitPreset(p)}
                    data-testid={`outfit-preset-${p.name}`}
                  >
                    + {p.name}
                  </button>
                ))}
              </div>
              {form.outfits.length > 0 && (
                <div className="slot-list">
                  {form.outfits.map((o, idx) => (
                    <div className="slot-row outfit-row" key={`${o.name}-${idx}`} data-testid={`outfit-row-${idx}`}>
                      <input className="input slot-input" value={o.name} onChange={(e) => updateOutfit(idx, { name: e.target.value })} placeholder="복장 이름" maxLength={40} />
                      <input className="input slot-input" value={o.description} onChange={(e) => updateOutfit(idx, { description: e.target.value })} placeholder="설명" maxLength={300} />
                      <select className="select slot-season" value={o.season ?? ''} onChange={(e) => updateOutfit(idx, { season: e.target.value || undefined })} aria-label="시즌 태그">
                        <option value="">공통</option>
                        <option>봄</option>
                        <option>여름</option>
                        <option>가을</option>
                        <option>겨울</option>
                      </select>
                      <button type="button" className="mem-icon-btn danger" onClick={() => removeOutfit(idx)} aria-label="복장 슬롯 삭제">
                        <IconTrash size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 계절별 의상 */}
            <div className="slot-block" data-testid="seasonal-outfits">
              <span className="field-label">
                계절별 의상 슬롯 <small>봄·여름·가을·겨울</small>
              </span>
              <div className="season-grid">
                {SEASON_FIELDS.map(({ key, field }) => (
                  <div className="field" key={key}>
                    <label className="field-label" htmlFor={`cf-season-${key}`}>
                      {SEASON_LABEL[key]}
                    </label>
                    <input
                      id={`cf-season-${key}`}
                      className="input"
                      value={String(form[field] ?? '')}
                      onChange={(e) => set(field, e.target.value as never)}
                      placeholder={key === 'spring' ? '벚꽃색 니트' : key === 'summer' ? '반소매 교복' : key === 'autumn' ? '가을 재킷' : '울 코트와 목도리'}
                      maxLength={120}
                      data-testid={`cf-season-${key}`}
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="prompt-box" data-testid="image-prompt-box">
              <div className="prompt-head">
                <IconSparkle size={15} /> 외형 일관성 프롬프트 <span className="badge badge-soft">외부 이미지 API 확장 대비</span>
              </div>
              <p className="prompt-text">{imagePrompt}</p>
              <p className="field-hint">
                외부 이미지 생성 API(ImageProvider)를 연결하면 이 프롬프트와 표정·복장 슬롯으로 변형 이미지를 생성해 저장합니다. 현재는
                프롬프트·슬롯 메타 저장과 프리셋 표시까지 실제 동작해요.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* ─────────────── 3. 성격 · 목소리 · 음성 설정 ─────────────── */}
      <div className="form-section" data-testid="voice-section">
        <div className="form-section-title">
          <span className="num">3</span> 성격 · 말투 · 음성 설정
        </div>
        <div className="card create-card">
          <div className="form-grid">
            <div className="field">
              <label className="field-label" htmlFor="cf-appearance">
                외모
              </label>
              <textarea id="cf-appearance" className="textarea" value={form.appearance} onChange={(e) => set('appearance', e.target.value)} placeholder="흑발 단발머리, 또렷한 눈매…" maxLength={600} data-testid="cf-appearance" />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="cf-personality">
                성격
              </label>
              <textarea id="cf-personality" className="textarea" value={form.personality} onChange={(e) => set('personality', e.target.value)} placeholder="겉은 까칠한 츤데레지만 속은 다정하고 책임감이 강하다." maxLength={600} data-testid="cf-personality" />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="cf-speech">
                말투
              </label>
              <textarea id="cf-speech" className="textarea" value={form.speechStyle} onChange={(e) => set('speechStyle', e.target.value)} placeholder="퉁명스러운 반말. '…바보야?' 같은 말버릇." maxLength={400} data-testid="cf-speech" />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="cf-voice">
                목소리 묘사 <small>14필드 · 200자 이하</small>
              </label>
              <input id="cf-voice" className="input" value={form.voice} onChange={(e) => set('voice', e.target.value)} placeholder="맑고 또렷한 소프라노 · 감정이 오르면 빨라짐" maxLength={200} data-testid="cf-voice" />
            </div>

            {/* 음성 설정 카드 */}
            <div className="voice-panel" data-testid="voice-panel">
              <div className="voice-panel-head">
                <span>
                  <IconSpeaker size={16} /> 음성 설정 <small>기기 Web Speech API · 미리듣기 실제 재생</small>
                </span>
                <button type="button" className="btn btn-primary btn-sm" onClick={previewVoice} data-testid="voice-preview">
                  <IconSpeaker size={14} /> 미리듣기
                </button>
              </div>

              <div className="form-row-2">
                <div className="field">
                  <label className="field-label" htmlFor="cf-voice-preset">
                    목소리 프리셋
                  </label>
                  <select id="cf-voice-preset" className="select" value={form.voicePreset} onChange={(e) => applyVoicePreset(e.target.value)} data-testid="cf-voice-preset">
                    <option value="">직접 설정</option>
                    {VOICE_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label} — {p.description}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="cf-voice-name">
                    기기 음성 <small>{sortedVoices.length > 0 ? `${sortedVoices.length}개 감지됨` : '이 기기는 기본 음성 사용'}</small>
                  </label>
                  <select id="cf-voice-name" className="select" value={form.voiceName} onChange={(e) => set('voiceName', e.target.value)} data-testid="cf-voice-name">
                    <option value="">자동 (한국어 기본 음성)</option>
                    {sortedVoices.map((v) => (
                      <option key={v.name} value={v.name}>
                        {v.name} ({v.lang})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="form-row-3">
                <div className="field">
                  <label className="field-label" htmlFor="cf-pitch">
                    음높이
                  </label>
                  <select id="cf-pitch" className="select" value={form.pitch} onChange={(e) => set('pitch', e.target.value)} data-testid="cf-pitch">
                    <option>높음</option>
                    <option>보통</option>
                    <option>낮음</option>
                  </select>
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="cf-timbre">
                    음색
                  </label>
                  <input id="cf-timbre" className="input" value={form.timbre} onChange={(e) => set('timbre', e.target.value)} placeholder="맑은 소프라노" maxLength={80} data-testid="cf-timbre" />
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="cf-speed">
                    말 속도 <small>{form.speed}</small>
                  </label>
                  <select id="cf-speed" className="select" value={form.speed} onChange={(e) => set('speed', e.target.value)} data-testid="cf-speed">
                    <option>빠름</option>
                    <option>보통</option>
                    <option>느림</option>
                  </select>
                </div>
              </div>

              <div className="field">
                <label className="field-label" htmlFor="cf-rate">
                  말하는 속도 <small>{form.rate.toFixed(2)}x · 0.7x ~ 1.4x</small>
                </label>
                <div className="range-row">
                  <span className="rate-edge">0.7x</span>
                  <input
                    id="cf-rate"
                    type="range"
                    min={0.7}
                    max={1.4}
                    step={0.05}
                    value={form.rate}
                    onChange={(e) => set('rate', Number(e.target.value))}
                    data-testid="cf-voice-rate"
                  />
                  <span className="rate-edge">1.4x</span>
                  <b data-testid="cf-voice-rate-value">{form.rate.toFixed(2)}x</b>
                </div>
              </div>

              <button type="button" className="switch-row" onClick={() => set('emotionVoice', !form.emotionVoice)} data-testid="cf-emotion-voice-toggle">
                <span>
                  🎭 감정별 음성 변화 <small style={{ color: 'var(--muted)' }}>기쁨·설렘은 조금 빠르고 높게, 슬픔·외로움은 느리고 낮게</small>
                </span>
                <span className={cx('switch', form.emotionVoice && 'on')} />
              </button>

              <p className="field-hint" style={{ marginTop: 8 }}>
                미리듣기는 첫 인사(또는 이름) 문장을 현재 기기의 웹 음성으로 실제 재생합니다. 외부 TTS(ElevenLabs 등)는 아직 연결 전이며
                VoiceProvider 확장 지점으로 남겨 두었습니다.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* ─────────────── 4. 서사와 관계 ─────────────── */}
      <div className="form-section">
        <div className="form-section-title">
          <span className="num">4</span> 서사와 관계
        </div>
        <div className="card create-card">
          <div className="form-grid">
            <div className="form-row-2">
              <div className="field">
                <label className="field-label" htmlFor="cf-family">
                  가족관계
                </label>
                <textarea id="cf-family" className="textarea" style={{ minHeight: 68 }} value={form.family} onChange={(e) => set('family', e.target.value)} placeholder="외동딸. 엄격한 교사 아버지와…" maxLength={400} data-testid="cf-family" />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="cf-hobbies">
                  취미
                </label>
                <textarea id="cf-hobbies" className="textarea" style={{ minHeight: 68 }} value={form.hobbies} onChange={(e) => set('hobbies', e.target.value)} placeholder="도서관에서 추리소설 읽기" maxLength={300} data-testid="cf-hobbies" />
              </div>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="cf-background">
                배경
              </label>
              <textarea id="cf-background" className="textarea" value={form.background} onChange={(e) => set('background', e.target.value)} placeholder="지난 가을 축제에서 실수한 뒤로…" maxLength={800} data-testid="cf-background" />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="cf-likes">
                호불호
              </label>
              <textarea id="cf-likes" className="textarea" value={form.likesDislikes} onChange={(e) => set('likesDislikes', e.target.value)} placeholder="좋아하는 것: 딸기우유 / 싫어하는 것: 거짓말" maxLength={400} data-testid="cf-likes" />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="cf-worldsetting">
                세계관 설명
              </label>
              <textarea id="cf-worldsetting" className="textarea" value={form.worldSetting} onChange={(e) => set('worldSetting', e.target.value)} placeholder={selectedWorld ? `${selectedWorld.name} — ${selectedWorld.description}` : '세계관 속 배경'} maxLength={500} data-testid="cf-worldsetting" />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="cf-relation">
                플레이어와의 관계
              </label>
              <textarea id="cf-relation" className="textarea" value={form.playerRelation} onChange={(e) => set('playerRelation', e.target.value)} placeholder="이번 주에 전학 온 같은 반 학생." maxLength={400} data-testid="cf-relation" />
            </div>
          </div>
        </div>
      </div>

      <div className="modal-actions" style={{ marginTop: 18 }}>
        {editingId && (
          <button className="btn btn-secondary" onClick={resetForm} disabled={saving}>
            취소
          </button>
        )}
        <button className="btn btn-primary" onClick={() => void submit()} disabled={saving} data-testid="save-character">
          {saving ? (
            <>
              <span className="spinner" style={{ width: 16, height: 16, borderWidth: 2 }} /> 저장 중…
            </>
          ) : (
            <>
              <IconPlus size={17} /> {editingId ? '수정 저장' : '캐릭터 만들기'}
            </>
          )}
        </button>
      </div>
      <p className="field-hint" style={{ textAlign: 'center', marginTop: 10 }}>
        저장하면 세계관 기억(세계관 설명·플레이어 관계)이 이 계정의 첫 기억으로 자동 등록되고, 홈 탐색·기억 관리·대화 탭에 즉시 반영됩니다.
      </p>

      {/* ─────────────── 내 캐릭터 목록 ─────────────── */}
      <div className="section-head" style={{ marginTop: 22 }}>
        <h2 className="section-title">
          내가 만든 캐릭터 <span className="count">{myCharacters.length}</span>
        </h2>
        <span className="section-link">
          <IconShield size={12} style={{ verticalAlign: -1 }} /> 내 계정 전용 · 비공개 포함
        </span>
      </div>
      {myCharacters.length === 0 ? (
        <div className="card" style={{ padding: '18px 16px', textAlign: 'center', fontSize: 12.5, color: 'var(--muted)' }} data-testid="my-char-empty">
          아직 직접 만든 캐릭터가 없어요. 위에서 첫 캐릭터를 만들어 보세요!
        </div>
      ) : (
        <div className="my-char-list" data-testid="my-char-list">
          {myCharacters.map((c) => (
            <div className="my-char-item" key={c.id} data-testid={`my-char-${c.id}`}>
              <Avatar name={c.name} imageUrl={c.imageUrl} color={c.color} size={40} />
              <div className="mc-body">
                <div className="mc-name">
                  {c.name}
                  <span className={cx('badge', c.isPublic ? 'badge-new' : 'badge-soft')} data-testid={`vis-${c.id}`}>
                    {c.isPublic ? '🌐 공개' : '🔒 비공개'}
                  </span>
                </div>
                <div className="mc-sub">
                  {c.world?.emoji} {c.world?.name} · {c.tagline || c.occupation}
                  {c.shareCode ? ` · ${c.shareCode}` : ''}
                </div>
              </div>
              <div className="mc-actions">
                <button className="mem-icon-btn" onClick={() => onOpenCharacter(c.id)} data-testid={`open-${c.id}`}>
                  프로필
                </button>
                <button className="mem-icon-btn" onClick={() => void startEdit(c.id)} data-testid={`edit-${c.id}`}>
                  <IconEdit size={13} /> 수정
                </button>
                <button className="mem-icon-btn" onClick={() => void duplicateCharacter(c.id)} disabled={busyDup === c.id} data-testid={`dup-${c.id}`}>
                  ⧉ {busyDup === c.id ? '복제 중…' : '복제'}
                </button>
                {c.shareCode && (
                  <button className="mem-icon-btn" onClick={() => void copyShareLink(c.shareCode!)} data-testid={`share-${c.id}`}>
                    🔗 공유
                  </button>
                )}
                {pendingDelete === c.id ? (
                  <>
                    <button className="mem-icon-btn danger" onClick={() => void removeCharacter(c.id)} data-testid={`confirm-del-${c.id}`}>
                    확인
                    </button>
                    <button className="mem-icon-btn" onClick={() => setPendingDelete(null)}>
                    취소
                    </button>
                  </>
                ) : (
                  <button className="mem-icon-btn danger" onClick={() => setPendingDelete(c.id)} data-testid={`del-${c.id}`} aria-label="삭제">
                    <IconTrash size={13} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
