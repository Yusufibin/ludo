# Ludo 3D

Un Ludo réaliste (bois verni, dé en résine, lumière d'ambiance) jouable d'une main sur téléphone, sans installation.
Implémentation du plan produit et technique (`docs/plan.md`).

## Démarrer

```bash
npm install
npm run dev        # client sur http://localhost:5173
npm run server     # serveur en ligne sur :8787 (WebSocket /ws), dans un 2e terminal
npm test           # règles, bots, physique (déterminisme + équité), salon en ligne
npm start          # build de production + serveur qui sert aussi le client
```

Paramètres d'URL utiles : `?q=low|medium|high` force un palier de qualité, `?debug` expose `window.ludo`.

## Architecture

```
src/
  core/      règles (fonction pure état + action → état + événements), plateau, sérialisation, géométrie partagée
  ai/        bots : Prudent, Agressif, Rancunier, Opportuniste × Facile/Normal/Difficile
  physics/   dé Rapier déterministe, précalculé puis rejoué (aucune dépendance au rendu)
  render/    scène three.js, textures procédurales, ambiances, paliers de qualité, caméra, RA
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
| En ligne | Fait : parties privées par code, matchmaking (bots après 20 s), serveur qui tire la graine et valide, reprise par un bot en cas de départ ou d'inactivité |
| Réalité augmentée | Fait pour WebXR (Android/Chrome) : détection de plan, pose du plateau à l'échelle réelle |
| Ergonomie mobile | Portrait/paysage, actions dans le tiers bas, zones sûres, halo + aperçu fantôme, coup unique joué seul après 1 s, haptique Android, Wake Lock, sauvegarde à chaque coup |
| PWA | Installable, plein écran, hors ligne en solo (Workbox) |
| Rendu | `MeshPhysicalMaterial` (clearcoat vernis, sheen feutre), HDRI procédurale préfiltrée, une seule lumière avec ombres, ombres de contact, AgX, sRGB, MSAA, densité de pixels plafonnée |
| Paliers adaptatifs | Mini-test de 2 s au premier lancement, dégradation continue (résolution puis palier), mode économie (manuel ou batterie < 20 %) |
| Rendu à la demande | Aucune image quand rien ne bouge |
| Ambiances | Salon, terrasse au coucher du soleil, café la nuit sous une suspension |
| Mesures de succès | Collectées localement (Réglages › Mesures), sans envoi réseau |

## Écarts assumés

- **WebGL2 plutôt que `WebGPURenderer`.** Le rendu utilise `WebGLRenderer` (WebGL2) avec `EffectComposer`. Le passage à `WebGPURenderer` imposerait de réécrire le post-traitement et les shaders personnalisés en TSL ; c'est isolé dans `src/render/stage.ts`.
- **Assets procéduraux à la place de Blender.** Sans artiste 3D, le bois, l'incrustation des cases, le feutre, le lin et le dé sont générés sur canvas au démarrage (albedo, normal map, rugosité, occlusion précalculée qui tient lieu de lightmap). Rien à télécharger : le premier écran utilise des textures 512 px, la version du palier (jusqu'à 4K pour le plateau) arrive en arrière-plan. La chaîne Blender → glTF → gltf-transform (meshopt, KTX2) reste à brancher quand des modèles existeront.
- **Sons synthétisés.** Les impacts (dé sur bois et feutre à trois vitesses, pion posé, glissé, capture) sont modélisés à partir de modes résonants. De vrais enregistrements les remplacent automatiquement s'ils sont déposés dans `public/audio/<nom>.ogg` avec un `public/audio/manifest.json` listant les noms (voir `SAMPLE_NAMES` dans `src/audio/audio.ts`).
- **Serveur sans Colyseus.** Le serveur utilise directement `ws` : le protocole est petit et le moteur de règles est partagé.
- **Poids.** Le moteur physique (Rapier compilé en WASM et inclus en base64) pèse 1,7 Mo gzip ; il est chargé après le premier écran. Total précaché : environ 5 Mo non compressés, 1,9 Mo transférés.
- **Pas encore fait :** app native (phase 5 « à décider » : haptique iOS, stores, RA sur iOS).

## Questions ouvertes du plan

Le code ne tranche pas ces questions : en ligne dès la sortie ou non, PWA seule ou aussi une app native, modèle économique. L'ambiance de lancement par défaut est le salon ; elle se change dans `src/game/settings.ts`.
