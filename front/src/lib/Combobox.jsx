import { useEffect, useImperativeHandle, useRef, useState } from "react";
import { motion } from "motion/react";

const FERMEE = { propositions: [], texte: "", ouverte: false, actif: -1 };

/* Champ avec propositions (adresses, villes), au clavier comme à la souris (motif ARIA « combobox »).
   La recherche part 200 ms après la frappe ; une réponse arrivée après une frappe plus récente est ignorée,
   et la liste ne se ferme pas pendant la frappe : elle ne clignote pas.
   - valeur / onValeur : texte du champ (contrôlé par le parent, qui peut le remplir lui-même) ;
   - chercher(texte) : promesse de propositions { libelle, ... } ; typeDe(p) : petite étiquette à droite ;
   - onChoisir(p) : clic ou Entrée sur une proposition ;
   - ref.current.choix() : pour un envoi de formulaire sans choix explicite, la proposition en surbrillance,
     sinon la première pour le texte actuel. undefined : une frappe plus récente a pris la main ; null : rien trouvé.
   - etiquetteClasse : l'étiquette est cachée (lue par les lecteurs d'écran) sauf si on lui donne une classe visible. */
export default function Combobox({ ref, id, etiquette, etiquetteClasse = "visuellement-cache", valeur, onValeur, chercher, typeDe, onChoisir, className, icone, ...champ }) {
  const [liste, setListe] = useState(FERMEE);
  const etat = useRef(liste), texteActuel = useRef(valeur), numero = useRef(0), minuterie = useRef(0);
  etat.current = liste;
  texteActuel.current = valeur;
  const idListe = `${id}-liste`;
  useEffect(() => () => clearTimeout(minuterie.current), []);

  // garderActif : à la perte du focus, la surbrillance reste pour un envoi au clavier qui suivrait.
  function fermer(garderActif = false) {
    clearTimeout(minuterie.current);
    numero.current++;
    setListe((l) => ({ ...l, ouverte: false, actif: garderActif ? l.actif : -1 }));
  }
  function choisir(p) {
    fermer();
    onChoisir(p);
  }

  function saisir(e) {
    const texte = e.target.value;
    onValeur(texte);
    clearTimeout(minuterie.current);
    const n = ++numero.current, t = texte.trim();
    if (t.length < 2) { setListe(FERMEE); return; }
    minuterie.current = setTimeout(async () => {
      try {
        const trouvees = await chercher(t);
        if (n !== numero.current || texteActuel.current.trim() !== t) return;
        setListe({ propositions: trouvees, texte: t, ouverte: true, actif: trouvees.length ? 0 : -1 });
      } catch { if (n === numero.current) fermer(); }
    }, 200);
  }

  function touche(e) {
    if (e.key === "Escape" && liste.ouverte) { e.preventDefault(); fermer(); return; }
    if (!liste.ouverte || !liste.propositions.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const n = liste.propositions.length;
      setListe((l) => ({ ...l, actif: (l.actif + (e.key === "ArrowDown" ? 1 : -1) + n) % n }));
    }
  }

  useImperativeHandle(ref, () => ({
    fermer,
    async choix() {
      clearTimeout(minuterie.current);
      const n = ++numero.current, t = (texteActuel.current || "").trim();
      let { propositions, texte, actif } = etat.current;
      if (texte !== t) {
        try {
          propositions = await chercher(t);
          if (n !== numero.current || texteActuel.current.trim() !== t) return undefined;
          actif = 0;
          setListe({ propositions, texte: t, ouverte: false, actif });
        } catch {
          if (n !== numero.current) return undefined;
          propositions = [];
        }
      }
      return propositions[Math.max(0, actif)] || null;
    },
  }));

  return (
    <div className={className}>
      {icone}
      <label className={etiquetteClasse} htmlFor={id}>{etiquette}</label>
      <input id={id} type="text" autoComplete="off" spellCheck={false} {...champ} value={valeur} onChange={saisir} onKeyDown={touche}
        onBlur={() => fermer(true)} role="combobox" aria-expanded={liste.ouverte} aria-controls={idListe} aria-autocomplete="list"
        aria-activedescendant={liste.ouverte && liste.actif >= 0 ? `${idListe}-${liste.actif}` : undefined} />
      {/* La liste reste dans la page (aria-controls doit viser un élément présent) ; fermée, elle est masquée après son fondu. */}
      <motion.ul className="recherche-liste" id={idListe} role="listbox" aria-label={etiquette} initial={false}
        animate={liste.ouverte ? { opacity: 1, y: 0, scale: 1, display: "block" } : { opacity: 0, y: -4, scale: 0.985, transitionEnd: { display: "none" } }}
        transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }} style={{ transformOrigin: "top left" }}>
        {liste.propositions.length ? liste.propositions.map((p, i) => (
          <li key={`${i}-${p.libelle}`} id={`${idListe}-${i}`} role="option" aria-selected={i === liste.actif}
            onMouseDown={(e) => { e.preventDefault(); choisir(p); }}>
            {typeDe && <span className="type">{typeDe(p)}</span>}{p.libelle}
          </li>
        )) : <li className="sans-resultat">Aucun résultat</li>}
      </motion.ul>
    </div>
  );
}
