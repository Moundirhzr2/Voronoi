"""Interface terminal et carte statique ; les calculs restent accessibles sans CLI."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.collections import LineCollection, PatchCollection
from matplotlib.colors import LinearSegmentedColormap
from matplotlib.patches import Circle, Patch, Rectangle
from matplotlib.lines import Line2D
import numpy as np

from donnees import ErreurDonnees, Ville, charger_ville
from geometrie import Carte
from score import ErreurScore, recommander


FOND = "#0f1011"
TEXTE = "#d0d6e0"
DISCRET = "#8a8f98"
# Sur fond sombre, les carreaux peu peuplés se fondent dans le fond et les plus peuplés ressortent.
RAMPE = LinearSegmentedColormap.from_list("population", ["#16202e", "#24518c", "#3987e5", "#c6defa"])


def tableau_francais(resultat: dict) -> str:
    """Table lisible et réutilisable sans imprimer depuis le moteur."""
    lignes = [f"{resultat['ville']['nom']} — recommandations",
              "Rang | Latitude  | Longitude | Habitants captés | Rayon vide | Trois concurrents les plus touchés",
              "-----|-----------|-----------|------------------|------------|----------------------------------"]
    for rang, site in enumerate(resultat["sites"], 1):
        touches = "; ".join(f"{c['nom']} ({c['population_perdue']:.1f})"
                            for c in site["concurrents_touches"][:3]) or "Aucun"
        rayon = f"{site['rayon_vide']:.0f} m" if site["rayon_vide"] is not None else "Sans limite"
        lignes.append(f"{rang:4d} | {site['lat']:.6f} | {site['lon']:.6f} | "
                      f"{site['population_captee']:16.1f} | {rayon:>10} | {touches}")
    return "\n".join(lignes)


def tracer_carte(ville: Ville, resultat: dict, destination: str | Path) -> None:
    """Carte métrique : carreaux de 200 m, contours, Voronoï et sites numérotés."""
    concurrents = ville.filtrer(resultat["parametres"]["amenities"],
                               resultat["parametres"]["cuisines"])
    with plt.rc_context({"text.color": TEXTE, "axes.labelcolor": TEXTE,
                         "xtick.color": TEXTE, "ytick.color": TEXTE,
                         "font.size": 10, "axes.edgecolor": TEXTE,
                         "savefig.facecolor": FOND}):
        figure, axe = plt.subplots(figsize=(12, 10), facecolor=FOND)
        axe.set_facecolor(FOND)
        peuple = ville.population > 0
        carreaux = PatchCollection([Rectangle((x - 100, y - 100), 200, 200)
                                    for x, y in zip(ville.population_x[peuple], ville.population_y[peuple])],
                                   cmap=RAMPE, edgecolors="none", zorder=1)
        carreaux.set_array(ville.population[peuple])
        axe.add_collection(carreaux)
        barre = figure.colorbar(carreaux, ax=axe, fraction=0.028, pad=0.025, shrink=0.5)
        barre.set_label("Habitants par carreau de 200 m", color=TEXTE)
        barre.ax.tick_params(colors=TEXTE)
        barre.outline.set_edgecolor("#34343a")
        for contour in ville.contours:
            axe.plot(*contour.T, color=TEXTE, linewidth=1.3, zorder=4)
        if concurrents:
            carte = Carte(concurrents, ville.bornes)
            segments = [segment[:2] for segment in carte.segments_voronoi()]
            axe.add_collection(LineCollection(segments, colors="#d0d6e0", linewidths=0.5,
                                              alpha=0.3, zorder=2))
            axe.scatter([c.x for c in concurrents], [c.y for c in concurrents],
                        s=9, color="#f7f8f8", edgecolor=FOND, linewidth=0.4, zorder=5)
        rayon = resultat["parametres"]["rayon_max"]
        for rang, site in enumerate(resultat["sites"], 1):
            if rayon is not None:
                axe.add_patch(Circle((site["x"], site["y"]), rayon, fill=False,
                                     edgecolor="#e6ae60", linewidth=1.0, alpha=0.8, zorder=3))
            axe.scatter([site["x"]], [site["y"]], s=300, color="#e6ae60",
                        edgecolor=FOND, linewidth=1.5, zorder=6)
            axe.text(site["x"], site["y"], str(rang), color=FOND,
                     ha="center", va="center", weight="bold", zorder=7)
        # Cadrage sur la commune : la zone de chargement sert au calcul, pas à la lecture.
        sommets = np.vstack(ville.contours)
        xmin, ymin = sommets.min(axis=0) - 700
        xmax, ymax = sommets.max(axis=0) + 700
        axe.set_xlim(xmin, xmax)
        axe.set_ylim(ymin, ymax)
        axe.set_aspect("equal")
        # Les coordonnées projetées ne disent rien au lecteur : l'échelle suffit.
        axe.set_xticks([])
        axe.set_yticks([])
        for bord in axe.spines.values():
            bord.set_edgecolor("#34343a")
        longueur = 1000 if xmax - xmin >= 5000 else 200
        x0, y0 = xmin + 0.04 * (xmax - xmin), ymin + 0.04 * (ymax - ymin)
        axe.plot([x0, x0 + longueur], [y0, y0], color=TEXTE, linewidth=3, zorder=8)
        axe.text(x0 + longueur / 2, y0 + 0.015 * (ymax - ymin), f"{longueur} m",
                 ha="center", color=TEXTE, zorder=8,
                 bbox={"facecolor": FOND, "edgecolor": "none", "pad": 3})
        legende = [Line2D([], [], color=TEXTE, label="Limite communale"),
                   Line2D([], [], linestyle="none", marker=".", color="#f7f8f8", label="Concurrents"),
                   Line2D([], [], color="#d0d6e0", alpha=0.5, linewidth=0.6, label="Zones de chalandise actuelles (Voronoï)"),
                   Line2D([], [], linestyle="none", marker="o", color="#e6ae60", label="Emplacements proposés, du meilleur (1) au moins bon")]
        if rayon is not None:
            legende.append(Patch(facecolor="none", edgecolor="#e6ae60", label=f"Rayon de capture : {rayon:g} m"))
        # Sous la carte : une légende posée dessus masquerait des restaurants.
        axe.legend(handles=legende, loc="upper left", bbox_to_anchor=(0, -0.015), ncol=2,
                   frameon=False, labelcolor=TEXTE, fontsize=9)
        axe.set_title(f"{ville.nom} · Implantations proposées", color=TEXTE, loc="left", pad=18, fontsize=18)
        figure.text(0.08, 0.045,
                    "Données © contributeurs OpenStreetMap (ODbL) · Insee, Filosofi 2021",
                    color=DISCRET, fontsize=8)
        figure.text(0.08, 0.025,
                    "Distances à vol d’oiseau · Habitants uniquement · Faisabilité des terrains non vérifiée",
                    color=DISCRET, fontsize=8)
        figure.subplots_adjust(left=0.08, right=0.91, bottom=0.17, top=0.92)
        figure.savefig(destination, dpi=160)
        plt.close(figure)


def main() -> None:
    """Charger, comparer les deux méthodes, puis écrire les résultats et la carte."""
    analyseur = argparse.ArgumentParser(description="Où ouvrir un restaurant dans une commune française ?")
    analyseur.add_argument("code", help="Code INSEE de la commune")
    analyseur.add_argument("--type", dest="amenities", action="append", help="Type OSM, répétable")
    analyseur.add_argument("--cuisine", dest="cuisines", action="append", help="Cuisine OSM, répétable")
    analyseur.add_argument("--n", type=int, default=5)
    analyseur.add_argument("--methode", choices=("cercles", "grille"), default="grille")
    analyseur.add_argument("--rayon", type=float, default=1000.0)
    arguments = analyseur.parse_args()
    try:
        ville = charger_ville(arguments.code)
        parametres = dict(amenities=arguments.amenities, cuisines=arguments.cuisines,
                          n=arguments.n, rayon_max=arguments.rayon)
        resultat = recommander(ville, methode=arguments.methode, **parametres)
        autre = recommander(ville, methode="grille" if arguments.methode == "cercles" else "cercles",
                            **{**parametres, "n": 1})
        # Même n=0 doit permettre de calculer la comparaison analytique.
        reference = resultat if arguments.n else recommander(ville, methode=arguments.methode,
                                                            **{**parametres, "n": 1})
        cercles, grille = (reference, autre) if arguments.methode == "cercles" else (autre, reference)
        meilleur_cercle = max((s["population_captee"] for s in cercles["sites"]), default=0.0)
        meilleure_grille = max((s["population_captee"] for s in grille["sites"]), default=0.0)
        pourcentage = 100 * meilleur_cercle / meilleure_grille if meilleure_grille else None
        resultat["comparaison"] = {"meilleur_cercles": meilleur_cercle, "meilleur_grille": meilleure_grille,
                                  "cercles_sur_grille_pourcent": pourcentage,
                                  "methode_effective_cercles": cercles["parametres"]["methode_effective"]}
        sorties = Path("sorties")
        sorties.mkdir(exist_ok=True)
        (sorties / f"{ville.code}_recommandations.json").write_text(
            json.dumps(resultat, ensure_ascii=False, indent=2, allow_nan=False), encoding="utf-8")
        tracer_carte(ville, resultat, sorties / f"{ville.code}_carte.png")
        print(tableau_francais(resultat))
        print(f"\nConcurrents : {resultat['comptages']['concurrents']} ; "
              f"carreaux chargés : {resultat['comptages']['carreaux']} ; "
              f"habitants dans la commune : {resultat['comptages']['residents_commune']:.1f} "
              f"(population officielle : {ville.population_officielle}).")
        comparaison = f"{pourcentage:.2f} % de la grille" if pourcentage is not None else "ratio indéfini (grille à zéro)"
        print(f"Cercles : {meilleur_cercle:.1f} ; grille : {meilleure_grille:.1f} ; {comparaison}.")
        for avertissement in resultat["avertissements"]:
            print("Attention : " + avertissement)
        if (ville.population_officielle and
                abs(resultat["comptages"]["residents_commune"] / ville.population_officielle - 1) > 0.15):
            print("Attention : la population des carreaux diffère de plus de 15 % du chiffre officiel.")
        print(f"Sorties : {sorties / (ville.code + '_recommandations.json')} et "
              f"{sorties / (ville.code + '_carte.png')}")
    except (ErreurDonnees, ErreurScore, OSError) as erreur:
        analyseur.exit(1, f"Erreur : {erreur}\n")


if __name__ == "__main__":
    main()
