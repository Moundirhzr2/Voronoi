import { AnimatePresence, motion } from "motion/react";
import { pucesProjet } from "./format.js";
import { RESSORT_VIF } from "./mouvement.js";

const apparition = (i) => ({
  initial: { opacity: 0, scale: 0.9, y: 4 },
  animate: { opacity: 1, scale: 1, y: 0, transition: { ...RESSORT_VIF, delay: i * 0.04 } },
  exit: { opacity: 0, scale: 0.95, transition: { duration: 0.12 } },
});

/* Ce que Terroir a compris de la phrase, en étiquettes qui arrivent une à une ; sinon les activités proches
   (boutons), ou une consigne. « resultat » vient de /api/projet/analyser ; null quand il n'y a rien à montrer. */
export default function Compris({ id, resultat, onChoisir }) {
  let contenu = null;
  if (resultat?.activite) {
    contenu = [<span key="titre" className="compris-titre">Compris</span>,
      ...pucesProjet(resultat, resultat.libelle).map((t, i) =>
        <motion.span key={`p-${t}`} className="compris-puce" layout="position" {...apparition(i + 1)}>{t}</motion.span>),
      resultat.avertissement && <motion.span key="note" className="compris-note" {...apparition(2)}>{resultat.avertissement}</motion.span>];
  } else if (resultat?.alternatives?.length) {
    contenu = [<span key="titre" className="compris-titre">Vouliez-vous dire</span>,
      ...resultat.alternatives.map((a, i) =>
        <motion.button key={`a-${a.cle}`} type="button" className="puce" {...apparition(i + 1)}
          onClick={() => onChoisir?.({ cle: a.cle, libelle: a.libelle })}>{a.libelle}</motion.button>)];
  } else if (resultat) {
    contenu = <span className="compris-note">Activité non reconnue. Nommez le commerce : boulangerie, coiffeur, restaurant japonais…</span>;
  }
  return (
    <p className="compris" id={id} aria-live="polite">
      <AnimatePresence mode="popLayout" initial={false}>{contenu}</AnimatePresence>
    </p>
  );
}
