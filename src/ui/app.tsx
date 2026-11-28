import { render } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { Color, COLORS, DEFAULT_RULES, Difficulty, GameConfig, HouseRules, Personality, PlayerConfig, FINISH } from '../core';
import { PERSONALITY_LABEL } from '../ai/bot';
import { COLOR_LABEL, Game, UIState } from '../game/game';
import { Settings, saveSettings } from '../game/settings';
import { metrics } from '../game/metrics';
import { AMBIANCES, AmbianceId } from '../render/ambiance';
import { PIGMENTS } from '../render/textures';
import { haptics } from '../platform/device';
import { arSupported, startAR, ARSession } from '../render/ar';
import { cachedMenuPhoto, photoSupported, renderMenuPhoto, renderPhoto } from '../render/photo';
import { INVITE_PARAM, inviteUrl, readInvite, withoutInvite } from '../net/invite';

type Screen = 'home' | 'setup' | 'online' | 'settings' | 'game';

interface Props {
  game: Game;
  settings: Settings;
  onSettings: (s: Settings) => void;
}

const PERSONALITIES: Personality[] = ['prudent', 'agressif', 'rancunier', 'opportuniste'];
const DIFFICULTIES: Difficulty[] = ['facile', 'normal', 'difficile'];
const DIFF_LABEL: Record<Difficulty, string> = { facile: 'Facile', normal: 'Normal', difficile: 'Difficile' };

type SeatKind = 'off' | 'human' | 'bot';
interface Seat {
  kind: SeatKind;
  name: string;
  personality: Personality;
  difficulty: Difficulty;
}

function defaultSeats(local: boolean, name: string): Record<Color, Seat> {
  const s = (kind: SeatKind, n: string, p: Personality): Seat => ({ kind, name: n, personality: p, difficulty: 'normal' });
  return local
    ? { red: s('human', 'Joueur 1', 'prudent'), green: s('human', 'Joueur 2', 'agressif'), yellow: s('off', 'Joueur 3', 'rancunier'), blue: s('off', 'Joueur 4', 'opportuniste') }
    : { blue: s('human', name, 'prudent'), red: s('bot', 'Prudent', 'prudent'), green: s('bot', 'Agressif', 'agressif'), yellow: s('bot', 'Rancunier', 'rancunier') };
}

function Toggle(p: { label: string; value: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label class="toggle">
      <span>
        {p.label}
        {p.hint && <small>{p.hint}</small>}
      </span>
      <input type="checkbox" checked={p.value} onChange={(e) => p.onChange((e.target as HTMLInputElement).checked)} />
      <i />
    </label>
  );
}

function Segmented<T extends string>(p: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div class="seg">
      {p.options.map(([v, l]) => (
        <button class={v === p.value ? 'on' : ''} onClick={() => p.onChange(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}

function RulesEditor(p: { rules: HouseRules; onChange: (r: HouseRules) => void }) {
  const r = p.rules;
  const set = (k: Partial<HouseRules>) => p.onChange({ ...r, ...k });
  return (
    <div class="group">
      <h3>Règles maison</h3>
      <Toggle label="Sortir aussi avec un 1" value={r.exitValues.includes(1)} onChange={(v) => set({ exitValues: v ? [1, 6] : [6] })} />
      <Toggle label="Trois 6 de suite font perdre le tour" value={r.threeSixesLoseTurn} onChange={(v) => set({ threeSixesLoseTurn: v })} />
      <Toggle label="Capture obligatoire" value={r.mandatoryCapture} onChange={(v) => set({ mandatoryCapture: v })} />
      <Toggle label="Rejouer après une capture" value={r.extraTurnOnCapture} onChange={(v) => set({ extraTurnOnCapture: v })} />
      <Toggle label="Arrivée au compte exact" value={r.exactFinish} onChange={(v) => set({ exactFinish: v })} />
      <Toggle label="Jouer jusqu’au classement complet" value={r.playToEnd} onChange={(v) => set({ playToEnd: v })} />
      <Toggle label="Mode adresse" hint="Le dé est lancé sur le plateau et peut bousculer les pions : un pion poussé recule d’une case." value={r.skillMode} onChange={(v) => set({ skillMode: v })} />
    </div>
  );
}

// ---------------------------------------------------------------- écrans

function Home(p: { game: Game; go: (s: Screen) => void; setLocal: (l: boolean) => void; quick: boolean; setQuick: (q: boolean) => void; onResume: () => void }) {
  const save = p.game.hasSave();
  const online = p.game.onlineSession();
  return (
    <div class="panel home">
      <div class="logo">
        <span style={{ background: PIGMENTS.red }} />
        <span style={{ background: PIGMENTS.green }} />
        <span style={{ background: PIGMENTS.blue }} />
        <span style={{ background: PIGMENTS.yellow }} />
      </div>
      <h1>Ludo</h1>
      <p class="sub">Un vrai plateau, sur votre table.</p>
      <div class="actions">
        {online && (
          <button class="primary" onClick={() => (void p.game.connectOnline({ kind: 'rejoin', ...online }), p.go('online'))}>
            Revenir à la partie en ligne
          </button>
        )}
        {save && (
          <button class={online ? '' : 'primary'} onClick={p.onResume}>
            Reprendre la partie
          </button>
        )}
        <button class={save || online ? '' : 'primary'} onClick={() => (p.setLocal(false), p.go('setup'))}>
          Jouer contre des bots
        </button>
        <button onClick={() => (p.setLocal(true), p.go('setup'))}>Passe-et-joue</button>
        <button onClick={() => p.go('online')}>En ligne</button>
        <Toggle label="Partie rapide" hint="2 pions par joueur, environ 10 minutes" value={p.quick} onChange={p.setQuick} />
        <button class="ghost" onClick={() => p.go('settings')}>
          Réglages
        </button>
      </div>
    </div>
  );
}

function Setup(p: { local: boolean; quick: boolean; settings: Settings; onSettings: (s: Settings) => void; onStart: (cfg: GameConfig) => void; back: () => void }) {
  const [seats, setSeats] = useState(() => defaultSeats(p.local, p.settings.playerName));
  const [rules, setRules] = useState<HouseRules>({ ...DEFAULT_RULES });
  const [quick, setQuick] = useState(p.quick);
  const update = (c: Color, s: Partial<Seat>) => setSeats({ ...seats, [c]: { ...seats[c], ...s } });
  const active = COLORS.filter((c) => seats[c].kind !== 'off');
  const humans = active.filter((c) => seats[c].kind === 'human');
  const valid = active.length >= 2 && humans.length >= 1;
  const start = () => {
    const players: PlayerConfig[] = active.map((c) => ({
      color: c,
      name: seats[c].kind === 'bot' ? `${PERSONALITY_LABEL[seats[c].personality]}` : seats[c].name || COLOR_LABEL[c],
      kind: seats[c].kind as 'human' | 'bot',
      bot: seats[c].kind === 'bot' ? { personality: seats[c].personality, difficulty: seats[c].difficulty } : undefined,
    }));
    p.onStart({ players, pawnsPerPlayer: quick ? 2 : 4, rules });
  };
  return (
    <div class="panel scroll">
      <header>
        <button class="icon" onClick={p.back} aria-label="Retour">
          ‹
        </button>
        <h2>{p.local ? 'Passe-et-joue' : 'Contre des bots'}</h2>
      </header>
      <div class="group">
        <h3>Joueurs</h3>
        {COLORS.map((c) => (
          <div class="seat">
            <span class="dot" style={{ background: PIGMENTS[c] }} />
            <Segmented
              value={seats[c].kind}
              options={p.local ? [['off', 'Absent'], ['human', 'Humain'], ['bot', 'Bot']] : [['off', 'Absent'], ['human', 'Vous'], ['bot', 'Bot']]}
              onChange={(k) => {
                if (!p.local && k === 'human') {
                  // Un seul humain en solo.
                  const next = { ...seats };
                  for (const o of COLORS) if (next[o].kind === 'human') next[o] = { ...next[o], kind: 'bot' };
                  next[c] = { ...next[c], kind: 'human', name: p.settings.playerName };
                  setSeats(next);
                } else update(c, { kind: k });
              }}
            />
            {seats[c].kind === 'bot' && (
              <div class="botopts">
                <select value={seats[c].personality} onChange={(e) => update(c, { personality: (e.target as HTMLSelectElement).value as Personality })}>
                  {PERSONALITIES.map((x) => (
                    <option value={x}>{PERSONALITY_LABEL[x]}</option>
                  ))}
                </select>
                <select value={seats[c].difficulty} onChange={(e) => update(c, { difficulty: (e.target as HTMLSelectElement).value as Difficulty })}>
                  {DIFFICULTIES.map((x) => (
                    <option value={x}>{DIFF_LABEL[x]}</option>
                  ))}
                </select>
              </div>
            )}
            {seats[c].kind === 'human' && p.local && (
              <input class="name" value={seats[c].name} maxLength={14} onInput={(e) => update(c, { name: (e.target as HTMLInputElement).value })} />
            )}
          </div>
        ))}
      </div>
      <div class="group">
        <Toggle label="Partie rapide (2 pions)" value={quick} onChange={setQuick} />
        {p.local && (
          <Toggle
            label="Mode à plat"
            hint="Téléphone posé au centre de la table, vue de dessus : chacun lance depuis son coin."
            value={p.settings.flatMode}
            onChange={(v) => p.onSettings({ ...p.settings, flatMode: v })}
          />
        )}
        <label class="row">
          Ambiance
          <select value={p.settings.ambiance} onChange={(e) => p.onSettings({ ...p.settings, ambiance: (e.target as HTMLSelectElement).value as AmbianceId })}>
            {Object.values(AMBIANCES).map((a) => (
              <option value={a.id}>{a.label}</option>
            ))}
          </select>
        </label>
      </div>
      <RulesEditor rules={rules} onChange={setRules} />
      <div class="sticky">
        <button class="primary" disabled={!valid} onClick={start}>
          {valid ? 'Commencer' : 'Au moins 2 joueurs dont 1 humain'}
        </button>
      </div>
    </div>
  );
}

function Online(p: { game: Game; ui: UIState; settings: Settings; onSettings: (s: Settings) => void; back: () => void; invite: string | null; dropInvite: () => void }) {
  const [code, setCode] = useState('');
  const [seats, setSeatsN] = useState(4);
  const [quick, setQuick] = useState(false);
  const [rules, setRules] = useState<HouseRules>({ ...DEFAULT_RULES });
  const [shared, setShared] = useState<ShareResult | null>(null);
  const o = p.ui.online;
  const nameField = (
    <label class="row">
      Votre nom
      <input class="name" value={p.settings.playerName} maxLength={14} onInput={(e) => p.onSettings({ ...p.settings, playerName: (e.target as HTMLInputElement).value })} />
    </label>
  );
  if (o && !o.started) {
    const link = inviteUrl(o.code, location.href);
    const invite = async () => setShared(await shareLink(link, `Viens jouer au Ludo avec moi ! Salon ${o.code}`));
    return (
      <div class="panel scroll">
        <header>
          <button class="icon" onClick={() => (p.game.quit(), p.back())} aria-label="Quitter">
            ‹
          </button>
          <h2>Salon {o.code}</h2>
        </header>
        <p class="sub">Envoyez le lien à vos amis, ou donnez-leur le code.</p>
        <div class="code">{o.code}</div>
        <button onClick={invite}>{canShare() ? 'Partager le lien d’invitation' : 'Copier le lien d’invitation'}</button>
        {shared === 'copied' && <p class="sub">Lien copié : collez-le dans un message.</p>}
        {shared === 'failed' && <input class="name invite-link" readOnly value={link} aria-label="Lien d’invitation" onFocus={(e) => (e.target as HTMLInputElement).select()} />}
        <div class="group">
          {o.seats.map((s) => (
            <div class="seat">
              <span class="dot" style={{ background: PIGMENTS[s.color] }} />
              <span>
                {s.kind === 'human' ? s.name : 'Place libre (un bot la prendra)'}
                {s.color === o.you ? ' (vous)' : ''}
              </span>
            </div>
          ))}
        </div>
        {o.host ? (
          <button class="primary" onClick={() => p.game.startOnline()}>
            Lancer la partie
          </button>
        ) : (
          <p class="sub">En attente de l’hôte…</p>
        )}
      </div>
    );
  }
  if (p.invite) {
    const inv = p.invite;
    return (
      <div class="panel scroll">
        <header>
          <button class="icon" onClick={() => (p.dropInvite(), p.back())} aria-label="Retour">
            ‹
          </button>
          <h2>Invitation</h2>
        </header>
        <p class="sub">On vous invite dans le salon :</p>
        <div class="code">{inv}</div>
        {p.ui.error && <p class="error">{p.ui.error}</p>}
        {nameField}
        <button class="primary" onClick={() => p.game.connectOnline({ kind: 'join', code: inv })}>
          Rejoindre la partie
        </button>
        <button class="ghost" onClick={p.dropInvite}>
          Autres options en ligne
        </button>
      </div>
    );
  }
  return (
    <div class="panel scroll">
      <header>
        <button class="icon" onClick={p.back} aria-label="Retour">
          ‹
        </button>
        <h2>En ligne</h2>
      </header>
      {p.ui.error && <p class="error">{p.ui.error}</p>}
      {nameField}
      <div class="group">
        <h3>Rejoindre avec un code</h3>
        <div class="inline">
          <input class="code-input" value={code} maxLength={5} placeholder="ABCDE" onInput={(e) => setCode((e.target as HTMLInputElement).value.toUpperCase())} />
          <button disabled={code.length < 5} onClick={() => p.game.connectOnline({ kind: 'join', code })}>
            Rejoindre
          </button>
        </div>
      </div>
      <div class="group">
        <h3>Partie privée</h3>
        <Segmented value={String(seats) as '2' | '3' | '4'} options={[['2', '2 joueurs'], ['3', '3 joueurs'], ['4', '4 joueurs']]} onChange={(v) => setSeatsN(+v)} />
        <Toggle label="Partie rapide (2 pions)" value={quick} onChange={setQuick} />
        <button class="primary" onClick={() => p.game.connectOnline({ kind: 'create', seats, pawns: quick ? 2 : 4, rules })}>
          Créer un salon
        </button>
      </div>
      <RulesEditor rules={rules} onChange={setRules} />
      <div class="group">
        <h3>Matchmaking</h3>
        <button onClick={() => p.game.connectOnline({ kind: 'quick', seats: 4 })}>Trouver une partie</button>
      </div>
    </div>
  );
}

function SettingsScreen(p: { settings: Settings; onSettings: (s: Settings) => void; back: () => void; tier: string }) {
  const s = p.settings;
  const set = (k: Partial<Settings>) => p.onSettings({ ...s, ...k });
  const m = metrics.summary();
  return (
    <div class="panel scroll">
      <header>
        <button class="icon" onClick={p.back} aria-label="Retour">
          ‹
        </button>
        <h2>Réglages</h2>
      </header>
      <div class="group">
        <h3>Graphismes</h3>
        <Segmented
          value={s.quality}
          options={[['auto', 'Auto'], ['low', 'Bas'], ['medium', 'Moyen'], ['high', 'Haut']]}
          onChange={(v) => set({ quality: v })}
        />
        <small class="note">Palier actuel : {p.tier}</small>
        <Segmented value={s.batterySaver} options={[['off', 'Éco : non'], ['auto', 'Éco : auto'], ['on', 'Éco : oui']]} onChange={(v) => set({ batterySaver: v })} />
        <label class="row">
          Ambiance
          <select value={s.ambiance} onChange={(e) => set({ ambiance: (e.target as HTMLSelectElement).value as AmbianceId })}>
            {Object.values(AMBIANCES).map((a) => (
              <option value={a.id}>{a.label}</option>
            ))}
          </select>
        </label>
        <Toggle label="Pions en résine translucide" value={s.resinPawns} onChange={(v) => set({ resinPawns: v })} />
        <small class="note">Effets du palier haut (à couper si le téléphone chauffe) :</small>
        <Toggle label="Occlusion dynamique" hint="Ombres douces au pied des pions et du dé" value={s.effects.ao} onChange={(v) => set({ effects: { ...s.effects, ao: v } })} />
        <Toggle label="Ombres à pénombre large" value={s.effects.softShadows} onChange={(v) => set({ effects: { ...s.effects, softShadows: v } })} />
        <Toggle label="Anticrénelage renforcé (SMAA)" hint="Lisse le bord des reflets" value={s.effects.smaa} onChange={(v) => set({ effects: { ...s.effects, smaa: v } })} />
      </div>
      <div class="group">
        <h3>Jeu</h3>
        <Toggle label="Capture cinématique" hint="2 s maximum, se passe d’un tap" value={s.cinematic} onChange={(v) => set({ cinematic: v })} />
        <Toggle label="Jouer seul le coup unique" hint="Après 1 s s’il n’y a qu’un coup possible" value={s.autoPlaySingle} onChange={(v) => set({ autoPlaySingle: v })} />
        <Toggle label="Lancer rapide au tap" value={s.quickThrow} onChange={(v) => set({ quickThrow: v })} />
        <Toggle label="Aide daltonisme" hint="Un motif gravé différent sur chaque couleur de pion" value={s.colorblind} onChange={(v) => set({ colorblind: v })} />
      </div>
      <div class="group">
        <h3>Son et vibrations</h3>
        <Toggle label="Son" value={!s.muted} onChange={(v) => set({ muted: !v })} />
        <label class="row">
          Volume
          <input type="range" min="0" max="1" step="0.05" value={s.volume} onInput={(e) => set({ volume: +(e.target as HTMLInputElement).value })} />
        </label>
        <label class="row">
          Ambiance sonore
          <input type="range" min="0" max="1" step="0.05" value={s.ambienceVolume} onInput={(e) => set({ ambienceVolume: +(e.target as HTMLInputElement).value })} />
        </label>
        <Toggle
          label="Retour haptique"
          hint={haptics.supported ? undefined : 'Non pris en charge par ce navigateur (iOS) : le son compense.'}
          value={s.haptics}
          onChange={(v) => set({ haptics: v })}
        />
      </div>
      <div class="group metrics">
        <h3>Mesures (sur cet appareil)</h3>
        <p>Images/s médianes : {m.medianFps ?? '–'}</p>
        <p>Premier lancer : {m.medianFirstRollS !== null ? m.medianFirstRollS.toFixed(1) + ' s' : '–'}</p>
        <p>Sessions plantées : {(m.crashRate * 100).toFixed(1)} % sur {m.sessions}</p>
        <p>Parties reprises : {m.resumeRate !== null ? Math.round(m.resumeRate * 100) + ' %' : '–'}</p>
        <p>
          Durée médiane : {m.medianNormalMin !== null ? m.medianNormalMin.toFixed(0) + ' min' : '–'} (normale), {m.medianQuickMin !== null ? m.medianQuickMin.toFixed(0) + ' min' : '–'} (rapide)
        </p>
      </div>
      <small class="note">
        <a href={import.meta.env.BASE_URL + 'licenses.txt'} target="_blank" rel="noopener">
          Licences des logiciels
        </a>{' '}
        ·{' '}
        <a href={import.meta.env.BASE_URL + 'assets/CREDITS.md'} target="_blank" rel="noopener">
          Crédits des textures et des sons (CC0)
        </a>
      </small>
    </div>
  );
}

// ---------------------------------------------------------------- jeu

function PlayerBar(p: { ui: UIState }) {
  const s = p.ui.state!;
  const cur = s.config.players[s.turn]?.color;
  return (
    <div class="players">
      {s.config.players.map((pl) => {
        const home = s.pawns[pl.color].filter((x) => x >= FINISH).length;
        return (
          <div class={'chip' + (pl.color === cur && !p.ui.over ? ' active' : '')} style={{ '--c': PIGMENTS[pl.color] } as Record<string, string>}>
            <span class="dot" />
            <span class="nm">{pl.name}</span>
            <span class="home">
              {home}/{s.config.pawnsPerPlayer}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function Die(p: { value: number | null }) {
  const pips: Record<number, number[]> = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
  return (
    <span class="mini-die">
      {Array.from({ length: 9 }, (_, i) => (
        <i class={p.value && pips[p.value].includes(i) ? 'pip' : ''} />
      ))}
    </span>
  );
}

type ShareResult = 'shared' | 'copied' | 'failed';
const canShare = () => typeof navigator.share === 'function';

/** Partage d'un lien (Web Share) ou, à défaut, copie dans le presse-papiers. */
async function shareLink(url: string, text: string): Promise<ShareResult> {
  if (canShare()) {
    try {
      await navigator.share({ title: 'Ludo', text, url });
      return 'shared';
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') return 'shared'; // fenêtre de partage fermée
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    return 'copied';
  } catch {
    return 'failed'; // page en http ou presse-papiers refusé : le lien est affiché pour une copie à la main
  }
}

/** Code d'invitation de l'adresse d'ouverture (?salon=ABCDE), retiré de l'adresse aussitôt lu. */
function takeInvite(): string | null {
  const code = readInvite(location.href);
  if (new URLSearchParams(location.search).has(INVITE_PARAM)) history.replaceState(history.state, '', withoutInvite(location.href));
  return code;
}

/** Partage d'un fichier (Web Share) ou, à défaut, téléchargement. */
async function shareFile(blob: Blob, name: string, title: string) {
  const file = new File([blob], name, { type: blob.type });
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  if (nav.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title });
      return;
    } catch {
      /* annulé */
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
}

/**
 * Fond du menu par lancer de rayons (palier haut seulement) : calculé une fois quand le menu est
 * affiché et l'environnement photographié chargé, puis gardé en cache ; annulé en quittant le menu.
 */
function useMenuPhoto(game: Game, active: boolean): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!active) {
      setUrl(null);
      return;
    }
    const st = game.stage;
    if (st.quality.tier !== 'high' || !photoSupported()) return;
    const ctl = new AbortController();
    let timer = 0;
    const show = (u: string | null) => (ctl.signal.aborted ? u && URL.revokeObjectURL(u) : setUrl(u));
    const render = () => {
      if (ctl.signal.aborted) return;
      if (!st.photoReady) {
        timer = window.setTimeout(render, 1500);
        return;
      }
      renderMenuPhoto(st, ctl.signal)
        .then(show)
        .catch((e) => e?.name !== 'AbortError' && console.warn('Fond du menu par lancer de rayons indisponible', e));
    };
    // Photo en cache tout de suite ; sinon le calcul, une fois le menu affiché et l'environnement chargé.
    void cachedMenuPhoto(st).then((u) => (u ? show(u) : void (timer = window.setTimeout(render, 1500))));
    return () => {
      ctl.abort();
      clearTimeout(timer);
    };
  }, [active]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);
  return url;
}

function EndScreen(p: { game: Game; ui: UIState; onMenu: () => void; onAgain: () => void }) {
  const s = p.ui.state!;
  const [busy, setBusy] = useState(false);
  const [video, setVideo] = useState<Blob | null>(null);
  const [photo, setPhoto] = useState<{ blob: Blob; url: string } | null>(null);
  const [photoProgress, setPhotoProgress] = useState<number | null>(null);
  const canPhoto = useMemo(() => photoSupported() && p.game.stage.photoReady, []);
  useEffect(() => () => void (photo && URL.revokeObjectURL(photo.url)), [photo]);
  const share = async () => {
    if (!video) return;
    const ext = video.type.includes('mp4') ? 'mp4' : 'webm';
    await shareFile(video, `ludo-meilleur-moment.${ext}`, 'Ludo : la plus belle capture');
  };
  /** Photo de la position finale par lancer de rayons : 12 s au plus, jusqu'à 256 échantillons. */
  const takePhoto = async () => {
    const c = p.game.stage.canvas;
    const scale = Math.min(2, window.devicePixelRatio || 1, 1600 / Math.max(c.clientWidth, c.clientHeight));
    setPhotoProgress(0);
    try {
      const blob = await renderPhoto(p.game.stage, {
        width: Math.round(c.clientWidth * scale),
        height: Math.round(c.clientHeight * scale),
        samples: 256,
        minSamples: 32,
        budgetMs: 12000,
        onProgress: setPhotoProgress,
      });
      setPhoto({ blob, url: URL.createObjectURL(blob) });
    } catch (e) {
      console.warn('Photo impossible', e);
    } finally {
      setPhotoProgress(null);
    }
  };
  return (
    <div class="panel end">
      <h2>{COLOR_LABEL[s.ranking[0]]} gagne !</h2>
      <ol class="ranking">
        {s.ranking.map((c) => {
          const pl = s.config.players.find((x) => x.color === c)!;
          const st = s.stats[c];
          return (
            <li>
              <span class="dot" style={{ background: PIGMENTS[c] }} />
              <b>{pl.name}</b>
              <small>
                {st.captures} capture{st.captures > 1 ? 's' : ''} · {st.sixes} six
              </small>
            </li>
          );
        })}
      </ol>
      {p.ui.hasBestMoment && (
        <div class="actions">
          <button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const v = await p.game.replayBest(true);
              setVideo(v);
              setBusy(false);
            }}
          >
            {busy ? 'Replay…' : 'Revoir le meilleur moment'}
          </button>
          {video && <button onClick={share}>Partager la vidéo</button>}
        </div>
      )}
      {canPhoto && (
        <div class="actions">
          {photo && <img class="photo-preview" src={photo.url} alt="Photo de la position finale" />}
          {!photo && (
            <button disabled={photoProgress !== null} onClick={takePhoto}>
              {photoProgress === null ? 'Photo de la partie' : `Photo… ${Math.round(photoProgress * 100)} %`}
            </button>
          )}
          {photo && <button onClick={() => shareFile(photo.blob, 'ludo-partie.jpg', 'Ludo : fin de partie')}>Partager la photo</button>}
        </div>
      )}
      <div class="actions">
        {p.ui.mode !== 'online' && (
          <button class="primary" onClick={p.onAgain}>
            Rejouer
          </button>
        )}
        <button onClick={p.onMenu}>Menu</button>
      </div>
    </div>
  );
}

function Hud(p: { game: Game; ui: UIState; settings: Settings; onMenu: () => void; onSettings: () => void; onAgain: () => void; ar: boolean }) {
  const { ui, game } = p;
  const [paused, setPaused] = useState(false);
  const [arSession, setArSession] = useState<ARSession | null>(null);
  // La pause gèle vraiment la partie : bots, animations, coup automatique.
  useEffect(() => game.setPaused(paused), [paused]);
  const s = ui.state;
  const flat = p.settings.flatMode && ui.mode === 'local';
  const root = useRef<HTMLDivElement>(null);
  // Le plateau se cadre dans la place laissée libre par l'interface (haut et bas).
  useEffect(() => {
    const measure = () => {
      const el = root.current;
      if (!el) return;
      const H = window.innerHeight;
      const rects = (sel: string) => [...el.querySelectorAll(sel)].map((e) => e.getBoundingClientRect()).filter((r) => r.height > 0);
      let top = 0;
      let bottom = 0;
      for (const r of rects('.top .players, .corner.tl .roll, .corner.tr .roll')) top = Math.max(top, r.bottom);
      for (const r of rects('.bottom .controls, .corner.bl .roll, .corner.br .roll, .hud.flat .top')) bottom = Math.max(bottom, H - r.top);
      // Place pour une ligne de message au-dessus du bouton de lancer.
      if (!flat && bottom > 0) bottom += 48;
      game.stage.setInsets(top + 8, bottom + 8);
    };
    measure();
    const t = setTimeout(measure, 300); // après chargement des polices
    window.addEventListener('resize', measure);
    return () => {
      clearTimeout(t);
      window.removeEventListener('resize', measure);
    };
  }, [flat, s?.config.players.length, ui.over]);
  if (!s) return null;
  const cur = s.config.players[s.turn];
  const corner: Record<Color, string> = { red: 'tl', green: 'tr', yellow: 'br', blue: 'bl' };
  const hint = ui.cinematic
    ? 'Touchez pour passer'
    : ui.canRoll
      ? p.settings.quickThrow
        ? 'Glissez pour lancer, ou touchez le dé'
        : 'Glissez vers le plateau pour lancer'
      : ui.awaitingMove
        ? 'Touchez un pion en surbrillance'
        : '';
  const startAr = async () => {
    const overlay = document.getElementById('ui')!;
    const sess = await startAR(
      game.stage,
      overlay,
      (placed, o, d) => {
        if (!placed) return;
        // État lu au moment du tap (et non celui capturé à l'ouverture de la RA).
        if (game.ui().canRoll) game.quickRoll();
        else {
          const pawn = game.stage.pickRay(o, d);
          if (pawn !== null) void game.humanMove(pawn);
        }
      },
      () => setArSession(null),
    );
    setArSession(sess);
  };
  return (
    <div class={'hud' + (flat ? ' flat' : '')} ref={root}>
      <div class="top">
        <PlayerBar ui={ui} />
        <button class="icon menu" aria-label="Menu" onClick={() => setPaused(true)}>
          ≡
        </button>
      </div>
      {ui.over ? (
        <EndScreen game={game} ui={ui} onMenu={p.onMenu} onAgain={p.onAgain} />
      ) : flat ? (
        s.config.players
          .filter((pl) => game.isLocalHuman(pl.color))
          .map((pl) => (
            <div class={'corner ' + corner[pl.color]}>
              <button class="roll" style={{ '--c': PIGMENTS[pl.color] } as Record<string, string>} disabled={!(ui.canRoll && cur.color === pl.color)} onClick={() => game.quickRoll()}>
                <Die value={cur.color === pl.color ? ui.lastRoll : null} />
              </button>
              {cur.color === pl.color && <p class={'msg' + (ui.error ? ' err' : '')}>{ui.error ?? ui.message}</p>}
            </div>
          ))
      ) : (
        <div class="bottom">
          <p class={'msg' + (ui.error ? ' err' : '')} aria-live="polite">
            {ui.error ?? ui.message}
          </p>
          <div class="controls">
            <button
              class={'roll' + (ui.canRoll ? ' ready' : '')}
              style={{ '--c': PIGMENTS[cur.color] } as Record<string, string>}
              disabled={!ui.canRoll || !p.settings.quickThrow}
              onClick={() => game.quickRoll()}
              aria-label="Lancer le dé"
            >
              <Die value={ui.lastRoll} />
            </button>
          </div>
          <p class="hint">{hint}</p>
        </div>
      )}
      {paused && (
        <div class="modal" onClick={() => setPaused(false)}>
          <div class="panel" onClick={(e) => e.stopPropagation()}>
            <h2>Pause</h2>
            <div class="actions">
              <button class="primary" onClick={() => setPaused(false)}>
                Reprendre
              </button>
              {p.ar && !arSession && (
                <button onClick={() => (setPaused(false), void startAr())}>Poser sur ma table (RA)</button>
              )}
              {arSession && <button onClick={() => arSession.end()}>Quitter la RA</button>}
              <button onClick={() => (setPaused(false), game.stage.recenter())}>Recentrer la vue</button>
              <button onClick={p.onSettings}>Réglages</button>
              <button onClick={() => (setPaused(false), p.onMenu())}>{ui.mode === 'online' ? 'Quitter la partie' : 'Menu (partie sauvegardée)'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function App(p: Props) {
  const [invite, setInvite] = useState(takeInvite);
  const [screen, setScreen] = useState<Screen>(invite ? 'online' : 'home');
  const [prev, setPrev] = useState<Screen>('home');
  const [ui, setUi] = useState<UIState | null>(null);
  const [local, setLocal] = useState(false);
  const [quick, setQuick] = useState(false);
  const [settings, setSettingsState] = useState(p.settings);
  const [tier, setTier] = useState(p.game.stage.quality.tier);
  const [ar, setAr] = useState(false);
  const [lastCfg, setLastCfg] = useState<{ cfg: GameConfig; local: boolean } | null>(null);

  useEffect(() => p.game.subscribe(setUi), []);
  useEffect(() => {
    p.game.stage.onQualityChange = setTier;
    void arSupported().then(setAr);
  }, []);
  useEffect(() => {
    if (ui?.online?.started && screen !== 'game') setScreen('game');
  }, [ui?.online?.started]);
  // Lien d'invitation vers un salon où l'on a déjà sa place (page rechargée, lien rouvert) : on la reprend.
  useEffect(() => {
    const sess = p.game.onlineSession();
    if (invite && sess?.code === invite) {
      setInvite(null);
      void p.game.connectOnline({ kind: 'rejoin', ...sess });
    }
  }, []);
  // Une fois dans un salon, l'invitation est consommée.
  useEffect(() => {
    if (ui?.online) setInvite(null);
  }, [!!ui?.online]);
  // Réglages ouverts en cours de partie : la partie attend.
  useEffect(() => {
    if (screen === 'settings' && p.game.state) p.game.setPaused(true);
    // Dans les menus, le plateau se montre au-dessus du panneau.
    if (screen !== 'game') {
      const top = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--safe-t')) || 0;
      p.game.stage.setInsets(top + 8, window.innerHeight * 0.58);
    }
  }, [screen]);

  const onSettings = (s: Settings) => {
    setSettingsState(s);
    saveSettings(s);
    p.onSettings(s);
  };
  const go = (s: Screen) => {
    setPrev(screen);
    setScreen(s);
  };
  const startGame = (cfg: GameConfig, isLocal: boolean) => {
    setLastCfg({ cfg, local: isLocal });
    p.game.start(cfg, isLocal ? 'local' : 'solo');
    setScreen('game');
  };
  const menu = () => {
    p.game.quit(); // la partie reste sauvegardée localement
    setScreen('home');
  };
  // Une partie démarrée hors des menus (reprise, test automatisé) affiche le jeu.
  useEffect(() => {
    if (ui?.state && screen === 'home') setScreen('game');
  }, [!!ui?.state]);

  const inGame = screen === 'game' && ui?.state;
  const menuBg = useMenuPhoto(p.game, screen === 'home' && !ui?.state);
  return (
    <>
      {menuBg && <img class="menu-photo" src={menuBg} alt="" />}
      <div class={'app ' + (inGame ? 'ingame' : 'menu')}>
        {screen === 'home' && (
          <Home
            game={p.game}
            go={go}
            setLocal={setLocal}
            quick={quick}
            setQuick={setQuick}
            onResume={() => {
              if (p.game.resume()) setScreen('game');
            }}
          />
        )}
        {screen === 'setup' && <Setup local={local} quick={quick} settings={settings} onSettings={onSettings} onStart={(c) => startGame(c, local)} back={() => setScreen('home')} />}
        {screen === 'online' && ui && <Online game={p.game} ui={ui} settings={settings} onSettings={onSettings} back={() => setScreen('home')} invite={invite} dropInvite={() => setInvite(null)} />}
        {screen === 'settings' && <SettingsScreen settings={settings} onSettings={onSettings} back={() => setScreen(prev === 'settings' ? 'home' : prev)} tier={{ low: 'Bas', medium: 'Moyen', high: 'Haut' }[tier]} />}
        {inGame && ui && (
          <Hud
            game={p.game}
            ui={ui}
            settings={settings}
            ar={ar}
            onMenu={menu}
            onSettings={() => go('settings')}
            onAgain={() => lastCfg && startGame(lastCfg.cfg, lastCfg.local)}
          />
        )}
      </div>
    </>
  );
}

export function mountUI(root: HTMLElement, props: Props) {
  render(<App {...props} />, root);
}
