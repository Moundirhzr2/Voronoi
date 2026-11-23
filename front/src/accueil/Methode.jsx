import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { SORTIE, RESSORT_VIF } from "../lib/mouvement.js";
import { Revele } from "./Revele.jsx";
import suggestions from "./captures/suggestions.jpg";
import detail from "./captures/detail.jpg";
import point from "./captures/point.jpg";

// Trois vraies captures de la carte de travail (Mulhouse, une boulangerie), une par étape.
const ETAPES = [
  { titre: "Décrivez votre projet", image: suggestions,
    texte: "Une phrase suffit : boulangerie, coiffeur, restaurant japonais… Terroir propose les cinq meilleurs emplacements de la ville et colore les rues selon leur note.",
    alt: "La carte de travail : le projet « boulangerie artisanale », les cinq emplacements proposés à Mulhouse et la ville colorée selon la note." },
  { titre: "Comprenez chaque emplacement", image: detail,
    texte: "Chaque note s'explique : clients à portée, concurrents autour, passage, commerces voisins. La zone où vous seriez le plus proche s'affiche sur la carte.",
    alt: "Le premier emplacement ouvert : ses raisons, et sa zone de clientèle dessinée sur la carte." },
  { titre: "Testez n'importe quelle adresse", image: point,
    texte: "Cliquez sur la carte ou tapez une adresse : la note arrive avec ses raisons. Gardez les meilleures et partagez le lien.",
    alt: "Une adresse testée sur la carte : sa note de 9,0 sur 10 et ses raisons dans une bulle." },
];

/* Comment ça marche : trois étapes à gauche (un onglet chacune), la capture de l'étape à droite. On change d'étape
   au clic ou aux flèches du clavier ; rien ne défile tout seul. */
export default function Methode() {
  const [active, setActive] = useState(0);
  function touche(e) {
    const pas = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!pas) return;
    e.preventDefault();
    const suivante = (active + pas + ETAPES.length) % ETAPES.length;
    setActive(suivante);
    document.getElementById(`etape-${suivante}`)?.focus();
  }
  return (
    <section className="methode" id="methode" aria-labelledby="methode-titre" tabIndex={-1}>
      <Revele>
        <div className="section-tete">
          <h2 id="methode-titre">Comment ça marche</h2>
          <p>Trois gestes, du projet à l'adresse.</p>
        </div>
        <div className="etapes-liste" role="tablist" aria-orientation="vertical" aria-label="Étapes" onKeyDown={touche}>
          {ETAPES.map((e, i) => (
            <button key={e.titre} type="button" role="tab" className="etape" id={`etape-${i}`} aria-selected={active === i} aria-controls="etape-ecran"
              tabIndex={active === i ? 0 : -1} onClick={() => setActive(i)}>
              {active === i && <motion.span className="etape-trait" layoutId="etape-trait" transition={RESSORT_VIF} aria-hidden="true" />}
              <span className="etape-titre">{e.titre}</span>
              <span className="etape-texte">{e.texte}</span>
            </button>
          ))}
        </div>
      </Revele>
      <Revele rang={1} className="ecran" id="etape-ecran" role="tabpanel" aria-labelledby={`etape-${active}`}>
        <AnimatePresence initial={false}>
          <motion.img key={active} src={ETAPES[active].image} alt={ETAPES[active].alt} width={1440} height={900} loading="lazy" decoding="async"
            initial={{ opacity: 0, scale: 1.015 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.45, ease: SORTIE }} />
        </AnimatePresence>
      </Revele>
    </section>
  );
}
