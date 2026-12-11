import { useEffect } from "react";
import { allerAuProjet } from "./allerAuProjet.js";
import Entete from "./Entete.jsx";
import Ouverture from "./Ouverture.jsx";
import Vitrine from "./Vitrine.jsx";
import Methode from "./Methode.jsx";
import Projets, { useRecherches } from "./Projets.jsx";
import { Pied, Preuve, Questions, Terrain } from "./Sections.jsx";
import { Contact, Tarifs } from "./Offres.jsx";

/* Accueil : décrire son projet (ou tester une adresse), essayer Mulhouse sur la carte, comprendre la note, voir les tarifs,
   retrouver ses recherches, écrire à l'équipe. */
export default function Accueil() {
  const recherches = useRecherches();

  // Lien vers une section (#methode, #questions…) : la page est dessinée par React après le chargement, donc après le
  // saut d'ancre du navigateur ; on y va une fois la section présente.
  useEffect(() => {
    const cible = location.hash ? document.getElementById(decodeURIComponent(location.hash.slice(1))) : null;
    if (cible?.id === "projet-form") document.getElementById("projet-texte")?.focus();
    else cible?.scrollIntoView();
  }, []);

  return (
    <>
      <a className="evitement" href="#projet-form" onClick={allerAuProjet}>Aller à la description du projet</a>
      <Entete avecRecherches={recherches.liste.length > 0} />
      <main>
        <Ouverture />
        <Vitrine />
        <Terrain />
        <Methode />
        <Preuve />
        <Tarifs />
        <Projets {...recherches} />
        <Questions />
        <Contact />
      </main>
      <Pied />
    </>
  );
}
