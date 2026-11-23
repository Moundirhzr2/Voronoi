import { useEffect, useImperativeHandle, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { chercherAdresses } from "../lib/api.js";
import { SORTIE } from "../lib/mouvement.js";
import { Icone } from "./composants.jsx";

const FERMEE = { propositions: [], ouverte: false, actif: -1, texte: "" };

// Variante de la combobox commune : seuil de trois lettres et identifiants historiques de la carte.
// Échap invalide aussi une recherche encore en attente, avant même l'apparition de la liste.
export default function Recherche({ ref, valeur, onValeur, ville, code, onChoisir }) {
  const [liste, setListe] = useState(FERMEE), numero = useRef(0), minuterie = useRef(0), texteActuel = useRef(valeur), etat = useRef(liste), reduit = useReducedMotion();
  texteActuel.current = valeur; etat.current = liste;
  useEffect(() => () => { clearTimeout(minuterie.current); numero.current++; }, []);
  function fermer() { clearTimeout(minuterie.current); numero.current++; setListe(FERMEE); }
  function choisir(p) { fermer(); onChoisir(p); }
  function saisir(e) {
    const texte = e.target.value.trim(); onValeur(e.target.value);
    clearTimeout(minuterie.current); const n = ++numero.current;
    if (texte.length < 3) { setListe(FERMEE); return; }
    minuterie.current = setTimeout(async () => {
      try {
        const propositions = await chercherAdresses(texte, code);
        if (numero.current === n && texteActuel.current.trim() === texte) setListe({ propositions, texte, ouverte: true, actif: propositions.length ? 0 : -1 });
      } catch { if (numero.current === n) fermer(); }
    }, 220);
  }
  useImperativeHandle(ref, () => ({
    fermer,
    async choix() {
      clearTimeout(minuterie.current);
      const n = ++numero.current, texte = texteActuel.current.trim();
      if (texte.length < 3) return null;
      let { propositions, actif } = etat.current;
      if (etat.current.texte !== texte) {
        try { propositions = await chercherAdresses(texte, code); } catch { propositions = []; }
        if (numero.current !== n || texteActuel.current.trim() !== texte) return undefined;
        actif = 0;
      }
      return propositions[Math.max(0, actif)] || null;
    },
  }));
  return <>
    <Icone nom="MagnifyingGlass" /><label className="visuellement-cache" htmlFor="recherche-texte">Évaluer une adresse</label>
    <input id="recherche-texte" name="adresse" type="search" value={valeur} onChange={saisir} disabled={!ville} placeholder="Évaluer une adresse…" autoComplete="off" spellCheck={false} role="combobox" aria-expanded={liste.ouverte} aria-controls="recherche-liste" aria-autocomplete="list" aria-keyshortcuts="/" aria-activedescendant={liste.ouverte && liste.actif >= 0 ? `prop-${liste.actif}` : undefined} onBlur={fermer} onKeyDown={(e) => {
      if (e.key === "Escape") { e.preventDefault(); fermer(); return; }
      if (liste.ouverte && liste.propositions.length && ["ArrowUp", "ArrowDown"].includes(e.key)) {
        e.preventDefault(); setListe((l) => ({ ...l, actif: (l.actif + (e.key === "ArrowDown" ? 1 : -1) + l.propositions.length) % l.propositions.length }));
      }
    }} />
    <ul className="recherche-liste" id="recherche-liste" role="listbox" aria-label="Adresses proposées" hidden={!liste.ouverte}>
      <AnimatePresence initial={false}>{liste.ouverte && (liste.propositions.length ? liste.propositions.map((p, i) => <motion.li key={`${i}-${p.libelle}`} id={`prop-${i}`} role="option" aria-selected={liste.actif === i} data-i={i} initial={reduit ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.12, ease: SORTIE }} onMouseDown={(e) => { e.preventDefault(); choisir(p); }}>{p.libelle}</motion.li>) : <li key="vide" className="sans-resultat" role="presentation">Aucune adresse trouvée à {ville?.nom || ""}</li>)}</AnimatePresence>
    </ul>
  </>;
}
