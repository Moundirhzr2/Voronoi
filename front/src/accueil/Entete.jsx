import { useEffect, useRef, useState } from "react";
import { List } from "@phosphor-icons/react";
import { allerAuProjet } from "./allerAuProjet.js";

const LIENS = [["voronoi", "Voronoï"], ["terrain", "Exemples"], ["methode", "Comment ça marche"], ["tarifs", "Tarifs"], ["contact", "Contact"]];
// Les popovers natifs (menu du téléphone) : à défaut, le même menu s'ouvre avec l'attribut hidden.
const POPOVER = typeof HTMLElement !== "undefined" && "popover" in HTMLElement.prototype;

/* En-tête : la marque, la navigation et l'action principale. Une seule liste de liens pour toutes les tailles :
   en ligne sur grand écran, dans un menu (popover) sous le bouton sur téléphone. Le lien de la section affichée
   est mis en avant pendant le défilement.
   ponytail: le passage en menu se fait à 900 px ; mesurer la place réelle si le nombre de liens venait à changer. */
export default function Entete({ avecRecherches }) {
  const [defile, setDefile] = useState(false);
  const [large, setLarge] = useState(() => matchMedia("(min-width: 900px)").matches);
  const [ouvert, setOuvert] = useState(false);
  const repere = useRef(null), menu = useRef(null);
  const liens = avecRecherches ? [...LIENS, ["projets", "Mes recherches"]] : LIENS;

  // Un filet d'ombre apparaît dès que la page a défilé (un observateur, pas d'écoute du défilement).
  useEffect(() => {
    const observateur = new IntersectionObserver(([e]) => setDefile(!e.isIntersecting));
    observateur.observe(repere.current);
    return () => observateur.disconnect();
  }, []);

  useEffect(() => {
    const media = matchMedia("(min-width: 900px)");
    const suivre = () => { setLarge(media.matches); setOuvert(false); };
    media.addEventListener("change", suivre);
    return () => media.removeEventListener("change", suivre);
  }, []);

  // Lien de la section affichée : un observateur repère la section qui traverse le milieu de l'écran et pose aria-current
  // sur son lien (le style suit cet attribut). Une section sans lien, comme l'ouverture, éteint tous les liens.
  // Le CSS « scroll-target-group » ferait ce suivi tout seul, mais il allume le premier lien dès le haut de la page.
  useEffect(() => {
    const observateur = new IntersectionObserver((entrees) => {
      for (const e of entrees) {
        if (!e.isIntersecting) continue;
        for (const a of menu.current.querySelectorAll("a")) {
          if (a.hash === `#${e.target.id}`) a.setAttribute("aria-current", "true"); else a.removeAttribute("aria-current");
        }
      }
    }, { rootMargin: "-50% 0px -50% 0px" });
    document.querySelectorAll("main > section[id]").forEach((s) => observateur.observe(s));
    return () => observateur.disconnect();
  }, [avecRecherches]);

  function fermer() {
    if (POPOVER && menu.current?.matches(":popover-open")) menu.current.hidePopover();
    setOuvert(false);
  }

  return (
    <>
      <span className="repere-haut" ref={repere} aria-hidden="true" />
      <header className={`entete${defile ? " defile" : ""}`}>
        <a className="marque" href="/" translate="no">Terroir</a>
        <nav aria-label="Navigation principale">
          {!large && (
            <button type="button" className="menu-bouton" aria-label="Menu" aria-controls="menu-site"
              {...(POPOVER ? { popoverTarget: "menu-site" } : { "aria-expanded": ouvert, onClick: () => setOuvert((o) => !o) })}>
              <List weight="bold" aria-hidden="true" />
            </button>
          )}
          <ul id="menu-site" className="menu-site" ref={menu} popover={!large && POPOVER ? "auto" : undefined} hidden={!large && !POPOVER && !ouvert}>
            {liens.map(([id, libelle]) => <li key={id}><a href={`#${id}`} onClick={fermer}>{libelle}</a></li>)}
          </ul>
        </nav>
        <a className="entete-action" href="#projet-form" onClick={allerAuProjet}>Décrire mon projet</a>
      </header>
    </>
  );
}
