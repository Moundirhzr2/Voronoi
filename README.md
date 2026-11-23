<h1 align="center">Voronoi</h1>

<p align="center">
  <b>Terroir</b> : décrivez votre commerce en une phrase, la carte vous dit où l'ouvrir.<br>
  Un exercice de géométrie algorithmique devenu un vrai produit web.
</p>

<p align="center">
  Projet universitaire · Master 1 Informatique et Mobilité, Université de Haute-Alsace<br>
  Module « Algorithmique géométrique appliquée à l'image » · Réalisé par Moundir Houazar
</p>

<p align="center">
  <img src="docs/accueil.png" width="100%" alt="Accueil de Terroir : la phrase du projet, la ville, et une carte de Mulhouse colorée par note d'opportunité">
</p>

On tape « une boulangerie artisanale près des écoles à Mulhouse ». Terroir comprend l'activité et la ville, note
chaque carreau de 200 m de la commune sur 10, propose les cinq meilleurs emplacements et explique chaque note en mots
simples : clients à portée, concurrents autour, passage dans la rue, commerces voisins.

## Démonstration

<p align="center">
  <img src="docs/demo.gif" width="100%" alt="Vidéo : la phrase est tapée sur l'accueil, la carte de Mulhouse se colore, le premier emplacement s'ouvre avec ses raisons, puis une adresse cliquée sur la carte reçoit sa note">
</p>

<p align="center"><sub>Vidéo en pleine résolution : <code>docs/demo.mp4</code> (22 s)</sub></p>

## Ce qui le distingue

| | |
|---|---|
| **Validé sur des ouvertures réelles** | Le score de passage vient d'une régression logistique ajustée sur **296 restaurants ouverts entre 2022 et 2025** (registre SIRENE), comparés à des adresses tirées au hasard, et validée en laissant chaque ville de côté tour à tour. **47 % des vraies ouvertures** tombent dans les 30 % des emplacements les mieux notés. |
| **De vrais modèles de géographie commerciale** | Le **modèle de Huff** estime la part de clientèle qu'un emplacement capterait. Les **zones de Voronoï** montrent les habitants dont vous seriez le commerce le plus proche. La note finale est un rang dans la commune, pas un chiffre arbitraire. |
| **Toute la France, que des données ouvertes** | Population carroyée Insee Filosofi 2021 (200 m), commerces et arrêts OpenStreetMap, établissements SIRENE, contours des communes, géocodage de la Géoplateforme IGN. Rien à saisir à la main. |
| **Une phrase suffit** | Un catalogue de plus de quarante activités, avec leurs synonymes, comprend la phrase sans modèle de langage : activité, cuisine, clientèle, gamme et ville. Le résultat est reproductible et testé. |
| **Honnête sur ses limites** | Seule la note « restaurant de passage » est validée sur des ouvertures ; l'interface le dit. Les locaux libres sont présentés comme probables, « à vérifier sur place ». |

<table>
  <tr>
    <td width="33%" valign="top">
      <img src="front/src/accueil/captures/suggestions.jpg" alt="Les cinq emplacements proposés et la ville colorée selon la note">
      <br><b>Cinq emplacements.</b> La ville se colore selon la note, les meilleurs coins sont numérotés.
    </td>
    <td width="33%" valign="top">
      <img src="front/src/accueil/captures/detail.jpg" alt="Un emplacement ouvert : ses raisons et sa zone de Voronoï">
      <br><b>Chaque note s'explique.</b> Les raisons en mots simples, et la zone de Voronoï dessinée sur la carte.
    </td>
    <td width="33%" valign="top">
      <img src="front/src/accueil/captures/point.jpg" alt="Une adresse testée : note de 9 sur 10 et ses raisons">
      <br><b>N'importe quelle adresse.</b> Un clic ou une adresse tapée : la note arrive avec ses raisons.
    </td>
  </tr>
</table>

## Sous le capot

- **Serveur** : Python, FastAPI, NumPy et pyproj (calculs en mètres, projection européenne EPSG:3035), VTK pour la géométrie. Les données sont téléchargées puis gardées en cache à la première recherche d'une ville.
- **Interface** : React 19, Vite, Motion pour les animations, MapLibre pour la carte vectorielle. Utilisable au clavier, sur téléphone, avec les réglages « réduire les animations » et « réduire la transparence » du système.
- **Produit** : recherches enregistrées et partageables par lien, comparateur d'adresses, export CSV, page de tarifs et formulaire de contact protégé contre les robots.
- **Déploiement** : image Docker en plusieurs étapes (construction de l'interface, puis serveur) avec contrôle de santé.
- **Qualité** : 195 tests Python et 34 tests JavaScript ; les tests Python interdisent tout accès au réseau.

<p align="center">
  <img src="docs/telephone.png" width="300" alt="Terroir sur téléphone : le menu ouvert au-dessus de l'accueil">
</p>

## Lancer le site

```bash
pip install -r requirements.txt
cd front && npm ci && npm run build && cd ..
uvicorn api:app --port 8010
```

Puis ouvrir `127.0.0.1:8010` dans le navigateur. Avec Docker :

```bash
docker build -t voronoi .
docker run -p 8010:8010 voronoi
```

En terminal, sans interface : `python cli.py 68224 --n 5` (code Insee de la commune, ici Mulhouse).

## Tests

```bash
pip install -r requirements-dev.txt
python -m pytest
cd front && npm test
```

Les tests Python rejouent les données de Mulhouse en cache : lancez d'abord une recherche sur Mulhouse depuis le site.

## Au départ : l'application bureau

Le projet est né d'un sujet de M1 : trouver le restaurant le plus proche d'un clic avec le **diagramme de Voronoï**
et la **triangulation de Delaunay**. Cette première version, une application bureau VTK et PySide6, est dans
`desktop/` avec son propre guide. Elle montre le même problème en 2D et en 3D : les cônes de distance, dont
l'enveloppe inférieure vue de dessus est le diagramme de Voronoï, et le relèvement sur un paraboloïde, dont
l'enveloppe convexe inférieure donne la triangulation de Delaunay.

<table>
  <tr>
    <td width="33%" valign="top">
      <img src="desktop/captures/ui_carte.png" alt="Application bureau : carte de Voronoï des 30 restaurants">
      <br><b>Voronoï et Delaunay</b> sur 30 restaurants, plus proche en un clic.
    </td>
    <td width="33%" valign="top">
      <img src="desktop/captures/ui_cones.png" alt="Vue 3D des cônes de distance">
      <br><b>Cônes 3D</b> : le diagramme vu comme une enveloppe de distances.
    </td>
    <td width="33%" valign="top">
      <img src="desktop/captures/ui_paraboloide.png" alt="Vue 3D du relèvement sur le paraboloïde">
      <br><b>Paraboloïde</b> : Delaunay obtenu par une enveloppe convexe.
    </td>
  </tr>
</table>

Banc d'essai : 100 000 restaurants indexés en 7,1 s, puis 1 000 recherches du plus proche en 1,5 ms.

```bash
cd desktop
pip install -r requirements.txt
python app.py
```

## Organisation

| Fichier | Rôle |
|---|---|
| `api.py` | API web : villes, notes, évaluation d'adresses, recherches, contact |
| `activites.py` | Catalogue des activités et lecture de la phrase du projet |
| `opportunite.py` | Demande (modèle de Huff), concurrence et note d'opportunité |
| `score.py` | Scores de passage et de quartier (zones de Voronoï) |
| `geometrie.py` | Moteur Voronoï et Delaunay (VTK) |
| `donnees.py` | Téléchargement et cache des données ouvertes |
| `validation.py` | Validation du score sur les ouvertures SIRENE |
| `projets.py` | Recherches enregistrées |
| `cli.py` | Version terminal avec carte statique |
| `front/` | Interface React : accueil (`src/accueil`) et carte de travail (`src/app`) |
| `desktop/` | Application bureau d'origine (VTK, PySide6) |
