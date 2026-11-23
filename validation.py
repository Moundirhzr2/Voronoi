"""Validation du score passage : origine des coefficients de score.py et des chiffres de l'accueil.

Ouvertures réelles = établissements SIRENE 56.10A/C créés de 2022 à 2025, à plus de 40 m de tout
établissement actif fin 2021 (on écarte les reprises de fonds). Témoins = carreaux peuplés décalés au
hasard dans leur carré, comme une vraie adresse. Régression logistique sur log(1 + comptages à 300 m),
validée en laissant une ville de côté à chaque fois.
Données : data/brut/sirene/sirene_{code}.json (sirene_telecharger.py) et data/brut/activite_{code}.json.
"""
import json
from pathlib import Path
import numpy as np
from donnees import charger_ville
from pyproj import Transformer

T = Transformer.from_crs(4326, 3035, always_xy=True)
D = str(Path(__file__).resolve().parent / "data")
COUPURE, FIN = "2022-01-01", "2025-12-31"
GROUPES = ["commerce", "bureau", "transport", "etude", "service"]
rng = np.random.default_rng(1)


def compter(points, cibles, r):
    if not len(cibles): return np.zeros(len(points))
    out = np.zeros(len(points))
    for i in range(0, len(points), 256):
        p = points[i:i + 256]
        out[i:i + 256] = (np.hypot(p[:, None, 0] - cibles[:, 0], p[:, None, 1] - cibles[:, 1]) <= r).sum(1)
    return out


def residents(ville, points, r):
    out = np.zeros(len(points))
    for i in range(0, len(points), 256):
        p = points[i:i + 256]
        m = np.hypot(p[:, None, 0] - ville.population_x, p[:, None, 1] - ville.population_y) <= r
        out[i:i + 256] = m @ ville.population
    return out


def capture(ville, comp, points, rayon=1000.0):
    d = np.full(len(ville.population), np.inf)
    for i in range(0, len(comp), 512):
        c = comp[i:i + 512]
        d = np.minimum(d, np.hypot(ville.population_x[:, None] - c[:, 0], ville.population_y[:, None] - c[:, 1]).min(1))
    out = []
    for x, y in points:
        n = np.hypot(ville.population_x - x, ville.population_y - y)
        out.append(ville.population[(n < d) & (n <= rayon)].sum())
    return np.array(out)


def variables(ville, comp, act, points):
    cols = {"capture": capture(ville, comp, points), "hab500": residents(ville, points, 500),
            "resto300": compter(points, comp, 300)}
    for g in GROUPES:
        cols[g] = compter(points, act[g], 300)
    return cols


def ville_donnees(code):
    ville = charger_ville(code, dossier=D)
    etabs = [e for e in json.load(open(rf"{D}\brut\sirene\sirene_{code}.json", encoding="utf8"))
             if e["date_creation"] and str(e["latitude"]).replace(".", "").replace("-", "").isdigit()]
    for e in etabs:
        e["x"], e["y"] = T.transform(float(e["longitude"]), float(e["latitude"]))
    actifs = [e for e in etabs if e["date_creation"] < COUPURE and (not e["date_fermeture"] or e["date_fermeture"] >= COUPURE)]
    comp = np.array([(e["x"], e["y"]) for e in actifs])
    ouv = [e for e in etabs if COUPURE <= e["date_creation"] <= FIN and np.hypot(comp[:, 0] - e["x"], comp[:, 1] - e["y"]).min() >= 40]
    pos = np.array([(e["x"], e["y"]) for e in ouv])
    garde = ville.contient(pos)
    ouv = [e for e, g in zip(ouv, garde) if g]; pos = pos[garde]
    brut = json.load(open(rf"{D}\brut\activite_{code}.json"))
    act = {g: np.array([T.transform(o["lon"], o["lat"]) for o in brut if o["g"] == g]).reshape(-1, 2) for g in GROUPES}
    grille = np.column_stack((ville.population_x, ville.population_y))
    grille = grille[(ville.population > 0) & ville.contient(grille)]
    # Témoins : centres de carreaux peuplés, décalés au hasard dans le carreau.
    temoins = grille + rng.uniform(-100, 100, grille.shape)
    vivant = np.array([e["etat_administratif"] == "A" for e in ouv])
    return ville.nom, variables(ville, comp, act, pos), variables(ville, comp, act, temoins), vivant


def matrice(cols, noms):
    return np.column_stack([np.log1p(cols[n]) for n in noms])


def logistique(X, y, l2=1.0, w=None):
    X = np.column_stack((np.ones(len(X)), X)); b = np.zeros(X.shape[1])
    w = np.ones(len(y)) if w is None else w
    for _ in range(50):
        p = 1 / (1 + np.exp(-X @ b))
        g = X.T @ (w * (p - y)) + l2 * np.r_[0, b[1:]]
        H = (X * (w * p * (1 - p))[:, None]).T @ X + l2 * np.diag(np.r_[0, np.ones(len(b) - 1)])
        b -= np.linalg.solve(H, g)
    return b


def auc(s, y):
    ordre = np.argsort(s); r = np.empty(len(s)); r[ordre] = np.arange(1, len(s) + 1)
    n1 = y.sum(); n0 = len(y) - n1
    return (r[y == 1].sum() - n1 * (n1 + 1) / 2) / (n1 * n0)


villes = [ville_donnees(c) for c in ("68224", "68066", "67482")]
for noms in (["commerce", "bureau", "transport", "etude"],
             ["capture", "hab500", "commerce", "transport", "etude"],
             ):
    res = []
    for k in range(3):
        Xs, ys, ws = [], [], []
        for j, (_, pos, tem, _) in enumerate(villes):
            if j == k: continue
            X = np.vstack((matrice(pos, noms), matrice(tem, noms))); y = np.r_[np.ones(len(pos["capture"])), np.zeros(len(tem["capture"]))]
            Xs.append(X); ys.append(y); ws.append(np.where(y == 1, len(y) / (2 * y.sum()), len(y) / (2 * (len(y) - y.sum()))))
        X, y, w = np.vstack(Xs), np.concatenate(ys), np.concatenate(ws)
        mu, sd = X.mean(0), X.std(0) + 1e-9
        b = logistique((X - mu) / sd, y, w=w)
        _, pos, tem, _ = villes[k]
        Xt = (np.vstack((matrice(pos, noms), matrice(tem, noms))) - mu) / sd
        yt = np.r_[np.ones(len(pos["capture"])), np.zeros(len(tem["capture"]))]
        s = Xt @ b[1:]
        st = s[yt == 0]; sp = s[yt == 1]
        pct = 100 * np.searchsorted(np.sort(st), sp) / len(st)
        res.append((auc(s, yt), pct.mean(), (pct >= 70).mean() * 100))
    print(f"{'+'.join(noms):70s} AUC {np.mean([r[0] for r in res]):.2f}  percentile moyen {np.mean([r[1] for r in res]):.0f}  top30 {np.mean([r[2] for r in res]):.0f} %  " + " | ".join(f"{v[0]}:{r[0]:.2f}" for v, r in zip(villes, res)))

# Modèle final sur les trois villes : coefficients standardisés.
noms = ["commerce", "bureau", "transport", "etude"]
X = np.vstack([np.vstack((matrice(p, noms), matrice(t, noms))) for _, p, t, _ in villes])
y = np.concatenate([np.r_[np.ones(len(p["capture"])), np.zeros(len(t["capture"]))] for _, p, t, _ in villes])
w = np.where(y == 1, len(y) / (2 * y.sum()), len(y) / (2 * (len(y) - y.sum())))
mu, sd = X.mean(0), X.std(0) + 1e-9
b = logistique((X - mu) / sd, y, w=w)
print("coef", dict(zip(["const"] + noms, np.round(b, 3))))
print("mu", dict(zip(noms, np.round(mu, 4)))); print("sd", dict(zip(noms, np.round(sd, 4))))
# Survie : parmi les ouvertures, le modèle sépare-t-il celles encore ouvertes ?
s = np.concatenate([((matrice(p, noms) - mu) / sd) @ b[1:] for _, p, _, _ in villes]); v = np.concatenate([vv for *_, vv in villes])
print(f"survie AUC {auc(s, v.astype(float)):.2f} (n vivantes {v.sum()}, fermées {(~v).sum()})")
# Équilibré : moyenne des percentiles (passage, capture) dans chaque ville.
for nom, p, t, _ in villes:
    def pc(sp, st): return 100 * np.searchsorted(np.sort(st), sp) / len(st)
    sp = ((matrice(p, noms) - mu) / sd) @ b[1:]; st = ((matrice(t, noms) - mu) / sd) @ b[1:]
    pas_p, pas_t = pc(sp, st), pc(st, st)
    cap_p, cap_t = pc(p["capture"], t["capture"]), pc(t["capture"], t["capture"])
    eq_p, eq_t = (pas_p + cap_p) / 2, (pas_t + cap_t) / 2
    for lab, a, c in (("passage", pas_p, pas_t), ("quartier", cap_p, cap_t), ("equilibre", eq_p, eq_t)):
        print(nom, lab, f"top30 {100*(pc(a, c)>=70).mean():.0f} %  moyen {pc(a, c).mean():.0f}")
