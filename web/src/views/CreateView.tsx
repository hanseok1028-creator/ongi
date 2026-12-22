import { useEffect, useMemo, useState } from 'react';
import type { AIMeta, Character, CharacterCreateRequest, World } from '@ai-roleplay/shared';
import { api } from '../api';
import { Avatar } from '../components/Avatar';
import { IconEdit, IconPlus, IconSparkle, IconTrash } from '../components/icons';
import { cx } from '../utils';

interface Props {
  worlds: World[];
  aiMeta: AIMeta | null;
  editCharacterId?: string;
  onOpenCharacter: (id: string) => void;
  onEditHandled?: () => void;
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
}

const EMPTY_FORM: FormState = {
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
};

export function CreateView({ worlds, aiMeta, editCharacterId, onOpenCharacter, onEditHandled }: Props) {
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftDesc, setDraftDesc] = useState('');
  const [draftWorld, setDraftWorld] = useState('');
  const [drafting, setDrafting] = useState(false);
  const [draftReasoning, setDraftReasoning] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [myCharacters, setMyCharacters] = useState<Character[]>([]);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);

  const flash = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 2400);
  };

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) => setForm((f) => ({ ...f, [key]: value }));

  const loadMyCharacters = async () => {
    try {
      const res = await api.characters({ sort: 'recent' });
      setMyCharacters(res.characters.filter((c) => c.ownerId != null));
    } catch {
      /* 내 캐릭터 목록은 실패해도 제작 폼은 사용 가능 */
    }
  };

  useEffect(() => {
    void loadMyCharacters();
  }, []);

  useEffect(() => {
    if (!editCharacterId) return;
    (async () => {
      try {
        const detail = await api.character(editCharacterId);
        const c = detail.character;
        setEditingId(c.id);
        setForm({
          name: c.name,
          age: c.age,
          gender: c.gender,
          occupation: c.occupation,
          worldSlug: detail.world.slug,
          tagline: c.tagline,
          tags: c.tags.join(', '),
          greeting: c.greeting,
          imageUrl: c.imageUrl ?? '',
          color: c.color,
          appearance: c.appearance,
          personality: c.personality,
          speechStyle: c.speechStyle,
          voice: c.voice,
          pitch: c.voiceSettings?.pitch ?? '보통',
          speed: c.voiceSettings?.speed ?? '보통',
          timbre: c.voiceSettings?.timbre ?? '',
          family: c.family,
          background: c.background,
          hobbies: c.hobbies,
          likesDislikes: c.likesDislikes,
          worldSetting: c.worldSetting,
          playerRelation: c.playerRelation,
          isPublic: c.isPublic,
        });
        onEditHandled?.();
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
    setForm(EMPTY_FORM);
    setEditingId(null);
    setDraftReasoning(null);
    setDraftDesc('');
    setDraftWorld('');
    setError(null);
  };

  const startEdit = async (id: string) => {
    try {
      const detail = await api.character(id);
      const c = detail.character;
      setEditingId(c.id);
      setForm({
        name: c.name,
        age: c.age,
        gender: c.gender,
        occupation: c.occupation,
        worldSlug: detail.world.slug,
        tagline: c.tagline,
        tags: c.tags.join(', '),
        greeting: c.greeting,
        imageUrl: c.imageUrl ?? '',
        color: c.color,
        appearance: c.appearance,
        personality: c.personality,
        speechStyle: c.speechStyle,
        voice: c.voice,
        pitch: c.voiceSettings?.pitch ?? '보통',
        speed: c.voiceSettings?.speed ?? '보통',
        timbre: c.voiceSettings?.timbre ?? '',
        family: c.family,
        background: c.background,
        hobbies: c.hobbies,
        likesDislikes: c.likesDislikes,
        worldSetting: c.worldSetting,
        playerRelation: c.playerRelation,
        isPublic: c.isPublic,
      });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      flash((e as Error).message);
    }
  };

  const submit = async () => {
    if (!form.name.trim()) {
      setError('캐릭터 이름을 입력해 주세요.');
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
      voiceSettings: { pitch: form.pitch, speed: form.speed, timbre: form.timbre.trim(), sampleLine: form.greeting.trim() },
      isPublic: form.isPublic,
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
          <h1 className="page-title">캐릭터 제작</h1>
          <p className="page-sub">14개 필드를 직접 채우거나, 한 줄 설명으로 AI 초안을 만드세요.</p>
        </div>
        {editingId && (
          <button className="btn btn-ghost btn-sm" onClick={resetForm}>
            새로 만들기
          </button>
        )}
      </header>

      {error && <div className="error-banner">{error}</div>}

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

      <div className="form-section">
        <div className="form-section-title">
          <span className="num">1</span> 기본 정보
        </div>
        <div className="card create-card">
          <div className="form-grid">
            <div className="form-row-2">
              <div className="field">
                <label className="field-label" htmlFor="cf-name">
                  이름 <small>필수</small>
                </label>
                <input id="cf-name" className="input" value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="예: 한서윤" data-testid="cf-name" />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="cf-age">
                  나이
                </label>
                <input id="cf-age" className="input" value={form.age} onChange={(e) => set('age', e.target.value)} placeholder="17" data-testid="cf-age" />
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
                <input id="cf-job" className="input" value={form.occupation} onChange={(e) => set('occupation', e.target.value)} placeholder="고등학생 · 반장" data-testid="cf-job" />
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
                한 줄 소개
              </label>
              <input id="cf-tagline" className="input" value={form.tagline} onChange={(e) => set('tagline', e.target.value)} placeholder="까칠한 반장, 사실은 누구보다 다정해" data-testid="cf-tagline" />
            </div>
            <div className="form-row-2">
              <div className="field">
                <label className="field-label" htmlFor="cf-tags">
                  태그 <small>쉼표 구분</small>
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
                첫 인사 <small>행동 묘사는 *별표*로</small>
              </label>
              <input id="cf-greeting" className="input" value={form.greeting} onChange={(e) => set('greeting', e.target.value)} placeholder="*팔짱을 끼고* …뭐야, 전학생?" data-testid="cf-greeting" />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="cf-image">
                대표 이미지 URL <small>선택 · 비워 두면 그라디언트 아바타</small>
              </label>
              <input id="cf-image" className="input" value={form.imageUrl} onChange={(e) => set('imageUrl', e.target.value)} placeholder="https://… 또는 /characters/seoyun.webp" data-testid="cf-image" />
            </div>
          </div>
        </div>
      </div>

      <div className="form-section">
        <div className="form-section-title">
          <span className="num">2</span> 외형 · 성격 · 목소리
        </div>
        <div className="card create-card">
          <div className="form-grid">
            <div className="field">
              <label className="field-label" htmlFor="cf-appearance">
                외모
              </label>
              <textarea id="cf-appearance" className="textarea" value={form.appearance} onChange={(e) => set('appearance', e.target.value)} placeholder="흑발 단발머리, 또렷한 눈매…" data-testid="cf-appearance" />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="cf-personality">
                성격
              </label>
              <textarea id="cf-personality" className="textarea" value={form.personality} onChange={(e) => set('personality', e.target.value)} placeholder="겉은 까칠한 츤데레지만 속은 다정하고 책임감이 강하다." data-testid="cf-personality" />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="cf-speech">
                말투
              </label>
              <textarea id="cf-speech" className="textarea" value={form.speechStyle} onChange={(e) => set('speechStyle', e.target.value)} placeholder="퉁명스러운 반말. '…바보야?' 같은 말버릇." data-testid="cf-speech" />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="cf-voice">
                목소리
              </label>
              <input id="cf-voice" className="input" value={form.voice} onChange={(e) => set('voice', e.target.value)} placeholder="맑고 또렷한 소프라노 · 감정이 오르면 빨라짐" data-testid="cf-voice" />
            </div>
            <div className="form-row-3">
              <div className="field">
                <label className="field-label" htmlFor="cf-pitch">
                  음높이
                </label>
                <select id="cf-pitch" className="select" value={form.pitch} onChange={(e) => set('pitch', e.target.value)}>
                  <option>높음</option>
                  <option>보통</option>
                  <option>낮음</option>
                </select>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="cf-speed">
                  말 속도
                </label>
                <select id="cf-speed" className="select" value={form.speed} onChange={(e) => set('speed', e.target.value)}>
                  <option>빠름</option>
                  <option>보통</option>
                  <option>느림</option>
                </select>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="cf-timbre">
                  음색
                </label>
                <input id="cf-timbre" className="input" value={form.timbre} onChange={(e) => set('timbre', e.target.value)} placeholder="맑은 소프라노" />
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="form-section">
        <div className="form-section-title">
          <span className="num">3</span> 서사와 관계
        </div>
        <div className="card create-card">
          <div className="form-grid">
            <div className="form-row-2">
              <div className="field">
                <label className="field-label" htmlFor="cf-family">
                  가족관계
                </label>
                <textarea id="cf-family" className="textarea" style={{ minHeight: 68 }} value={form.family} onChange={(e) => set('family', e.target.value)} placeholder="외동딸. 엄격한 교사 아버지와…" data-testid="cf-family" />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="cf-hobbies">
                  취미
                </label>
                <textarea id="cf-hobbies" className="textarea" style={{ minHeight: 68 }} value={form.hobbies} onChange={(e) => set('hobbies', e.target.value)} placeholder="도서관에서 추리소설 읽기" data-testid="cf-hobbies" />
              </div>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="cf-background">
                배경
              </label>
              <textarea id="cf-background" className="textarea" value={form.background} onChange={(e) => set('background', e.target.value)} placeholder="지난 가을 축제에서 실수한 뒤로…" data-testid="cf-background" />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="cf-likes">
                호불호
              </label>
              <textarea id="cf-likes" className="textarea" value={form.likesDislikes} onChange={(e) => set('likesDislikes', e.target.value)} placeholder="좋아하는 것: 딸기우유 / 싫어하는 것: 거짓말" data-testid="cf-likes" />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="cf-worldsetting">
                세계관 설명
              </label>
              <textarea id="cf-worldsetting" className="textarea" value={form.worldSetting} onChange={(e) => set('worldSetting', e.target.value)} placeholder={selectedWorld ? `${selectedWorld.name} — ${selectedWorld.description}` : '세계관 속 배경'} data-testid="cf-worldsetting" />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="cf-relation">
                플레이어와의 관계
              </label>
              <textarea id="cf-relation" className="textarea" value={form.playerRelation} onChange={(e) => set('playerRelation', e.target.value)} placeholder="이번 주에 전학 온 같은 반 학생." data-testid="cf-relation" />
            </div>
            <button type="button" className="switch-row" onClick={() => set('isPublic', !form.isPublic)}>
              <span>🌐 공개 캐릭터로 등록 (탐색 탭에 노출)</span>
              <span className={cx('switch', form.isPublic && 'on')} />
            </button>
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
        저장하면 세계관 기억(세계관 설명·플레이어 관계)이 자동으로 첫 기억으로 등록됩니다.
      </p>

      <div className="section-head">
        <h2 className="section-title">
          내가 만든 캐릭터 <span className="count">{myCharacters.length}</span>
        </h2>
      </div>
      {myCharacters.length === 0 ? (
        <div className="card" style={{ padding: '18px 16px', textAlign: 'center', fontSize: 12.5, color: 'var(--muted)' }}>
          아직 직접 만든 캐릭터가 없어요. 위에서 첫 캐릭터를 만들어 보세요!
        </div>
      ) : (
        <div className="my-char-list">
          {myCharacters.map((c) => (
            <div className="my-char-item" key={c.id}>
              <Avatar name={c.name} imageUrl={c.imageUrl} color={c.color} size={40} />
              <div className="mc-body">
                <div className="mc-name">{c.name}</div>
                <div className="mc-sub">
                  {c.world?.emoji} {c.world?.name} · {c.tagline || c.occupation}
                </div>
              </div>
              <button className="mem-icon-btn" onClick={() => onOpenCharacter(c.id)}>
                프로필
              </button>
              <button className="mem-icon-btn" onClick={() => void startEdit(c.id)}>
                <IconEdit size={13} /> 수정
              </button>
              {pendingDelete === c.id ? (
                <>
                  <button className="mem-icon-btn danger" onClick={() => void removeCharacter(c.id)}>
                    확인
                  </button>
                  <button className="mem-icon-btn" onClick={() => setPendingDelete(null)}>
                    취소
                  </button>
                </>
              ) : (
                <button className="mem-icon-btn danger" onClick={() => setPendingDelete(c.id)}>
                  <IconTrash size={13} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
