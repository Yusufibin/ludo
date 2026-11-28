# Ludo 3D : plan produit et technique

## 1. Vision

Un Ludo qui ressemble à un vrai jeu de société posé sur une vraie table : bois verni, résine, lumière naturelle, bruit du dé qui roule. Le tout se joue d'une main sur un téléphone, de façon fluide et sans installation.

Deux promesses :

- **Réalisme** : on doit pouvoir confondre une capture d'écran avec une photo.
- **Mobile d'abord** : chaque décision est validée sur un téléphone de milieu de gamme, pas sur un PC.

## 2. Principes d'arbitrage

1. Le réalisme vient surtout de la lumière précalculée et des matériaux, pas d'effets temps réel coûteux.
2. On ne calcule une image que quand quelque chose bouge (rendu à la demande). C'est ce qui protège la batterie et évite la chauffe.
3. Les règles du Ludo restent classiques. L'innovation passe par la physique, la caméra, le son et l'ambiance.
4. Le moteur de règles est séparé du rendu : il est testable seul et réutilisable côté serveur.

## 3. Direction artistique

- **Plateau** : bois massif (noyer) verni, cases incrustées en bois teinté aux quatre couleurs, légère usure sur les bords, grain visible de près.
- **Pions** : bois tourné laqué, base feutrée. Option : résine translucide.
- **Dé** : résine ivoire, coins arrondis, points creusés et peints.
- **Table** : bois brut ou nappe en lin, légère profondeur de champ au loin.
- **Ambiances** (éclairage d'environnement + lumière précalculée) :
  - Salon en fin d'après-midi (lancement)
  - Terrasse au coucher du soleil
  - Café la nuit, sous une lampe suspendue
- **Couleurs des joueurs** : rouge, vert, jaune, bleu en teintes de pigments naturels, jamais néon.
- **Accessibilité** : option daltonisme avec un motif gravé différent sur chaque couleur de pion.

## 4. Gameplay

### Règles de base

- 2 à 4 joueurs, 4 pions chacun, un 6 pour sortir un pion, une capture renvoie le pion adverse à sa base, couloir final par couleur, cases sûres.
- Règles maison paramétrables : sortir aussi avec un 1, trois 6 de suite font perdre le tour, capture obligatoire, rejouer après une capture, arrivée au compte exact ou non.
- **Partie rapide** : 2 pions par joueur, environ 10 minutes.

### Fonctionnalités signature

| Fonctionnalité | Description | Priorité |
|---|---|---|
| Dé physique au geste | Le swipe donne la force et la direction. Le dé roule réellement et la face du dessus donne le résultat. | P0 |
| Lancer équitable | Physique déterministe, force plafonnée, piste de dés bordée. Option « lancer rapide » au simple tap. | P0 |
| Pions animés | Le pion est soulevé, avance case par case en petits arcs et se pose avec un léger rebond et un bruit de bois. | P0 |
| Capture cinématique | Court ralenti, la caméra plonge, le pion adverse est chassé puis revient à sa base. Dure 2 s au maximum, se passe d'un tap, se désactive. | P1 |
| Bots à personnalité | Prudent, Agressif, Rancunier (poursuit celui qui l'a capturé), Opportuniste. Trois niveaux de difficulté. | P1 |
| Passe-et-joue | Plusieurs joueurs sur un seul téléphone. La caméra pivote vers le joueur actif. Mode « à plat » : vue de dessus, chacun lance depuis son coin. | P1 |
| Mode adresse (option) | Le dé peut bousculer les pions. Un pion poussé hors de sa case recule d'une case. | P2 |
| Replay du meilleur moment | Courte séquence de la plus belle capture, partageable en fin de partie. | P2 |
| En ligne | Parties privées par code, puis matchmaking. | P2 |
| Réalité augmentée | Poser le plateau sur une vraie table (WebXR, Android). Sur iOS, seulement via une app native. | P3 |

## 5. Expérience mobile

### Ergonomie

- Portrait par défaut et jouable à une main : toutes les actions se font dans le tiers bas de l'écran, à portée du pouce. Paysage pris en charge.
- Plateau cadré en vue de trois quarts qui tient dans la largeur de l'écran.
- Gestes :
  - swipe : lancer le dé
  - tap sur un pion : le jouer (zone tactile élargie à 48 px minimum, même si le pion paraît plus petit)
  - pincer : zoomer
  - deux doigts : tourner autour du plateau
  - double tap : recentrer
- Les coups jouables sont mis en évidence par un halo doux, avec un aperçu fantôme de la case d'arrivée. S'il n'y a qu'un seul coup possible, il se joue tout seul après 1 s (option).
- Respect des zones sûres de l'écran (encoche, barre de gestes).
- **Retour haptique** sur Android au lancer, à l'impact du dé et à la capture. Safari sur iOS ne prend pas en charge l'API Vibration : le son compense, et l'haptique complète viendra avec une éventuelle app native.
- L'écran reste allumé pendant la partie (Wake Lock API).
- Sauvegarde locale à chaque coup : on reprend la partie même après avoir fermé l'app.

### Installation et chargement

- Application web installable (PWA), en plein écran, jouable hors ligne en solo.
- Premier écran jouable en moins de 3 s en 4G : on charge d'abord un plateau léger, puis les textures HD arrivent en arrière-plan.
- Poids : moins de 5 Mo pour commencer à jouer, moins de 25 Mo au total avec toutes les ambiances.

## 6. Comment obtenir le réalisme sur mobile

### Rendu

- three.js avec `WebGPURenderer`, et repli automatique sur WebGL2 quand WebGPU n'est pas disponible.
- Matériaux PBR avec `MeshPhysicalMaterial` : *clearcoat* pour le vernis, *sheen* pour le feutre. Textures albedo, normal et ORM.
- Éclairage :
  - lumière d'environnement par une HDRI préfiltrée ;
  - lightmaps et occlusion ambiante précalculées dans Blender pour le plateau et la table. Le plateau ne bouge jamais, donc son éclairage parfait ne coûte rien en jeu.
- Une seule lumière dynamique avec ombres, cadrée serré sur le plateau, pour les pions et le dé. Ombres douces.
- Ombres de contact sous les pions (décalque flou) pour qu'ils paraissent bien posés.
- Tone mapping AgX, gestion des couleurs en sRGB.
- Post-effets seulement au palier haut : léger bloom, profondeur de champ pendant la capture cinématique, vignette.
- Anticrénelage MSAA natif, densité de pixels plafonnée à 2.

### Paliers de qualité adaptatifs

| Réglage | Bas | Moyen | Haut |
|---|---|---|---|
| Densité de pixels | 1 | 1,5 | 2 |
| Textures | 1K | 2K | 2K (4K pour le plateau) |
| Ombres | 1024, dures | 2048, douces | 2048, douces + contact |
| Post-effets | aucun | vignette | bloom + profondeur de champ |
| Images par seconde | 30 | 60 | 60 |

- Le palier est choisi par un mini-test de 2 s au premier lancement, puis ajusté en continu. Si le temps d'image dérive (le téléphone chauffe), on baisse d'abord la résolution, puis le reste.
- Mode économie de batterie : 30 images/s, palier bas.

### Budgets (téléphone de milieu de gamme d'environ 3 ans)

- Moins de 80 appels de dessin (instanciation pour les cases et les pions)
- Moins de 250 000 triangles visibles
- Moins de 150 Mo de mémoire GPU (Safari sur iOS ferme l'onglet s'il dépasse ses limites)
- 16 ms maximum par image en jeu, 33 ms au palier bas
- Aucun rendu quand rien ne bouge

### Physique

- Rapier (WASM), en version déterministe pour pouvoir rejouer un lancer à l'identique en ligne.
- La physique ne tourne que pendant le lancer et les chocs. Le reste du temps, les pions se déplacent par animation.
- Collision du dé en cube arrondi. Frottement et rebond réglés pour le bois et la résine, pour un mouvement et un son crédibles.
- Lecture du résultat : une fois le dé immobile, on prend la face dont la normale pointe le plus vers le haut. Un dé coincé contre un bord ou un pion est relancé automatiquement.

### Son

- Sons réels enregistrés : dé sur bois à plusieurs vitesses, pion posé, pion qui glisse, capture.
- Le volume et l'échantillon dépendent de la vitesse réelle de l'impact, fournie par la physique, avec de petites variations de hauteur pour éviter la répétition.
- Ambiance discrète propre à chaque décor : oiseaux sur la terrasse, brouhaha au café.
- Web Audio, activé au premier toucher.

## 7. Architecture technique

**Stack** : TypeScript, Vite, three.js, Rapier, interface en DOM léger (Preact ou Svelte), PWA avec Workbox.

```
src/
  core/      règles, état de la partie, sérialisation (aucune dépendance au rendu)
  ai/        bots et personnalités
  render/    scène, matériaux, caméras, paliers de qualité
  physics/   dé, collisions
  input/     gestes, sélection des pions
  audio/     sons et ambiances
  ui/        menus, interface de jeu
  net/       synchronisation en ligne (phase 4)
```

- Le moteur de règles est une fonction pure (état + action → nouvel état), entièrement couverte par des tests.
- Le rendu écoute les événements de la partie et les met en scène : animation, son, caméra.
- Chaîne des assets 3D : Blender → glTF → gltf-transform (compression meshopt, textures KTX2) → lightmaps précalculées.
- En ligne : un serveur fait autorité (Node, par exemple avec Colyseus). Il tire la graine du lancer et les clients rejouent la même physique.

## 8. Feuille de route

Durées indicatives pour un développeur et un artiste 3D.

| Phase | Contenu | Durée |
|---|---|---|
| 0. Prototype | Plateau simple, règles complètes, dé physique, 1 bot | 2 semaines |
| 1. Sensations | Gestes, animation des pions, sons, caméra automatique | 2 à 3 semaines |
| 2. Réalisme | Assets finaux, lightmaps, 1 ambiance, paliers de qualité | 4 semaines |
| 3. Jeu complet | Bots à personnalité, passe-et-joue, règles maison, PWA, sauvegarde | 3 semaines |
| 4. Social | En ligne par code privé, replay, 2 ambiances de plus | 4 à 6 semaines |
| 5. Bonus | Réalité augmentée Android, app native (haptique iOS, stores) | à décider |

Tests continus sur un panel de quatre téléphones : un iPhone récent, un iPhone ancien, un Android de milieu de gamme et un Android d'entrée de gamme.

## 9. Risques et parades

| Risque | Parade |
|---|---|
| Chauffe et batterie sur les longues parties | Rendu à la demande, paliers dynamiques, mode économie |
| Limites mémoire de Safari sur iOS | Budgets de textures stricts, format KTX2 |
| Dé physique jugé injuste ou trop lent | Force plafonnée, piste bordée, option lancer rapide |
| Différences entre WebGPU et WebGL2 selon les appareils | Tester les deux, repli automatique |
| Capture cinématique lassante | Courte, passable d'un tap, désactivable |
| Téléchargement trop lourd | Chargement progressif, ambiances téléchargées à la demande |

## 10. Mesures de succès

- 55 images/s ou plus en médiane sur un téléphone de milieu de gamme
- Premier lancer de dé moins de 5 s après l'ouverture
- Moins de 1 % de sessions qui plantent
- Part des parties sauvegardées qui sont reprises
- Durée médiane d'une partie, en mode normal et en partie rapide

## 11. Questions ouvertes

- Le jeu en ligne est-il là dès la sortie, ou d'abord le solo et le local ?
- Web seul (PWA), ou aussi une app native pour les stores et l'haptique sur iOS ?
- Modèle économique : gratuit, achat unique, ou ambiances et pions cosmétiques ?
- Quelle ambiance pour le lancement ?
