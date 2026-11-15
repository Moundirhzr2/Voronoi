---
name: Cartographie Bordeaux
description: Outil d'aide à l'implantation pour enseignes de restauration. Carte sur fond blanc cadrée comme une planche d'atlas, un seul accent bordeaux, titres en serif romain, données en sans-serif et chasse fixe.
colors:
  canvas: "#ffffff"       # fond de page, blanc
  paper: "#ffffff"        # panneaux et cartes (séparés par des filets, pas par la couleur)
  sunken: "#f4f4f3"       # champs, pistes de curseurs, squelettes, fiche sélectionnée
  line: "#e6e6e4"         # filets
  line-strong: "#d0d0cd"
  ink: "#1a1a1a"          # texte principal et boutons, noir neutre
  ink-2: "#4b4b4b"        # texte secondaire
  ink-3: "#6e6e6e"        # légendes (contraste 5,1:1 sur blanc)
  bordeaux: "#6d1a2d"     # accent unique : actions, sélection, site proposé
  bordeaux-deep: "#541322"
  bordeaux-tint: "#f8eaed"
  ramp: ["#f6e8eb", "#e6bcc5", "#c98694", "#94505a", "#6d1a2d"]  # habitants, une seule teinte
  map-land: "#f3f3f1"
  map-water: "#d7e1e8"
  map-park: "#e4ebdf"
  map-road: "#ffffff"
typography:
  display: "Spectral (Production Type), 500/600, romain : titres, nom de ville, grandes notes d'affichage"
  body: "Geist, 400/500/600, 14-18 px, chiffres en tabular-nums"
  data: "Geist Mono, 400/500 : coordonnées, petites étiquettes, axes de graphique"
radius: { control: 8px, card: 14px, pill: 999px }  # pilule : repères de carte seulement
spacing: [4, 8, 12, 16, 24, 32, 48]
---

# Règles

## Ton
Une maison de vin plutôt qu'un tableau de bord : fond blanc, beaucoup d'air, des filets fins, aucune ombre
lourde, pas de verre dépoli. Le bordeaux est rare et signifie toujours « c'est ici que ça se passe » : bouton
principal, site sélectionné, nouvelle zone de chalandise. Jamais pour décorer.

## Mise en page
- Carte plein écran à droite ; panneau de 400 px à gauche sur `paper`, séparé par un filet.
- En dessous de 900 px : la carte occupe le haut (55 vh), le panneau défile dessous.
- Le panneau se lit de haut en bas comme une question puis sa réponse : ville, type
  d'établissement, réglages repliés, puis le classement.

## Composants
- Bouton principal : fond `ink`, texte `paper`, rayon 8 px, passe au `bordeaux` au survol, enfoncement de 1 px au clic.
- Accueil : titre en Spectral romain (jamais de mot en italique coloré), une seule mention en chasse fixe,
  puis la planche : bandeau de titre, vraie carte cliquable, légende en bas, fiche de note en bas à droite.
- Un seul bloc bordeaux foncé (#4a1220) par page, réservé à la preuve chiffrée.
- Puces de filtre : contour `line-strong`, sélection = fond `bordeaux-tint` + texte `bordeaux`.
- Carte de résultat : rang en serif 28 px, habitants captés en gros chiffres tabulaires,
  barre fine de part relative au meilleur site. Sélectionnée : filet gauche bordeaux 3 px.
- Squelettes de chargement en `sunken`, à la forme exacte des cartes.

## Carte
- Fond de carte gris très clair ; routes blanches ; étiquettes en `ink-3` sur halo blanc.
- Carreaux d'habitants : rampe `ramp`, opacité 0,55, sans contour.
- Concurrents : points `ink` de 5 px avec anneau `paper`.
- Site proposé : pastille bordeaux numérotée ; sa nouvelle zone (cellule de Voronoï) en
  bordeaux 18 % avec contour pointillé ; le cercle de capture en filet `bordeaux` 1 px.

## À ne pas faire
Pas de dégradé, pas de violet, pas de seconde couleur d'accent, pas de texte coloré par une
série de données, pas de serif dans les petits chiffres ni dans les libellés (seules les grandes notes
d'affichage sont en Spectral), pas d'effet de verre ni de lueur hors de la grille « Comment ça marche ».
