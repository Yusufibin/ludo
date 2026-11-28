"""
Prépare les sons enregistrés (CC0, Freesound) qui remplacent la synthèse de src/audio/audio.ts.

Usage : python3 -I scripts/assets/build_audio.py <dossier_cache> <public/audio>

Pour chaque son du jeu : télécharge l'aperçu HQ public de l'enregistrement source (mis en cache),
découpe l'impact choisi, coupe les graves parasites, passe en mono 48 kHz, normalise la crête,
puis écrit <nom>.ogg (Vorbis) et <nom>.m4a (AAC, pour Safari) et manifest.json.
Les découpes ont été choisies par détection des transitoires isolés (un impact suivi d'un silence),
pas à l'oreille : à réécouter sur téléphone. Sources et licences : public/assets/CREDITS.md.
Dépendance : ffmpeg (avec libvorbis).
"""
import json, os, re, subprocess, sys, urllib.request

# nom du jeu : (id Freesound, auteur, début s, durée s, fondu de sortie s, crête visée dBFS)
CUTS = {
    'dice-wood-soft': (485950, 'aunrea', 1.613, 0.110, 0.05, -1.0),
    'dice-wood-mid': (485950, 'aunrea', 1.010, 0.120, 0.05, -1.0),
    'dice-wood-hard': (558204, 'jakubp.jp', 0.292, 0.140, 0.06, -1.0),
    'dice-felt-soft': (185982, '2BACH', 14.460, 0.100, 0.05, -1.0),
    'dice-felt-mid': (185967, '2BACH', 6.790, 0.110, 0.05, -1.0),
    'dice-felt-hard': (185967, '2BACH', 1.465, 0.110, 0.05, -1.0),
    'pawn-tap': (546119, 'el_boss', 0.000, 0.110, 0.04, -1.0),
    'pawn-land': (556387, 'zachrau', 4.070, 0.280, 0.12, -1.0),
    'pawn-slide': (546118, 'el_boss', 0.000, 0.340, 0.08, -4.0),
    'capture': (707342, 'mht23SD', 0.140, 1.050, 0.35, -1.0),
    'finish': (879785, 'Qvantor', 0.105, 0.950, 0.30, -4.0),
    'shake': (629983, 'Flem0527', 0.165, 0.115, 0.04, -1.0),
}

UA = {'User-Agent': 'Mozilla/5.0 (ludo-asset-build)'}


def fetch(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60).read()


def source(cache, sid, user):
    path = os.path.join(cache, f'{sid}.mp3')
    if not os.path.exists(path):
        page = fetch(f'https://freesound.org/people/{user}/sounds/{sid}/').decode('utf-8', 'replace')
        if 'creativecommons.org/publicdomain/zero/1.0' not in page:
            sys.exit(f'{sid} : licence CC0 introuvable sur la page, arrêt')
        m = re.search(r'https://cdn\.freesound\.org/previews/\d+/%d_\d+-hq\.mp3' % sid, page)
        if not m:
            sys.exit(f'{sid} : aperçu introuvable')
        open(path, 'wb').write(fetch(m.group(0)))
    return path


def ffmpeg(*args):
    return subprocess.run(['ffmpeg', '-hide_banner', '-nostdin', '-y', *args], capture_output=True, text=True, check=True)


def main():
    cache, out = sys.argv[1], sys.argv[2]
    os.makedirs(cache, exist_ok=True)
    os.makedirs(out, exist_ok=True)
    for name, (sid, user, start, dur, fade, peak) in CUTS.items():
        src = source(cache, sid, user)
        # Fondu d'entrée de 2 ms (pas de clic), passe-haut contre les grondements de manipulation.
        chain = f'atrim=start={start}:duration={dur},asetpts=PTS-STARTPTS,highpass=f=70,afade=t=in:d=0.002,afade=t=out:st={dur - fade:.3f}:d={fade}'
        tmp = os.path.join(cache, name + '.wav')
        ffmpeg('-i', src, '-af', chain, '-ac', '1', '-ar', '48000', '-c:a', 'pcm_f32le', tmp)
        det = ffmpeg('-i', tmp, '-af', 'volumedetect', '-f', 'null', '-').stderr
        max_db = float(re.search(r'max_volume: (-?[\d.]+) dB', det).group(1))
        gain = f'volume={peak - max_db:.2f}dB'
        ffmpeg('-i', tmp, '-af', gain, '-c:a', 'libvorbis', '-q:a', '5', os.path.join(out, name + '.ogg'))
        ffmpeg('-i', tmp, '-af', gain, '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', os.path.join(out, name + '.m4a'))
        os.remove(tmp)
        size = os.path.getsize(os.path.join(out, name + '.ogg')) // 1024
        print(f'{name:<15} {sid:>7} {user:<10} {start:6.3f}s +{dur:.3f}s  gain {peak - max_db:+5.1f} dB  {size} Ko')
    json.dump(sorted(CUTS), open(os.path.join(out, 'manifest.json'), 'w'), indent=1)
    print('manifest.json :', len(CUTS), 'sons')


if __name__ == '__main__':
    main()
