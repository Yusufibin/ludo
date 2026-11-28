"""
Prépare les assets scannés (CC0) pour le web : WebP aux tailles utiles, imperfections regroupées.
Usage : python3 -I scripts/assets/build_assets.py <dossier_sources> <dossier_public_assets>
Le dossier source contient ph/<id>/{Diffuse,nor_gl,Rough}.jpg, ph/<id>_1k.hdr (Poly Haven)
et acg/<id>/<id>_1K-JPG_*.jpg (ambientCG). Voir public/assets/CREDITS.md pour les sources.
"""
import os, shutil, sys
from PIL import Image, ImageOps

src, out = sys.argv[1], sys.argv[2]
tex = os.path.join(out, 'tex'); hdri = os.path.join(out, 'hdri')
os.makedirs(tex, exist_ok=True); os.makedirs(hdri, exist_ok=True)

def save(im, name, size, q=80, gray=False):
    im = im.convert('L' if gray else 'RGB')
    if size and im.size != (size, size):
        im = im.resize((size, size), Image.LANCZOS)
    p = os.path.join(tex, name + '.webp')
    im.save(p, 'WEBP', quality=q, method=6)
    print(f'{name}.webp {im.size[0]}px {os.path.getsize(p)//1024} Ko')

def ph(aid, m):
    return Image.open(os.path.join(src, 'ph', aid, m + '.jpg'))

# Bois du plateau (composés dans la texture du plateau) : haute définition.
for aid, name in [('fine_grained_wood', 'walnut'), ('oak_veneer_01', 'maple')]:
    save(ph(aid, 'Diffuse'), name + '_col', 2048, 82)
    save(ph(aid, 'nor_gl'), name + '_nor', 1024, 90)
    save(ph(aid, 'Rough'), name + '_rough', 512, 80, gray=True)
# Tables (répétées) : 1K.
for aid, name in [('terlenka', 'linen'), ('wood_floor_deck', 'deck'), ('wood_table_001', 'darkwood')]:
    save(ph(aid, 'Diffuse'), name + '_col', 1024, 82)
    save(ph(aid, 'nor_gl'), name + '_nor', 1024, 88)
    save(ph(aid, 'Rough'), name + '_rough', 512, 80, gray=True)

def acg(aid, m):
    return Image.open(os.path.join(src, 'acg', aid, f'{aid}_1K-JPG_{m}.jpg')).convert('L')

# Feutre : luminance normalisée (teinte appliquée dans le jeu).
save(ImageOps.autocontrast(acg('Fabric034', 'Color'), cutoff=1), 'felt_col', 512, 80, gray=True)
save(Image.open(os.path.join(src, 'acg', 'Fabric034', 'Fabric034_1K-JPG_NormalGL.jpg')), 'felt_nor', 512, 88)

# Imperfections regroupées : R = traces de doigts, G = rayures, B = traînées / poussière.
fp = ImageOps.autocontrast(acg('Fingerprints005', 'Roughness'), cutoff=0.5)
sc = ImageOps.autocontrast(acg('Scratches005', 'Opacity'), cutoff=0.2)
du = ImageOps.autocontrast(acg('SurfaceImperfections003', 'Opacity'), cutoff=1)
save(Image.merge('RGB', (fp, sc, du)), 'imperfections', 1024, 85)

for aid, name in [('lebombo', 'salon'), ('venice_sunset', 'terrasse'), ('warm_bar', 'cafe')]:
    shutil.copy(os.path.join(src, 'ph', f'{aid}_1k.hdr'), os.path.join(hdri, name + '.hdr'))
    print(f'{name}.hdr {os.path.getsize(os.path.join(hdri, name + ".hdr"))//1024} Ko')
