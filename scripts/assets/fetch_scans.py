"""
Télécharge les scans CC0 listés dans public/assets/CREDITS.md puis lance build_assets.py.

Usage : python3 -I scripts/assets/fetch_scans.py <dossier_sources> [<public/assets>] [--no-build]

Poly Haven : API publique (api.polyhaven.com), fichiers vérifiés par leur MD5.
ambientCG : archives <id>_1K-JPG.zip, dont seules les images JPEG sont extraites.
Les fichiers déjà présents et intègres ne sont pas retéléchargés. Environ 35 Mo.
Dépendance : Pillow (pour build_assets.py).
"""
import hashlib
import io
import json
import os
import subprocess
import sys
import urllib.request
import zipfile

# Poly Haven : identifiant → résolution source (les bois du plateau sont recomposés en 2048 px).
PH_TEXTURES = {
    'fine_grained_wood': '2k',  # tex/walnut_*
    'oak_veneer_01': '2k',  # tex/maple_*
    'terlenka': '1k',  # tex/linen_*
    'wood_floor_deck': '1k',  # tex/deck_*
    'wood_table_001': '1k',  # tex/darkwood_*
}
PH_MAPS = ['Diffuse', 'nor_gl', 'Rough']
PH_HDRIS = ['lebombo', 'venice_sunset', 'warm_bar']  # salon, terrasse, café (1k)
ACG = ['Fabric034', 'Fingerprints005', 'Scratches005', 'SurfaceImperfections003']

UA = {'User-Agent': 'ludo-asset-fetch/1.0'}


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
        return r.read()


def md5(path):
    h = hashlib.md5()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def fetch_checked(entry, path):
    """entry = {'url', 'md5', 'size'} de l'API Poly Haven."""
    if os.path.exists(path) and md5(path) == entry['md5']:
        return 'en cache'
    data = get(entry['url'])
    if hashlib.md5(data).hexdigest() != entry['md5']:
        sys.exit(f'MD5 incorrect pour {entry["url"]}')
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'wb') as f:
        f.write(data)
    return f'{len(data) // 1024} Ko'


def polyhaven(src):
    for aid, res in PH_TEXTURES.items():
        files = json.loads(get(f'https://api.polyhaven.com/files/{aid}'))
        for m in PH_MAPS:
            st = fetch_checked(files[m][res]['jpg'], os.path.join(src, 'ph', aid, m + '.jpg'))
            print(f'  ph/{aid}/{m}.jpg ({res}) : {st}')
    for aid in PH_HDRIS:
        files = json.loads(get(f'https://api.polyhaven.com/files/{aid}'))
        st = fetch_checked(files['hdri']['1k']['hdr'], os.path.join(src, 'ph', f'{aid}_1k.hdr'))
        print(f'  ph/{aid}_1k.hdr : {st}')


def ambientcg(src):
    for aid in ACG:
        dest = os.path.join(src, 'acg', aid)
        if os.path.isdir(dest) and any(n.endswith('.jpg') for n in os.listdir(dest)):
            print(f'  acg/{aid} : en cache')
            continue
        data = get(f'https://ambientcg.com/get?file={aid}_1K-JPG.zip')
        os.makedirs(dest, exist_ok=True)
        n = 0
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            for info in z.infolist():
                name = os.path.basename(info.filename)
                # Seules les images, à plat : aucun chemin de l'archive n'est suivi.
                if not name.lower().endswith('.jpg') or name != info.filename.split('/')[-1] or name.startswith('.'):
                    continue
                with open(os.path.join(dest, name), 'wb') as f:
                    f.write(z.read(info))
                n += 1
        print(f'  acg/{aid} : {n} images ({len(data) // 1024} Ko)')


def main():
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if not args:
        sys.exit(__doc__)
    src = args[0]
    out = args[1] if len(args) > 1 else os.path.join(os.path.dirname(__file__), '..', '..', 'public', 'assets')
    print('Poly Haven')
    polyhaven(src)
    print('ambientCG')
    ambientcg(src)
    if '--no-build' not in sys.argv:
        build = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'build_assets.py')
        subprocess.run([sys.executable, '-I', build, src, out], check=True)


if __name__ == '__main__':
    main()
