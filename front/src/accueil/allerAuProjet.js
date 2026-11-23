import { calme } from "../lib/mouvement.js";

// « Décrire mon projet » (en-tête, lien d'évitement, pied de page) : après le défilement doux vers le composeur, le curseur s'y place.
export function allerAuProjet() {
  setTimeout(() => document.getElementById("projet-texte")?.focus({ preventScroll: true }), calme() ? 0 : 450);
}
