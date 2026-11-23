import { CursorClick } from "@phosphor-icons/react";

/* Cadre de la carte de démonstration : une carte flottante, et une petite carte blanche qui dit ce qu'on regarde
   (la ville, le réglage, la consigne, la légende). Sert aussi de squelette pendant le chargement de la carte
   (« attente »), à la même taille, pour que rien ne bouge quand elle arrive. */
export default function Cadre({ attente = false, coordonnees = "", aide = "Cliquez pour tester un endroit", zones = false, children }) {
  return (
    <figure className="planche">
      <div className="planche-carte">{attente ? <div className="planche-attente" /> : children}</div>
      <figcaption className="planche-info">
        <span className="planche-titre"><strong>Mulhouse</strong><span aria-hidden="true">{coordonnees}</span></span>
        <span className="planche-sous">Notes pour un restaurant de passage, 300&nbsp;m autour de chaque point</span>
        {aide && <span className="planche-aide"><CursorClick aria-hidden="true" />{aide}</span>}
        <span className="planche-legende">
          <span><b className="pastille-mini" data-niveau="4">9,5</b>9 et plus</span>
          <span><b className="pastille-mini" data-niveau="3">8,0</b>7 à 9</span>
          <span><b className="pastille-mini" data-niveau="2">5,0</b>moins de 7</span>
          {zones && <span className="legende-zones"><b className="degrade-zones" />Zones les mieux notées</span>}
          <span className="legende-resto"><b className="point-resto" />Restaurants existants</span>
        </span>
      </figcaption>
    </figure>
  );
}
