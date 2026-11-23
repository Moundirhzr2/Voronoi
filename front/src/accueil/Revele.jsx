import { useLayoutEffect, useRef } from "react";
import { animate, motion, useReducedMotion } from "motion/react";
import { RESSORT, SORTIE } from "../lib/mouvement.js";

/* Révélation au défilement : l'élément monte et apparaît quand il devient visible, une seule fois.
   « rang » décale les éléments frères pour qu'ils arrivent dans l'ordre de lecture. */
export function Revele({ as = "div", rang = 0, children, ...props }) {
  const Balise = motion[as];
  return (
    <Balise initial={{ opacity: 0, y: 18 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.25 }}
      transition={{ ...RESSORT, delay: rang * 0.08 }} {...props}>
      {children}
    </Balise>
  );
}

/* Chiffre qui défile jusqu'à sa valeur (depuis la valeur précédente) ; le texte est écrit directement dans le nœud,
   sans rendu React à chaque image. « actif » à faux : le chiffre attend (par exemple d'être visible). */
export function Compteur({ valeur, format, duree = 1.1, actif = true, depuis = 0 }) {
  const ref = useRef(null), dernier = useRef(depuis);
  const reduire = useReducedMotion();
  useLayoutEffect(() => {
    const el = ref.current;
    if (!actif || valeur == null) { el.textContent = format(dernier.current); return undefined; }
    if (reduire) { dernier.current = valeur; el.textContent = format(valeur); return undefined; }
    const controles = animate(dernier.current, valeur, { duration: duree, ease: SORTIE,
      onUpdate: (v) => { dernier.current = v; el.textContent = format(v); } });
    return () => controles.stop();
  }, [valeur, actif, reduire, duree, format]);
  return <span ref={ref} />;
}
