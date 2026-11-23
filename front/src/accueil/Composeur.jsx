import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { MagnifyingGlass, MapPin } from "@phosphor-icons/react";
import Combobox from "../lib/Combobox.jsx";
import Compris from "../lib/Compris.jsx";
import { analyserProjet, creerProjet } from "../lib/api.js";
import { SORTIE } from "../lib/mouvement.js";
import { chercherVilles, communeNommee } from "./geo.js";

const EXEMPLES = ["Une boulangerie artisanale près des écoles", "Un restaurant japonais pas cher pour étudiants", "Un salon de coiffure",
  "Une pharmacie", "Une salle de sport", "Une cave à vin haut de gamme"];
const LIBELLES_BOUTON = { repos: "Trouver", analyse: "Un instant…", ouverture: "Ouverture…" };

/* Décrire son projet, dans une barre de recherche en pilule : « Votre projet » | « Ville » | Trouver.
   Terroir lit la phrase pendant la frappe (ce qu'il a compris s'affiche en étiquettes sous la barre), prend la ville
   écrite dans la phrase s'il y en a une, puis ouvre la carte avec les emplacements proposés. Entrée envoie le
   formulaire nativement : les navigateurs ne l'envoient pas pendant une saisie japonaise ou chinoise. */
export default function Composeur() {
  const [texte, setTexte] = useState("");
  const [compris, setCompris] = useState(null);
  const [activiteChoisie, setActiviteChoisie] = useState(null);
  const [villeTexte, setVilleTexte] = useState("");
  const [villeChoisie, setVilleChoisie] = useState(null);
  const [message, setMessage] = useState("");
  const [envoi, setEnvoi] = useState("repos");
  const [exemple, setExemple] = useState(0);
  const reduire = useReducedMotion();
  const champTexte = useRef(null), villes = useRef(null), bouton = useRef(null);
  const analyse = useRef(null), numeroAnalyse = useRef(0), minuterie = useRef(0);
  const villeAuto = useRef(false), villeTexteActuel = useRef("");
  villeTexteActuel.current = villeTexte;

  async function analyser(t) {
    if (analyse.current?.texte !== t) analyse.current = { texte: t, r: await analyserProjet(t) };
    return analyse.current.r;
  }
  function choisirVille(choix, auto = false) {
    villeAuto.current = auto;
    setVilleChoisie(choix);
    setVilleTexte(choix.libelle);
    setMessage("");
  }
  // La ville écrite dans la phrase (« … à Strasbourg ») remplit le champ Ville, sauf si on l'a déjà choisie soi-même.
  async function villeDuTexte(nom) {
    const libre = () => !villeTexteActuel.current.trim() || villeAuto.current;
    if (!nom || !libre()) return;
    const trouvee = await communeNommee(nom);
    if (trouvee && libre()) choisirVille(trouvee, true);
  }

  function saisir(e) {
    const t = e.target.value;
    setTexte(t);
    setMessage("");
    setActiviteChoisie(null);
    clearTimeout(minuterie.current);
    const n = ++numeroAnalyse.current, propre = t.trim();
    if (propre.length < 3) { setCompris(null); return; }
    minuterie.current = setTimeout(async () => {
      try {
        const r = await analyser(propre);
        if (n !== numeroAnalyse.current) return;
        setCompris(r);
        villeDuTexte(r.ville);
      } catch { /* l'envoi dira l'erreur */ }
    }, 300);
  }
  function choisirActivite(a) {
    setActiviteChoisie(a);
    (villeTexteActuel.current.trim() ? bouton.current : document.getElementById("ville-texte"))?.focus();
  }

  async function envoyer(e) {
    e.preventDefault();
    if (envoi !== "repos") return;
    const t = texte.trim();
    if (!t) {
      setMessage("Décrivez ce que vous voulez ouvrir, par exemple « une boulangerie artisanale ».");
      champTexte.current.focus();
      return;
    }
    setEnvoi("analyse");
    clearTimeout(minuterie.current);
    numeroAnalyse.current++;
    try {
      const r = await analyser(t);
      setCompris(r);
      const activite = activiteChoisie || (r.activite && { cle: r.activite, libelle: r.libelle });
      if (!activite) { setMessage("Choisissez l'activité la plus proche ci-dessous, ou nommez le commerce."); setEnvoi("repos"); return; }
      let ville = villeChoisie;
      if (!ville && villeTexteActuel.current.trim()) ville = await villes.current.choix();
      if (!ville && r.ville) ville = await communeNommee(r.ville);
      if (!ville) {
        setMessage("Dans quelle ville ? Tapez le nom de la commune.");
        document.getElementById("ville-texte")?.focus();
        setEnvoi("repos");
        return;
      }
      choisirVille(ville, villeAuto.current);
      setEnvoi("ouverture");
      const projet = await creerProjet(ville.commune, `${activite.libelle} à ${ville.nomVille}`, {
        description: t.slice(0, 500), activite: activite.cle, cuisine: activiteChoisie ? "" : (r.cuisine || []).join(",").slice(0, 60),
        clientele: (r.clientele || []).slice(0, 5), gamme: r.gamme || "", lieu: r.lieu || "" });
      // Sans « vue=carte » : la liste « Où ouvrir » reste visible à côté de la carte.
      location.href = `app.html?projet=${projet.id}`;
    } catch (erreur) {
      setMessage(`La recherche n'a pas pu être lancée : ${erreur.message} Réessayez dans un instant.`);
      setEnvoi("repos");
    }
  }

  // Retour arrière depuis la carte : la page revient du cache avec son bouton bloqué ; on le rend.
  useEffect(() => {
    const rendre = (e) => { if (e.persisted) setEnvoi("repos"); };
    addEventListener("pageshow", rendre);
    return () => removeEventListener("pageshow", rendre);
  }, []);

  // Exemples qui changent dans le champ vide : deux changements en cinq secondes, puis plus rien (au-delà, un contenu
  // qui bouge seul devrait pouvoir être arrêté). Rien ne bouge tant que le champ a le focus ou que l'onglet est caché.
  useEffect(() => {
    if (reduire) return undefined;
    let tours = 0;
    const minuteur = setInterval(() => {
      const champ = champTexte.current;
      if (!champ || champ.value || document.activeElement === champ || document.visibilityState !== "visible") return;
      setExemple((i) => (i + 1) % EXEMPLES.length);
      if (++tours >= 2) clearInterval(minuteur);
    }, 2400);
    return () => clearInterval(minuteur);
  }, [reduire]);

  // Une activité choisie parmi les propositions l'emporte sur la lecture de la phrase.
  const affiche = activiteChoisie && compris ? { ...compris, activite: activiteChoisie.cle, libelle: activiteChoisie.libelle, avertissement: null } : compris;

  return (
    <>
      <form className="composeur" id="projet-form" autoComplete="off" noValidate onSubmit={envoyer} aria-describedby="projet-etat">
        <div className="segment">
          <label className="segment-etiquette" htmlFor="projet-texte">Votre projet</label>
          <span className="segment-champ">
            <input id="projet-texte" ref={champTexte} type="text" name="description" maxLength={500} spellCheck
              placeholder={reduire ? "Une boulangerie artisanale près des écoles…" : ""} aria-describedby="projet-compris"
              value={texte} onChange={saisir} />
            {!reduire && !texte && (
              <span className="composeur-exemple" aria-hidden="true">
                <AnimatePresence mode="wait" initial={false}>
                  <motion.span key={exemple} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0, transition: { duration: 0.35, ease: SORTIE } }}
                    exit={{ opacity: 0, y: -8, transition: { duration: 0.2, ease: "easeIn" } }}>
                    {EXEMPLES[exemple]}…
                  </motion.span>
                </AnimatePresence>
              </span>
            )}
          </span>
        </div>
        <span className="separateur" aria-hidden="true" />
        <Combobox ref={villes} id="ville-texte" className="segment" etiquette="Ville" etiquetteClasse="segment-etiquette" placeholder="Où, par exemple Mulhouse…"
          valeur={villeTexte} chercher={chercherVilles} typeDe={() => <MapPin aria-hidden="true" />}
          onValeur={(t) => { setVilleTexte(t); setVilleChoisie(null); villeAuto.current = false; setMessage(""); }}
          onChoisir={(choix) => choisirVille(choix)} name="ville" />
        <button type="submit" className="orbe" id="projet-bouton" ref={bouton} disabled={envoi !== "repos"}>
          <MagnifyingGlass weight="bold" aria-hidden="true" />
          <AnimatePresence mode="wait" initial={false}>
            <motion.span key={envoi} initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -5 }} transition={{ duration: 0.15 }}>
              {LIBELLES_BOUTON[envoi]}
            </motion.span>
          </AnimatePresence>
        </button>
      </form>
      <Compris id="projet-compris" resultat={affiche} onChoisir={choisirActivite} />
      <p className="etat-envoi" id="projet-etat" aria-live="polite">{message}</p>
    </>
  );
}
