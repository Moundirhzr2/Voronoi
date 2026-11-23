import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { ArrowRight } from "@phosphor-icons/react";
import Combobox from "../lib/Combobox.jsx";
import { creerProjet } from "../lib/api.js";
import { RESSORT_VIF } from "../lib/mouvement.js";
import { chercher } from "./geo.js";

/* Tester une adresse précise, repliée sous « Déjà un local en vue ? » : la carte s'ouvre sur le point noté.
   Une ville s'ouvre en entier. Le formulaire reste dans la page (aria-controls le vise) et se masque après son fondu. */
export default function Lanceur() {
  const [ouvert, setOuvert] = useState(false);
  const [valeur, setValeur] = useState("");
  const [message, setMessage] = useState("");
  const [occupe, setOccupe] = useState(false);
  const adresses = useRef(null);

  // Retour arrière depuis la carte : la page revient du cache avec ses commandes bloquées.
  useEffect(() => {
    const rendre = (e) => { if (e.persisted) setOccupe(false); };
    addEventListener("pageshow", rendre);
    return () => removeEventListener("pageshow", rendre);
  }, []);

  async function lancer(choix) {
    if (!choix || occupe) return;
    adresses.current?.fermer();
    setValeur(choix.libelle);
    setOccupe(true);
    try {
      const projet = await creerProjet(choix.commune, `Recherche ${choix.nomVille}`);
      const point = choix.ville ? "" : `#point=${choix.lat},${choix.lon},${encodeURIComponent(choix.libelle.slice(0, 200))}`;
      location.href = `app.html?projet=${projet.id}&vue=carte${point}`;
    } catch (erreur) {
      setOccupe(false);
      setMessage(`La recherche n'a pas pu être créée : ${erreur.message}`);
    }
  }
  async function envoyer(e) {
    e.preventDefault();
    if (occupe) return;
    if (!valeur.trim()) { setMessage("Tapez l'adresse d'un local ou le nom d'une commune."); document.getElementById("lanceur-texte")?.focus(); return; }
    const choix = await adresses.current.choix();
    if (choix === undefined) return;
    if (!choix) { setMessage("Rien trouvé pour cette recherche. Vérifiez l'orthographe."); return; }
    lancer(choix);
  }

  return (
    <>
      <button type="button" className="lien-action" id="montrer-adresse" aria-expanded={ouvert} aria-controls="lanceur"
        onClick={() => setOuvert((o) => !o)}>
        Déjà un local en vue&nbsp;? Testez son adresse
      </button>
      {/* Le champ prend le focus une fois la barre affichée (masquée, elle ne pourrait pas le recevoir). */}
      <motion.form className="lanceur" id="lanceur" autoComplete="off" noValidate onSubmit={envoyer} initial={false} aria-describedby="lanceur-etat"
        animate={ouvert ? { opacity: 1, y: 0, display: "grid" } : { opacity: 0, y: -6, transitionEnd: { display: "none" } }}
        transition={ouvert ? RESSORT_VIF : { duration: 0.15 }}
        onAnimationComplete={() => { if (ouvert) document.getElementById("lanceur-texte")?.focus(); }}>
        <Combobox ref={adresses} id="lanceur-texte" className="segment" etiquette="Adresse ou ville" etiquetteClasse="segment-etiquette"
          placeholder="12 rue du Sauvage, Mulhouse…" name="recherche" valeur={valeur} onValeur={(t) => { setValeur(t); setMessage(""); }}
          chercher={(t) => chercher(t)} typeDe={(p) => (p.ville ? "Ville" : "Adresse")} onChoisir={lancer} disabled={occupe} />
        <button type="submit" className="orbe" id="lanceur-bouton" disabled={occupe}>
          {occupe ? "Ouverture…" : "Tester"}<ArrowRight weight="bold" aria-hidden="true" />
        </button>
      </motion.form>
      <p className="lanceur-etat" id="lanceur-etat" aria-live="polite">{message}</p>
    </>
  );
}
