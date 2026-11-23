import { lazy, Suspense } from "react";
import { motion } from "motion/react";
import { RESSORT, SORTIE } from "../lib/mouvement.js";
import Cadre from "./Cadre.jsx";
import Composeur from "./Composeur.jsx";
import Lanceur from "./Lanceur.jsx";
import Ondes from "./Ondes.jsx";

// La carte (MapLibre, le plus gros morceau de la page) se charge à part : le titre et la barre s'affichent sans l'attendre.
const Planche = lazy(() => import("./Planche.jsx"));

// Ordre d'arrivée : les deux lignes du titre, le chapeau, la barre ; la carte monte à côté. Des fondus courts, sans effet de manche.
const monte = (rang) => ({ initial: { opacity: 0, y: 12 }, animate: { opacity: 1, y: 0 }, transition: { ...RESSORT, delay: 0.05 + rang * 0.07 } });

/* Ouverture : la promesse, la barre pour décrire son projet, et une vraie carte de Mulhouse qu'on peut cliquer. */
export default function Ouverture() {
  return (
    <section className="ouverture" id="ouverture" aria-labelledby="titre">
      {/* « layout » : quand la barre d'adresse s'ouvre, la colonne recentrée glisse au lieu de sauter. */}
      <motion.div className="ouverture-texte" layout="position" transition={RESSORT}>
        <h1 id="titre">
          <motion.span className="ligne" {...monte(0)}>Ouvrez votre commerce</motion.span>{" "}
          <motion.span className="ligne" {...monte(1)}>au bon endroit.</motion.span>
        </h1>
        <motion.p className="chapeau" {...monte(2)}>
          Décrivez votre projet en une phrase. <span translate="no">Terroir</span> compare chaque rue de votre ville et vous montre où ouvrir.
        </motion.p>
        <motion.div className="ouverture-action" {...monte(3)}>
          <Composeur />
          <Lanceur />
        </motion.div>
      </motion.div>
      <motion.div className="ouverture-planche" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.7, ease: SORTIE, delay: 0.2 }}>
        <Ondes />
        <Suspense fallback={<Cadre attente />}>
          <Planche />
        </Suspense>
      </motion.div>
    </section>
  );
}
