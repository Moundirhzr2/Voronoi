import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, PaperPlaneTilt } from "@phosphor-icons/react";
import { envoyerJson } from "../lib/api.js";
import { RESSORT_VIF } from "../lib/mouvement.js";
import { allerAuProjet } from "./allerAuProjet.js";
import { Revele } from "./Revele.jsx";

// Trois formules. Seule « Découverte » existe vraiment aujourd'hui : les deux autres passent par le formulaire de contact.
const FORMULES = [
  { nom: "Découverte", prix: "0\u00a0€", periode: "pour toujours", texte: "Pour tester une idée de commerce dans sa ville.",
    points: ["Toutes les communes de France", "Cinq emplacements proposés par projet", "Note et raisons pour chaque adresse", "Recherches gardées sur ce navigateur"],
    action: "Commencer", sujet: null },
  { nom: "Pro", prix: "29\u00a0€", periode: "par mois, HT", texte: "Pour choisir un local et le défendre devant la banque.", conseille: true,
    points: ["Tout Découverte, sans limite de projets", "Comparaison de plusieurs villes", "Rapport d'emplacement à imprimer", "Alertes sur les nouveaux locaux libres"],
    action: "Nous contacter", sujet: "Formule Pro" },
  { nom: "Réseau", prix: "Sur devis", periode: "franchises et enseignes", texte: "Pour ouvrir plusieurs points de vente sans qu'ils se fassent concurrence.",
    points: ["Tout Pro, pour toute l'équipe", "Vos magasins existants sur la carte", "Accès aux données par API", "Accompagnement au lancement"],
    action: "Nous contacter", sujet: "Formule Réseau" },
];

// Le sujet choisi dans les tarifs remplit le formulaire de contact, puis la page y descend.
function versContact(sujet) {
  window.dispatchEvent(new CustomEvent("terroir:sujet", { detail: sujet }));
  document.getElementById("contact")?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
}

export function Tarifs() {
  return (
    <section className="tarifs" id="tarifs" aria-labelledby="tarifs-titre" tabIndex={-1}>
      <Revele className="section-tete">
        <h2 id="tarifs-titre">Tarifs</h2>
        <p>Gratuit pour essayer. Les formules payantes ajoutent des outils pour décider et présenter son choix.</p>
      </Revele>
      <div className="tarifs-grille">
        {FORMULES.map((f, i) => (
          <Revele key={f.nom} rang={i} className={`formule${f.conseille ? " formule-conseillee" : ""}`}>
            <div className="formule-tete">
              <h3>{f.nom}</h3>
              {f.conseille && <span className="formule-badge">Conseillé</span>}
            </div>
            <p className="formule-prix"><strong>{f.prix}</strong><span>{f.periode}</span></p>
            <p className="formule-texte">{f.texte}</p>
            <ul>{f.points.map((p) => <li key={p}><Check weight="bold" aria-hidden="true" />{p}</li>)}</ul>
            {f.sujet
              ? <button type="button" className={f.conseille ? "bouton-principal" : "bouton-secondaire"} onClick={() => versContact(f.sujet)}>{f.action}</button>
              : <a className="bouton-secondaire" href="#projet-form" onClick={allerAuProjet}>{f.action}</a>}
          </Revele>
        ))}
      </div>
    </section>
  );
}

const VIDE = { nom: "", email: "", sujet: "", message: "", site: "" };

/* Contactez-nous : le message est gardé sur le serveur (/api/contact). Les erreurs s'affichent sous le formulaire. */
export function Contact() {
  const [champs, setChamps] = useState(VIDE);
  const [etat, setEtat] = useState("repos");
  const [erreur, setErreur] = useState("");
  useEffect(() => {
    const remplir = (e) => { setChamps((c) => ({ ...c, sujet: e.detail })); setEtat("repos"); };
    addEventListener("terroir:sujet", remplir);
    return () => removeEventListener("terroir:sujet", remplir);
  }, []);
  const changer = (e) => { setChamps((c) => ({ ...c, [e.target.name]: e.target.value })); setErreur(""); };

  async function envoyer(e) {
    e.preventDefault();
    if (etat === "envoi") return;
    setEtat("envoi");
    try {
      await envoyerJson("/api/contact", "POST", champs);
      setEtat("envoye");
      setChamps(VIDE);
    } catch (err) {
      setErreur(err.statut === 400 ? `${err.message} Corrigez puis renvoyez.` : err.message);
      // Le curseur va au champ en cause (le serveur nomme l'e-mail ou le message ; sinon, le nom).
      if (err.statut === 400) document.querySelector(`.contact-formulaire [name="${/e-mail/.test(err.message) ? "email" : /message/.test(err.message) ? "message" : "nom"}"]`)?.focus();
      setEtat("repos");
    }
  }

  return (
    <section className="contact" id="contact" aria-labelledby="contact-titre" tabIndex={-1}>
      <Revele className="section-tete">
        <h2 id="contact-titre">Contactez-nous</h2>
        <p>Une question sur la note, une ville qui manque, un projet de réseau : écrivez-nous.</p>
      </Revele>
      <Revele rang={1} className="contact-carte">
        <AnimatePresence mode="wait" initial={false}>
          {etat === "envoye" ? (
            <motion.div key="merci" className="contact-merci" role="status" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={RESSORT_VIF}>
              <PaperPlaneTilt aria-hidden="true" />
              <strong>Message envoyé</strong>
              <p>Merci. Nous vous répondons à l'adresse indiquée.</p>
              <button type="button" className="lien-action" onClick={() => setEtat("repos")}>Écrire un autre message</button>
            </motion.div>
          ) : (
            <motion.form key="formulaire" className="contact-formulaire" onSubmit={envoyer} noValidate initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
              <div className="contact-ligne">
                <label>Nom<input name="nom" autoComplete="name" required maxLength={120} value={champs.nom} onChange={changer} placeholder="Lina Martin…" /></label>
                <label>E-mail<input name="email" type="email" autoComplete="email" spellCheck={false} required maxLength={200} value={champs.email} onChange={changer} placeholder="lina@exemple.fr…" /></label>
              </div>
              <label>Sujet<input name="sujet" autoComplete="off" maxLength={60} value={champs.sujet} onChange={changer} placeholder="Formule Pro, question sur la note…" /></label>
              <label>Message<textarea name="message" rows={5} required minLength={10} maxLength={4000} value={champs.message} onChange={changer} placeholder="Votre projet, votre ville, votre question…" /></label>
              {/* Champ piège : invisible et hors du parcours clavier ; seul un robot le remplit (le serveur ignore alors le message). */}
              <div className="visuellement-cache" aria-hidden="true">
                <input name="site" tabIndex={-1} autoComplete="off" value={champs.site} onChange={changer} />
              </div>
              <p className="contact-erreur" aria-live="polite">{erreur}</p>
              <button type="submit" className="bouton-principal" disabled={etat === "envoi"}>{etat === "envoi" ? "Envoi…" : "Envoyer le message"}</button>
            </motion.form>
          )}
        </AnimatePresence>
      </Revele>
    </section>
  );
}
