# À faire : réalisme

28 novembre 2026. Suite de la section « Réalisme : ce qui reste » de la passation.

La passation place le réalisme en 5ᵉ position, après les tests sur téléphone. Tant que la fluidité et la mémoire n'ont pas été mesurées sur un vrai appareil, les nouveaux effets restent réservés au palier haut et désactivables, et le plafond de 4096 px du plateau ne bouge pas.

## Ordre proposé

| # | Chantier | Priorité (passation) | Prérequis |
| --- | --- | --- | --- |
| 1 | Sons enregistrés | P1 | Aucun |
| 2 | Effets du palier haut | P2 | Aucun |
| 3 | Éclairage indirect précalculé dans Blender | P1 | Installer Blender |
| 4 | Script de téléchargement des scans | P2 | Aucun |
| 5 | Formes plus fines (sans artiste) | P2 | Aucun |
| 6 | Images fixes par lancer de rayons | P2 | Aucun |

L'éclairage précalculé est un P1, mais il passe en 3ᵉ position parce qu'il attend l'installation de Blender.

## 1. Sons enregistrés

Le chargement existe déjà : des fichiers `public/audio/<nom>.ogg` listés dans `public/audio/manifest.json` remplacent automatiquement la synthèse (`src/audio/audio.ts`).

- [ ] Trouver des enregistrements libres de droits (CC0) pour les 12 sons de `SAMPLE_NAMES` :
  - dé sur bois : `dice-wood-soft`, `dice-wood-mid`, `dice-wood-hard`
  - dé sur feutre : `dice-felt-soft`, `dice-felt-mid`, `dice-felt-hard`
  - pions : `pawn-tap`, `pawn-land`, `pawn-slide`
  - événements : `capture`, `finish`, `shake`
- [ ] Convertir en `.ogg` avec `ffmpeg` : couper les silences, harmoniser les volumes, passer en mono.
- [ ] Écrire `public/audio/manifest.json`.
- [ ] Ajouter les sources et licences des sons à `public/assets/CREDITS.md`.
- [ ] Vérifier dans le navigateur que les enregistrements remplacent bien la synthèse. Le son sur iPhone reste à tester (P0 de la passation).

## 2. Effets du palier haut

Fichiers : `src/render/stage.ts`, `src/render/quality.ts`.

- [ ] Occlusion dynamique : `GTAOPass` de three.js.
- [ ] Anticrénelage : `SMAAPass` ou `TAARenderPass`.
- [ ] Ombres plus douces : remplacer `PCFShadowMap` au palier haut par `PCFSoftShadowMap` ou `VSMShadowMap`, ou par des ombres à pénombre variable (PCSS, via un morceau de shader).
- [ ] Reflets en espace écran : écartés sauf besoin. Ils coûtent cher et apportent peu sur du bois et du feutre.
- [ ] Pouvoir désactiver chaque effet (palier de qualité et réglages).
- [ ] Mesurer : d'abord dans Chromium avec la carte graphique du PC de développement (Intel UHD 620, accélérée) pour une première idée, puis sur les téléphones du panel. Budgets du plan : moins de 80 appels de dessin et de 250 000 triangles (`renderer.info`).

## 3. Éclairage indirect précalculé dans Blender

Prérequis : `sudo dnf install blender` ou `flatpak install flathub org.blender.Blender`.

Machine de calcul : Intel Core i5-8250U (4 cœurs / 8 fils), 7,6 Go de mémoire vive, Intel UHD 620. Cycles ne sait pas utiliser cette carte : le calcul passe par le processeur. Estimation, non mesurée : de 5 à 20 minutes par texture de 1024 à 2048 px, avec débruitage. Fermer le navigateur pendant le calcul : il ne reste qu'environ 2 Go de mémoire libre en usage normal.

- [ ] Décider de ce qu'on précalcule : un éclairage par ambiance (salon, terrasse, café : 3 jeux de textures) ou un seul éclairage neutre sous l'environnement HDR.
- [ ] Écrire `scripts/assets/bake_lighting.py`, lancé sans interface (`blender --background --python`), qui reconstruit la scène avec les cotes de `src/core/layout.ts` (plateau, table, bac du dé).
- [ ] Essai rapide : 512 px, peu d'échantillons, nombre de fils limité pour que le PC reste utilisable.
- [ ] Calcul final en 1024 ou 2048 px : l'éclairage indirect varie doucement, 4096 px est inutile.
- [ ] Fusionner le résultat dans les textures d'occlusion existantes (`makeTableAO` dans `src/render/objects.ts`, `src/render/textures.ts`) plutôt que d'ajouter une texture : aucune mémoire graphique en plus sur téléphone.

## 4. Script de téléchargement des scans

- [ ] Script qui télécharge les sources listées dans `public/assets/CREDITS.md` puis lance `scripts/assets/build_assets.py`.

## 5. Formes plus fines (sans artiste)

À faire dans le code en attendant des modèles d'artiste (chaîne prévue par le plan : Blender, glTF, gltf-transform).

- [ ] Dé : points réellement creusés (`src/render/objects.ts`, géométrie du dé).
- [ ] Pions : profil plus fin (`makePawnGeometry`).
- [ ] Plateau : chanfreins et arêtes.
- [ ] Vérifier le budget de triangles après chaque changement.

## 6. Images fixes par lancer de rayons

- [ ] Brancher `three-gpu-pathtracer` pour l'image partagée en fin de partie et le fond du menu.
- [ ] Calcul lent à vérifier sur le PC de développement.

## Écarté pour l'instant

- Passage à `WebGPURenderer` : il faut réécrire tout le post-traitement, alors que rien n'a encore été mesuré sur téléphone.
