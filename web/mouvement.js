// Motion design avec Motion (la bibliothèque de Framer Motion, version sans React).
// Tout passe par ces quelques fonctions : sans la bibliothèque, ou si l'utilisateur demande moins
// d'animations, la page s'affiche directement dans son état final.
"use strict";

const M = window.Motion;
const calme = !M || matchMedia("(prefers-reduced-motion: reduce)").matches;
const RESSORT = { type: "spring", stiffness: 240, damping: 24, mass: 0.9 };
const RESSORT_VIF = { type: "spring", stiffness: 420, damping: 28 };
const SORTIE = [0.16, 1, 0.3, 1];
if (!calme) document.documentElement.classList.add("anime");

const cibles = (cible) => (typeof cible === "string" ? [...document.querySelectorAll(cible)]
  : cible instanceof Element ? [cible] : [...(cible || [])]);

// Entrée en douceur : montée + fondu, en cascade quand il y a plusieurs éléments.
function entrer(cible, { y = 18, delai = 0, pas = 0.06, echelle = 1 } = {}) {
  const els = cibles(cible);
  if (!els.length) return;
  if (calme) { els.forEach((e) => { e.style.opacity = ""; }); return; }
  M.animate(els, { opacity: [0, 1], transform: [`translateY(${y}px) scale(${echelle})`, "translateY(0px) scale(1)"] },
    { ...RESSORT, delay: M.stagger(pas, { startDelay: delai }) });
}

// Révélation au défilement : chaque élément [data-revele] entre quand il devient visible.
function revelerAuDefilement(racine = document) {
  const els = [...racine.querySelectorAll("[data-revele]")];
  if (calme) { els.forEach((e) => e.removeAttribute("data-revele")); return; }
  M.inView(els, (x) => {
    const el = x.target ?? x; // Motion 11 donne une entrée IntersectionObserver, Motion 12 l'élément.
    const freres = [...el.parentElement.children].filter((x) => x.hasAttribute("data-revele"));
    entrer(el, { delai: Math.max(0, freres.indexOf(el)) * 0.08 });
    el.removeAttribute("data-revele");
  }, { amount: 0.25 });
}

// Chiffre qui défile jusqu'à sa valeur ; le texte final est posé tel quel à la fin.
const comptages = new WeakMap();
function compter(el, valeur, format, { duree = 1.1, delai = 0 } = {}) {
  if (!el) return;
  comptages.get(el)?.stop();
  if (calme) { el.textContent = format(valeur); return; }
  el.textContent = format(0);
  comptages.set(el, M.animate(0, valeur, { duration: duree, delay: delai, ease: SORTIE, onUpdate: (v) => { el.textContent = format(v); } }));
}

// Petit rebond d'apparition pour une carte ou une bulle.
function rebondir(cible, { echelle = 0.96, y = 8 } = {}) {
  const els = cibles(cible);
  if (calme || !els.length) return;
  M.animate(els, { opacity: [0, 1], transform: [`translateY(${y}px) scale(${echelle})`, "translateY(0px) scale(1)"] }, RESSORT_VIF);
}

// Les marqueurs de carte portent la position dans « transform » : on anime la propriété « scale », indépendante.
function eclore(el, delai = 0) {
  if (calme || !el.animate) return;
  el.animate([{ scale: 0, opacity: 0 }, { scale: 1.12, opacity: 1, offset: 0.7 }, { scale: 1 }],
    { duration: 520, delay: delai, easing: "cubic-bezier(.34,1.56,.64,1)", fill: "backwards" });
}

// Anneau de note : l'arc se remplit pendant que la note défile.
const CIRCONFERENCE = 2 * Math.PI * 26;
function anneauNote(conteneur) {
  const anneau = conteneur?.querySelector(".anneau-valeur");
  const chiffre = conteneur?.querySelector(".anneau-chiffre");
  if (!anneau || !chiffre) return;
  const p = Number(conteneur.dataset.pourcent);
  const fin = CIRCONFERENCE * (1 - p / 100);
  const format = (v) => Math.min(9.9, v / 10).toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  if (calme) { anneau.style.strokeDashoffset = fin; chiffre.textContent = format(p); return; }
  M.animate(anneau, { strokeDashoffset: [CIRCONFERENCE, fin] }, { duration: 1.1, ease: SORTIE, delay: 0.1 });
  compter(chiffre, p, format, { delai: 0.1 });
}
