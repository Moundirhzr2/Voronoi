import { lazy, Suspense } from "react";
import { motion } from "motion/react";
import { RESSORT } from "../lib/mouvement.js";
import Composeur from "./Composeur.jsx";
import Lanceur from "./Lanceur.jsx";
import TitreVerre from "./TitreVerre.jsx";

// La carte (MapLibre, le plus gros morceau de la page) se charge à part : le titre et la barre s'affichent sans l'attendre.
const Planche = lazy(() => import("./Planche.jsx"));

const monte = (rang) => ({ initial: { opacity: 0, y: 12 }, animate: { opacity: 1, y: 0 }, transition: { ...RESSORT, delay: 0.45 + rang * 0.08 } });

/* Ouverture : la vraie carte de Mulhouse en fond, plein écran ; au milieu, le nom en très grand, une phrase et la barre
   pour décrire son projet. Un voile blanc doux derrière la colonne garde le texte lisible ; autour, la carte reste cliquable. */
export default function Ouverture() {
  return (
    <section className="ouverture" id="ouverture" aria-labelledby="titre">
      <div className="ouverture-texte">
        <h1 id="titre">
          {/* Le mot en verre est un dessin ; les lecteurs d'écran lisent la phrase cachée. */}
          <TitreVerre />
          <span className="visuellement-cache">Terroir : ouvrez votre commerce au bon endroit</span>
        </h1>
        <motion.p className="accroche" {...monte(0)}>Décrivez votre commerce en une phrase, Terroir vous montre où l'ouvrir.</motion.p>
        <motion.div className="ouverture-action" {...monte(1)}>
          <Composeur />
          <Lanceur />
        </motion.div>
      </div>
      {/* Après le texte dans le document (la barre vient en premier au clavier), derrière lui à l'écran. */}
      <Suspense fallback={<div className="ouverture-carte" />}>
        <Planche />
      </Suspense>
    </section>
  );
}
