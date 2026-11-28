# Ludo 3D

Un Ludo réaliste (bois verni, dé en résine, lumière d'ambiance) jouable d'une main sur téléphone, sans installation.
Implémentation du plan produit et technique (`docs/plan.md`).

## Démarrer

```bash
npm install
npm run dev        # client sur http://localhost:5173
npm run server     # serveur en ligne sur :8787 (WebSocket /ws), dans un 2e terminal
npm test           # règles, bots, physique (déterminisme + équité), salon en ligne, formes, qualité, sons
npm start          # build de production + serveur qui sert aussi le client
```

Paramètres d'URL utiles : `?q=low|medium|high` force un palier de qualité, `?debug` expose `window.ludo`.

Assets (sources CC0, voir `public/assets/CREDITS.md`) :

```bash
python3 -I scripts/assets/fetch_scans.py /tmp/scans           # scans Poly Haven et ambientCG → public/assets
python3 -I scripts/assets/build_audio.py /tmp/sons public/audio  # sons Freesound → .ogg et .m4a (ffmpeg)
npx tsx scripts/assets/scene_export.ts /tmp/scene               # maillages du jeu pour Blender
blender --background --factory-startup --python scripts/assets/bake_lighting.py -- /tmp/scene /tmp/bake
```

Le dernier calcul (éclairage indirect) donne `ao_table.png`, à convertir en `public/assets/tex/ao_table.webp` ; détail dans `afaire.md`.

## Architecture

```
src/
  core/      règles (fonction pure état + action → état + événements), plateau, sérialisation, géométrie partagée
  ai/        bots : Prudent, Agressif, Rancunier, Opportuniste × Facile/Normal/Difficile
  physics/   dé Rapier déterministe, précalculé puis rejoué (aucune dépendance au rendu)
  render/    scène three.js, formes (shapes.ts), textures procédurales, ambiances, paliers, caméra, RA, photo par lancer de rayons
  input/     gestes (swipe, tap élargi, pincer, deux doigts, double tap)
  audio/     Web Audio : sons d'impact pilotés par la physique, ambiances
  game/      contrôleur de partie, réglages, mesures
  ui/        interface Preact (menus, HUD au pouce, fin de partie, salon en ligne)
  net/       protocole et client WebSocket
  platform/  haptique, Wake Lock, batterie, stockage local
server/      serveur faisant autorité (Node + ws), salons par code, matchmaking, bots de remplacement
tests/       vitest
```

## Ce qui est en place, par rapport au plan

| Plan | État |
|---|---|
| Règles complètes, règles maison, partie rapide | Fait, couvert par des tests (moteur pur, réutilisé par le serveur) |
| Dé physique au geste, lancer équitable | Fait : Rapier déterministe, force plafonnée, piste bordée, orientation initiale aléatoire, relance auto si le dé est cassé. Test χ² sur 1200 lancers. Lancer rapide au tap |
| Pions animés | Fait : soulevés, petits arcs case par case, rebond, son de bois |
| Capture cinématique | Fait : ralenti, plongée caméra, profondeur de champ (palier haut), ≤ 2 s, passable d'un tap, désactivable |
| Bots à personnalité | Fait (le Rancunier poursuit son dernier agresseur) |
| Passe-et-joue, mode à plat | Fait : le plateau pivote vers le joueur actif ; à plat, vue de dessus et un bouton par coin |
| Mode adresse | Fait : dé lancé sur le plateau, pions dynamiques, un pion poussé recule d'une case |
| Replay du meilleur moment | Fait : rejoue la plus belle capture, enregistre une vidéo (MediaRecorder), partage via Web Share |
| En ligne | Fait : parties privées par code ou lien d'invitation (`?salon=CODE`), matchmaking (bots après 20 s), serveur qui tire la graine et valide, reprise par un bot en cas de départ ou d'inactivité |
| Réalité augmentée | Fait pour WebXR (Android/Chrome) : détection de plan, pose du plateau à l'échelle réelle |
| Ergonomie mobile | Portrait/paysage, actions dans le tiers bas, zones sûres, halo + aperçu fantôme, coup unique joué seul après 1 s, haptique Android, Wake Lock, sauvegarde à chaque coup |
| PWA | Installable, plein écran, hors ligne en solo (Workbox) |
| Rendu | `MeshPhysicalMaterial` (clearcoat vernis, sheen feutre), environnements HDR photographiés et préfiltrés (envoyés au GPU en demi-flottants), une seule lumière avec ombres (orientée et teintée d'après la source lumineuse du HDR), ombres de contact, AgX, sRGB, MSAA, densité de pixels plafonnée. Palier haut : GTAO, SMAA, ombres VSM, chacun désactivable |
| Éclairage précalculé | Blender (Cycles) : lumière d'environnement reçue par la table et le feutre de la piste, calculée sur les maillages exacts du jeu |
| Formes | Dé aux points creusés, pions au profil lissé, plateau aux coins arrondis et chanfreiné (`src/render/shapes.ts`) |
| Sons | 12 enregistrements CC0 (dé sur bois et feutre à trois forces, pions, capture, fin), repli sur la synthèse |
| Photos | Lancer de rayons (three-gpu-pathtracer) : photo de fin de partie à partager, fond du menu au palier haut |
| Matières réelles | Bois, feutre et nappes scannés (CC0) ; cases incrustées découpées dans un vrai placage, à l'échelle physique, puis teintées |
| Imperfections | Traces de doigts et rayures scannées dans le vernis (plateau, pions, dé), poussière dans les rainures, éclats sur l'arête, usure des bords, pions tous un peu différents, points du dé peints à la main, auréole de verre sur les tables en bois |
| Paliers adaptatifs | Mini-test de 2 s au premier lancement, dégradation continue (résolution puis palier), mode économie (manuel ou batterie < 20 %) |
| Rendu à la demande | Aucune image quand rien ne bouge |
| Ambiances | Salon, terrasse au coucher du soleil, café la nuit sous une suspension |
| Mesures de succès | Collectées localement (Réglages › Mesures), sans envoi réseau |

## Écarts assumés

- **WebGL2 plutôt que `WebGPURenderer`.** Le rendu utilise `WebGLRenderer` (WebGL2) avec `EffectComposer`. Le passage à `WebGPURenderer` imposerait de réécrire le post-traitement et les shaders personnalisés en TSL ; c'est isolé dans `src/render/stage.ts`.
- **Scans libres de droits à la place d'un artiste 3D.** Les matières viennent de scans CC0 (Poly Haven, ambientCG), listés dans `public/assets/CREDITS.md`, téléchargés par `scripts/assets/fetch_scans.py` et préparés par `scripts/assets/build_assets.py` (WebP). La composition du plateau (incrustations, teintes, rainures, occlusion) est faite sur canvas à partir de ces scans. Le premier écran utilise des textures générées par le code ; les scans, l'environnement HDR et l'éclairage précalculé arrivent en arrière-plan. Hors ligne au premier lancement, le jeu garde la version générée. Les formes sont affinées dans le code en attendant des modèles d'artiste : la chaîne glTF → gltf-transform (meshopt, KTX2) reste à brancher quand ils existeront. Blender sert déjà au précalcul de l'éclairage indirect (`scripts/assets/bake_lighting.py`).
- **Sons enregistrés libres de droits.** Les 12 sons viennent de Freesound (CC0), découpés et normalisés par `scripts/assets/build_audio.py`, en `.ogg` et `.m4a` (Safari). Si un fichier manque ou ne se décode pas, la synthèse par modes résonants prend le relais (voir `SAMPLE_NAMES` dans `src/audio/audio.ts`).
- **Serveur sans Colyseus.** Le serveur utilise directement `ws` : le protocole est petit et le moteur de règles est partagé.
- **Poids.** Le moteur physique (Rapier compilé en WASM et inclus en base64) pèse 1,7 Mo gzip ; il est chargé après le premier écran. Le lancer de rayons (200 Ko) n'est chargé qu'à la première photo. Les textures scannées pèsent 2,5 Mo, les sons 0,2 Mo et chaque environnement HDR 1,4 Mo. Le service worker précache le jeu, les textures, les sons et l'ambiance par défaut (environ 9,6 Mo) ; les deux autres ambiances sont téléchargées à la demande. Total : environ 12,5 Mo, sous la limite de 25 Mo du plan.
- **Licences.** Le build produit `licenses.txt` (three.js, Preact, Rapier, three-mesh-bvh, three-gpu-pathtracer, Workbox), lié depuis les réglages avec les crédits CC0.
- **Pas encore fait :** app native (phase 5 « à décider » : haptique iOS, stores, RA sur iOS).

## Questions ouvertes du plan

Le code ne tranche pas ces questions : en ligne dès la sortie ou non, PWA seule ou aussi une app native, modèle économique. L'ambiance de lancement par défaut est le salon ; elle se change dans `src/game/settings.ts`.

## Déploiement (Render)

Un seul service Node (plan gratuit) suffit : le serveur écoute `$PORT`, sert le build `dist/` et le WebSocket `/ws`, et expose `/health`. Voir `render.yaml`.

```bash
npm ci && npm run build
PORT=10000 npm run start:prod
```

Les salons en ligne sont stockés en mémoire : ils disparaissent à chaque redémarrage ou mise en veille du plan gratuit.
