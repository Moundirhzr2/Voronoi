// Réglages communs du mouvement. Les composants React passent par Motion (motion/react) avec <MotionConfig reducedMotion="user"> ;
// les pastilles de carte, créées hors de React, passent par l'API Web Animations.

export const RESSORT = { type: "spring", stiffness: 240, damping: 24, mass: 0.9 };
export const RESSORT_VIF = { type: "spring", stiffness: 420, damping: 28 };
export const SORTIE = [0.16, 1, 0.3, 1];
export const calme = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// Les marqueurs de carte portent leur position dans « transform » : on anime « scale », indépendante.
export function eclore(el, delai = 0) {
  if (calme() || !el.animate) return;
  el.animate([{ scale: 0, opacity: 0 }, { scale: 1.12, opacity: 1, offset: 0.7 }, { scale: 1 }],
    { duration: 520, delay: delai, easing: "cubic-bezier(.34,1.56,.64,1)", fill: "backwards" });
}
