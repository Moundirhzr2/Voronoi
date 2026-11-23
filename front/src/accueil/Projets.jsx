import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Trash } from "@phosphor-icons/react";
import { lireJson, mesProjets, retenirProjet } from "../lib/api.js";
import { nombre } from "../lib/format.js";
import { RESSORT } from "../lib/mouvement.js";

const date = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "long" });
const pluriel = (n, mot) => `${nombre.format(n)} ${mot}${n > 1 ? "s" : ""}`;

// Les recherches que ce navigateur garde, relues sur le serveur ; un lien mort (404) est oublié.
export function useRecherches() {
  const [liste, setListe] = useState([]);
  useEffect(() => {
    let actif = true;
    const ids = mesProjets();
    if (ids.length) {
      Promise.all(ids.map((id) => lireJson(`/api/projets/${encodeURIComponent(id)}`).catch((e) => {
        if (e.statut === 404) retenirProjet(id, false);
        return null;
      }))).then((projets) => {
        if (actif) setListe(projets.filter(Boolean).sort((a, b) => b.modifie.localeCompare(a.modifie)));
      });
    }
    return () => { actif = false; };
  }, []);
  return { liste, setListe };
}

/* Mes recherches : affichées seulement si ce navigateur en garde. Une recherche supprimée s'efface et les autres glissent à sa place. */
export default function Projets({ liste, setListe }) {
  const [enCours, setEnCours] = useState(null);
  async function supprimer(p) {
    if (enCours) return;
    if (!confirm(`Supprimer définitivement « ${p.nom} » ? Ses adresses et ses notes seront perdues, y compris pour les personnes qui ont le lien.`)) return;
    setEnCours(p.id);
    try {
      await lireJson(`/api/projets/${encodeURIComponent(p.id)}`, { method: "DELETE" });
      retenirProjet(p.id, false);
      setListe((l) => l.filter((x) => x.id !== p.id));
      // Le focus passe à la recherche suivante plutôt que de retomber en haut de la page.
      requestAnimationFrame(() => document.querySelector(`.projets-liste li:not([data-id="${p.id}"]) a`)?.focus({ preventScroll: true }));
    } catch (erreur) {
      alert(`Suppression impossible : ${erreur.message}`);
    } finally {
      setEnCours(null);
    }
  }
  if (!liste.length) return null;
  return (
    <section className="projets" id="projets" aria-labelledby="projets-titre" tabIndex={-1}>
      <h2 id="projets-titre">Mes recherches</h2>
      <ul className="projets-liste">
        <AnimatePresence initial={false}>
          {liste.map((p) => {
            const retenues = p.adresses.filter((a) => a.statut === "retenu").length;
            return (
              <motion.li key={p.id} data-id={p.id} className="projet" layout initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.18 } }} transition={RESSORT}>
                <a href={`app.html?projet=${encodeURIComponent(p.id)}`}>
                  <span className="projet-nom">{p.nom}</span>
                  <span className="projet-meta">
                    {pluriel(p.adresses.length, "adresse")}{retenues ? `, ${pluriel(retenues, "retenue")}` : ""}
                    {p.reseau.length ? `, ${pluriel(p.reseau.length, "restaurant")} à vous` : ""}
                  </span>
                  <span className="projet-date">Modifiée le {date.format(new Date(p.modifie))}</span>
                </a>
                <button type="button" className="bouton-icone" aria-label={`Supprimer la recherche ${p.nom}`}
                  disabled={enCours === p.id} onClick={() => supprimer(p)}>
                  <Trash aria-hidden="true" />
                </button>
              </motion.li>
            );
          })}
        </AnimatePresence>
      </ul>
    </section>
  );
}
