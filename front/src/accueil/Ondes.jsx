import { motion, useReducedMotion } from "motion/react";
import { SORTIE } from "../lib/mouvement.js";

// Rayons en pixels (1 unité = 1 px à grand écran). Le premier, en pointillé, prolonge le cercle de 300 m de la carte.
const RAYONS = [420, 520, 630, 750, 880, 1020];

/* Fond de l'ouverture : des zones de chalandise. Des cercles griotte partent de la carte de démonstration et pâlissent
   avec la distance, comme l'attraction d'un commerce dans le modèle de Huff qui calcule la note. Un halo très doux
   soulève la carte. Les cercles se dessinent une fois à l'arrivée, du plus proche au plus lointain, puis restent fixes. */
export default function Ondes() {
  const reduire = useReducedMotion();
  return (
    <svg className="ondes" viewBox="-1100 -1100 2200 2200" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id="ondes-halo">
          <stop offset="0" stopColor="#d4234f" stopOpacity=".11" />
          <stop offset="1" stopColor="#d4234f" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle r="760" fill="url(#ondes-halo)" />
      {RAYONS.map((r, i) => (
        <motion.circle key={r} r={r} fill="none" stroke="#d4234f" strokeWidth={i === 0 ? 1.5 : 1.25}
          strokeDasharray={i === 0 ? "7 9" : undefined} strokeOpacity={0.3 - i * 0.04}
          initial={reduire ? false : { opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 1.2, ease: SORTIE, delay: 0.45 + i * 0.1 }} />
      ))}
    </svg>
  );
}
