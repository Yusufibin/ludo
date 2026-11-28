# À faire : réalisme

28 novembre 2026. Suite de la section « Réalisme : ce qui reste » de la passation.

La passation place le réalisme en 5ᵉ position, après les tests sur téléphone. Tant que la fluidité et la mémoire n'ont pas été mesurées sur un vrai appareil, les nouveaux effets restent réservés au palier haut et désactivables, et le plafond de 4096 px du plateau ne bouge pas (2048 px sur iPhone).

**Bilan du 28 novembre :** les six chantiers sont faits. Il reste à écouter, regarder et mesurer sur les téléphones du panel : tout a été vérifié dans Chromium en rendu logiciel, sans carte graphique.

## Ordre proposé

| # | Chantier | Priorité (passation) | Prérequis | État |
| --- | --- | --- | --- | --- |
| 1 | Sons enregistrés | P1 | Aucun | Fait, à écouter sur téléphone |
| 2 | Effets du palier haut | P2 | Aucun | Fait, coût à mesurer sur téléphone |
| 3 | Éclairage indirect précalculé dans Blender | P1 | Installer Blender | Fait (Blender 5.3) |
| 4 | Script de téléchargement des scans | P2 | Aucun | Fait |
| 5 | Formes plus fines (sans artiste) | P2 | Aucun | Fait |
| 6 | Images fixes par lancer de rayons | P2 | Aucun | Fait, durée à mesurer sur carte graphique |

## 1. Sons enregistrés

Le chargement existait déjà : des fichiers `public/audio/<nom>` listés dans `public/audio/manifest.json` remplacent automatiquement la synthèse (`src/audio/audio.ts`).

- [x] Trouver des enregistrements libres de droits (CC0) pour les 12 sons de `SAMPLE_NAMES`. Tous viennent de Freesound, licence vérifiée sur la page de chaque son (Kenney refuse les téléchargements automatiques).
  - dé sur bois : `dice-wood-soft`, `dice-wood-mid`, `dice-wood-hard` (un dé sur une table en bois)
  - dé sur feutre : `dice-felt-soft`, `dice-felt-mid`, `dice-felt-hard` (un dé jeté sur du feutre)
  - pions : `pawn-tap`, `pawn-land`, `pawn-slide`
  - événements : `capture`, `finish`, `shake`
- [x] Convertir avec `ffmpeg` : `scripts/assets/build_audio.py` télécharge les sources, découpe l'impact choisi, coupe les graves (passe-haut 70 Hz), passe en mono 48 kHz et normalise la crête. Il écrit `.ogg` (Vorbis) et `.m4a` (AAC, repli pour Safari) : 200 Ko en tout.
- [x] Écrire `public/audio/manifest.json` (généré par le script, vérifié par un test).
- [x] Ajouter les sources et licences des sons à `public/assets/CREDITS.md`.
- [x] Vérifier dans le navigateur que les enregistrements remplacent bien la synthèse : les 12 se chargent en Ogg dans Chromium, et en AAC quand l'Ogg est refusé.
- [ ] Écouter sur téléphone. Les impacts ont été choisis par analyse (impacts isolés, sans rebond, brillance décroissante du dur au doux), pas à l'oreille. Le son sur iPhone reste à tester (P0 de la passation).

## 2. Effets du palier haut

Fichiers : `src/render/stage.ts`, `src/render/quality.ts`.

- [x] Occlusion dynamique : `GTAOPass` de three.js, sans les objets transparents (ombres de contact, halos, pions fantômes, auréole), qui sinon assombriraient le plateau.
- [x] Anticrénelage : `SMAAPass` après le rendu des tons, en complément du MSAA 4× (qui opère avant, et laisse crénelés les bords des reflets très lumineux). `TAARenderPass` écarté : il recalcule plusieurs images par image en mouvement.
- [x] Ombres plus douces : `PCFSoftShadowMap` n'existe plus dans three r187 ; le palier haut passe en `VSMShadowMap` floutée. La PCSS demanderait de modifier le cœur de three.js (la carte d'ombre est lue en comparaison matérielle). Au passage, le décalage normal des ombres PCF passe de 0,12 à 0,04 : un filet de lumière passait sous l'arête du plateau et de la piste.
- [x] Reflets en espace écran : écartés.
- [x] Pouvoir désactiver chaque effet : palier de qualité et Réglages › Graphismes (trois interrupteurs). Le mini-test de 2 s au palier haut les inclut.
- [ ] Mesurer sur les téléphones du panel. Premier relevé dans Chromium (`Stage.measureFrame`, `renderer.info`) :

| Palier | Appels de dessin | Triangles |
| --- | --- | --- |
| Haut, tous les effets | 73 | 207 000 |
| Haut sans GTAO | 44 | 104 000 |
| Moyen | 23 | 103 500 |
| Bas | 21 | 103 500 |

Budgets du plan : moins de 80 appels et de 250 000 triangles. Le GTAO double les triangles (il redessine la scène pour ses normales).

## 3. Éclairage indirect précalculé dans Blender

Blender 5.3 installé (binaire officiel). Sur le PC de développement : `sudo dnf install blender` ou `flatpak install flathub org.blender.Blender`.

- [x] Décider de ce qu'on précalcule : **un seul éclairage neutre** (ciel blanc uniforme, un rebond diffus). La lumière principale porte déjà la direction de chaque ambiance, et l'aoMap de three.js ne module que la lumière d'environnement : trois jeux coûteraient trois calculs et trois téléchargements pour une différence faible.
- [x] Écrire `scripts/assets/bake_lighting.py`, lancé sans interface. La scène vient du jeu lui-même : `scripts/assets/scene_export.ts` exporte les maillages exacts de `src/render/shapes.ts` (plateau, piste) et les cotes de `src/core/layout.ts`.
- [x] Essai rapide : 512 px, 64 échantillons, 2 s.
- [x] Calcul final : 1024 px, 1024 échantillons, 2 min 40 s sur 4 cœurs (estimation pour le i5-8250U : de l'ordre de 3 à 5 min).
- [x] Fusionner dans les textures existantes : `ao_table.webp` (3 Ko) remplace l'occlusion peinte de la table, et le feutre de la piste lit la même texture, à l'emplacement caché sous la piste. Texture R8 : en 1024 px, la même mémoire graphique que l'ancienne occlusion RGBA en 512 px.

À relancer après tout changement de `layout.ts` ou `shapes.ts` :

```bash
npx tsx scripts/assets/scene_export.ts /tmp/scene
blender --background --factory-startup --python scripts/assets/bake_lighting.py -- /tmp/scene /tmp/bake --size 1024 --samples 1024 --threads 3
python3 -c "from PIL import Image; Image.open('/tmp/bake/ao_table.png').convert('L').save('public/assets/tex/ao_table.webp', 'WEBP', quality=92, method=6)"
```

## 4. Script de téléchargement des scans

- [x] `scripts/assets/fetch_scans.py` télécharge les sources listées dans `public/assets/CREDITS.md` (Poly Haven par son API, MD5 vérifiés ; ambientCG en archives) puis lance `scripts/assets/build_assets.py`. Vérifié : il reproduit les 18 textures à l'identique (écart nul au pixel) et les 3 environnements HDR (même MD5).

## 5. Formes plus fines (sans artiste)

Géométries dans `src/render/shapes.ts`, sans dépendance au navigateur (réutilisées par le précalcul Blender), couvertes par `tests/shapes.test.ts`.

- [x] Dé : points réellement creusés (cuvettes sphériques de 0,5 mm), maillage fermé de moins de 8 000 triangles. Une seule disposition des points sert à la géométrie et à l'encre de la texture ; la normal map qui simulait les creux disparaît.
- [x] Pions : profil lissé, arête du socle arrondie, col plus net (2 688 triangles par pion).
- [x] Plateau : coins arrondis en plan, arêtes chanfreinées. Le dessus porte maintenant la texture à l'échelle exacte : le plan de 41,1 cm recevait une texture composée pour 42 cm, et les cases du bord étaient décalées d'environ 4 mm par rapport aux pions.
- [x] Vérifier le budget de triangles : voir le tableau du §2.

## 6. Images fixes par lancer de rayons

- [x] Brancher `three-gpu-pathtracer` (0.0.28, chargé à la demande dans un morceau de 200 Ko) : copie de la scène avec les pions instanciés dépliés, lumière principale et environnement photographié.
  - Fin de partie : bouton « Photo de la partie » (12 s au plus, jusqu'à 256 échantillons), aperçu puis partage.
  - Menu : fond calculé une fois au palier haut (10 s au plus), gardé en cache par ambiance, taille d'écran et disposition des pions.
- [ ] Mesurer la durée sur le PC de développement et sur téléphone. En rendu logiciel, 4 échantillons à 240 × 336 prennent 74 s : la carte graphique est indispensable. La classe `WebGLPathTracer` est marquée obsolète par la bibliothèque au profit de `WebGPUPathTracer`.

## Écarté pour l'instant

- Passage à `WebGPURenderer` : il faut réécrire tout le post-traitement, alors que rien n'a encore été mesuré sur téléphone.
- Chaîne glTF et gltf-transform : pas de modèle d'artiste à y faire passer ; les formes sont affinées dans le code.
